import { useEffect, useRef } from 'react'
import type { CompactSkeleton, TimelineScorePoint } from '../types'

// CompactSkeleton の12関節インデックス対応:
// 0:左肩 1:右肩 2:左肘 3:右肘 4:左手首 5:右手首 6:左腰 7:右腰 8:左膝 9:右膝 10:左足首 11:右足首
const BONE_CONNECTIONS: [number, number][] = [
  [0, 1], // 肩
  [0, 2], // 左上腕
  [2, 4], // 左前腕
  [1, 3], // 右上腕
  [3, 5], // 右前腕
  [0, 6], // 左体側
  [1, 7], // 右体側
  [6, 7], // 腰
  [6, 8], // 左太もも
  [8, 10], // 左すね
  [7, 9], // 右太もも
  [9, 11], // 右すね
]

interface SkeletonOverlayProps {
  timeline: TimelineScorePoint[]
  role: 'ref' | 'my'
  currentTime: number
  mirrored: boolean
  videoEl: HTMLVideoElement | null
}

function interpolateSkeleton(
  a: CompactSkeleton | undefined,
  b: CompactSkeleton | undefined,
  t: number
): CompactSkeleton {
  if (!a && !b) return null
  if (!a) return b ?? null
  if (!b) return a
  return a.map((pa, idx) => {
    const pb = b[idx]
    if (!pb) return pa
    const visA = pa[2]
    const visB = pb[2]
    if (visA < 0.25 && visB < 0.25) return [0, 0, 0] as const
    if (visA < 0.25) return pb
    if (visB < 0.25) return pa
    return [
      pa[0] + (pb[0] - pa[0]) * t,
      pa[1] + (pb[1] - pa[1]) * t,
      visA + (visB - visA) * t,
    ] as const
  })
}

export function SkeletonOverlay({
  timeline,
  role,
  currentTime,
  mirrored,
  videoEl,
}: SkeletonOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || timeline.length === 0) return

    const boxW = canvas.clientWidth
    const boxH = canvas.clientHeight
    if (boxW === 0 || boxH === 0) return

    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const targetW = Math.round(boxW * dpr)
    const targetH = Math.round(boxH * dpr)
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW
      canvas.height = targetH
    }

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, boxW, boxH)

    // 現在時刻を挟む2つのビート点を探索して滑らかに補間
    let idx = 0
    for (let i = 0; i < timeline.length - 1; i++) {
      if (timeline[i + 1].time <= currentTime) {
        idx = i + 1
      } else {
        break
      }
    }

    const p0 = timeline[idx]
    const p1 = timeline[Math.min(timeline.length - 1, idx + 1)]
    const span = p1.time - p0.time
    const frac =
      span > 0.001
        ? Math.max(0, Math.min(1, (currentTime - p0.time) / span))
        : 0

    const skel0 = role === 'ref' ? p0.refSkeleton : p0.mySkeleton
    const skel1 = role === 'ref' ? p1.refSkeleton : p1.mySkeleton
    const skel = interpolateSkeleton(skel0, skel1, frac)
    if (!skel) return

    // object-fit: cover の描画範囲へ正規化座標を正確にマッピング
    const vw = videoEl?.videoWidth || 540
    const vh = videoEl?.videoHeight || 960
    const scale = Math.max(boxW / vw, boxH / vh)
    const drawnW = vw * scale
    const drawnH = vh * scale
    const offsetX = (boxW - drawnW) / 2
    const offsetY = (boxH - drawnH) / 2

    const toScreen = (pt: readonly [number, number, number]) => ({
      x: offsetX + (mirrored ? 1 - pt[0] : pt[0]) * drawnW,
      y: offsetY + pt[1] * drawnH,
      vis: pt[2],
    })

    const pts = skel.map(toScreen)
    const isWeakBeat = role === 'my' && p0.similarity < 65
    const strokeColor =
      role === 'ref'
        ? 'rgba(56, 189, 248, 0.88)' // お手本：水色
        : isWeakBeat
          ? 'rgba(251, 191, 36, 0.92)' // ズレ大：オレンジ
          : 'rgba(244, 114, 182, 0.9)' // 自分：やさしいピンク

    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = strokeColor
    ctx.lineWidth = 3

    for (const [a, b] of BONE_CONNECTIONS) {
      const pa = pts[a]
      const pb = pts[b]
      if (!pa || !pb || pa.vis < 0.25 || pb.vis < 0.25) continue
      ctx.beginPath()
      ctx.moveTo(pa.x, pa.y)
      ctx.lineTo(pb.x, pb.y)
      ctx.stroke()
    }

    ctx.fillStyle = '#FFFFFF'
    for (const pt of pts) {
      if (pt.vis < 0.25) continue
      ctx.beginPath()
      ctx.arc(pt.x, pt.y, 3.2, 0, Math.PI * 2)
      ctx.fill()
    }
  }, [currentTime, mirrored, role, timeline, videoEl])

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 4,
      }}
    />
  )
}
