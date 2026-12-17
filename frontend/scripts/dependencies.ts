import { posix } from 'node:path'

// Resolve local imports relative to their importer before classifying layers.
// A pagination helper named ./pages within services is not a component in src/pages.
export function localModule(importer: string, specifier: string) {
  const path = specifier.split(/[?#]/, 1)[0].replaceAll('\\', '/')
  if (path.startsWith('@/')) return posix.normalize('src/' + path.slice(2))
  if (path.startsWith('.')) return posix.join(posix.dirname(importer), path)
  if (path.startsWith('/src/')) return posix.normalize(path.slice(1))
  return path
}
export function forbiddenImport(importer: string, specifier: string): string | null {
  const target = localModule(importer, specifier)
  const service = importer.startsWith('src/services/')
  const infrastructure = importer.startsWith('src/api/') || importer === 'src/main.tsx'
  if (
    /(^|\/)(mocks|fixtures|repositories|msw|idb)(\/|\.|$)/.test(target) &&
    !(importer === 'src/main.tsx' && specifier === './mocks/browser')
  )
    return '引用了模拟实现 ' + specifier
  if (
    !infrastructure &&
    (/^axios(?:\/|$)/.test(target) ||
      specifier.includes('/api/v1') ||
      specifier.includes('VITE_API_BASE_URL'))
  )
    return '绕过 HTTP 层'
  if (!infrastructure && !service && /(^|\/)api\/http(?:\.ts)?$/.test(target))
    return '应通过 Service 访问接口'
  if (service && /^src\/(pages|components|stores|hooks|router|layouts)(\/|\.|$)/.test(target))
    return 'Service 不可依赖界面状态 ' + specifier
  return null
}
