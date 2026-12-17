import { api, type Operation, type Payload, type Output } from '@/contracts/api'
import { permissionsByRole, patientCommands } from '@/contracts/rules'
import { id as idSchema } from '@/contracts/base'
import type { Me } from '@/contracts/access'
import { transaction } from '../repositories/store'
import { allow, BusinessError, ensure, uid, type DB } from '../repositories/schema'
import { can, log, sessionUser, type Context, type Handlers } from '../domain/context'
import { authHandlers, userHandlers } from '../domain/auth'
import { dutyHandlers } from '../domain/duty'
import { responsibilityHandlers } from '../domain/responsibilities'
import { caseHandlers } from '../domain/cases'
import { followupHandlers } from '../domain/followups'
import { coordinationHandlers } from '../domain/coordination'
import { reportHandlers } from '../domain/reports'
import { auditHandlers } from '../domain/audit'
import { dashboardHandlers } from '../domain/dashboard'
import { systemHandlers } from '../domain/system'
import { advanceJobs } from '../domain/inference'
export const handlers: Handlers<Operation> = {
  ...authHandlers,
  ...userHandlers,
  ...dutyHandlers,
  ...responsibilityHandlers,
  ...caseHandlers,
  ...followupHandlers,
  ...coordinationHandlers,
  ...reportHandlers,
  ...auditHandlers,
  ...dashboardHandlers,
  ...systemHandlers,
}

export interface RequestContext {
  token: string
  id: string
  key: string
  requestId: string
  fileBase64?: string
  fingerprint: string
}
function run<K extends Operation>(db: DB, k: K, input: unknown, meta: RequestContext): Output<K> {
  const endpoint = api[k],
    write = endpoint.method !== 'GET'
  const auth = endpoint.access !== 'public'
  const me = auth ? sessionUser(db, meta.token) : undefined
  const ctx: Context = {
    db,
    me: me as Me,
    token: meta.token,
    requestId: meta.requestId,
    fileBase64: meta.fileBase64,
  }
  if (me) {
    if (me.forceChange) allow(['me', 'changePassword', 'logout'].includes(k), '请先修改首次登录密码')
    if (endpoint.roles) allow(endpoint.roles.includes(me.role))
    if (me.role === 'PATIENT') for (const permission of patientCommands[k] ?? []) can(ctx, permission)
    const required = permissionsByRole[k]?.[me.role]
    if (required) allow(required.some((p) => me.permissions.includes(p)))
    if (endpoint.access !== 'session' && endpoint.access !== 'public') can(ctx, endpoint.access)
  }
  if (endpoint.path.includes('{id}') && !idSchema.safeParse(meta.id).success)
    throw new BusinessError(422, 'INVALID_PATH', '无效的资源编号')
  const parsed = endpoint.input.safeParse(input)
  if (!parsed.success) {
    const fields = Object.fromEntries(
      parsed.error.issues.map((e) => [e.path.join('.') || 'body', e.message]),
    )
    throw new BusinessError(422, 'VALIDATION_ERROR', '请检查提交字段与格式', fields)
  }
  if (
    endpoint.method === 'GET' &&
    'from' in parsed.data &&
    'to' in parsed.data &&
    parsed.data.from &&
    parsed.data.to &&
    parsed.data.from > parsed.data.to
  )
    throw new BusinessError(422, 'INVALID_RANGE', '筛选起始日期不能晚于结束日期')
  const cacheKey = [me?.id ?? 'public', me?.role ?? 'anon', k, meta.id, meta.key].join(':')
  if (write) {
    ensure(
      meta.key.length >= 8 && meta.key.length <= 128,
      '写请求缺少有效的幂等标识',
      'IDEMPOTENCY_REQUIRED',
      422,
    )
    const cached = db.idempotency[cacheKey]
    if (cached && Date.now() - cached.at < 86400000) {
      ensure(
        cached.fingerprint === meta.fingerprint,
        '同一幂等标识不能对应不同的请求内容',
        'IDEMPOTENCY_CONFLICT',
      )
      return structuredClone(cached.data) as Output<K>
    }
  }
  if (['job', 'jobs', 'findings', 'finding', 'dashboard', 'monitor'].includes(k)) advanceJobs(db)
  const data = handlers[k](ctx, parsed.data as Payload<K>, meta.id)
  const validated = endpoint.output.safeParse(data)
  if (!validated.success) {
    console.error('响应契约冲突', k, validated.error.issues)
    throw new BusinessError(500, 'RESPONSE_INVALID', '服务返回数据格式不匹配')
  }
  if (write) {
    for (const key of Object.keys(db.idempotency))
      if (db.idempotency[key].at < Date.now() - 86400000) delete db.idempotency[key]
    db.idempotency[cacheKey] = {
      fingerprint: meta.fingerprint,
      data: structuredClone(validated.data),
      at: Date.now(),
    }
  }
  return validated.data as Output<K>
}
export async function dispatch<K extends Operation>(k: K, input: unknown, meta: RequestContext) {
  const mutating =
    api[k].method !== 'GET' || ['job', 'jobs', 'findings', 'finding', 'dashboard', 'monitor'].includes(k)
  try {
    return await transaction(
      (db) => run(db, k, input, meta),
      mutating,
      k === 'download' ? meta.id : undefined,
    )
  } catch (err) {
    if (meta.token && err instanceof BusinessError && [403, 409, 500].includes(err.status)) {
      await transaction((db) => {
        if (!db.sessions[meta.token]) return
        const me = sessionUser(db, meta.token)
        log(
          { db, me, token: meta.token, requestId: meta.requestId || uid() },
          '操作被拒绝',
          k,
          'ERROR',
          err.code,
        )
      }).catch(() => undefined)
    }
    throw err
  }
}
