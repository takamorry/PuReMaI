import type { ReferenceSourceType } from '../types'

export interface ParsedExternalUrl {
  sourceType: Exclude<ReferenceSourceType, 'local'>
  videoId: string
  normalizedUrl: string
  thumbnailUrl?: string
}

export interface ExternalUrlParseResult {
  ok: true
  data: ParsedExternalUrl
}

export interface ExternalUrlParseError {
  ok: false
  message: string
}

/** YouTube / TikTok のURLを解析してプラットフォームと動画IDを抽出する */
export function parseExternalVideoUrl(
  rawInput: string
): ExternalUrlParseResult | ExternalUrlParseError {
  const trimmed = rawInput.trim()
  if (!trimmed) {
    return { ok: false, message: 'URLを入力してください' }
  }

  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return { ok: false, message: '正しいURL（https://〜）を入力してください' }
  }

  const host = url.hostname.replace(/^www\./, '').toLowerCase()

  // --- YouTube ---
  if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtu.be'
  ) {
    let videoId: string | null = null

    if (host === 'youtu.be') {
      videoId = url.pathname.split('/').filter(Boolean)[0] ?? null
    } else if (url.pathname === '/watch') {
      videoId = url.searchParams.get('v')
    } else {
      const shortsMatch = url.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{11})/)
      const embedMatch = url.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})/)
      const liveMatch = url.pathname.match(/^\/live\/([A-Za-z0-9_-]{11})/)
      videoId = shortsMatch?.[1] ?? embedMatch?.[1] ?? liveMatch?.[1] ?? null
    }

    if (videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      return {
        ok: true,
        data: {
          sourceType: 'youtube',
          videoId,
          normalizedUrl: `https://www.youtube.com/watch?v=${videoId}`,
          thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        },
      }
    }
    return {
      ok: false,
      message: 'YouTubeの動画IDが見つかりませんでした（動画ページのURLを貼ってください）',
    }
  }

  // --- TikTok ---
  if (host === 'tiktok.com' || host === 'm.tiktok.com') {
    const videoMatch =
      url.pathname.match(/\/video\/(\d+)/) ??
      url.pathname.match(/\/v\/(\d+)/) ??
      url.pathname.match(/\/embed\/v2\/(\d+)/)

    if (videoMatch?.[1]) {
      const videoId = videoMatch[1]
      const cleanUrl = `${url.origin}${url.pathname}`
      return {
        ok: true,
        data: {
          sourceType: 'tiktok',
          videoId,
          normalizedUrl: cleanUrl,
        },
      }
    }
    return {
      ok: false,
      message: 'TikTokの動画IDが見つかりませんでした（/video/数字 が含まれるURLを貼ってください）',
    }
  }

  if (host === 'vt.tiktok.com' || host === 'vm.tiktok.com') {
    return {
      ok: false,
      message:
        '短縮URL（vt.tiktok.com等）はそのまま読み込めません。ブラウザで一度開いた後のURL（/video/数字 を含むURL）をコピーして貼ってください。',
    }
  }

  return {
    ok: false,
    message: '現在は YouTube または TikTok のURLに対応しています',
  }
}

export function getSourceType(sourceType?: ReferenceSourceType): ReferenceSourceType {
  return sourceType ?? 'local'
}

export interface TikTokOEmbedInfo {
  thumbnailUrl?: string
  title?: string
}

/** TikTok公式 oEmbed API からサムネイルURLとタイトルを取得する（クエリ除去＋直fetch/proxyフォールバック） */
export async function fetchTikTokOEmbed(
  urlOrVideoId: string
): Promise<TikTokOEmbedInfo> {
  let targetUrl: string
  if (urlOrVideoId.startsWith('http')) {
    try {
      const parsed = new URL(urlOrVideoId)
      targetUrl = `${parsed.origin}${parsed.pathname}`
    } catch {
      targetUrl = urlOrVideoId.split('?')[0]
    }
  } else {
    targetUrl = `https://www.tiktok.com/@tiktok/video/${urlOrVideoId}`
  }
  const encoded = encodeURIComponent(targetUrl)

  const endpoints = [
    `https://www.tiktok.com/oembed?url=${encoded}`,
    `/api/tiktok-oembed?url=${encoded}`,
  ]

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint)
      if (!res.ok) continue
      const json = (await res.json()) as {
        thumbnail_url?: string
        title?: string
      }
      if (json.thumbnail_url || json.title) {
        return {
          thumbnailUrl: json.thumbnail_url,
          title: json.title,
        }
      }
    } catch {
      // 次のエンドポイントを試す
    }
  }
  return {}
}
