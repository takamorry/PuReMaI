import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react'

export interface YouTubePlayerHandle {
  play: () => void
  pause: () => void
  seekTo: (seconds: number) => void
  setPlaybackRate: (rate: number) => void
  setMuted: (muted: boolean) => void
  getCurrentTime: () => number
  getDuration: () => number
  isReady: () => boolean
}

interface YTPlayerInstance {
  playVideo: () => void
  pauseVideo: () => void
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void
  setPlaybackRate: (rate: number) => void
  mute: () => void
  unMute: () => void
  getCurrentTime: () => number
  getDuration: () => number
  destroy: () => void
}

interface YTNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string
      width?: string | number
      height?: string | number
      playerVars?: Record<string, string | number>
      events?: {
        onReady?: (ev: { target: YTPlayerInstance }) => void
        onStateChange?: (ev: { data: number; target: YTPlayerInstance }) => void
      }
    }
  ) => YTPlayerInstance
  PlayerState: {
    ENDED: number
    PLAYING: number
    PAUSED: number
  }
}

declare global {
  interface Window {
    YT?: YTNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (ytApiPromise) return ytApiPromise

  ytApiPromise = new Promise<YTNamespace>((resolve) => {
    const prevCallback = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      prevCallback?.()
      if (window.YT) resolve(window.YT)
    }

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    )
    if (!existing) {
      const script = document.createElement('script')
      script.src = 'https://www.youtube.com/iframe_api'
      script.async = true
      document.head.appendChild(script)
    }
  })
  return ytApiPromise
}

/** YouTube公式APIのサポート倍率（0.5 / 0.75 / 1.0）に丸める */
function mapYouTubeRate(rate: number): number {
  if (rate <= 0.6) return 0.5
  if (rate < 0.9) return 0.75
  return 1
}

interface YouTubePlayerProps {
  videoId: string
  muted?: boolean
  playbackRate?: number
  onReady?: (duration: number) => void
  onStateChange?: (state: 'playing' | 'paused' | 'ended') => void
}

export const YouTubePlayer = forwardRef<YouTubePlayerHandle, YouTubePlayerProps>(
  function YouTubePlayer(
    { videoId, muted = false, playbackRate = 1.0, onReady, onStateChange },
    ref
  ) {
    const hostRef = useRef<HTMLDivElement | null>(null)
    const playerRef = useRef<YTPlayerInstance | null>(null)
    const readyRef = useRef(false)
    const onReadyRef = useRef(onReady)
    const onStateChangeRef = useRef(onStateChange)
    onReadyRef.current = onReady
    onStateChangeRef.current = onStateChange

    useImperativeHandle(ref, () => ({
      play: () => {
        if (readyRef.current) playerRef.current?.playVideo()
      },
      pause: () => {
        if (readyRef.current) playerRef.current?.pauseVideo()
      },
      seekTo: (seconds: number) => {
        if (readyRef.current) playerRef.current?.seekTo(seconds, true)
      },
      setPlaybackRate: (rate: number) => {
        if (readyRef.current) {
          playerRef.current?.setPlaybackRate(mapYouTubeRate(rate))
        }
      },
      setMuted: (m: boolean) => {
        if (!readyRef.current) return
        if (m) playerRef.current?.mute()
        else playerRef.current?.unMute()
      },
      getCurrentTime: () => {
        if (!readyRef.current || !playerRef.current) return 0
        return playerRef.current.getCurrentTime() || 0
      },
      getDuration: () => {
        if (!readyRef.current || !playerRef.current) return 0
        return playerRef.current.getDuration() || 0
      },
      isReady: () => readyRef.current,
    }))

    useEffect(() => {
      let cancelled = false
      readyRef.current = false

      void loadYouTubeIframeApi().then((YT) => {
        if (cancelled || !hostRef.current) return
        hostRef.current.innerHTML = ''
        const mountEl = document.createElement('div')
        mountEl.style.width = '100%'
        mountEl.style.height = '100%'
        hostRef.current.appendChild(mountEl)

        const instance = new YT.Player(mountEl, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            enablejsapi: 1,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (ev) => {
              if (cancelled) return
              readyRef.current = true
              ev.target.setPlaybackRate(mapYouTubeRate(playbackRate))
              if (muted) ev.target.mute()
              else ev.target.unMute()
              onReadyRef.current?.(ev.target.getDuration() || 0)
            },
            onStateChange: (ev) => {
              if (cancelled) return
              if (ev.data === YT.PlayerState.PLAYING) {
                onStateChangeRef.current?.('playing')
              } else if (ev.data === YT.PlayerState.PAUSED) {
                onStateChangeRef.current?.('paused')
              } else if (ev.data === YT.PlayerState.ENDED) {
                onStateChangeRef.current?.('ended')
              }
            },
          },
        })
        playerRef.current = instance
      })

      return () => {
        cancelled = true
        readyRef.current = false
        try {
          playerRef.current?.destroy()
        } catch {
          // ignore
        }
        playerRef.current = null
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [videoId])

    useEffect(() => {
      if (!readyRef.current || !playerRef.current) return
      playerRef.current.setPlaybackRate(mapYouTubeRate(playbackRate))
    }, [playbackRate])

    useEffect(() => {
      if (!readyRef.current || !playerRef.current) return
      if (muted) playerRef.current.mute()
      else playerRef.current.unMute()
    }, [muted])

    return (
      <div
        ref={hostRef}
        style={{ width: '100%', height: '100%', background: '#000' }}
      />
    )
  }
)
