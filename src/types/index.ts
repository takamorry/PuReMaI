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
  /** カウント1の起点となるビート番号（ユーザーが「ここを1」で調整可能） */
  countOriginBeat?: number
  createdAt: number
}

/** 骨格オーバーレイ描画用の軽量関節座標（12主要関節: 11,12,13,14,15,16,23,24,25,26,27,28） */
export type CompactSkeleton = (readonly [number, number, number])[] | null

/** Step 2 内蔵AI解析結果（ビート別一致度・スコア・骨格） */
export interface TimelineScorePoint {
  beatIndex: number
  time: number
  similarity: number // 0 ~ 100
  refSkeleton?: CompactSkeleton
  mySkeleton?: CompactSkeleton
}

export interface WeakBeatRange {
  startBeat: number
  endBeat: number
  startTime: number
  endTime: number
  avgSimilarity: number
}

export interface ScoreSummary {
  score: number // 0 ~ 100（シンクロメーター面積ベース）
  bpm: number
  beatOffset: number
  beatInterval: number
  countOriginBeat?: number
  timeline: TimelineScorePoint[]
  weakRange?: WeakBeatRange
  mirroredMatch: boolean
  analyzedAt: number
}

export interface PosePoint {
  x: number
  y: number
  visibility: number
}

export interface ReferenceAnalysisCache {
  referenceId: string
  bpm: number
  beatOffset: number
  beatInterval: number
  beats: number[]
  poses: (PosePoint[] | null)[]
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
