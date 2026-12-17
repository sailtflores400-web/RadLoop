import { expect, it } from 'vitest'
import { forbiddenImport } from '../../scripts/dependencies'

it('界面和服务禁止访问模拟数据、仓储和直接请求依赖，包括别名、动态路径和资源后缀', () => {
  for (const source of ['src/services/todos.ts', 'src/pages/auth/Login.tsx']) {
    for (const path of [
      '@/mocks/fixtures/seed',
      '/src/mocks/domain/system',
      '@/api/../mocks/browser?raw',
      '../mocks/repositories/identity.ts',
      'idb',
      'msw/browser',
      'axios',
      'axios/index.js',
      '/api/v1/patients',
    ])
      expect(forbiddenImport(source, path), source + ' ' + path).not.toBeNull()
  }
  expect(forbiddenImport('src/main.tsx', './mocks/browser')).toBeNull()
  expect(forbiddenImport('src/pages/admin/Users.tsx', '../../api/http')).not.toBeNull()
  expect(forbiddenImport('src/pages/admin/Users.tsx', '@/services')).toBeNull()
})
it('按真实模块位置区分分页帮助函数和界面层', () => {
  const service = 'src/services/accounts.ts'
  for (const path of ['./pages', '@/services/pages', './pages.ts', '../api/http'])
    expect(forbiddenImport(service, path)).toBeNull()
  for (const path of [
    '../pages',
    '@/pages/admin/Users',
    '/src/components/forms',
    '../services/../stores/session',
    '../hooks/data',
  ])
    expect(forbiddenImport(service, path)).not.toBeNull()
})
