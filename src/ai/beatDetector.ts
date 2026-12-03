export interface BeatGrid {
  bpm: number
  beatOffset: number
  beatInterval: number
  beats: number[]
}

/**
 * 動画Blobの音声トラックから、完全オンデバイス（Web Audio API）で
 * BPM と 1拍ごとのタイムスタンプ配列を自動検出する。
 * 無音・デコード不可時は BPM 120（0.5秒刻み）に安全フォールバックする。
 */
export async function detectBeatsFromVideoBlob(
  blob: Blob,
  durationSec: number
): Promise<BeatGrid> {
  const safeDuration = Math.max(1, durationSec)
  const fallback = buildFallbackGrid(safeDuration)

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!AudioCtx) return fallback

    const arrayBuffer = await blob.arrayBuffer()
    const ctx = new AudioCtx()
    let audioBuffer: AudioBuffer
    try {
      audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0))
    } finally {
      void ctx.close()
    }

    const sampleRate = audioBuffer.sampleRate
    const channelData = audioBuffer.getChannelData(0)
    const actualDuration = audioBuffer.duration || safeDuration

    // 10ms 単位（100Hz）のエネルギー包絡線とオンセット強度を計算
    const hopSec = 0.01
    const hopSamples = Math.max(1, Math.floor(sampleRate * hopSec))
    const frameCount = Math.floor(channelData.length / hopSamples)
    if (frameCount < 150) return fallback

    const energies = new Float32Array(frameCount)
    for (let i = 0; i < frameCount; i++) {
      let sum = 0
      const start = i * hopSamples
      const end = Math.min(channelData.length, start + hopSamples)
      for (let j = start; j < end; j++) {
        const s = channelData[j]
        sum += s * s
      }
      energies[i] = Math.sqrt(sum / (end - start))
    }

    // オンセット（直前フレームからのエネルギー増加分）を抽出
    const onsets = new Float32Array(frameCount)
    let maxOnset = 0
    for (let i = 1; i < frameCount; i++) {
      const diff = energies[i] - energies[i - 1]
      if (diff > 0) {
        onsets[i] = diff
        if (diff > maxOnset) maxOnset = diff
      }
    }
    if (maxOnset < 0.002) return fallback // ほぼ無音

    // 自己相関で BPM 75〜170 の範囲から最適テンポを探索
    const minBpm = 75
    const maxBpm = 170
    const minLag = Math.round((60 / maxBpm) / hopSec) // ~35
    const maxLag = Math.round((60 / minBpm) / hopSec) // ~80

    let bestLag = Math.round(0.5 / hopSec)
    let bestCorr = -1

    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0
      const limit = frameCount - lag
      for (let i = 0; i < limit; i++) {
        corr += onsets[i] * onsets[i + lag]
      }
      // ダンス曲で一般的な 95〜145 BPM 付近にほんのり重み付け（倍テンポ誤判定防止）
      const bpmCandidate = 60 / (lag * hopSec)
      const prior =
        bpmCandidate >= 92 && bpmCandidate <= 148 ? 1.08 : 1.0
      const weighted = corr * prior
      if (weighted > bestCorr) {
        bestCorr = weighted
        bestLag = lag
      }
    }

    const beatInterval = bestLag * hopSec
    const bpm = Math.round(60 / beatInterval)

    // 1拍目のオフセット（位相）を最適位置に合わせる
    let bestOffsetFrame = 0
    let bestPhaseScore = -1
    for (let phase = 0; phase < bestLag; phase++) {
      let score = 0
      for (let idx = phase; idx < frameCount; idx += bestLag) {
        score += onsets[idx]
      }
      if (score > bestPhaseScore) {
        bestPhaseScore = score
        bestOffsetFrame = phase
      }
    }

    const beatOffset = bestOffsetFrame * hopSec
    const beats: number[] = []
    for (let t = beatOffset; t < actualDuration - 0.05; t += beatInterval) {
      beats.push(Number(t.toFixed(3)))
    }

    if (beats.length < 4) return fallback

    return {
      bpm,
      beatOffset: Number(beatOffset.toFixed(3)),
      beatInterval: Number(beatInterval.toFixed(4)),
      beats,
    }
  } catch {
    return fallback
  }
}

function buildFallbackGrid(durationSec: number): BeatGrid {
  const bpm = 120
  const beatInterval = 0.5
  const beats: number[] = []
  for (let t = 0.25; t < durationSec - 0.05; t += beatInterval) {
    beats.push(Number(t.toFixed(3)))
  }
  if (beats.length === 0) beats.push(0)
  return {
    bpm,
    beatOffset: beats[0],
    beatInterval,
    beats,
  }
}
