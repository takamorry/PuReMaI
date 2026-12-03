import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import type {
  CompactSkeleton,
  PosePoint,
  ReferenceAnalysisCache,
  ScoreSummary,
  TimelineScorePoint,
  WeakBeatRange,
} from '../types'
import { getReferenceAnalysis, saveReferenceAnalysis } from '../storage/db'
import { detectBeatsFromVideoBlob } from './beatDetector'

// 骨格オーバーレイ保存用の主要12関節インデックス
const SKELETON_INDICES = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28] as const

function toCompactSkeleton(pose: PosePoint[] | null): CompactSkeleton {
  if (!pose) return null
  return SKELETON_INDICES.map((idx) => {
    const p = pose[idx]
    if (!p) return [0, 0, 0] as const
    return [
      Math.round(p.x * 1000) / 1000,
      Math.round(p.y * 1000) / 1000,
      Math.round(p.visibility * 100) / 100,
    ] as const
  })
}

// MediaPipe Pose 33ランドマークのうち、ダンスのポーズ比較に使う主要関節ペア（ボーン）
// 11:左肩 12:右肩 13:左肘 14:右肘 15:左手首 16:右手首 23:左腰 24:右腰 25:左膝 26:右膝 27:左足首 28:右足首
const BONE_PAIRS: [number, number][] = [
  [11, 13], // 左上腕
  [13, 15], // 左前腕
  [12, 14], // 右上腕
  [14, 16], // 右前腕
  [11, 12], // 肩ライン
  [23, 24], // 腰ライン
  [11, 23], // 左体側
  [12, 24], // 右体側
  [23, 25], // 左太もも
  [25, 27], // 左すね
  [24, 26], // 右太もも
  [26, 28], // 右すね
]

// 左右反転（ミラー）比較用のランドマーク対応マップ
const MIRROR_SWAP: Record<number, number> = {
  11: 12,
  12: 11,
  13: 14,
  14: 13,
  15: 16,
  16: 15,
  23: 24,
  24: 23,
  25: 26,
  26: 25,
  27: 28,
  28: 27,
}

let landmarkerPromise: Promise<PoseLandmarker> | null = null

async function getPoseLandmarker(): Promise<PoseLandmarker> {
  if (landmarkerPromise) return landmarkerPromise
  landmarkerPromise = (async () => {
    const vision = await FilesetResolver.forVisionTasks('/ai/wasm')
    return PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: '/ai/pose_landmarker_lite.task',
        delegate: 'GPU',
      },
      runningMode: 'IMAGE',
      numPoses: 1,
      minPoseDetectionConfidence: 0.35,
      minPosePresenceConfidence: 0.35,
      minTrackingConfidence: 0.35,
    }).catch(() =>
      // GPU非対応端末はCPUへ自動フォールバック
      PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ai/pose_landmarker_lite.task',
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        numPoses: 1,
        minPoseDetectionConfidence: 0.35,
        minPosePresenceConfidence: 0.35,
        minTrackingConfidence: 0.35,
      })
    )
  })()
  return landmarkerPromise
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    const clamped = Math.max(0, Math.min(timeSec, Math.max(0, (video.duration || 0) - 0.04)))
    if (Math.abs(video.currentTime - clamped) < 0.015) {
      resolve()
      return
    }
    let done = false
    const finish = () => {
      if (done) return
      done = true
      video.removeEventListener('seeked', finish)
      resolve()
    }
    video.addEventListener('seeked', finish)
    window.setTimeout(finish, 400)
    try {
      video.currentTime = clamped
    } catch {
      finish()
    }
  })
}

async function extractPosesAtTimestamps(
  blob: Blob,
  timestamps: number[],
  landmarker: PoseLandmarker,
  onStep?: (done: number, total: number) => void
): Promise<(PosePoint[] | null)[]> {
  const url = URL.createObjectURL(blob)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = url

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve()
      video.onerror = () => reject(new Error('動画の読み込みに失敗しました'))
      window.setTimeout(() => resolve(), 3000)
    })

    // 解析用キャンバス（軽量サイズで高速化）
    const targetW = 320
    const targetH =
      video.videoWidth > 0
        ? Math.round((video.videoHeight / video.videoWidth) * targetW)
        : 568
    const canvas = document.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')

    const results: (PosePoint[] | null)[] = []
    for (let i = 0; i < timestamps.length; i++) {
      await seekVideo(video, timestamps[i])
      if (!ctx || video.videoWidth === 0) {
        results.push(null)
      } else {
        ctx.drawImage(video, 0, 0, targetW, targetH)
        const detection = landmarker.detect(canvas)
        const lm = detection.landmarks?.[0]
        if (lm && lm.length >= 29) {
          results.push(
            lm.map((p) => ({
              x: p.x,
              y: p.y,
              visibility: p.visibility ?? 0.8,
            }))
          )
        } else {
          results.push(null)
        }
      }
      onStep?.(i + 1, timestamps.length)
      // UIフリーズ防止のため数フレームごとにイベントループへ返す
      if (i % 4 === 3) {
        await new Promise((r) => window.setTimeout(r, 0))
      }
    }
    return results
  } finally {
    URL.revokeObjectURL(url)
  }
}

