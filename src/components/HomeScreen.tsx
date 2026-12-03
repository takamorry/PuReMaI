import { useRef, useState } from 'react'
import {
  ChevronDown,
  Columns2,
  Film,
  Link2,
  Plus,
  Trash2,
  Upload,
  Video,
} from 'lucide-react'
import {
  DANCE_GENRE_LABELS,
  type ChildProfile,
  type DanceGenre,
  type PracticeRecording,
  type ReferenceVideo,
} from '../types'
import { generateId } from '../storage/db'
import { extractVideoMetadata, formatDateShort, formatDuration } from '../utils/video'
import { fetchTikTokOEmbed, getSourceType, parseExternalVideoUrl } from '../utils/externalVideo'

interface HomeScreenProps {
  activeChild: ChildProfile
  references: ReferenceVideo[]
  recordings: PracticeRecording[]
  onOpenProfiles: () => void
  onImportReference: (video: ReferenceVideo, blob?: Blob) => Promise<void>
  onDeleteReference: (id: string) => Promise<void>
  onStartRecord: (referenceId: string) => void
  onOpenCompare: (referenceId: string, recordingId: string) => void
  onDeleteRecording: (recordingId: string) => Promise<void>
}

export function HomeScreen({
  activeChild,
  references,
  recordings,
  onOpenProfiles,
  onImportReference,
  onDeleteReference,
  onStartRecord,
  onOpenCompare,
  onDeleteRecording,
}: HomeScreenProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [genre, setGenre] = useState<DanceGenre>('hiphop')
  const [importing, setImporting] = useState(false)

  // URL取り込みモーダル用
  const [showUrlModal, setShowUrlModal] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const [urlTitle, setUrlTitle] = useState('')
  const [urlGenre, setUrlGenre] = useState<DanceGenre>('hiphop')
  const [urlSaving, setUrlSaving] = useState(false)

  const parsedUrl = urlInput.trim() ? parseExternalVideoUrl(urlInput) : null

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setPendingFile(file)
    const baseName = file.name.replace(/\.[^.]+$/, '')
    setTitle(baseName)
    e.target.value = ''
  }

  const handleConfirmImport = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pendingFile || !title.trim()) return
    setImporting(true)
    try {
      const meta = await extractVideoMetadata(pendingFile)
      const video: ReferenceVideo = {
        id: generateId('ref'),
        title: title.trim(),
        genre,
        sourceType: 'local',
        duration: meta.duration,
        mimeType: pendingFile.type || 'video/mp4',
        fileSize: pendingFile.size,
        thumbnailDataUrl: meta.thumbnailDataUrl,
        createdAt: Date.now(),
      }
      await onImportReference(video, pendingFile)
      setPendingFile(null)
      setTitle('')
    } finally {
      setImporting(false)
    }
  }

  const handleConfirmUrlImport = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!parsedUrl || !parsedUrl.ok || !urlTitle.trim()) return
    setUrlSaving(true)
    try {
      let thumbnailUrl = parsedUrl.data.thumbnailUrl
      if (parsedUrl.data.sourceType === 'tiktok' && !thumbnailUrl) {
        const oembed = await fetchTikTokOEmbed(parsedUrl.data.normalizedUrl)
        thumbnailUrl = oembed.thumbnailUrl
      }
      const video: ReferenceVideo = {
        id: generateId('ref'),
        title: urlTitle.trim(),
        genre: urlGenre,
        sourceType: parsedUrl.data.sourceType,
        externalUrl: parsedUrl.data.normalizedUrl,
        externalVideoId: parsedUrl.data.videoId,
        duration: 0,
        mimeType: 'text/url',
        fileSize: 0,
        thumbnailDataUrl: thumbnailUrl,
        createdAt: Date.now(),
      }
      await onImportReference(video)
      setShowUrlModal(false)
      setUrlInput('')
      setUrlTitle('')
    } finally {
      setUrlSaving(false)
    }
  }

  return (
    <>
      <header className="app-header">
        <div className="brand-title">
          <span className="brand-logo">PuReMaI</span>
          <span className="brand-ruby">プレマイ</span>
        </div>

        <button className="profile-chip" onClick={onOpenProfiles}>
          <span
            className="avatar-circle"
            style={{ background: activeChild.avatarColor }}
          >
            {activeChild.avatarEmoji}
          </span>
          <span style={{ fontSize: 13, fontWeight: 800 }}>{activeChild.name}</span>
          <ChevronDown size={14} color="#64748B" />
        </button>
      </header>

      <div className="screen-body">
        {/* 取り込みアクション */}
        <div
          className="card"
          style={{
            background: 'linear-gradient(135deg, #F472B6 0%, #FB92B8 100%)',
            color: '#fff',
            border: 'none',
            marginBottom: 14,
          }}
        >
          <div style={{ fontSize: 12, opacity: 0.92, fontWeight: 700, marginBottom: 4 }}>
            {activeChild.name}さん（{activeChild.grade}）のれんしゅう帳
          </div>
          <div style={{ fontSize: 17, fontWeight: 900, marginBottom: 12 }}>
            お手本を見ながら踊ってみよう！
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              className="btn"
              style={{
                width: '100%',
                background: '#fff',
                color: '#D65183',
                fontWeight: 800,
                padding: '11px 14px',
              }}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={16} />
              動画ファイルを取りこむ（MP4等・全機能）
            </button>
            <button
              className="btn"
              style={{
                width: '100%',
                background: 'rgba(255, 255, 255, 0.2)',
                color: '#fff',
                border: '1.5px solid rgba(255, 255, 255, 0.55)',
                fontWeight: 800,
                padding: '10px 14px',
              }}
              onClick={() => setShowUrlModal(true)}
            >
              <Link2 size={16} />
              YouTube / TikTok URLから追加
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            style={{ display: 'none' }}
            onChange={handleFilePicked}
          />
        </div>

        <div className="section-header">
          <h2 className="section-title">
            <Film size={16} color="#EC6D9C" />
            お手本動画（{references.length}本）
          </h2>
          {references.length > 0 && (
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                className="btn btn-secondary"
                style={{ padding: '6px 10px', fontSize: 12 }}
                onClick={() => setShowUrlModal(true)}
              >
                <Link2 size={13} />
                URL
              </button>
              <button
                className="btn btn-secondary"
                style={{ padding: '6px 10px', fontSize: 12 }}
                onClick={() => fileInputRef.current?.click()}
              >
                <Plus size={14} />
                動画
              </button>
            </div>
          )}
        </div>

        {references.length === 0 ? (
          <div className="empty-state">
            <Film size={36} color="#CBD5E1" style={{ marginBottom: 8 }} />
            <div style={{ fontWeight: 800, color: '#334155', marginBottom: 6 }}>
              まだお手本動画がありません
            </div>
            <p style={{ margin: 0, fontSize: 12, lineHeight: 1.6 }}>
              手元の動画ファイル（MP4 / MOV）または YouTube / TikTok のURLからお手本を追加しよう！
            </p>
          </div>
        ) : (
          <div className="ref-list">
            {references.map((ref) => {
              const myRecs = recordings.filter((r) => r.referenceVideoId === ref.id)
              const sourceType = getSourceType(ref.sourceType)
              return (
                <div key={ref.id} className="ref-card">
                  <div className="ref-card-top">
                    <div className="ref-thumb">
                      {ref.thumbnailDataUrl ? (
                        <img
                          src={ref.thumbnailDataUrl}
                          alt={ref.title}
                          referrerPolicy="no-referrer"
                        />
                      ) : sourceType === 'tiktok' && ref.externalVideoId ? (
                        <iframe
                          src={`https://www.tiktok.com/player/v1/${ref.externalVideoId}?controls=0&play_button=0&description=0&music_info=0&rel=0&autoplay=0&loop=0`}
                          title={`${ref.title} サムネイル`}
                          loading="lazy"
                          style={{
                            width: '100%',
                            height: '100%',
                            border: 'none',
                            pointerEvents: 'none',
                            background: '#0F172A',
                          }}
                        />
                      ) : (
                        <div style={{ textAlign: 'center', fontSize: 11, fontWeight: 800 }}>
                          <Film size={24} />
                        </div>
                      )}
                      {ref.duration > 0 && (
                        <span className="duration-badge">
                          {formatDuration(ref.duration)}
                        </span>
                      )}
                    </div>

                    <div className="ref-info">
                      <div>
                        <h3 className="ref-title">{ref.title}</h3>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          <span
                            className="badge"
                            style={
                              sourceType === 'youtube'
                                ? { background: '#FEE2E2', color: '#DC2626' }
                                : sourceType === 'tiktok'
                                  ? { background: '#E2E8F0', color: '#0F172A' }
                                  : undefined
                            }
                          >
                            {sourceType === 'youtube'
                              ? 'YouTube'
                              : sourceType === 'tiktok'
                                ? 'TikTok'
                                : '端末動画'}
                          </span>
                          <span className="badge">
                            {DANCE_GENRE_LABELS[ref.genre]}
                          </span>
                          <span className="badge badge-blue">
                            録画 {myRecs.length}回
                          </span>
                        </div>
                      </div>
                      <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 4 }}>
                        追加：{formatDateShort(ref.createdAt)}
                      </div>
                    </div>

                    <button
                      className="btn btn-ghost"
                      style={{ alignSelf: 'flex-start', color: '#94A3B8', padding: 6 }}
                      title="お手本を削除"
                      onClick={() => {
                        if (
                          window.confirm(
                            `「${ref.title}」と紐づく録画データを削除しますか？`
                          )
                        ) {
                          void onDeleteReference(ref.id)
                        }
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>

                  <div className="ref-actions">
                    <button
                      className="btn btn-primary"
                      style={{ flex: 1 }}
                      onClick={() => onStartRecord(ref.id)}
                    >
                      <Video size={16} />
                      お手本を見ながら録画
                    </button>
                    {myRecs.length > 0 && (
                      <button
                        className="btn btn-secondary"
                        onClick={() => onOpenCompare(ref.id, myRecs[0].id)}
                      >
                        <Columns2 size={16} />
                        最新の比較
                      </button>
                    )}
                  </div>

                  {myRecs.length > 0 && (
                    <div className="rec-strip">
                      <div className="rec-strip-label">
                        <span>{activeChild.name}さんの録画きろく</span>
                        <span>{myRecs.length}件</span>
                      </div>
                      {myRecs.slice(0, 3).map((rec, idx) => (
                        <div key={rec.id} className="rec-item">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 800 }}>
                              テイク {myRecs.length - idx}
                              <span
                                style={{
                                  fontWeight: 600,
                                  color: '#64748B',
                                  marginLeft: 6,
                                }}
                              >
                                {formatDateShort(rec.createdAt)}
                              </span>
                            </div>
                            <div style={{ fontSize: 11, color: '#64748B', display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span>
                                {formatDuration(rec.duration)} / 速度 {rec.playbackRate}x
                              </span>
                              {rec.scoreSummary && (
                                <span className="badge" style={{ padding: '1px 6px', fontSize: 10 }}>
                                  スコア {rec.scoreSummary.score}%
                                </span>
                              )}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              className="btn btn-secondary"
                              style={{ padding: '6px 10px', fontSize: 12 }}
                              onClick={() => onOpenCompare(ref.id, rec.id)}
                            >
                              <Columns2 size={14} />
                              並べて見る
                            </button>
                            <button
                              className="btn btn-ghost"
                              style={{ padding: 6, color: '#94A3B8' }}
                              title="録画を削除"
                              onClick={() => {
                                if (window.confirm('この録画を削除しますか？')) {
                                  void onDeleteRecording(rec.id)
                                }
                              }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        <div
          style={{
            marginTop: 22,
            textAlign: 'center',
            fontSize: 11,
            color: '#94A3B8',
          }}
        >
          PuReMaI v{__APP_VERSION__}
        </div>
      </div>

      {/* 動画ファイル取り込み確認モーダル */}
      {pendingFile && (
        <div className="modal-backdrop" onClick={() => !importing && setPendingFile(null)}>
          <form
            className="modal-sheet"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleConfirmImport}
          >
            <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 800 }}>
              お手本動画をとうろく
            </h3>
            <div style={{ fontSize: 12, color: '#64748B', marginBottom: 12 }}>
              ファイル：{pendingFile.name}（
              {(pendingFile.size / (1024 * 1024)).toFixed(1)} MB）
            </div>

            <div className="form-group">
              <label className="form-label">タイトル（曲名・ふりつけ名）</label>
              <input
                className="form-input"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例：はっぴょうかい Aメロ"
                required
                maxLength={40}
              />
            </div>

            <div className="form-group">
              <label className="form-label">ジャンル</label>
              <select
                className="form-select"
                value={genre}
                onChange={(e) => setGenre(e.target.value as DanceGenre)}
              >
                {(Object.keys(DANCE_GENRE_LABELS) as DanceGenre[]).map((g) => (
                  <option key={g} value={g}>
                    {DANCE_GENRE_LABELS[g]}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ flex: 1, border: '1px solid #E2E8F0' }}
                disabled={importing}
                onClick={() => setPendingFile(null)}
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                style={{ flex: 2 }}
                disabled={importing || !title.trim()}
              >
                {importing ? 'とりこみ中...' : '端末にほぞんする'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* YouTube / TikTok URL 取り込みモーダル */}
      {showUrlModal && (
        <div
          className="modal-backdrop"
          onClick={() => !urlSaving && setShowUrlModal(false)}
        >
          <form
            className="modal-sheet"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleConfirmUrlImport}
          >
            <h3 style={{ margin: '0 0 10px', fontSize: 16, fontWeight: 800 }}>
              YouTube / TikTok のURLから追加
            </h3>

            <div className="form-group">
              <label className="form-label">動画のURL</label>
              <input
                className="form-input"
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=... または TikTok URL"
                required
              />
              {parsedUrl && !parsedUrl.ok && (
                <div style={{ color: '#DC2626', fontSize: 11, marginTop: 5, lineHeight: 1.5 }}>
                  {parsedUrl.message}
                </div>
              )}
              {parsedUrl && parsedUrl.ok && (
                <div
                  style={{
                    marginTop: 8,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: 8,
                    background: '#F8FAFC',
                    borderRadius: 10,
                    border: '1px solid #E2E8F0',
                  }}
                >
                  {parsedUrl.data.thumbnailUrl ? (
                    <img
                      src={parsedUrl.data.thumbnailUrl}
                      alt="プレビュー"
                      style={{
                        width: 68,
                        height: 46,
                        objectFit: 'cover',
                        borderRadius: 6,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 68,
                        height: 46,
                        borderRadius: 6,
                        background: '#0F172A',
                        color: '#fff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 11,
                        fontWeight: 800,
                      }}
                    >
                      TikTok
                    </div>
                  )}
                  <div style={{ fontSize: 12 }}>
                    <div style={{ fontWeight: 800, color: '#0F172A' }}>
                      {parsedUrl.data.sourceType === 'youtube' ? 'YouTube' : 'TikTok'} 動画を認識しました
                    </div>
                    <div style={{ fontSize: 11, color: '#64748B' }}>
                      ID: {parsedUrl.data.videoId}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="form-group">
              <label className="form-label">タイトル（わかりやすい名前）</label>
              <input
                className="form-input"
                type="text"
                value={urlTitle}
                onChange={(e) => setUrlTitle(e.target.value)}
                placeholder="例：サビのふりつけ練習"
                required
                maxLength={40}
              />
            </div>

            <div className="form-group">
              <label className="form-label">ジャンル</label>
              <select
                className="form-select"
                value={urlGenre}
                onChange={(e) => setUrlGenre(e.target.value as DanceGenre)}
              >
                {(Object.keys(DANCE_GENRE_LABELS) as DanceGenre[]).map((g) => (
                  <option key={g} value={g}>
                    {DANCE_GENRE_LABELS[g]}
                  </option>
                ))}
              </select>
            </div>

            <div
              style={{
                background: '#FDF2F8',
                border: '1px solid #FBCFE8',
                borderRadius: 10,
                padding: '8px 10px',
                fontSize: 11,
                color: '#9D174D',
                lineHeight: 1.5,
                marginBottom: 14,
              }}
            >
              公式埋め込みプレイヤーで再生されます。左右反転・重ね表示・内蔵AIスコア（Step 2）を使う場合は、手元の動画ファイル（MP4等）から取り込んでください。
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ flex: 1, border: '1px solid #E2E8F0' }}
                disabled={urlSaving}
                onClick={() => setShowUrlModal(false)}
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                style={{ flex: 2 }}
                disabled={urlSaving || !parsedUrl?.ok || !urlTitle.trim()}
              >
                {urlSaving ? 'ついか中...' : 'お手本に追加する'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  )
}
