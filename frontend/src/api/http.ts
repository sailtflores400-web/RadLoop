import axios from 'axios'
import { commandIdentity } from './idempotency'
import {
  httpApi as api,
  type HttpOperation as Operation,
  type HttpInput as Input,
  type HttpOutput as Output,
  type ById,
  type WithoutId,
} from '@/contracts/phase2'
import { normalizeError, ApiError } from './errors'
import { useSession } from '@/stores/session'
export const baseURL = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '')
const http = axios.create({ baseURL, timeout: 15000 })
export async function request<K extends Operation>(
  k: K,
  id: string | undefined,
  input: Input<K>,
  key?: string,
): Promise<Output<K>> {
  const endpoint = api[k]
  const { token, accessRevision } = useSession.getState()
  const stale = () =>
    token !== useSession.getState().token || accessRevision !== useSession.getState().accessRevision
  const url = endpoint.path.replace('{id}', encodeURIComponent(id ?? ''))
  const get = endpoint.method === 'GET'
  const headers: Record<string, string> = {}
  if (token && endpoint.access !== 'public') headers.Authorization = 'Bearer ' + token
  const command = get ? null : await commandIdentity(k, id, token, input, key)
  if (command) headers['Idempotency-Key'] = command.key
  let body: unknown = input
  if (k === 'upload') {
    const form = new FormData()
    form.append('file', (input as Input<'upload'>).file)
    body = form
  }
  const config = {
    url,
    method: endpoint.method,
    headers,
    params: get ? input : undefined,
    data: get ? undefined : body,
  }
  // Retrying the same transport failure retains the command key.
  for (let attempt = 0; ; attempt++) {
    try {
      if (stale()) throw new ApiError(401, 'SESSION_CHANGED', '会话已切换')
      const res = await http.request(config)
      if (stale()) throw new ApiError(401, 'SESSION_CHANGED', '会话已切换，请重新操作')
      const parsed = endpoint.output.safeParse(res.data?.data)
      if (!parsed.success || typeof res.data?.requestId !== 'string')
        throw new ApiError(502, 'CONTRACT_ERROR', '服务不可用，响应不符合接口契约')
      command?.settle()
      return parsed.data as Output<K>
    } catch (e) {
      if (stale()) throw new ApiError(401, 'SESSION_CHANGED', '原会话已结束')
      const err = normalizeError(e)
      if (!get && attempt === 0 && err.status === 0 && axios.isAxiosError(e) && e.code !== 'ERR_CANCELED')
        continue
      if (err.status === 0 || err.status >= 500) command?.retain()
      else command?.settle()
      if (err.status === 401 && endpoint.access !== 'public' && token === useSession.getState().token)
        useSession.getState().clear(true)
      throw err
    }
  }
}
type Args<K extends Operation> =
  {} extends Input<K>
    ? [input?: Input<K>, idempotencyKey?: string]
    : [input: Input<K>, idempotencyKey?: string]
export function call<K extends WithoutId>(k: K) {
  return (...[input, key]: Args<K>) => request(k, undefined, (input ?? {}) as Input<K>, key)
}
export function at<K extends ById>(k: K) {
  return (id: string, ...[input, key]: Args<K>) => request(k, id, (input ?? {}) as Input<K>, key)
}
