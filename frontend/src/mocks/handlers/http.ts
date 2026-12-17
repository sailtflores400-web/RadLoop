import { http, HttpResponse } from 'msw'
import { api, type Operation } from '@/contracts/api'
import { BusinessError, uid } from '../repositories/schema'
import { dispatch } from './dispatch'

async function digest(value: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(hash))
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')
}
async function asBase64(file: File) {
  if (file.size > 20 * 1024 * 1024) throw new BusinessError(422, 'FILE_SIZE', '文件不能超过 20 MB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384)
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(binary)
}
export function createHandlers(base = '/api/v1') {
  return (Object.keys(api) as Operation[])
    .sort((a, b) => Number(api[a].path.includes('{id}')) - Number(api[b].path.includes('{id}')))
    .map((k) => {
      const e = api[k]
      const method = { POST: http.post, GET: http.get, DELETE: http.delete, PATCH: http.patch }[e.method]
      return method(base + e.path.replace('{id}', ':id'), async ({ request, params }) => {
        const requestId = uid()
        try {
          const url = new URL(request.url)
          let input: unknown,
            body = '',
            fileBase64: string | undefined
          if (e.method === 'GET') input = Object.fromEntries(url.searchParams.entries())
          else if (k === 'upload') {
            const form = await request.formData().catch(() => null)
            const file = form?.get('file')
            if (!form || !file || typeof file === 'string' || Array.from(form.keys()).length !== 1)
              throw new BusinessError(422, 'INVALID_FILE', '请使用 file 字段单独上传一个文件')
            fileBase64 = await asBase64(file)
            body = JSON.stringify([file.name, file.type, fileBase64])
            input = { file }
          } else {
            body = await request.text()
            try {
              input = JSON.parse(body || '{}')
            } catch {
              throw new BusinessError(422, 'INVALID_JSON', '无法解析请求内容')
            }
          }
          const token = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? ''
          const key = request.headers.get('Idempotency-Key') ?? ''
          const data = await dispatch(k, input, {
            token,
            key,
            id: String(params.id ?? ''),
            requestId,
            fileBase64,
            fingerprint: body ? await digest(body) : '',
          })
          return HttpResponse.json({ data, requestId })
        } catch (error) {
          const e =
            error instanceof BusinessError
              ? error
              : new BusinessError(500, 'INTERNAL_ERROR', '服务异常，请稍后重试')
          if (e.status >= 500) console.error(error)
          return HttpResponse.json(
            { requestId, code: e.code, message: e.message, fieldErrors: e.fieldErrors },
            { status: e.status },
          )
        }
      })
    })
}
