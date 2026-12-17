import { describe, it, expect } from 'vitest'
import { normalizeError } from '../../src/api/errors'

describe('正式 HTTP 响应与静态服务器错误', () => {
  it('业务 404 携带原始错误码和请求标识', () => {
    const data = {
      code: 'NOT_FOUND',
      message: '记录不存在或已移除',
      requestId: 'request-123',
      fieldErrors: {},
    }
    const err = normalizeError({ isAxiosError: true, response: { status: 404, data } })
    expect(err.status).toBe(404)
    expect(err.code).toBe(data.code)
    expect(err.requestId).toBe(data.requestId)
    expect(err.message).toBe(data.message)
  })
  it('静态服务器的普通 404 没有业务错误结构，应提示接口不可用', () => {
    const err = normalizeError({ isAxiosError: true, response: { status: 404, data: 'Not found' } })
    expect(err.status).toBe(502)
    expect(err.message).toContain('服务不可用')
  })
  it('422 返回具体字段及请求标识，409 保留后端冲突消息', () => {
    const body = {
      code: 'INVALID_FIELD',
      message: '请检查输入',
      requestId: 'trace-1',
      fieldErrors: { phone: '格式不正确' },
    }
    expect(
      normalizeError({ isAxiosError: true, response: { status: 422, data: body } }).fieldErrors,
    ).toEqual(body.fieldErrors)
    const conflict = {
      ...body,
      code: 'VERSION_CONFLICT',
      message: '记录已更新，请刷新后重试',
      fieldErrors: {},
    }
    expect(normalizeError({ isAxiosError: true, response: { status: 409, data: conflict } }).message).toBe(
      conflict.message,
    )
  })
})
