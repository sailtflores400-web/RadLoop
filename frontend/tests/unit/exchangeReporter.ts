import type { Reporter } from 'vitest/reporters'
import { api, type Operation } from '../../src/contracts/api'

// Only count 2xx exchanges that passed both the actual MSW route and AJV validation
// against the exported YAML. A denied request alone cannot cover an operation.
export function exchangeReporter(enforce: boolean): Reporter {
  return {
    onTestRunEnd(files) {
      const touched = new Set<Operation>()
      for (const file of files)
        for (const test of file.children.allTests('passed')) {
          const { exchanges } = test.meta() as { exchanges?: Operation[] }
          exchanges?.forEach((op) => touched.add(op))
        }
      const all = Object.keys(api) as Operation[]
      const missing = all.filter((op) => !touched.has(op))
      console.log('OpenAPI · successful HTTP operations ' + touched.size + '/' + all.length)
      if (missing.length && enforce) throw new Error('未验证成功响应的操作 ' + missing.join(', '))
    },
  }
}
