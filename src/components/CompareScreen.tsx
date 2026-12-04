import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowLeft,
  Columns2,
  FlipHorizontal2,
  Layers,
  Pause,
  PersonStanding,
  Play,
  Repeat,
  RotateCcw,
  Rows2,
  Sparkles,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type {
  ChildProfile,
  CompareLayoutMode,
  PlaybackSpeed,
  PracticeRecording,
  ReferenceVideo,
  ScoreSummary,
} from '../types'
import { getMediaBlob } from '../storage/db'
import { formatTimePrecise } from '../utils/video'
import { getSourceType } from '../utils/externalVideo'
import { analyzeDanceSync, type AnalysisProgress } from '../ai/poseAnalyzer'
import { YouTubePlayer, type YouTubePlayerHandle } from './YouTubePlayer'
import { TikTokPlayer, type TikTokPlayerHandle } from './TikTokPlayer'
import { SynchroMeter } from './SynchroMeter'
import { SkeletonOverlay } from './SkeletonOverlay'

const SPEEDS: PlaybackSpeed[] = [0.5, 0.7, 1.0]

interface CompareScreenProps {
  activeChild: ChildProfile
  reference: ReferenceVideo
  recording: PracticeRecording
  onBack: () => void
  onRetryRecord: () => void
  onUpdateRecording: (updated: PracticeRecording) => Promise<void>
  onUpdateReference: (updated: ReferenceVideo) => Promise<void>
}

