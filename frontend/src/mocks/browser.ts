import { setupWorker } from 'msw/browser'
import { createHandlers } from './handlers/http'
export async function startMock(base: string) {
  const worker = setupWorker(...createHandlers(base))
  await worker.start({
    quiet: true,
    onUnhandledRequest(request, print) {
      if (new URL(request.url).pathname.startsWith('/api/v1/')) print.error()
    },
  })
}
