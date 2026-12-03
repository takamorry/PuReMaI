import { useCallback, useEffect, useState } from 'react'
import type {
  AppScreen,
  ChildProfile,
  ParentAccount,
  PracticeRecording,
  ReferenceVideo,
} from './types'
import {
  deleteChildProfile,
  deletePracticeRecording,
  deleteReferenceVideo,
  ensureDefaultParent,
  generateId,
  getActiveChildId,
  listChildProfiles,
  listRecordingsByChild,
  listReferenceVideos,
  saveChildProfile,
  savePracticeRecording,
  saveReferenceVideo,
  setActiveChildId,
  updatePracticeRecording,
} from './storage/db'
import { HomeScreen } from './components/HomeScreen'
import { ProfileScreen } from './components/ProfileScreen'
import { RecordScreen } from './components/RecordScreen'
import { CompareScreen } from './components/CompareScreen'
import { fetchTikTokOEmbed, getSourceType } from './utils/externalVideo'

export default function App() {
  const [loading, setLoading] = useState(true)
  const [parent, setParent] = useState<ParentAccount | null>(null)
  const [profiles, setProfiles] = useState<ChildProfile[]>([])
  const [activeChildId, setActiveChildIdState] = useState<string | null>(null)
  const [references, setReferences] = useState<ReferenceVideo[]>([])
  const [recordings, setRecordings] = useState<PracticeRecording[]>([])
  const [screen, setScreen] = useState<AppScreen>({ name: 'home' })

  const refreshRecordings = useCallback(async (childId: string | null) => {
    if (!childId) {
      setRecordings([])
      return
    }
    const recs = await listRecordingsByChild(childId)
    setRecordings(recs)
  }, [])

  // 初期ロード
  useEffect(() => {
    void (async () => {
      const p = await ensureDefaultParent()
      setParent(p)

      let list = await listChildProfiles()
      if (list.length === 0) {
        // 初回起動時はすぐ触れるようデフォルトの子どもプロフィールを1つ作成
        const initialChild: ChildProfile = {
          id: generateId('child'),
          parentId: p.id,
          name: 'ダンサー1号',
          grade: '小学4年生',
          avatarEmoji: '🕺',
          avatarColor: '#FCE7F3',
          createdAt: Date.now(),
        }
        await saveChildProfile(initialChild)
        list = [initialChild]
      }
      setProfiles(list)

      const savedId = getActiveChildId()
      const validId = list.some((c) => c.id === savedId) ? savedId! : list[0].id
      setActiveChildIdState(validId)
      setActiveChildId(validId)

      const [refs, recs] = await Promise.all([
        listReferenceVideos(),
        listRecordingsByChild(validId),
      ])
      setReferences(refs)
      setRecordings(recs)
      setLoading(false)

      // すでに登録済みのTikTok動画でサムネイルが無いものを自動補完
      const missingThumbs = refs.filter(
        (r) =>
          getSourceType(r.sourceType) === 'tiktok' &&
          !r.thumbnailDataUrl &&
          (r.externalUrl || r.externalVideoId)
      )
      if (missingThumbs.length > 0) {
        let updated = false
        for (const item of missingThumbs) {
          const info = await fetchTikTokOEmbed(
            item.externalUrl || item.externalVideoId || ''
          )
          if (info.thumbnailUrl) {
            await saveReferenceVideo({
              ...item,
              thumbnailDataUrl: info.thumbnailUrl,
            })
            updated = true
          }
        }
        if (updated) {
          const refreshed = await listReferenceVideos()
          setReferences(refreshed)
        }
      }
    })()
  }, [])

  const handleSelectChild = (childId: string) => {
    setActiveChildIdState(childId)
    setActiveChildId(childId)
    void refreshRecordings(childId)
  }

  const handleSaveProfile = async (profile: ChildProfile) => {
    await saveChildProfile(profile)
    const list = await listChildProfiles()
    setProfiles(list)
  }

  const handleDeleteProfile = async (childId: string) => {
    await deleteChildProfile(childId)
    const list = await listChildProfiles()
    setProfiles(list)
    if (activeChildId === childId && list.length > 0) {
      handleSelectChild(list[0].id)
    }
  }

  const handleImportReference = async (video: ReferenceVideo, blob?: Blob) => {
    await saveReferenceVideo(video, blob)
    const refs = await listReferenceVideos()
    setReferences(refs)
  }

  const handleDeleteReference = async (id: string) => {
    await deleteReferenceVideo(id)
    const [refs, recs] = await Promise.all([
      listReferenceVideos(),
      activeChildId ? listRecordingsByChild(activeChildId) : Promise.resolve([]),
    ])
    setReferences(refs)
    setRecordings(recs)
  }

  const handleSavedRecording = async (recording: PracticeRecording, blob: Blob) => {
    await savePracticeRecording(recording, blob)
    await refreshRecordings(recording.childId)
    // 録画完了後、そのまま並べて比較再生画面へ遷移
    setScreen({
      name: 'compare',
      referenceId: recording.referenceVideoId,
      recordingId: recording.id,
    })
  }

  const handleDeleteRecording = async (recordingId: string) => {
    await deletePracticeRecording(recordingId)
    await refreshRecordings(activeChildId)
  }

  const handleUpdateRecording = async (updated: PracticeRecording) => {
    await updatePracticeRecording(updated)
    setRecordings((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
  }

  const handleUpdateReference = async (updated: ReferenceVideo) => {
    await saveReferenceVideo(updated)
    setReferences((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
  }

  const activeChild = profiles.find((c) => c.id === activeChildId) ?? profiles[0]
  const isDarkScreen = screen.name === 'record' || screen.name === 'compare'

  const renderContent = () => {
    if (loading || !parent || !activeChild) {
      return (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#64748B',
            fontWeight: 700,
          }}
        >
          PuReMaI をじゅんび中...
        </div>
      )
    }

    if (screen.name === 'profiles') {
      return (
        <ProfileScreen
          parent={parent}
          profiles={profiles}
          activeChildId={activeChild.id}
          onSelectChild={handleSelectChild}
          onSaveProfile={handleSaveProfile}
          onDeleteProfile={handleDeleteProfile}
          onBack={() => setScreen({ name: 'home' })}
        />
      )
    }

    if (screen.name === 'record') {
      const ref = references.find((r) => r.id === screen.referenceId)
      if (!ref) {
        setScreen({ name: 'home' })
        return null
      }
      return (
        <RecordScreen
          activeChild={activeChild}
          reference={ref}
          onBack={() => setScreen({ name: 'home' })}
          onSavedRecording={handleSavedRecording}
        />
      )
    }

    if (screen.name === 'compare') {
      const ref = references.find((r) => r.id === screen.referenceId)
      const rec = recordings.find((r) => r.id === screen.recordingId)
      if (!ref || !rec) {
        setScreen({ name: 'home' })
        return null
      }
      return (
        <CompareScreen
          activeChild={activeChild}
          reference={ref}
          recording={rec}
          onBack={() => setScreen({ name: 'home' })}
          onRetryRecord={() => setScreen({ name: 'record', referenceId: ref.id })}
          onUpdateRecording={handleUpdateRecording}
          onUpdateReference={handleUpdateReference}
        />
      )
    }

    return (
      <HomeScreen
        activeChild={activeChild}
        references={references}
        recordings={recordings}
        onOpenProfiles={() => setScreen({ name: 'profiles' })}
        onImportReference={handleImportReference}
        onDeleteReference={handleDeleteReference}
        onStartRecord={(referenceId) => setScreen({ name: 'record', referenceId })}
        onOpenCompare={(referenceId, recordingId) =>
          setScreen({ name: 'compare', referenceId, recordingId })
        }
        onDeleteRecording={handleDeleteRecording}
      />
    )
  }

  return (
    <div className="phone-shell">
      <div className={`phone-viewport ${isDarkScreen ? 'dark-mode' : ''}`}>
        {renderContent()}
      </div>
    </div>
  )
}