function mirrorPose(pose: PosePoint[]): PosePoint[] {
  const out = pose.map((p) => ({ ...p, x: 1 - p.x }))
  for (const [aStr, b] of Object.entries(MIRROR_SWAP)) {
    const a = Number(aStr)
    if (a < b && out[a] && out[b]) {
      const tmp = out[a]
      out[a] = out[b]
      out[b] = tmp
    }
  }
  return out
}

/** 2つの骨格ポーズのボーン方向ベクトル類似度を 0〜100 で返す */
function compareTwoPoses(
  refPose: PosePoint | PosePoint[] | null,
  myPose: PosePoint | PosePoint[] | null
): number {
  if (!Array.isArray(refPose) || !Array.isArray(myPose)) return 0

  let weightedSum = 0
  let totalWeight = 0

  for (let idx = 0; idx < BONE_PAIRS.length; idx++) {
    const [i, j] = BONE_PAIRS[idx]
    const rA = refPose[i]
    const rB = refPose[j]
    const mA = myPose[i]
    const mB = myPose[j]
    if (!rA || !rB || !mA || !mB) continue

    const vis = Math.min(rA.visibility, rB.visibility, mA.visibility, mB.visibility)
    if (vis < 0.25) continue

    const rdx = rB.x - rA.x
    const rdy = rB.y - rA.y
    const mdx = mB.x - mA.x
    const mdy = mB.y - mA.y
    const rLen = Math.hypot(rdx, rdy)
    const mLen = Math.hypot(mdx, mdy)
    if (rLen < 0.01 || mLen < 0.01) continue

    // コサイン類似度 (-1 ~ +1) -> 角度差が小さいほど高スコア
    const cos = Math.max(-1, Math.min(1, (rdx * mdx + rdy * mdy) / (rLen * mLen)))
    // ダンスの体感に合う非線形マッピング（cos=1→100, cos=0.5(60度ズレ)→58, cos=0(90度ズレ)→25）
    const boneScore = Math.pow((cos + 1) / 2, 1.45) * 100
    // 腕の動きはダンスで目立つため少し重みを上げる
    const weight = idx < 4 ? 1.35 : 1.0
    weightedSum += boneScore * weight
    totalWeight += weight
  }

  if (totalWeight === 0) return 0
  return Math.max(0, Math.min(100, Math.round(weightedSum / totalWeight)))
}

/** 連続2〜4ビートで最も一致度が低い「苦手区間」を自動検出 */
function findWeakRange(
  timeline: TimelineScorePoint[],
  beatInterval: number
): WeakBeatRange | undefined {
  if (timeline.length < 4) return undefined
  const winSize = Math.min(4, Math.max(2, Math.floor(timeline.length / 4)))
  let worstStart = 0
  let worstAvg = Infinity

  for (let i = 0; i <= timeline.length - winSize; i++) {
    let sum = 0
    for (let k = 0; k < winSize; k++) {
      sum += timeline[i + k].similarity
    }
    const avg = sum / winSize
    if (avg < worstAvg) {
      worstAvg = avg
      worstStart = i
    }
  }

  const endIdx = worstStart + winSize - 1
  return {
    startBeat: worstStart,
    endBeat: endIdx,
    startTime: Math.max(0, timeline[worstStart].time - beatInterval * 0.25),
    endTime: timeline[endIdx].time + beatInterval * 0.75,
    avgSimilarity: Math.round(worstAvg),
  }
}

export interface AnalysisProgress {
  phase: string
  percent: number
}

/**
 * お手本動画と自分の録画を完全オンデバイス内蔵AIで解析し、
 * ビートごとの一致度タイムラインと面積ベースのスコアを返す。
 */
