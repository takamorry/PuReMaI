export type DanceGenre = 'hiphop' | 'breakin' | 'yosakoi' | 'ballet' | 'other'

export const DANCE_GENRE_LABELS: Record<DanceGenre, string> = {
  hiphop: 'ヒップホップ',
  breakin: 'ブレイキン',
  yosakoi: 'よさこい',
  ballet: 'バレエ',
  other: 'その他',
}

export interface ParentAccount {
  id: string
  displayName: string
  createdAt: number
}

export interface ChildProfile {
  id: string
  parentId: string
  name: string
  grade: string
  avatarEmoji: string
  avatarColor: string
  createdAt: number
}

export type ReferenceSourceType = 'local' | 'youtube' | 'tiktok'

export interface ReferenceVideo {
  id: string
  title: string
  genre: DanceGenre
  sourceType?: ReferenceSourceType
  externalUrl?: string
  externalVideoId?: string
  duration: number
  mimeType: string
  fileSize: number
  thumbnailDataUrl?: string
  createdAt: number
}

/** Step 2 で内蔵AI解析結果（時系列一致度・面積スコア）を保存するための型 */
export interface TimelineScorePoint {
  time: number
  similarity: number // 0 ~ 100
}

export interface ScoreSummary {
  areaScore: number // 0 ~ 100（グラフ面積ベース）
  timeline: TimelineScorePoint[]
  analyzedAt: number
}

export interface PracticeRecording {
  id: string
  childId: string
  referenceVideoId: string
  duration: number
  playbackRate: number
  mirrored: boolean
  mimeType: string
  thumbnailDataUrl?: string
  createdAt: number
  scoreSummary?: ScoreSummary
}

export type AppScreen =
  | { name: 'home' }
  | { name: 'record'; referenceId: string }
  | { name: 'compare'; referenceId: string; recordingId: string }
  | { name: 'profiles' }

export type PlaybackSpeed = 0.5 | 0.7 | 1.0

export type CompareLayoutMode = 'side-by-side' | 'stacked' | 'overlay'
