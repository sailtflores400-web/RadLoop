import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'
import { exchangeReporter } from './tests/unit/exchangeReporter'
export default defineConfig(({ mode }) => ({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    execArgv: process.allowedNodeEnvironmentFlags.has('--no-experimental-webstorage')
      ? ['--no-experimental-webstorage']
      : [],
    include: ['tests/unit/**/*.test.ts'],
    testTimeout: 20000,
    reporters: ['default', exchangeReporter(mode === 'contract')],
  },
}))
