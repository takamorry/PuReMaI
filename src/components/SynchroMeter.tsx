import { useCallback, useEffect, useRef, useState } from 'react'
import { Flag, Repeat, Sparkles } from 'lucide-react'
import type { ScoreSummary } from '../types'

const BEAT_WIDTH_PX = 42
const CANVAS_HEIGHT = 96

interface SynchroMeterProps {
  summary: ScoreSummary
  countOriginBeat: number
  currentTime: number
  duration: number
  isPlaying: boolean
  loopA: number | null
  loopB: number | null
  onSeek: (seconds: number) => void
  onSetCountOrigin: (beatIndex: number) => void
  onToggleWeakLoop: () => void
  onReanalyze?: () => void
}

export function SynchroMeter({
  summary,
  countOriginBeat,
  currentTime,
  duration,
  isPlaying,
  loopA,
  loopB,
  onSeek,
  onSetCountOrigin,
  onToggleWeakLoop,
  onReanalyze,
}: SynchroMeterProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  // ユーザーが実際に指・マウス・ホイールで操作している間だけ true にする（iOS Safari 遅延scroll誤爆を完全防止）
  const userInteractingRef = useRef(false)
  const interactionEndTimerRef = useRef<number | null>(null)
  const lastSeekSentRef = useRef<number>(-1)
  const [viewportWidth, setViewportWidth] = useState(340)

  const timeline = summary.timeline
  const totalBeats = Math.max(1, timeline.length)
  const firstBeatTime = timeline[0]?.time ?? 0
  const lastBeatTime = timeline[totalBeats - 1]?.time ?? Math.max(1, duration)
  const plotSpanPx = Math.max(BEAT_WIDTH_PX, (totalBeats - 1) * BEAT_WIDTH_PX)
  const halfPad = Math.max(120, Math.floor(viewportWidth / 2))
  const totalCanvasWidth = plotSpanPx + halfPad * 2

  // コンテナ幅を監視
  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const update = () => {
      if (el.clientWidth > 0) setViewportWidth(el.clientWidth)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    return () => {
      if (interactionEndTimerRef.current !== null) {
        window.clearTimeout(interactionEndTimerRef.current)
      }
    }
  }, [])

  // 時間(秒) -> スクロールX位置(0 ~ plotSpanPx)
  const timeToPlotX = useCallback(
    (t: number): number => {
      if (totalBeats <= 1) return 0
      if (t <= firstBeatTime) return 0
      if (t >= lastBeatTime) return plotSpanPx
      for (let i = 0; i < totalBeats - 1; i++) {
        const t0 = timeline[i].time
        const t1 = timeline[i + 1].time
        if (t >= t0 && t <= t1) {
          const frac = t1 > t0 ? (t - t0) / (t1 - t0) : 0
          return (i + frac) * BEAT_WIDTH_PX
        }
      }
      return plotSpanPx
    },
    [firstBeatTime, lastBeatTime, plotSpanPx, timeline, totalBeats]
  )

  // スクロール位置(scrollLeft) -> 時間(秒)
  const plotXToTime = useCallback(
    (x: number): number => {
      if (totalBeats <= 1) return firstBeatTime
      const clampedX = Math.max(0, Math.min(plotSpanPx, x))
      const beatFloat = clampedX / BEAT_WIDTH_PX
      const idx = Math.min(totalBeats - 2, Math.floor(beatFloat))
      const frac = beatFloat - idx
      const t0 = timeline[idx].time
      const t1 = timeline[idx + 1].time
      return t0 + (t1 - t0) * frac
    },
    [firstBeatTime, plotSpanPx, timeline, totalBeats]
  )

  // 再生位置に合わせて横スクロールを自動追従（ユーザー操作中は触らない）
  useEffect(() => {
    const el = scrollerRef.current
    if (!el || userInteractingRef.current) return
    const targetScrollLeft = timeToPlotX(currentTime)
    if (Math.abs(el.scrollLeft - targetScrollLeft) > 1.5) {
      el.scrollLeft = targetScrollLeft
    }
  }, [currentTime, timeToPlotX, isPlaying])

  const markUserInteractionStart = () => {
    userInteractingRef.current = true
    if (interactionEndTimerRef.current !== null) {
      window.clearTimeout(interactionEndTimerRef.current)
      interactionEndTimerRef.current = null
    }
  }

  const scheduleUserInteractionEnd = (delayMs = 260) => {
    if (interactionEndTimerRef.current !== null) {
      window.clearTimeout(interactionEndTimerRef.current)
    }
    interactionEndTimerRef.current = window.setTimeout(() => {
      userInteractingRef.current = false
      interactionEndTimerRef.current = null
    }, delayMs)
  }

  // ユーザーが実際に操作しているときだけ映像を頭出しする
  const handleScroll = () => {
    if (!userInteractingRef.current) return
    const el = scrollerRef.current
    if (!el) return

    // 慣性スクロールが落ち着くまで操作中フラグを延長
    scheduleUserInteractionEnd(220)

    const targetSec = plotXToTime(el.scrollLeft)
    if (Math.abs(targetSec - lastSeekSentRef.current) >= 0.03) {
      lastSeekSentRef.current = targetSec
      onSeek(targetSec)
    }
  }

  // 現在ビートのインデックスとスコアを算出
  let currentBeatIdx = 0
  for (let i = 0; i < totalBeats; i++) {
    if (timeline[i].time <= currentTime + 0.05) {
      currentBeatIdx = i
    } else {
      break
    }
  }
  const shiftedCurrent = currentBeatIdx - countOriginBeat
  const countNum = (((shiftedCurrent % 8) + 8) % 8) + 1
  const eightLabel =
    shiftedCurrent < 0
      ? `じゅんび・${countNum}/8`
      : `${Math.floor(shiftedCurrent / 8) + 1}エイト・${countNum}/8`
  const currentBeatScore = timeline[currentBeatIdx]?.similarity ?? 0

  const isWeakLoopActive =
    summary.weakRange !== undefined &&
    loopA !== null &&
    loopB !== null &&
    Math.abs(loopA - summary.weakRange.startTime) < 0.3 &&
    Math.abs(loopB - summary.weakRange.endTime) < 0.3

  // Canvas 描画はデータ・幅・ループ変更時の1回だけ（再生中の再描画コスト完全ゼロ！）
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(totalCanvasWidth * dpr)
    canvas.height = Math.round(CANVAS_HEIGHT * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, totalCanvasWidth, CANVAS_HEIGHT)

    const padT = 10
    const padB = 20
    const plotH = CANVAS_HEIGHT - padT - padB
    const xForIdx = (i: number) => halfPad + i * BEAT_WIDTH_PX
    const yForScore = (s: number) => padT + ((100 - s) / 100) * plotH

    // 水平ガイド線 (100, 50, 0)
    for (const val of [100, 50, 0]) {
      const y = yForScore(val)
      ctx.strokeStyle = 'rgba(255,255,255,0.07)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(halfPad, y)
      ctx.lineTo(halfPad + plotSpanPx, y)
      ctx.stroke()
    }

    // 苦手ビート帯のハイライト
    if (summary.weakRange) {
      const wx1 = xForIdx(summary.weakRange.startBeat)
      const wx2 = xForIdx(summary.weakRange.endBeat)
      ctx.fillStyle = 'rgba(245, 158, 11, 0.16)'
      ctx.fillRect(wx1, padT, Math.max(BEAT_WIDTH_PX, wx2 - wx1), plotH)
    }

    // A-B ループ帯
    if (loopA !== null && loopB !== null && loopB > loopA) {
      const lx1 = halfPad + timeToPlotX(loopA)
      const lx2 = halfPad + timeToPlotX(loopB)
      ctx.fillStyle = 'rgba(236, 109, 156, 0.24)'
      ctx.fillRect(lx1, padT, lx2 - lx1, plotH)
    }

    // ビート縦線＆エイトカウント番号 (1~8：countOriginBeat を起点にシフト)
    ctx.font = 'bold 10px sans-serif'
    ctx.textAlign = 'center'
    for (let i = 0; i < totalBeats; i++) {
      const x = xForIdx(i)
      const shifted = i - countOriginBeat
      const cNum = (((shifted % 8) + 8) % 8) + 1
      const isEightStart = cNum === 1
      ctx.strokeStyle = isEightStart
        ? 'rgba(244, 114, 182, 0.48)'
        : 'rgba(255, 255, 255, 0.08)'
      ctx.lineWidth = isEightStart ? 1.5 : 1
      ctx.beginPath()
      ctx.moveTo(x, padT)
      ctx.lineTo(x, padT + plotH)
      ctx.stroke()

      ctx.fillStyle = isEightStart ? '#F472B6' : '#64748B'
      ctx.fillText(String(cNum), x, CANVAS_HEIGHT - 5)
    }

    // ピンクのエリア波形（全体）
    if (totalBeats >= 2) {
      const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH)
      grad.addColorStop(0, 'rgba(236, 109, 156, 0.65)')
      grad.addColorStop(1, 'rgba(236, 109, 156, 0.08)')

      ctx.beginPath()
      ctx.moveTo(xForIdx(0), padT + plotH)
      for (let i = 0; i < totalBeats; i++) {
        ctx.lineTo(xForIdx(i), yForScore(timeline[i].similarity))
      }
      ctx.lineTo(xForIdx(totalBeats - 1), padT + plotH)
      ctx.closePath()
      ctx.fillStyle = grad
      ctx.fill()

      ctx.beginPath()
      for (let i = 0; i < totalBeats; i++) {
        const x = xForIdx(i)
        const y = yForScore(timeline[i].similarity)
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.strokeStyle = '#F472B6'
      ctx.lineWidth = 2.5
      ctx.stroke()

      // 苦手ビートにオレンジドット
      if (summary.weakRange) {
        for (let i = summary.weakRange.startBeat; i <= summary.weakRange.endBeat; i++) {
          if (timeline[i]) {
            ctx.fillStyle = '#FBBF24'
            ctx.beginPath()
            ctx.arc(xForIdx(i), yForScore(timeline[i].similarity), 3.4, 0, Math.PI * 2)
            ctx.fill()
          }
        }
      }
    }
  }, [
    countOriginBeat,
    halfPad,
    loopA,
    loopB,
    plotSpanPx,
    summary.weakRange,
    timeToPlotX,
    timeline,
    totalBeats,
    totalCanvasWidth,
  ])

  return (
    <div className="synchro-box">
      {/* スコア＆ビートカウンター */}
      <div className="synchro-header">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: '#CBD5E1' }}>スコア</span>
          <span
            style={{
              fontSize: 22,
              fontWeight: 900,
              color: '#F472B6',
              lineHeight: 1,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {summary.score}%
          </span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 800,
              color: currentBeatScore < 65 ? '#FCD34D' : '#F9A8D4',
              background: 'rgba(255,255,255,0.08)',
              padding: '2px 7px',
              borderRadius: 999,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            いま {currentBeatScore}%
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <div style={{ textAlign: 'right', lineHeight: 1.25 }}>
            <div
              style={{
                fontSize: 10,
                fontWeight: 700,
                color: '#FBCFE8',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {eightLabel}
            </div>
            <div style={{ fontSize: 9, color: '#94A3B8' }}>BPM {summary.bpm}</div>
          </div>
          {onReanalyze && (
            <button
              className="btn btn-dark"
              style={{ padding: '4px 6px', fontSize: 10 }}
              onClick={onReanalyze}
              title="再解析する"
            >
              <Sparkles size={12} />
            </button>
          )}
        </div>
      </div>

      {/* 横スクロール連動 シンクロメーター */}
      <div style={{ position: 'relative' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 10,
            color: '#94A3B8',
            marginBottom: 4,
            padding: '0 2px',
          }}
        >
          <span style={{ fontWeight: 700, color: '#CBD5E1' }}>
            シンクロメーター
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <button
              className="btn"
              style={{
                padding: '2px 7px',
                fontSize: 10,
                borderRadius: 999,
                background: 'rgba(244, 114, 182, 0.2)',
                color: '#FBCFE8',
              }}
              onClick={() => onSetCountOrigin(currentBeatIdx)}
              title="今の中央ビートをカウント1にする"
            >
              <Flag size={10} />
              ここを1
            </button>
            {summary.weakRange && (
              <button
                className="btn"
                style={{
                  padding: '2px 7px',
                  fontSize: 10,
                  borderRadius: 999,
                  background: isWeakLoopActive
                    ? '#EC6D9C'
                    : 'rgba(245, 158, 11, 0.2)',
                  color: isWeakLoopActive ? '#fff' : '#FCD34D',
                }}
                onClick={onToggleWeakLoop}
              >
                <Repeat size={10} />
                {isWeakLoopActive ? 'ループ中' : '苦手ループ'}
              </button>
            )}
          </div>
        </div>

        <div className="synchro-track-wrap">
          {/* 右半分（未再生エリア）をうっすら暗くすることで、再生済みエリアの濃いピンクをゼロ負荷で表現 */}
          <div className="synchro-future-veil" />
          {/* 中央固定の再生ヘッドライン */}
          <div className="synchro-center-head" />

          <div
            ref={scrollerRef}
            className="synchro-scroller"
            onTouchStart={markUserInteractionStart}
            onTouchEnd={() => scheduleUserInteractionEnd(300)}
            onTouchCancel={() => scheduleUserInteractionEnd(200)}
            onPointerDown={markUserInteractionStart}
            onPointerUp={() => scheduleUserInteractionEnd(250)}
            onWheel={() => {
              markUserInteractionStart()
              scheduleUserInteractionEnd(250)
            }}
            onScroll={handleScroll}
          >
            <canvas
              ref={canvasRef}
              style={{
                width: totalCanvasWidth,
                height: CANVAS_HEIGHT,
                display: 'block',
              }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
