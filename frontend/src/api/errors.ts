import axios from 'axios'
import { errorSchema } from '@/contracts/base'
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public requestId = '',
    public fieldErrors: Record<string, string> = {},
  ) {
    super(message)
  }
}
export function normalizeError(error: unknown) {
  if (error instanceof ApiError) return error
  if (axios.isAxiosError(error)) {
    const status = error.response?.status ?? 0
    const payload = errorSchema.safeParse(error.response?.data)
    if (payload.success) {
      const { code, message, requestId, fieldErrors } = payload.data
      return new ApiError(status, code, message, requestId, fieldErrors)
    }
    // A domain 404 above has the API error envelope. A bare 404 or 405 from
    // a static host indicates that this route is not served by the API.
    if (status === 404 || status === 405)
      return new ApiError(502, 'API_UNAVAILABLE', '服务不可用，请检查 API 地址或稍后重试')
    return new ApiError(
      status,
      'HTTP_ERROR',
      (
        {
          401: '会话已过期，请重新登录',
          403: '暂无访问权限',
          409: '数据已变更，请刷新后重试',
          422: '请检查必填项和输入格式',
        } as Record<number, string>
      )[status] ?? '服务不可用，请检查 API 地址或稍后重试',
    )
  }
  return new ApiError(500, 'UNKNOWN', error instanceof Error ? error.message : '服务异常')
}