export async function analyzeDanceSync(params: {
  referenceId: string
  referenceBlob: Blob
  referenceDuration: number
  recordingBlob: Blob
  recordingPlaybackRate: number
  onProgress?: (p: AnalysisProgress) => void
}): Promise<ScoreSummary> {
  const {
    referenceId,
    referenceBlob,
    referenceDuration,
    recordingBlob,
    recordingPlaybackRate,
    onProgress,
  } = params

  onProgress?.({ phase: '内蔵AIモデルを準備中...', percent: 5 })
  const landmarker = await getPoseLandmarker()

  // 1. お手本のビート＆骨格キャッシュを確認（あれば再利用して爆速化）
  let refCache: ReferenceAnalysisCache | undefined =
    await getReferenceAnalysis(referenceId)

  if (!refCache || refCache.beats.length === 0) {
    onProgress?.({ phase: '曲のビートを検出中...', percent: 15 })
    const beatGrid = await detectBeatsFromVideoBlob(referenceBlob, referenceDuration)

    // 長尺動画でも数秒で終わるよう最大80ビート程度に間引き上限を設ける
    let sampledBeats = beatGrid.beats
    let effectiveInterval = beatGrid.beatInterval
    if (sampledBeats.length > 80) {
      const stride = Math.ceil(sampledBeats.length / 80)
      sampledBeats = sampledBeats.filter((_, idx) => idx % stride === 0)
      effectiveInterval = beatGrid.beatInterval * stride
    }

    const refPoses = await extractPosesAtTimestamps(
      referenceBlob,
      sampledBeats,
      landmarker,
      (done, total) => {
        const pct = 20 + Math.round((done / Math.max(1, total)) * 35)
        onProgress?.({ phase: `お手本を解析中 (${done}/${total})`, percent: pct })
      }
    )

    refCache = {
      referenceId,
      bpm: beatGrid.bpm,
      beatOffset: beatGrid.beatOffset,
      beatInterval: effectiveInterval,
      beats: sampledBeats,
      poses: refPoses,
      analyzedAt: Date.now(),
    }
    await saveReferenceAnalysis(refCache)
  }

  // 2. 自分の録画を対応タイムスタンプで骨格抽出
  const rate = recordingPlaybackRate || 1.0
  const myTimestamps = refCache.beats.map((t) => t / rate)

  const myPoses = await extractPosesAtTimestamps(
    recordingBlob,
    myTimestamps,
    landmarker,
    (done, total) => {
      const pct = 58 + Math.round((done / Math.max(1, total)) * 38)
      onProgress?.({ phase: `じぶんの動きを解析中 (${done}/${total})`, percent: pct })
    }
  )

  onProgress?.({ phase: 'スコアを計算中...', percent: 97 })

  // 3. 通常向き vs ミラー向きの両方を比較し、合致度が高い向きを自動採用
  const rawNormal: number[] = []
  const rawMirror: number[] = []
  for (let i = 0; i < refCache.beats.length; i++) {
    const rPose = refCache.poses[i]
    const mPose = myPoses[i]
    if (rPose && mPose) {
      rawNormal.push(compareTwoPoses(rPose, mPose))
      rawMirror.push(compareTwoPoses(rPose, mirrorPose(mPose)))
    } else {
      rawNormal.push(0)
      rawMirror.push(0)
    }
  }

  const avgNormal =
    rawNormal.reduce((a, b) => a + b, 0) / Math.max(1, rawNormal.length)
  const avgMirror =
    rawMirror.reduce((a, b) => a + b, 0) / Math.max(1, rawMirror.length)
  const mirroredMatch = avgMirror > avgNormal
  const chosen = mirroredMatch ? rawMirror : rawNormal

  const timeline: TimelineScorePoint[] = refCache.beats.map((time, idx) => ({
    beatIndex: idx,
    time,
    similarity: chosen[idx] ?? 0,
    refSkeleton: toCompactSkeleton(refCache.poses[idx] ?? null),
    mySkeleton: toCompactSkeleton(myPoses[idx] ?? null),
  }))

  // 4. グラフの下側面積（台形則）から総合スコア（0〜100）を算出
  let areaSum = 0
  let totalSpan = 0
  if (timeline.length === 1) {
    areaSum = timeline[0].similarity
    totalSpan = 1
  } else {
    for (let i = 0; i < timeline.length - 1; i++) {
      const dt = Math.max(0.01, timeline[i + 1].time - timeline[i].time)
      areaSum += ((timeline[i].similarity + timeline[i + 1].similarity) / 2) * dt
      totalSpan += dt
    }
  }
  const score = Math.max(
    0,
    Math.min(100, Math.round(totalSpan > 0 ? areaSum / totalSpan : 0))
  )

  const weakRange = findWeakRange(timeline, refCache.beatInterval)

  onProgress?.({ phase: '完了！', percent: 100 })

  return {
    score,
    bpm: refCache.bpm,
    beatOffset: refCache.beatOffset,
    beatInterval: refCache.beatInterval,
    timeline,
    weakRange,
    mirroredMatch,
    analyzedAt: Date.now(),
  }
}
