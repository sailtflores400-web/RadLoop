import { readdirSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import SwaggerParser from '@apidevtools/swagger-parser'
import { forbiddenImport } from './dependencies'
import ts from 'typescript'
import { yamlContract } from './contract'
import { httpApi as api } from '../src/contracts/phase2'
import { listInputs } from '../src/contracts/filters'
const failures: string[] = []
const modules = new Set<string>()
function walk(dir: string) {
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    const path = posix.join(dir, file.name)
    if (file.isDirectory()) {
      if (path !== 'src/mocks') walk(path)
      continue
    }
    if (!/\.tsx?$/.test(path)) continue
    const code = readFileSync(path, 'utf8')
    const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true)
    const services = path.startsWith('src/services/')
    function visit(n: ts.Node) {
      if (ts.isStringLiteralLike(n)) {
        const violation = forbiddenImport(path, n.text)
        if (violation) failures.push(path + ' ' + violation)
        if (/Radloop8|RL-10001|13800000001|RL2026/.test(n.text)) failures.push(path + ' 发现内嵌演示数据')
      }
      if (ts.isIdentifier(n) && n.text === 'sessionStorage' && path !== 'src/stores/session.ts')
        failures.push(path + ' 不允许持久化业务数据')
      if (ts.isIdentifier(n) && ['localStorage', 'indexedDB', 'fetch', 'XMLHttpRequest'].includes(n.text))
        failures.push(path + ' 使用受限数据源 ' + n.text)
      if (
        services &&
        ts.isCallExpression(n) &&
        ['at', 'call'].includes(n.expression.getText()) &&
        ts.isStringLiteral(n.arguments[0])
      )
        modules.add(n.arguments[0].text)
      ts.forEachChild(n, visit)
    }
    visit(source)
  }
}
walk('src')
const paths = new Set<string>()
for (const [op, e] of Object.entries(api)) {
  if (!modules.has(op)) failures.push('Service 未覆盖 ' + op)
  const route = e.method + ' ' + e.path
  if (paths.has(route)) failures.push('重复注册 ' + route)
  paths.add(route)
}
for (const path of Object.keys(listInputs))
  if (!paths.has('GET ' + path)) failures.push('列表契约未注册 ' + path)
if (readFileSync('contracts/openapi.yaml', 'utf8') !== yamlContract())
  failures.push('契约已过期，请执行 npm run contract')
if (failures.length) throw new Error(failures.join('\n'))
await SwaggerParser.validate('contracts/openapi.yaml')
console.log('Architecture and contract OK ·', modules.size, 'operations')
