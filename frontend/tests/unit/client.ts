import 'fake-indexeddb/auto'
import { verifyRelations } from './invariants'
import { validateExchange } from './openapi'
import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'vitest'
import { setupServer } from 'msw/node'
import { api, type Input, type Operation, type Output } from '../../src/contracts/api'
import { errorSchema } from '../../src/contracts/base'
import { createHandlers } from '../../src/mocks/handlers/http'
import { transaction, resetSnapshot } from '../../src/mocks/repositories/store'

export const root = 'http://127.0.0.1:17111/api/v1'
export const server = setupServer(...createHandlers(root))
const exchanged = new Set<Operation>()
export function setup() {
  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
  beforeEach(() => {
    exchanged.clear()
    return transaction((db) => resetSnapshot(db))
  })
  afterEach(async ({ task }) => {
    await transaction(verifyRelations, false)
    Object.assign(task.meta, { exchanges: [...exchanged] })
  })
  afterAll(() => server.close())
}
export async function send(
  op: Operation,
  token = '',
  input: unknown = {},
  id = '',
  key: string = crypto.randomUUID(),
) {
  const e = api[op],
    url = new URL(root + e.path.replace('{id}', id))
  const headers: Record<string, string> = { Authorization: 'Bearer ' + token, 'Idempotency-Key': key }
  let body: BodyInit | undefined
  if (e.method === 'GET') {
    for (const [k, v] of Object.entries(input as object)) url.searchParams.set(k, String(v))
  } else if (op === 'upload' && input instanceof FormData) {
    body = input
  } else if (op === 'upload') {
    const data = new FormData()
    data.append('file', (input as { file: File }).file)
    body = data
  } else {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(input)
  }
  const res = await fetch(url, { method: e.method, headers, body })
  const payload = await res.json()
  validateExchange(op, input, id, key, res.status, payload)
  expect(payload.requestId).toBeTruthy()
  if (!res.ok) errorSchema.parse(payload)
  else {
    e.output.parse(payload.data)
    exchanged.add(op)
  }
  return { status: res.status, ...payload }
}
export async function ok<K extends Operation>(
  op: K,
  token = '',
  input: Input<K> = {} as Input<K>,
  id = '',
  key?: string,
): Promise<Output<K>> {
  const res = await send(op, token, input, id, key)
  expect(res.status, op + ' ' + JSON.stringify(res)).toBe(200)
  return res.data
}
export const login = async (account: string, password = 'Radloop8') =>
  (await ok('login', '', { account, password, method: 'PASSWORD' })).token
