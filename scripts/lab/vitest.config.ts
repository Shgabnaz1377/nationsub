import { defineConfig } from 'vitest/config'

// The translation lab (real models, gigabytes of downloads): `npm run lab:translate`. Never part of `npm test`.
export default defineConfig({
  test: { include: ['scripts/lab/**/*.lab.ts'], environment: 'node', testTimeout: 4 * 3600_000, fileParallelism: false, reporters: ['verbose'] },
})