export function CompareScreen({
  activeChild,
  reference,
  recording,
  onBack,
  onRetryRecord,
  onUpdateRecording,
  onUpdateReference,
}: CompareScreenProps) {
  const sourceType = getSourceType(reference.sourceType)
  const refVideoEl = useRef<HTMLVideoElement | null>(null)
  const ytRef = useRef<YouTubePlayerHandle | null>(null)
  const ttRef = useRef<TikTokPlayerHandle | null>(null)
  const myVideoEl = useRef<HTMLVideoElement | null>(null)

  const [refUrl, setRefUrl] = useState<string | null>(null)
  const [myUrl, setMyUrl] = useState<string | null>(null)
  const [refBlob, setRefBlob] = useState<Blob | null>(null)
  const [myBlob, setMyBlob] = useState<Blob | null>(null)

  // Step 2: 内蔵AI解析状態
  const [scoreSummary, setScoreSummary] = useState<ScoreSummary | undefined>(
    recording.scoreSummary
  )
  const [analyzing, setAnalyzing] = useState(false)
  const [analysisProgress, setAnalysisProgress] = useState<AnalysisProgress>({
    phase: '準備中...',
    percent: 0,
  })
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const autoTriggeredRef = useRef(false)

  const [layout, setLayout] = useState<CompareLayoutMode>('side-by-side')
  const [overlayOpacity, setOverlayOpacity] = useState(0.55)
  const [speed, setSpeed] = useState<PlaybackSpeed>(1.0)
  const [mirrorRef, setMirrorRef] = useState(false)
  const [mirrorMy, setMirrorMy] = useState(recording.mirrored)
  const [mutedRef, setMutedRef] = useState(false)
  const [showSkeleton, setShowSkeleton] = useState(true)
  const [countOriginBeat, setCountOriginBeat] = useState<number>(
    reference.countOriginBeat ?? recording.scoreSummary?.countOriginBeat ?? 0
  )

  // 自分の動画の実アスペクト比（ピンチ縮小時に左右の映像が黒切れせず見えるようにするため）
  const [myAspectRatio, setMyAspectRatio] = useState<number>(9 / 16)

  // 自分の動画のピンチズーム＆位置微調整（0.5x 〜 3.0x）
  const [myZoom, setMyZoom] = useState(1.0)
  const [myPan, setMyPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const pinchStartDistRef = useRef<number | null>(null)
  const pinchStartZoomRef = useRef<number>(1.0)
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(
    null
  )
  const lastTapRef = useRef<number>(0)

  const resetMyZoom = () => {
    setMyZoom(1.0)
    setMyPan({ x: 0, y: 0 })
  }

  const handleMyTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX
      const dy = e.touches[0].clientY - e.touches[1].clientY
      pinchStartDistRef.current = Math.hypot(dx, dy)
      pinchStartZoomRef.current = myZoom
      dragStartRef.current = null
    } else if (e.touches.length === 1) {
      const now = Date.now()
      if (now - lastTapRef.current < 280) {
        resetMyZoom()
        lastTapRef.current = 0
        return
      }
      lastTapRef.current = now
      if (myZoom !== 1.0 || myPan.x !== 0 || myPan.y !== 0) {
        dragStartRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          panX: myPan.x,
          panY: myPan.y,
        }
      }
    }
  }

  const handleMyTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX
      const dy = e.touches[0].clientY - e.touches[1].clientY
      const dist = Math.hypot(dx, dy)
      const ratio = dist / Math.max(10, pinchStartDistRef.current)
      const nextZoom = Math.max(0.5, Math.min(3.0, pinchStartZoomRef.current * ratio))
      setMyZoom(Number(nextZoom.toFixed(2)))
    } else if (e.touches.length === 1 && dragStartRef.current) {
      const dx = e.touches[0].clientX - dragStartRef.current.x
      const dy = e.touches[0].clientY - dragStartRef.current.y
      const maxPan = 180 * Math.max(1, myZoom)
      setMyPan({
        x: Math.max(-maxPan, Math.min(maxPan, dragStartRef.current.panX + dx)),
        y: Math.max(-maxPan, Math.min(maxPan, dragStartRef.current.panY + dy)),
      })
    }
  }

  const handleMyTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchStartDistRef.current = null
    }
    if (e.touches.length === 0) {
      dragStartRef.current = null
    }
  }

  const handleMyWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault()
    const delta = -e.deltaY * 0.0015
    setMyZoom((prev) => Number(Math.max(0.5, Math.min(3.0, prev + delta)).toFixed(2)))
  }

  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(
    reference.duration || recording.duration || 0
  )

  const [loopA, setLoopA] = useState<number | null>(null)
  const [loopB, setLoopB] = useState<number | null>(null)

  const recordedRate = recording.playbackRate || 1.0
  const effectiveSpeed = sourceType === 'youtube' && speed === 0.7 ? 0.75 : speed

  // Step 2: 内蔵AI解析の実行
  const runAnalysis = useCallback(async () => {
    if (sourceType !== 'local' || !refBlob || !myBlob || analyzing) return
    setAnalyzing(true)
    setAnalysisError(null)
    setAnalysisProgress({ phase: '内蔵AIモデルを準備中...', percent: 5 })
    try {
      const result = await analyzeDanceSync({
        referenceId: reference.id,
        referenceBlob: refBlob,
        referenceDuration: duration || reference.duration || recording.duration || 10,
        recordingBlob: myBlob,
        recordingPlaybackRate: recordedRate,
        onProgress: setAnalysisProgress,
      })
      setScoreSummary(result)
      await onUpdateRecording({
        ...recording,
        scoreSummary: result,
      })
    } catch (err) {
      setAnalysisError(
        err instanceof Error ? err.message : 'AI解析中にエラーが発生しました'
      )
    } finally {
      setAnalyzing(false)
    }
  }, [
    analyzing,
    duration,
    myBlob,
    onUpdateRecording,
    recordedRate,
    recording,
    refBlob,
    reference.duration,
    reference.id,
    sourceType,
  ])

  // 手元動画で未解析の場合、画面オープン時に自動で内蔵AI解析を開始
  useEffect(() => {
    if (
      sourceType === 'local' &&
      refBlob &&
      myBlob &&
      !scoreSummary &&
      !analyzing &&
      !autoTriggeredRef.current
    ) {
      autoTriggeredRef.current = true
      void runAnalysis()
    }
  }, [analyzing, myBlob, refBlob, runAnalysis, scoreSummary, sourceType])

  // 動画Blobをロード
  useEffect(() => {
    let active = true
    let u1: string | null = null
    let u2: string | null = null

    const tasks: Promise<Blob | undefined>[] = [
      sourceType === 'local' ? getMediaBlob(reference.id) : Promise.resolve(undefined),
      getMediaBlob(recording.id),
    ]

    void Promise.all(tasks).then(([b1, b2]) => {
      if (!active) return
      if (b1) {
        u1 = URL.createObjectURL(b1)
        setRefUrl(u1)
        setRefBlob(b1)
      }
      if (b2) {
        u2 = URL.createObjectURL(b2)
        setMyUrl(u2)
        setMyBlob(b2)
      }
    })
    return () => {
      active = false
      if (u1) URL.revokeObjectURL(u1)
      if (u2) URL.revokeObjectURL(u2)
    }
  }, [reference.id, recording.id, sourceType])

  // 再生速度（音程維持）の同期反映
  useEffect(() => {
    const rv = refVideoEl.current
    const mv = myVideoEl.current
    if (sourceType === 'local' && rv) {
      rv.playbackRate = speed
      const anyRv = rv as HTMLVideoElement & {
        preservesPitch?: boolean
        webkitPreservesPitch?: boolean
      }
      if ('preservesPitch' in anyRv) anyRv.preservesPitch = true
      if ('webkitPreservesPitch' in anyRv) anyRv.webkitPreservesPitch = true
    } else if (sourceType === 'youtube') {
      ytRef.current?.setPlaybackRate(speed)
    }
    if (mv) {
      mv.playbackRate = Math.min(4, Math.max(0.25, effectiveSpeed / recordedRate))
    }
  }, [speed, effectiveSpeed, recordedRate, refUrl, myUrl, layout, sourceType])

  const seekBoth = useCallback(
    (refSec: number) => {
      const rv = refVideoEl.current
      const mv = myVideoEl.current
      const clamped = Math.max(0, Math.min(refSec, duration || refSec))

      if (sourceType === 'local' && rv) {
        rv.currentTime = clamped
      } else if (sourceType === 'youtube') {
        ytRef.current?.seekTo(clamped)
      } else if (sourceType === 'tiktok') {
        ttRef.current?.seekTo(clamped)
      }

      if (mv) {
        const mapped = sourceType === 'tiktok' ? clamped : clamped / recordedRate
        const mvMax =
          Number.isFinite(mv.duration) && mv.duration > 0 ? mv.duration : mapped
        mv.currentTime = Math.min(mapped, Math.max(0, mvMax - 0.05))
      }
      setCurrentTime(clamped)
    },
    [duration, recordedRate, sourceType]
  )

  const togglePlay = useCallback(() => {
    const rv = refVideoEl.current
    const mv = myVideoEl.current
    if (!mv) return

    if (isPlaying) {
      if (sourceType === 'local') rv?.pause()
      if (sourceType === 'youtube') ytRef.current?.pause()
      if (sourceType === 'tiktok') ttRef.current?.pause()
      mv.pause()
      setIsPlaying(false)
      return
    }

    if (sourceType === 'local' && rv) {
      if (duration > 0 && rv.currentTime >= duration - 0.15) {
        seekBoth(loopA ?? 0)
      } else {
        const expectedMy = rv.currentTime / recordedRate
        if (Math.abs(mv.currentTime - expectedMy) > 0.12) {
          mv.currentTime = Math.min(expectedMy, mv.duration || expectedMy)
        }
      }
      void rv.play()
      void mv.play().catch(() => {})
      setIsPlaying(true)
    } else if (sourceType === 'youtube') {
      const ytTime = ytRef.current?.getCurrentTime() ?? currentTime
      if (duration > 0 && ytTime >= duration - 0.25) {
        seekBoth(loopA ?? 0)
      } else {
        const expectedMy = ytTime / recordedRate
        if (Math.abs(mv.currentTime - expectedMy) > 0.15) {
          mv.currentTime = Math.min(expectedMy, mv.duration || expectedMy)
        }
      }
      ytRef.current?.play()
      void mv.play().catch(() => {})
      setIsPlaying(true)
    } else {
      // TikTok: お手本と自分の動画を同時再生
      if (duration > 0 && mv.currentTime >= duration - 0.15) {
        seekBoth(loopA ?? 0)
      } else if (mv.currentTime > 0.2) {
        ttRef.current?.seekTo(mv.currentTime)
      }
      ttRef.current?.play()
      void mv.play().catch(() => {})
      setIsPlaying(true)
    }
  }, [currentTime, duration, isPlaying, loopA, recordedRate, seekBoth, sourceType])

  // 再生ループ監視 & 同期ドリフト補正（currentTimeを依存配列から外し、毎フレームの再生成を防止）
  useEffect(() => {
    if (!isPlaying) return
    let rafId = 0
    let lastUiUpdate = 0
    const tick = (now: number) => {
      const rv = refVideoEl.current
      const mv = myVideoEl.current

      let t = 0
      if (sourceType === 'local' && rv) {
        t = rv.currentTime
      } else if (sourceType === 'youtube' && ytRef.current?.isReady()) {
        t = ytRef.current.getCurrentTime()
      } else if (sourceType === 'tiktok' && mv) {
        t = mv.currentTime
      }

      // UI state 更新は最大 20fps に間引いて iOS Safari の描画負荷を最小化
      if (now - lastUiUpdate >= 50) {
        lastUiUpdate = now
        setCurrentTime(t)
      }

      if (loopA !== null && loopB !== null && loopB > loopA && t >= loopB) {
        seekBoth(loopA)
        if (mv && mv.paused) void mv.play().catch(() => {})
      } else if (sourceType !== 'tiktok' && mv && !mv.ended) {
        const expectedMy = t / recordedRate
        if (
          Math.abs(mv.currentTime - expectedMy) > 0.35 &&
          expectedMy < (mv.duration || Infinity)
        ) {
          mv.currentTime = expectedMy
        }
      }

      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [isPlaying, loopA, loopB, recordedRate, seekBoth, sourceType])

  const handleLayoutChange = (next: CompareLayoutMode) => {
    if (next === 'overlay' && sourceType !== 'local') return
    if (isPlaying) {
      if (sourceType === 'local') refVideoEl.current?.pause()
      if (sourceType === 'youtube') ytRef.current?.pause()
      if (sourceType === 'tiktok') ttRef.current?.pause()
      myVideoEl.current?.pause()
      setIsPlaying(false)
    }
    setLayout(next)
  }

  const handleSetLoopA = () => {
    setLoopA(currentTime)
    if (loopB !== null && loopB <= currentTime) {
      setLoopB(null)
    }
  }

  const handleSetLoopB = () => {
    if (loopA === null) {
      setLoopA(0)
      setLoopB(currentTime)
    } else if (currentTime > loopA + 0.3) {
      setLoopB(currentTime)
    }
  }

  const handleClearLoop = () => {
    setLoopA(null)
    setLoopB(null)
  }

  const handleToggleWeakLoop = () => {
    const wr = scoreSummary?.weakRange
    if (!wr) return
    const alreadyActive =
      loopA !== null &&
      loopB !== null &&
      Math.abs(loopA - wr.startTime) < 0.3 &&
      Math.abs(loopB - wr.endTime) < 0.3
    if (alreadyActive) {
      handleClearLoop()
    } else {
      setLoopA(wr.startTime)
      setLoopB(wr.endTime)
      seekBoth(wr.startTime)
    }
  }

  const handleSetCountOrigin = (beatIdx: number) => {
    setCountOriginBeat(beatIdx)
    void onUpdateReference({
      ...reference,
      countOriginBeat: beatIdx,
    })
    if (scoreSummary) {
      const nextSummary: ScoreSummary = {
        ...scoreSummary,
        countOriginBeat: beatIdx,
      }
      setScoreSummary(nextSummary)
      void onUpdateRecording({
        ...recording,
        scoreSummary: nextSummary,
      })
    }
  }

  const hasSkeletonData = Boolean(
    scoreSummary?.timeline.some((pt) => pt.refSkeleton || pt.mySkeleton)
  )

  const handleToggleSkeleton = () => {
    const next = !showSkeleton
    setShowSkeleton(next)
    // 骨格データがない旧解析データの場合は自動で再解析して骨格を付与
    if (next && sourceType === 'local' && scoreSummary && !hasSkeletonData && !analyzing) {
      void runAnalysis()
    }
  }

  const renderRefPane = () => {
    if (sourceType === 'youtube' && reference.externalVideoId) {
      return (
        <YouTubePlayer
          ref={ytRef}
          videoId={reference.externalVideoId}
          playbackRate={speed}
          onReady={(d) => {
            if (d > 0) setDuration(d)
          }}
          onStateChange={(state) => {
            if (state === 'ended') {
              if (loopA !== null && loopB !== null) {
                seekBoth(loopA)
                ytRef.current?.play()
                void myVideoEl.current?.play().catch(() => {})
              } else {
                myVideoEl.current?.pause()
                setIsPlaying(false)
              }
            }
          }}
        />
      )
    }

    if (sourceType === 'tiktok' && reference.externalVideoId) {
      return (
        <TikTokPlayer
          ref={ttRef}
          videoId={reference.externalVideoId}
          muted={mutedRef}
          onAutoMuted={() => setMutedRef(true)}
          onTimeUpdate={(_, d) => {
            if (d > 0 && duration === 0) setDuration(d)
          }}
          onStateChange={(state) => {
            const mv = myVideoEl.current
            if (state === 'playing') {
              // TikTok側を直接タップして再生したときも、自分の動画を自動で同時スタート
              if (mv && mv.paused) {
                const ttSec = ttRef.current?.getCurrentTime() ?? 0
                if (Math.abs(mv.currentTime - ttSec) > 0.35 && ttSec < (mv.duration || Infinity)) {
                  mv.currentTime = ttSec
                }
                void mv.play().catch(() => {})
              }
              setIsPlaying(true)
            } else if (state === 'paused') {
              if (mv && !mv.paused) {
                mv.pause()
              }
              setIsPlaying(false)
            } else if (state === 'ended') {
              if (loopA !== null && loopB !== null) {
                seekBoth(loopA)
                ttRef.current?.play()
                void mv?.play().catch(() => {})
              } else {
                mv?.pause()
                setIsPlaying(false)
              }
            }
          }}
        />
      )
    }

    return (
      <video
        ref={refVideoEl}
        src={refUrl ?? undefined}
        playsInline
        className={mirrorRef ? 'mirrored' : undefined}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d) && d > 0) setDuration(d)
        }}
        onEnded={() => {
          if (loopA !== null && loopB !== null) {
            seekBoth(loopA)
            void refVideoEl.current?.play()
            void myVideoEl.current?.play().catch(() => {})
          } else {
            myVideoEl.current?.pause()
            setIsPlaying(false)
          }
        }}
      />
    )
  }

  const renderMyVideo = (extraStyle?: React.CSSProperties) => (
    <video
      ref={myVideoEl}
      src={myUrl ?? undefined}
      playsInline
      muted
      className={mirrorMy ? 'mirrored' : undefined}
      style={{
        width: '100%',
        height: '100%',
        objectFit: 'fill',
        ...extraStyle,
      }}
      onLoadedMetadata={(e) => {
        const v = e.currentTarget
        if (v.videoWidth > 0 && v.videoHeight > 0) {
          setMyAspectRatio(v.videoWidth / v.videoHeight)
        }
        if (sourceType === 'tiktok') {
          const d = v.duration
          if (Number.isFinite(d) && d > 0) setDuration(d)
        }
      }}
      onEnded={() => {
        if (sourceType === 'tiktok') {
          if (loopA !== null && loopB !== null) {
            seekBoth(loopA)
            ttRef.current?.play()
            void myVideoEl.current?.play().catch(() => {})
          } else {
            ttRef.current?.pause()
            setIsPlaying(false)
          }
        }
      }}
    />
  )

  return (
    <>
      <header className="app-header dark">
        <button className="btn btn-ghost" onClick={onBack}>
          <ArrowLeft size={20} />
          <span>もどる</span>
        </button>
        <div
          style={{
            fontWeight: 800,
            fontSize: 14,
            maxWidth: 165,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          並べてチェック
        </div>
        <button
          className="btn btn-dark"
          style={{ padding: '6px 10px', fontSize: 12 }}
          onClick={onRetryRecord}
        >
          <Video size={14} />
          撮り直す
        </button>
      </header>

      {/* ビデオ比較ステージ */}
      <div className="stage-container">
        {layout === 'overlay' && sourceType === 'local' ? (
          <div className="video-overlay-box">
            <div className="video-pane" style={{ position: 'absolute', inset: 0 }}>
              <span className="pane-tag">重ね表示（お手本＋{activeChild.name}）</span>
              {renderRefPane()}
            </div>
            <div
              className="video-pane"
              style={{
                position: 'absolute',
                inset: 0,
                background: 'transparent',
                touchAction: 'none',
              }}
              onTouchStart={handleMyTouchStart}
              onTouchMove={handleMyTouchMove}
              onTouchEnd={handleMyTouchEnd}
              onWheel={handleMyWheel}
            >
              <div
                style={{
                  position: 'relative',
                  height: '100%',
                  aspectRatio: `${myAspectRatio}`,
                  flexShrink: 0,
                  transform: `translate(${myPan.x}px, ${myPan.y}px) scale(${myZoom})`,
                  transformOrigin: 'center center',
                  willChange: 'transform',
                }}
              >
                {renderMyVideo({ opacity: overlayOpacity })}
                {showSkeleton && scoreSummary && hasSkeletonData && (
                  <SkeletonOverlay
                    timeline={scoreSummary.timeline}
                    role="my"
                    currentTime={currentTime}
                    mirrored={mirrorMy}
                    videoEl={myVideoEl.current}
                  />
                )}
              </div>
              {(myZoom !== 1.0 || myPan.x !== 0 || myPan.y !== 0) && (
                <button
                  className="btn btn-dark"
                  style={{
                    position: 'absolute',
                    top: 8,
                    right: 8,
                    zIndex: 10,
                    padding: '3px 8px',
                    fontSize: 10,
                    borderRadius: 999,
                  }}
                  onTouchStart={(e) => e.stopPropagation()}
                  onClick={resetMyZoom}
                >
                  {myZoom.toFixed(1)}x ↺
                </button>
              )}
              <div
                style={{
                  position: 'absolute',
                  left: '50%',
                  bottom: 8,
                  transform: 'translateX(-50%)',
                  zIndex: 10,
                  display: 'flex',
                  gap: 8,
                }}
                onTouchStart={(e) => e.stopPropagation()}
              >
                <button
                  className={`pane-flip-btn ${mirrorRef ? 'active' : ''}`}
                  style={{ position: 'static', transform: 'none' }}
                  onClick={() => setMirrorRef((v) => !v)}
                  aria-label="お手本を左右反転"
                >
                  <FlipHorizontal2 size={15} />
                </button>
                <button
                  className={`pane-flip-btn ${mirrorMy ? 'active' : ''}`}
                  style={{ position: 'static', transform: 'none' }}
                  onClick={() => setMirrorMy((v) => !v)}
                  aria-label="自分を左右反転"
                >
                  <FlipHorizontal2 size={15} />
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div
            className={
              layout === 'side-by-side' ? 'video-split-side' : 'video-split-stacked'
            }
          >
            <div className="video-pane">
              <span className="pane-tag">
                お手本
                {sourceType === 'youtube'
                  ? '（YouTube）'
                  : sourceType === 'tiktok'
                    ? '（TikTok）'
                    : ''}
              </span>
              {renderRefPane()}
              {sourceType === 'local' && showSkeleton && scoreSummary && hasSkeletonData && (
                <SkeletonOverlay
                  timeline={scoreSummary.timeline}
                  role="ref"
                  currentTime={currentTime}
                  mirrored={mirrorRef}
                  videoEl={refVideoEl.current}
                />
              )}
              {sourceType === 'local' && (
                <button
                  className={`pane-flip-btn ${mirrorRef ? 'active' : ''}`}
                  onClick={() => setMirrorRef((v) => !v)}
                  aria-label="お手本を左右反転"
                >
                  <FlipHorizontal2 size={15} />
                </button>
              )}
            </div>
            <div
              className="video-pane"
              style={{ touchAction: 'none' }}
              onTouchStart={handleMyTouchStart}
              onTouchMove={handleMyTouchMove}
              onTouchEnd={handleMyTouchEnd}
              onWheel={handleMyWheel}
            >
              <span className="pane-tag" style={{ background: 'rgba(236,109,156,0.9)' }}>
                {activeChild.name}
              </span>
              {(myZoom !== 1.0 || myPan.x !== 0 || myPan.y !== 0) && (
                <button
                  className="btn btn-dark"
                  style={{
                    position: 'absolute',
                    top: 8,
                    right: 8,
                    zIndex: 10,
                    padding: '3px 8px',
                    fontSize: 10,
                    borderRadius: 999,
                  }}
                  onTouchStart={(e) => e.stopPropagation()}
                  onClick={resetMyZoom}
                >
                  {myZoom.toFixed(1)}x ↺
                </button>
              )}
              <div
                style={{
                  position: 'relative',
                  height: '100%',
                  aspectRatio: `${myAspectRatio}`,
                  flexShrink: 0,
                  transform: `translate(${myPan.x}px, ${myPan.y}px) scale(${myZoom})`,
                  transformOrigin: 'center center',
                  willChange: 'transform',
                }}
              >
                {renderMyVideo()}
                {sourceType === 'local' && showSkeleton && scoreSummary && hasSkeletonData && (
                  <SkeletonOverlay
                    timeline={scoreSummary.timeline}
                    role="my"
                    currentTime={currentTime}
                    mirrored={mirrorMy}
                    videoEl={myVideoEl.current}
                  />
                )}
              </div>
              <button
                className={`pane-flip-btn ${mirrorMy ? 'active' : ''}`}
                onTouchStart={(e) => e.stopPropagation()}
                onClick={() => setMirrorMy((v) => !v)}
                aria-label="自分を左右反転"
              >
                <FlipHorizontal2 size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 操作ドック */}
      <div className="control-dock">
        {/* Step 2：内蔵AI シンクロメーター＆スコア */}
        {sourceType === 'local' ? (
          analyzing ? (
            <div className="synchro-box">
              <div className="synchro-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: '#FBCFE8' }}>
                  <Sparkles size={14} color="#F472B6" />
                  <span>{analysisProgress.phase}</span>
                </div>
                <span style={{ fontSize: 12, fontWeight: 800, color: '#F472B6' }}>
                  {analysisProgress.percent}%
                </span>
              </div>
              <div className="ai-progress-bar">
                <div
                  className="ai-progress-fill"
                  style={{ width: `${analysisProgress.percent}%` }}
                />
              </div>
            </div>
          ) : scoreSummary ? (
            <SynchroMeter
              summary={scoreSummary}
              countOriginBeat={countOriginBeat}
              currentTime={currentTime}
              duration={duration}
              isPlaying={isPlaying}
              loopA={loopA}
              loopB={loopB}
              onSeek={seekBoth}
              onSetCountOrigin={handleSetCountOrigin}
              onToggleWeakLoop={handleToggleWeakLoop}
              onReanalyze={() => void runAnalysis()}
            />
          ) : (
            <div className="synchro-box">
              <div className="synchro-header">
                <span style={{ fontSize: 11, color: analysisError ? '#FCA5A5' : '#CBD5E1' }}>
                  {analysisError || '内蔵AIでビート別シンクロメーターを作成できます'}
                </span>
                <button
                  className="btn btn-primary"
                  style={{ padding: '6px 10px', fontSize: 11 }}
                  onClick={() => void runAnalysis()}
                >
                  <Sparkles size={13} />
                  AI採点する
                </button>
              </div>
            </div>
          )
        ) : (
          <div className="ai-placeholder-banner">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Activity size={15} color="#818CF8" />
              <span>
                {sourceType === 'tiktok'
                  ? 'TikTok画面の ▶ を押すと自分の動画も自動で同時再生されます'
                  : '公式埋め込み再生中（シンクロメーターは手元のMP4動画に対応）'}
              </span>
            </div>
            <span
              style={{
                background: 'rgba(129, 140, 248, 0.25)',
                padding: '2px 7px',
                borderRadius: 999,
                fontWeight: 700,
                fontSize: 10,
                whiteSpace: 'nowrap',
              }}
            >
              {sourceType.toUpperCase()}
            </span>
          </div>
        )}

        {/* シークバー（シンクロメーター非表示時のみ表示、時間表示は常時表示） */}
        <div>
          {!(sourceType === 'local' && scoreSummary) && (
            <input
              className="seek-slider"
              type="range"
              min={0}
              max={duration || 1}
              step={0.05}
              value={Math.min(currentTime, duration || 1)}
              onChange={(e) => seekBoth(Number(e.target.value))}
            />
          )}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 11,
              color: '#94A3B8',
              marginTop: 2,
            }}
          >
            <span>{formatTimePrecise(currentTime)}</span>
            {loopA !== null && (
              <span style={{ color: '#F472B6', fontWeight: 700 }}>
                ループ: {formatTimePrecise(loopA)} 〜{' '}
                {loopB !== null ? formatTimePrecise(loopB) : '未設定'}
              </span>
            )}
            <span>{formatTimePrecise(duration)}</span>
          </div>
        </div>

        {/* 重ね表示時の透過スライダー */}
        {layout === 'overlay' && sourceType === 'local' && (
          <div className="control-row" style={{ fontSize: 11, color: '#CBD5E1' }}>
            <span>お手本</span>
            <input
              type="range"
              min={0.1}
              max={0.9}
              step={0.05}
              value={overlayOpacity}
              onChange={(e) => setOverlayOpacity(Number(e.target.value))}
              style={{ flex: 1, accentColor: '#EC6D9C' }}
            />
            <span>じぶん ({Math.round(overlayOpacity * 100)}%)</span>
          </div>
        )}

        {/* 再生・先頭戻し・レイアウト切替 */}
        <div className="control-row">
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn btn-dark"
              style={{ padding: '10px 12px' }}
              onClick={() => seekBoth(loopA ?? 0)}
              title="はじめに戻る"
            >
              <RotateCcw size={16} />
            </button>
            <button
              className="btn btn-primary"
              style={{ minWidth: 96 }}
              onClick={togglePlay}
            >
              {isPlaying ? <Pause size={17} /> : <Play size={17} />}
              {isPlaying ? '一時停止' : '同時再生'}
            </button>
            {sourceType === 'tiktok' && (
              <button
                className={`btn btn-dark ${mutedRef ? '' : 'active'}`}
                style={{ padding: '10px 10px' }}
                onClick={() => setMutedRef((m) => !m)}
                title={mutedRef ? '音声をONにする' : 'ミュートにする'}
              >
                {mutedRef ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
            )}
          </div>

          <div className="pill-group" role="group" aria-label="比較レイアウト">
            <button
              className={`pill-btn ${layout === 'side-by-side' ? 'active' : ''}`}
              onClick={() => handleLayoutChange('side-by-side')}
              title="左右並び"
            >
              <Columns2 size={15} />
            </button>
            <button
              className={`pill-btn ${layout === 'stacked' ? 'active' : ''}`}
              onClick={() => handleLayoutChange('stacked')}
              title="上下並び"
            >
              <Rows2 size={15} />
            </button>
            {sourceType === 'local' && (
              <button
                className={`pill-btn ${layout === 'overlay' ? 'active' : ''}`}
                onClick={() => handleLayoutChange('overlay')}
                title="重ね表示"
              >
                <Layers size={15} />
              </button>
            )}
          </div>
        </div>

        {/* 速度・A-Bループ・左右反転 */}
        <div className="control-row" style={{ flexWrap: 'wrap' }}>
          <div className="pill-group" role="group" aria-label="再生速度">
            {SPEEDS.map((s) => (
              <button
                key={s}
                className={`pill-btn ${speed === s ? 'active' : ''}`}
                onClick={() => setSpeed(s)}
              >
                {s === 1.0
                  ? '1.0x'
                  : sourceType === 'youtube' && s === 0.7
                    ? '0.75x'
                    : `${s}x`}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className={`btn btn-dark ${loopA !== null ? 'active' : ''}`}
              style={{ padding: '6px 9px', fontSize: 11 }}
              onClick={handleSetLoopA}
            >
              A点
            </button>
            <button
              className={`btn btn-dark ${loopB !== null ? 'active' : ''}`}
              style={{ padding: '6px 9px', fontSize: 11 }}
              onClick={handleSetLoopB}
            >
              B点
            </button>
            {(loopA !== null || loopB !== null) && (
              <button
                className="btn btn-dark"
                style={{ padding: '6px 8px', fontSize: 11 }}
                onClick={handleClearLoop}
                title="ループ解除"
              >
                <Repeat size={13} />
                解除
              </button>
            )}
          </div>

          {sourceType === 'local' && (
            <button
              className={`btn btn-dark ${showSkeleton ? 'active' : ''}`}
              style={{ padding: '6px 10px', fontSize: 11 }}
              onClick={handleToggleSkeleton}
              title="骨格オーバーレイ ON/OFF"
            >
              <PersonStanding size={13} />
              骨格
            </button>
          )}
        </div>
      </div>
    </>
  )
}
