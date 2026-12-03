import type {
  ChildProfile,
  ParentAccount,
  PracticeRecording,
  ReferenceAnalysisCache,
  ReferenceVideo,
} from '../types'

const DB_NAME = 'puremai_local_db'
const DB_VERSION = 2

const STORES = {
  parentAccounts: 'parentAccounts',
  childProfiles: 'childProfiles',
  referenceVideos: 'referenceVideos',
  practiceRecordings: 'practiceRecordings',
  mediaBlobs: 'mediaBlobs',
  referenceAnalysis: 'referenceAnalysis',
} as const

const ACTIVE_CHILD_KEY = 'puremai_active_child_id'

let dbPromise: Promise<IDBDatabase> | null = null

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORES.parentAccounts)) {
        db.createObjectStore(STORES.parentAccounts, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(STORES.childProfiles)) {
        const store = db.createObjectStore(STORES.childProfiles, { keyPath: 'id' })
        store.createIndex('parentId', 'parentId', { unique: false })
      }
      if (!db.objectStoreNames.contains(STORES.referenceVideos)) {
        db.createObjectStore(STORES.referenceVideos, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(STORES.practiceRecordings)) {
        const store = db.createObjectStore(STORES.practiceRecordings, { keyPath: 'id' })
        store.createIndex('childId', 'childId', { unique: false })
        store.createIndex('referenceVideoId', 'referenceVideoId', { unique: false })
      }
      if (!db.objectStoreNames.contains(STORES.mediaBlobs)) {
        db.createObjectStore(STORES.mediaBlobs, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(STORES.referenceAnalysis)) {
        db.createObjectStore(STORES.referenceAnalysis, { keyPath: 'referenceId' })
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return dbPromise
}

function runTx<T>(
  storeNames: string | string[],
  mode: IDBTransactionMode,
  action: (tx: IDBTransaction) => IDBRequest<T>
): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeNames, mode)
        const req = action(tx)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
        tx.onerror = () => reject(tx.error)
      })
  )
}

export function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8)
  return `${prefix}_${Date.now()}_${rand}`
}

// --- 保護者アカウント & 子どもプロフィール ---

export async function ensureDefaultParent(): Promise<ParentAccount> {
  const all = await runTx<ParentAccount[]>(STORES.parentAccounts, 'readonly', (tx) =>
    tx.objectStore(STORES.parentAccounts).getAll()
  )
  if (all.length > 0) return all[0]

  const parent: ParentAccount = {
    id: 'parent_local_default',
    displayName: 'ほごしゃアカウント',
    createdAt: Date.now(),
  }
  await runTx(STORES.parentAccounts, 'readwrite', (tx) =>
    tx.objectStore(STORES.parentAccounts).put(parent)
  )
  return parent
}

export async function listChildProfiles(): Promise<ChildProfile[]> {
  const all = await runTx<ChildProfile[]>(STORES.childProfiles, 'readonly', (tx) =>
    tx.objectStore(STORES.childProfiles).getAll()
  )
  return all.sort((a, b) => a.createdAt - b.createdAt)
}

export async function saveChildProfile(profile: ChildProfile): Promise<void> {
  await runTx(STORES.childProfiles, 'readwrite', (tx) =>
    tx.objectStore(STORES.childProfiles).put(profile)
  )
}

export async function deleteChildProfile(childId: string): Promise<void> {
  const recordings = await listRecordingsByChild(childId)
  for (const rec of recordings) {
    await deletePracticeRecording(rec.id)
  }
  await runTx(STORES.childProfiles, 'readwrite', (tx) =>
    tx.objectStore(STORES.childProfiles).delete(childId)
  )
}

export function getActiveChildId(): string | null {
  return localStorage.getItem(ACTIVE_CHILD_KEY)
}

export function setActiveChildId(childId: string): void {
  localStorage.setItem(ACTIVE_CHILD_KEY, childId)
}

// --- お手本動画 ---

export async function listReferenceVideos(): Promise<ReferenceVideo[]> {
  const all = await runTx<ReferenceVideo[]>(STORES.referenceVideos, 'readonly', (tx) =>
    tx.objectStore(STORES.referenceVideos).getAll()
  )
  return all.sort((a, b) => b.createdAt - a.createdAt)
}

