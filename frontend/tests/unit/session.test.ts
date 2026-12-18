import { expect, it, vi } from 'vitest'
import { useSession } from '../../src/stores/session'
import { request } from '../../src/api/http'

const transport = vi.hoisted(() => vi.fn())
vi.mock('axios', () => ({ default: { create: () => ({ request: transport }), isAxiosError: () => false } }))
it('换号或责任收回后丢弃已在途的成功响应', async () => {
  for (const reset of [
    () => useSession.getState().open(crypto.randomUUID()),
    () => useSession.getState().forgetAccess(),
  ]) {
    useSession.getState().open(crypto.randomUUID())
    let complete: () => void = () => {}
    transport.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = () => resolve({ data: { data: [], requestId: 'test' } })
        }),
    )
    const old = request('inbox', undefined, {})
    reset()
    complete()
    await expect(old).rejects.toMatchObject({ code: 'SESSION_CHANGED' })
  }
  useSession.getState().clear()
})
