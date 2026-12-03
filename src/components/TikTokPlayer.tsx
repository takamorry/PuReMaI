import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react'

export interface TikTokPlayerHandle {
  play: () => void
  pause: () => void
  seekTo: (seconds: number) => void
  setMuted: (muted: boolean) => void
  getCurrentTime: () => number
  getDuration: () => number
  isReady: () => boolean
}

interface TikTokPlayerProps {
  videoId: string
  muted?: boolean
  onReady?: (duration: number) => void
  onTimeUpdate?: (currentTime: number, duration: number) => void
  onStateChange?: (state: 'playing' | 'paused' | 'ended') => void
  onAutoMuted?: () => void
}

const TIKTOK_ORIGIN = 'https://www.tiktok.com'

export const TikTokPlayer = forwardRef<TikTokPlayerHandle, TikTokPlayerProps>(
  function TikTokPlayer(
    { videoId, muted = false, onReady, onTimeUpdate, onStateChange, onAutoMuted },
    ref
  ) {
    const iframeRef = useRef<HTMLIFrameElement | null>(null)
    const readyRef = useRef(false)
    const playingRef = useRef(false)
    const currentTimeRef = useRef(0)
    const durationRef = useRef(0)
    const pendingPlayRef = useRef(false)
    const fallbackTimerRef = useRef<number | null>(null)

    const onReadyRef = useRef(onReady)
    const onTimeUpdateRef = useRef(onTimeUpdate)
    const onStateChangeRef = useRef(onStateChange)
    const onAutoMutedRef = useRef(onAutoMuted)
    onReadyRef.current = onReady
    onTimeUpdateRef.current = onTimeUpdate
    onStateChangeRef.current = onStateChange
    onAutoMutedRef.current = onAutoMuted

    const clearFallbackTimer = () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current)
        fallbackTimerRef.current = null
      }
    }

    const postCommand = (type: string, value: string | number = '') => {
      const win = iframeRef.current?.contentWindow
      if (!win) return
      win.postMessage(
        {
          'x-tiktok-player': true,
          type,
          value,
        },
        TIKTOK_ORIGIN
      )
    }

    const triggerPlayWithFallback = () => {
      clearFallbackTimer()
      if (muted) {
        postCommand('mute')
      }
      postCommand('play')

      // クロスオリジン音声付き再生がブラウザにブロックされた場合、
      // 450ms後にミュートして自動リトライする
      fallbackTimerRef.current = window.setTimeout(() => {
        if (!playingRef.current) {
          postCommand('mute')
          postCommand('play')
          onAutoMutedRef.current?.()
        }
      }, 450)
    }

    useImperativeHandle(ref, () => ({
      play: () => {
        if (!readyRef.current) {
          pendingPlayRef.current = true
        }
        triggerPlayWithFallback()
      },
      pause: () => {
        pendingPlayRef.current = false
        clearFallbackTimer()
        postCommand('pause')
      },
      seekTo: (seconds: number) => {
        currentTimeRef.current = seconds
        postCommand('seekTo', seconds)
      },
      setMuted: (m: boolean) => {
        postCommand(m ? 'mute' : 'unMute')
      },
      getCurrentTime: () => currentTimeRef.current,
      getDuration: () => durationRef.current,
      isReady: () => readyRef.current,
    }))

    useEffect(() => {
      readyRef.current = false
      playingRef.current = false
      pendingPlayRef.current = false

      const handleMessage = (event: MessageEvent) => {
        if (!event.origin.includes('tiktok.com')) return
        if (iframeRef.current && event.source !== iframeRef.current.contentWindow) {
          return
        }
        let rawData: unknown = event.data
        if (typeof rawData === 'string') {
          try {
            rawData = JSON.parse(rawData)
          } catch {
            return
          }
        }
        const data = rawData as
          | {
              'x-tiktok-player'?: boolean
              type?: string
              value?: unknown
            }
          | undefined
        if (!data || !data['x-tiktok-player']) return

        if (data.type === 'onPlayerReady') {
          readyRef.current = true
          if (muted) postCommand('mute')
          onReadyRef.current?.(durationRef.current)
          if (pendingPlayRef.current) {
            pendingPlayRef.current = false
            triggerPlayWithFallback()
          }
        } else if (
          data.type === 'onCurrentTime' &&
          data.value &&
          typeof data.value === 'object'
        ) {
          const val = data.value as { currentTime?: number; duration?: number }
          if (typeof val.currentTime === 'number') {
            currentTimeRef.current = val.currentTime
          }
          if (typeof val.duration === 'number' && val.duration > 0) {
            durationRef.current = val.duration
          }
          onTimeUpdateRef.current?.(currentTimeRef.current, durationRef.current)
        } else if (data.type === 'onStateChange') {
          const code = Number(data.value)
          if (code === 1) {
            playingRef.current = true
            clearFallbackTimer()
            onStateChangeRef.current?.('playing')
          } else if (code === 2) {
            playingRef.current = false
            onStateChangeRef.current?.('paused')
          } else if (code === 0) {
            playingRef.current = false
            onStateChangeRef.current?.('ended')
          }
        }
      }

      window.addEventListener('message', handleMessage)
      return () => {
        clearFallbackTimer()
        window.removeEventListener('message', handleMessage)
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [videoId])

    useEffect(() => {
      if (!readyRef.current) return
      postCommand(muted ? 'mute' : 'unMute')
    }, [muted])

    const src = `https://www.tiktok.com/player/v1/${videoId}?controls=1&description=0&music_info=0&rel=0&native_context_menu=0&closed_caption=0&loop=0`

    return (
      <iframe
        ref={iframeRef}
        src={src}
        title="TikTok お手本動画"
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          background: '#000',
        }}
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
      />
    )
  }
)
