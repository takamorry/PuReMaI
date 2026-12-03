/** 動画Blobから再生時間(秒)とサムネイル(DataURL)を抽出する */
export function extractVideoMetadata(
  blob: Blob
): Promise<{ duration: number; thumbnailDataUrl?: string }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob)
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.muted = true
    video.playsInline = true
    video.src = url

    let finished = false
    const done = (duration: number, thumbnailDataUrl?: string) => {
      if (finished) return
      finished = true
      URL.revokeObjectURL(url)
      resolve({
        duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
        thumbnailDataUrl,
      })
    }

    const timer = window.setTimeout(() => done(video.duration || 0), 5000)

    video.onloadedmetadata = () => {
      const targetTime = Math.min(0.5, (video.duration || 0) * 0.1)
      try {
        video.currentTime = Number.isFinite(targetTime) ? targetTime : 0
      } catch {
        window.clearTimeout(timer)
        done(video.duration || 0)
      }
    }

    video.onseeked = () => {
      window.clearTimeout(timer)
      try {
        const w = 320
        const h =
          video.videoWidth > 0
            ? Math.round((video.videoHeight / video.videoWidth) * w)
            : 180
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.drawImage(video, 0, 0, w, h)
          done(video.duration || 0, canvas.toDataURL('image/jpeg', 0.72))
          return
        }
      } catch {
        // サムネイル生成失敗時は長さだけ返す
      }
      done(video.duration || 0)
    }

    video.onerror = () => {
      window.clearTimeout(timer)
      done(0)
    }
  })
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

export function formatTimePrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.0'
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  const tenths = Math.floor((seconds % 1) * 10)
  return `${mins}:${secs.toString().padStart(2, '0')}.${tenths}`
}

export function formatDateShort(ts: number): string {
  const d = new Date(ts)
  const m = d.getMonth() + 1
  const day = d.getDate()
  const hh = d.getHours().toString().padStart(2, '0')
  const mm = d.getMinutes().toString().padStart(2, '0')
  return `${m}/${day} ${hh}:${mm}`
}

/** ブラウザが対応している録画用MIMEタイプを選択する */
export function pickSupportedRecorderMimeType(): string {
  const candidates = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ]
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return mime
    }
  }
  return ''
}

/** カウントダウン用のビープ音をWeb Audio APIで鳴らす（外部音声ファイル不要） */
export function playCountdownBeep(isStart: boolean): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = isStart ? 880 : 520
    gain.gain.setValueAtTime(0.18, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (isStart ? 0.28 : 0.14))
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + (isStart ? 0.3 : 0.16))
    window.setTimeout(() => {
      void ctx.close()
    }, 400)
  } catch {
    // 音声再生ブロック時は無視
  }
}
