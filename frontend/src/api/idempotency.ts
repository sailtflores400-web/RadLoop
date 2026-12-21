import type { HttpOperation as Operation } from '@/contracts/phase2'

const uncertain = new Map<string, { key: string; until: number }>()
export async function fingerprint(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

// A lost response can mean a committed command. A manual retry with the same payload
// in this tab must follow the automatic retry's key. Do not retain the request body.
export async function commandIdentity(
  operation: Operation,
  id: string | undefined,
  token: string | null,
  input: unknown,
  explicit?: string,
) {
  for (const [key, item] of uncertain) if (item.until < Date.now()) uncertain.delete(key)
  const file = (input as { file?: File }).file
  const payload = file ? [file.name, file.type, await fingerprint(await file.arrayBuffer())] : input
  const hash = await fingerprint(
    new TextEncoder().encode(JSON.stringify([operation, id, token, payload])).buffer,
  )
  const key = explicit ?? uncertain.get(hash)?.key ?? crypto.randomUUID()
  return {
    key,
    settle() {
      if (uncertain.get(hash)?.key === key) uncertain.delete(hash)
    },
    retain() {
      uncertain.set(hash, { key, until: Date.now() + 15 * 60 * 1000 })
    },
  }
}
