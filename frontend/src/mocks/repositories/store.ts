import { openDB, type DBSchema } from 'idb'
import type { DB } from './schema'
import { decodeSnapshot, encodeSnapshot, type Snapshot } from './identity'
import { createSeed } from '../fixtures/seed'
interface Storage extends DBSchema {
  state: { key: string; value: Snapshot | DB }
  attachments: { key: string; value: string }
}
const open = () =>
  openDB<Storage>('radloop-phase1', 2, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('state')) db.createObjectStore('state')
      if (!db.objectStoreNames.contains('attachments')) db.createObjectStore('attachments')
    },
    blocking(_version, _next, event) {
      ;(event.target as IDBDatabase).close()
      storage = undefined
    },
    terminated() {
      storage = undefined
    },
  })
let storage: ReturnType<typeof open> | undefined
function upgradeSnapshot(db: DB) {
  db.reportLinks ??= []
  for (const pub of db.publications)
    pub.publisherName ??= db.users.find((u) => u.id === pub.publisherId)?.name ?? '原发布医生'
  for (const rel of db.responsibilities) {
    rel.changedBy ??= null
    rel.reason ??= '历史责任记录'
  }
  for (const r of db.rounds) r.resultUnderReview ??= false
  for (const v of db.caseVersions)
    v.reportVersionIds ??= v.reportIds.flatMap((id) => {
      const version = db.reportVersions.find(
        (d) => d.reportId === id && Date.parse(d.createdAt) <= Date.parse(v.createdAt),
      )
      return version ? [version.id] : []
    })
  return db
}
// Serialize business changes, idempotency data and staged files within a single native
// transaction. Binary payloads live separately so table refreshes never clone all uploads.
export async function transaction<T>(apply: (db: DB) => T, write = true, downloadId?: string): Promise<T> {
  const database = await (storage ??= open())
  const tx = database.transaction(['state', 'attachments'], 'readwrite')
  const state = tx.objectStore('state')
  const attachments = tx.objectStore('attachments')
  try {
    const previous = await state.get('v1')
    const db = previous ? upgradeSnapshot(decodeSnapshot(previous)) : createSeed()
    const fileIds = write ? db.files.map((f) => f.id) : []
    if (downloadId && !db.fileData[downloadId]) {
      const data = await attachments.get(downloadId)
      if (data) db.fileData[downloadId] = data
    }
    const result = apply(db)
    if (write || !previous) {
      for (const id of fileIds) if (!db.files.some((f) => f.id === id)) await attachments.delete(id)
      // Legacy snapshots contained payloads. Move these along with any new upload.
      for (const [id, content] of Object.entries(db.fileData)) await attachments.put(content, id)
      const snapshot = encodeSnapshot(db)
      snapshot.fileData = {}
      await state.put(snapshot, 'v1')
    }
    await tx.done
    return result
  } catch (error) {
    try {
      tx.abort()
    } catch {
      /* already aborted by IndexedDB */
    }
    await tx.done.catch(() => undefined)
    throw error
  }
}
export function resetSnapshot(db: DB) {
  const seed = createSeed()
  Object.assign(db, seed)
}
