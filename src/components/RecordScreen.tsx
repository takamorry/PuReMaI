import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Camera,
  FlipHorizontal2,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type { ChildProfile, PlaybackSpeed, PracticeRecording, ReferenceVideo } from '../types'
import { generateId, getMediaBlob } from '../storage/db'
import {
  extractVideoMetadata,
  formatDuration,
  pickSupportedRecorderMimeType,
  playCountdownBeep,
} from '../utils/video'
import { getSourceType } from '../utils/externalVideo'
import { YouTubePlayer, type YouTubePlayerHandle } from './YouTubePlayer'
import { TikTokPlayer, type TikTokPlayerHandle } from './TikTokPlayer'

const SPEEDS: PlaybackSpeed[] = [0.5, 0.7, 1.0]

interface RecordScreenProps {
  activeChild: ChildProfile
  reference: ReferenceVideo
  onBack: () => void
  onSavedRecording: (recording: PracticeRecording, blob: Blob) => Promise<void>
}

export function RecordScreen({
  activeChild,
  reference,
  onBack,
  onSavedRecording,
}: RecordScreenProps) {
  const sourceType = getSourceType(reference.sourceType)
  const refVideoEl = useRef<HTMLVideoElement | null>(null)
  const ytRef = useRef<YouTubePlayerHandle | null>(null)
  const ttRef = useRef<TikTokPlayerHandle | null>(null)
  const camVideoEl = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const cropRafRef = useRef<number | null>(null)
  const cropStreamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const recordStartTimeRef = useRef<number>(0)
  const countdownTimerRef = useRef<number | null>(null)

  const [refUrl, setRefUrl] = useState<string | null>(null)
  const [ytReady, setYtReady] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [cameraReady, setCameraReady] = useState(false)

  const [speed, setSpeed] = useState<PlaybackSpeed>(1.0)
  const [mirrorRef, setMirrorRef] = useState(false)
  const [mirrorCam, setMirrorCam] = useState(true)
  const [mutedRef, setMutedRef] = useState(false)
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false)

  const [countdown, setCountdown] = useState<number | null>(null)
  const [isRecording, setIsRecording] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [saving, setSaving] = useState(false)

  const isReferenceReady =
    sourceType === 'local'
      ? Boolean(refUrl)
      : sourceType === 'youtube'
        ? ytReady
        : Boolean(reference.externalVideoId)

  // ローカル動画Blobをロード
  useEffect(() => {
    if (sourceType !== 'local') return
    let active = true
    let objectUrl: string | null = null
    void getMediaBlob(reference.id).then((blob) => {
      if (!active || !blob) return
      objectUrl = URL.createObjectURL(blob)
      setRefUrl(objectUrl)
    })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [reference.id, sourceType])

  // カメラ起動
  const startCamera = useCallback(async () => {
    setCameraError(null)
    setCameraReady(false)
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          aspectRatio: { ideal: 9 / 16 },
          width: { ideal: 720 },
          height: { ideal: 1280 },
        },
        audio: false,
      })
      streamRef.current = stream
      if (camVideoEl.current) {
        camVideoEl.current.srcObject = stream
        await camVideoEl.current.play().catch(() => {})
      }
      setCameraReady(true)
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'カメラへのアクセスが許可されていません'
      setCameraError(msg)
    }
  }, [])

  const stopCropLoop = useCallback(() => {
    if (cropRafRef.current !== null) {
      cancelAnimationFrame(cropRafRef.current)
      cropRafRef.current = null
    }
    if (cropStreamRef.current) {
      cropStreamRef.current.getTracks().forEach((t) => t.stop())
      cropStreamRef.current = null
    }
  }, [])

  useEffect(() => {
    void startCamera()
    return () => {
      if (countdownTimerRef.current !== null) {
        window.clearTimeout(countdownTimerRef.current)
      }
      stopCropLoop()
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop()
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
      }
    }
  }, [startCamera, stopCropLoop])

  // ローカル動画の再生速度（音程維持）反映
  useEffect(() => {
    if (sourceType !== 'local') return
    const v = refVideoEl.current
    if (!v) return
    v.playbackRate = speed
    const anyV = v as HTMLVideoElement & {
      preservesPitch?: boolean
      webkitPreservesPitch?: boolean
    }
    if ('preservesPitch' in anyV) anyV.preservesPitch = true
    if ('webkitPreservesPitch' in anyV) anyV.webkitPreservesPitch = true
  }, [speed, refUrl, sourceType])

  // 録画中の経過時間タイマー
  useEffect(() => {
    if (!isRecording) return
    const id = window.setInterval(() => {
      setElapsedSec((Date.now() - recordStartTimeRef.current) / 1000)
    }, 200)
    return () => window.clearInterval(id)
  }, [isRecording])

  const stopRecording = useCallback(() => {
    if (sourceType === 'local' && refVideoEl.current) {
      refVideoEl.current.pause()
      setIsPreviewPlaying(false)
    } else if (sourceType === 'youtube') {
      ytRef.current?.pause()
      setIsPreviewPlaying(false)
    } else if (sourceType === 'tiktok') {
      ttRef.current?.pause()
      setIsPreviewPlaying(false)
    }
    const rec = recorderRef.current
    if (rec && rec.state !== 'inactive') {
      rec.stop()
    }
  }, [sourceType])

  const beginActualRecording = useCallback(() => {
    const rawStream = streamRef.current
    const camEl = camVideoEl.current
    if (!rawStream) return

    stopCropLoop()

    // カメラ映像が横長の場合は 9:16 縦長に中央クロップして録画する
    let targetStream: MediaStream = rawStream
    const vw = camEl?.videoWidth ?? 0
    const vh = camEl?.videoHeight ?? 0
    if (camEl && vw > 0 && vh > 0 && vw >= vh && typeof HTMLCanvasElement.prototype.captureStream === 'function') {
      const outW = 540
      const outH = 960
      const canvas = cropCanvasRef.current ?? document.createElement('canvas')
      canvas.width = outW
      canvas.height = outH
      cropCanvasRef.current = canvas
      const ctx = canvas.getContext('2d')

      if (ctx) {
        const targetRatio = outW / outH // 9/16
        const drawFrame = () => {
          const curW = camEl.videoWidth
          const curH = camEl.videoHeight
          if (curW > 0 && curH > 0) {
            const srcRatio = curW / curH
            let sx = 0
            let sy = 0
            let sw = curW
            let sh = curH
            if (srcRatio > targetRatio) {
              sw = curH * targetRatio
              sx = (curW - sw) / 2
            } else {
              sh = curW / targetRatio
              sy = (curH - sh) / 2
            }
            ctx.drawImage(camEl, sx, sy, sw, sh, 0, 0, outW, outH)
          }
          cropRafRef.current = requestAnimationFrame(drawFrame)
        }
        drawFrame()
        const captured = canvas.captureStream(30)
        cropStreamRef.current = captured
        targetStream = captured
      }
    }

    chunksRef.current = []
    const mimeType = pickSupportedRecorderMimeType()
    const recorder = mimeType
      ? new MediaRecorder(targetStream, { mimeType })
      : new MediaRecorder(targetStream)

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunksRef.current.push(ev.data)
      }
    }

    const effectiveRate =
      sourceType === 'youtube' && speed === 0.7 ? 0.75 : speed

    recorder.onstop = () => {
      stopCropLoop()
      setIsRecording(false)
      const measuredDuration = Math.max(
        0.5,
        (Date.now() - recordStartTimeRef.current) / 1000
      )
      const blob = new Blob(chunksRef.current, {
        type: recorder.mimeType || mimeType || 'video/webm',
      })
      if (blob.size === 0) return

      setSaving(true)
      void (async () => {
        try {
          const meta = await extractVideoMetadata(blob)
          const recording: PracticeRecording = {
            id: generateId('rec'),
            childId: activeChild.id,
            referenceVideoId: reference.id,
            duration: meta.duration > 0 ? meta.duration : measuredDuration,
            playbackRate: sourceType === 'tiktok' ? 1.0 : effectiveRate,
            mirrored: mirrorCam,
            mimeType: blob.type || 'video/webm',
            thumbnailDataUrl: meta.thumbnailDataUrl,
            createdAt: Date.now(),
          }
          await onSavedRecording(recording, blob)
        } finally {
          setSaving(false)
        }
      })()
    }

    recorderRef.current = recorder
    recordStartTimeRef.current = Date.now()
    setElapsedSec(0)
    setIsRecording(true)

    // ユーザージェスチャ直下で最優先にお手本再生を開始する
    if (sourceType === 'local' && refVideoEl.current) {
      const v = refVideoEl.current
      v.playbackRate = speed
      if (v.currentTime > 0.1) {
        v.currentTime = 0
      }
      const playPromise = v.play()
      setIsPreviewPlaying(true)
      if (playPromise) {
        playPromise.catch(() => {
          // 音声付き再生がブロックされた場合はミュートでフォールバック再生
          v.muted = true
          setMutedRef(true)
          void v.play().catch(() => {})
        })
      }
    } else if (sourceType === 'youtube' && ytRef.current) {
      ytRef.current.setPlaybackRate(speed)
      const cur = ytRef.current.getCurrentTime()
      if (cur > 0.5) {
        ytRef.current.seekTo(0)
      }
      ytRef.current.play()
      setIsPreviewPlaying(true)
    } else if (sourceType === 'tiktok' && ttRef.current) {
      const cur = ttRef.current.getCurrentTime()
      if (cur > 0.5) {
        ttRef.current.seekTo(0)
      }
      ttRef.current.play()
      setIsPreviewPlaying(true)
    }

    recorder.start(250)
    playCountdownBeep(true)
  }, [activeChild.id, mirrorCam, onSavedRecording, reference.id, sourceType, speed, stopCropLoop])

  // 録画ボタン押下：3秒カウントダウン後に録画＆再生を同時スタート（停止・キャンセルも同ボタン）
  const handleShutterClick = () => {
    if (saving) return
    if (isRecording) {
      stopRecording()
      return
    }
    if (countdown !== null) {
      if (countdownTimerRef.current !== null) {
        window.clearTimeout(countdownTimerRef.current)
        countdownTimerRef.current = null
      }
      setCountdown(null)
      return
    }
    if (!cameraReady || !isReferenceReady) return

    // iOS Safari で3秒後の自動再生がブロックされないよう、タップ直下で再生権限を事前アンロック
    if (sourceType === 'local' && refVideoEl.current) {
      const v = refVideoEl.current
      v.pause()
      v.currentTime = 0
      const unlock = v.play()
      if (unlock) {
        unlock
          .then(() => {
            v.pause()
            v.currentTime = 0
          })
          .catch(() => {})
      }
      setIsPreviewPlaying(false)
    } else if (sourceType === 'youtube') {
      ytRef.current?.pause()
      ytRef.current?.seekTo(0)
      setIsPreviewPlaying(false)
    } else if (sourceType === 'tiktok') {
      ttRef.current?.pause()
      setIsPreviewPlaying(false)
    }

    const tick = (n: number) => {
      setCountdown(n)
      playCountdownBeep(false)
      countdownTimerRef.current = window.setTimeout(() => {
        if (n > 1) {
          tick(n - 1)
        } else {
          countdownTimerRef.current = null
          setCountdown(null)
          beginActualRecording()
        }
      }, 1000)
    }
    tick(3)
  }

  const togglePreviewPlay = () => {
    if (isRecording || countdown !== null) return
    if (sourceType === 'local' && refVideoEl.current) {
      if (refVideoEl.current.paused) {
        void refVideoEl.current.play()
        setIsPreviewPlaying(true)
      } else {
        refVideoEl.current.pause()
        setIsPreviewPlaying(false)
      }
    } else if (sourceType === 'youtube') {
      if (isPreviewPlaying) {
        ytRef.current?.pause()
        setIsPreviewPlaying(false)
      } else {
        ytRef.current?.play()
        setIsPreviewPlaying(true)
      }
    } else if (sourceType === 'tiktok') {
      if (isPreviewPlaying) {
        ttRef.current?.pause()
        setIsPreviewPlaying(false)
      } else {
        ttRef.current?.play()
        setIsPreviewPlaying(true)
      }
    }
  }

  return (
    <>
      <header className="app-header dark">
        <button
          className="btn btn-ghost"
          onClick={onBack}
          disabled={isRecording || saving}
        >
          <ArrowLeft size={20} />
          <span>もどる</span>
        </button>
        <div
          style={{
            fontWeight: 800,
            fontSize: 14,
            maxWidth: 190,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {reference.title}
        </div>
        <button
          className="btn btn-ghost"
          onClick={() => setMutedRef((m) => !m)}
          title="お手本の音声ON/OFF"
        >
          {mutedRef ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </button>
      </header>

      <div className="stage-container">
        <div className="record-stage-full">
          {/* メイン画面いっぱい：お手本動画 */}
          <div className="video-pane" style={{ width: '100%', height: '100%' }}>
            <span className="pane-tag">
              お手本
              {sourceType === 'youtube'
                ? '（YouTube）'
                : sourceType === 'tiktok'
                  ? '（TikTok）'
                  : mirrorRef
                    ? '（反転）'
                    : ''}
            </span>

            {sourceType === 'local' &&
              (refUrl ? (
                <video
                  ref={refVideoEl}
                  src={refUrl}
                  playsInline
                  muted={mutedRef}
                  className={mirrorRef ? 'mirrored' : undefined}
                  onEnded={() => {
                    setIsPreviewPlaying(false)
                    if (isRecording) stopRecording()
                  }}
                />
              ) : (
                <div style={{ color: '#94A3B8', fontSize: 13 }}>
                  お手本をよみこみ中...
                </div>
              ))}

            {sourceType === 'youtube' && reference.externalVideoId && (
              <YouTubePlayer
                ref={ytRef}
                videoId={reference.externalVideoId}
                muted={mutedRef}
                playbackRate={speed}
                onReady={() => setYtReady(true)}
                onStateChange={(state) => {
                  if (state === 'playing') setIsPreviewPlaying(true)
                  if (state === 'paused') setIsPreviewPlaying(false)
                  if (state === 'ended') {
                    setIsPreviewPlaying(false)
                    if (isRecording) stopRecording()
                  }
                }}
              />
            )}

            {sourceType === 'tiktok' && reference.externalVideoId && (
              <TikTokPlayer
                ref={ttRef}
                videoId={reference.externalVideoId}
                muted={mutedRef}
                onAutoMuted={() => setMutedRef(true)}
                onStateChange={(state) => {
                  if (state === 'playing') setIsPreviewPlaying(true)
                  if (state === 'paused') setIsPreviewPlaying(false)
                  if (state === 'ended') {
                    setIsPreviewPlaying(false)
                    if (isRecording) stopRecording()
                  }
                }}
              />
            )}
          </div>

          {/* 右下PiP（約1/6サイズ）：自分のカメラ */}
          <div className={`record-pip-box ${isRecording ? 'recording' : ''}`}>
            <span
              className={`pane-tag ${isRecording ? 'rec' : ''}`}
              style={{ top: 5, left: 5, fontSize: 10, padding: '2px 6px' }}
            >
              {isRecording ? `● ${formatDuration(elapsedSec)}` : activeChild.name}
            </span>
            {cameraError ? (
              <div
                style={{
                  padding: 8,
                  textAlign: 'center',
                  color: '#FCA5A5',
                  fontSize: 10,
                }}
              >
                <Camera size={18} style={{ marginBottom: 4 }} />
                <div style={{ marginBottom: 6 }}>カメラ不可</div>
                <button
                  className="btn btn-dark"
                  style={{ padding: '4px 6px', fontSize: 10 }}
                  onClick={() => void startCamera()}
                >
                  <RefreshCw size={11} /> 再試行
                </button>
              </div>
            ) : (
              <video
                ref={camVideoEl}
                playsInline
                muted
                autoPlay
                className={mirrorCam ? 'mirrored' : undefined}
              />
            )}
          </div>
        </div>

        {/* 3秒カウントダウン特大オーバーレイ */}
        {countdown !== null && (
          <div className="countdown-overlay">
            <div style={{ color: '#FBCFE8', fontWeight: 800, fontSize: 18, marginBottom: 10 }}>
              じゅんびしてね！
            </div>
            <div className="countdown-number">{countdown}</div>
          </div>
        )}

        {/* 保存中オーバーレイ */}
        {saving && (
          <div className="countdown-overlay">
            <div style={{ color: '#fff', fontWeight: 800, fontSize: 16 }}>
              録画をほぞん中...
            </div>
          </div>
        )}
      </div>

      {/* 操作ドック */}
      <div className="control-dock">
        <div className="control-row">
          {sourceType !== 'tiktok' ? (
            <div className="pill-group" role="group" aria-label="再生速度">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  className={`pill-btn ${speed === s ? 'active' : ''}`}
                  disabled={isRecording}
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
          ) : (
            <div style={{ fontSize: 11, color: '#94A3B8' }}>TikTok公式プレイヤー</div>
          )}

          <div style={{ display: 'flex', gap: 6 }}>
            {sourceType === 'local' && (
              <button
                className={`btn btn-dark ${mirrorRef ? 'active' : ''}`}
                style={{ padding: '7px 10px', fontSize: 12 }}
                onClick={() => setMirrorRef((v) => !v)}
              >
                <FlipHorizontal2 size={14} />
                お手本反転
              </button>
            )}
            <button
              className={`btn btn-dark ${mirrorCam ? 'active' : ''}`}
              style={{ padding: '7px 10px', fontSize: 12 }}
              onClick={() => setMirrorCam((v) => !v)}
            >
              <FlipHorizontal2 size={14} />
              自分鏡
            </button>
          </div>
        </div>

        <div className="control-row" style={{ justifyContent: 'space-around' }}>
          <button
            className="btn btn-dark"
            disabled={isRecording || countdown !== null || !isReferenceReady}
            onClick={togglePreviewPlay}
            style={{ minWidth: 96 }}
          >
            {isPreviewPlaying ? <Pause size={16} /> : <Play size={16} />}
            {isPreviewPlaying ? '一時停止' : 'お手本確認'}
          </button>

          <button
            className={`record-shutter ${isRecording ? 'recording' : ''}`}
            disabled={!cameraReady || !isReferenceReady || saving}
            onClick={handleShutterClick}
            aria-label={isRecording ? '録画を停止' : '録画を開始'}
          >
            <div className="record-shutter-inner" />
          </button>

          <div
            style={{
              minWidth: 96,
              textAlign: 'center',
              fontSize: 11,
              color: '#94A3B8',
              lineHeight: 1.4,
            }}
          >
            {isRecording
              ? '赤いボタンで\n録画おわり'
              : countdown !== null
                ? 'タップで\nキャンセル'
                : '3秒カウント後\n再生＋録画開始'}
          </div>
        </div>
      </div>
    </>
  )
}