export async function getReferenceVideo(id: string): Promise<ReferenceVideo | undefined> {
  return runTx<ReferenceVideo | undefined>(STORES.referenceVideos, 'readonly', (tx) =>
    tx.objectStore(STORES.referenceVideos).get(id)
  )
}

export async function saveReferenceVideo(video: ReferenceVideo, blob?: Blob): Promise<void> {
  const db = await openDB()
  await new Promise<void>((resolve, reject) => {
    const stores = blob
      ? [STORES.referenceVideos, STORES.mediaBlobs]
      : [STORES.referenceVideos]
    const tx = db.transaction(stores, 'readwrite')
    tx.objectStore(STORES.referenceVideos).put(video)
    if (blob) {
      tx.objectStore(STORES.mediaBlobs).put({ id: video.id, blob })
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function deleteReferenceVideo(id: string): Promise<void> {
  const allRecs = await runTx<PracticeRecording[]>(
    STORES.practiceRecordings,
    'readonly',
    (tx) => tx.objectStore(STORES.practiceRecordings).getAll()
  )
  const related = allRecs.filter((r) => r.referenceVideoId === id)
  const db = await openDB()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [STORES.referenceVideos, STORES.practiceRecordings, STORES.mediaBlobs],
      'readwrite'
    )
    tx.objectStore(STORES.referenceVideos).delete(id)
    tx.objectStore(STORES.mediaBlobs).delete(id)
    for (const r of related) {
      tx.objectStore(STORES.practiceRecordings).delete(r.id)
      tx.objectStore(STORES.mediaBlobs).delete(r.id)
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

// --- 自分の録画 ---

export async function listRecordingsByChild(childId: string): Promise<PracticeRecording[]> {
  const all = await runTx<PracticeRecording[]>(
    STORES.practiceRecordings,
    'readonly',
    (tx) => tx.objectStore(STORES.practiceRecordings).index('childId').getAll(childId)
  )
  return all.sort((a, b) => b.createdAt - a.createdAt)
}

export async function getPracticeRecording(
  id: string
): Promise<PracticeRecording | undefined> {
  return runTx<PracticeRecording | undefined>(
    STORES.practiceRecordings,
    'readonly',
    (tx) => tx.objectStore(STORES.practiceRecordings).get(id)
  )
}

export async function savePracticeRecording(
  recording: PracticeRecording,
  blob: Blob
): Promise<void> {
  const db = await openDB()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORES.practiceRecordings, STORES.mediaBlobs], 'readwrite')
    tx.objectStore(STORES.practiceRecordings).put(recording)
    tx.objectStore(STORES.mediaBlobs).put({ id: recording.id, blob })
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function deletePracticeRecording(id: string): Promise<void> {
  const db = await openDB()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORES.practiceRecordings, STORES.mediaBlobs], 'readwrite')
    tx.objectStore(STORES.practiceRecordings).delete(id)
    tx.objectStore(STORES.mediaBlobs).delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function getMediaBlob(id: string): Promise<Blob | undefined> {
  const record = await runTx<{ id: string; blob: Blob } | undefined>(
    STORES.mediaBlobs,
    'readonly',
    (tx) => tx.objectStore(STORES.mediaBlobs).get(id)
  )
  return record?.blob
}

export async function updatePracticeRecording(recording: PracticeRecording): Promise<void> {
  await runTx(STORES.practiceRecordings, 'readwrite', (tx) =>
    tx.objectStore(STORES.practiceRecordings).put(recording)
  )
}

export async function getReferenceAnalysis(
  referenceId: string
): Promise<ReferenceAnalysisCache | undefined> {
  return runTx<ReferenceAnalysisCache | undefined>(
    STORES.referenceAnalysis,
    'readonly',
    (tx) => tx.objectStore(STORES.referenceAnalysis).get(referenceId)
  )
}

export async function saveReferenceAnalysis(
  cache: ReferenceAnalysisCache
): Promise<void> {
  await runTx(STORES.referenceAnalysis, 'readwrite', (tx) =>
    tx.objectStore(STORES.referenceAnalysis).put(cache)
  )
}
