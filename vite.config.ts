import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import pkg from './package.json'

export default defineConfig({
  base: '/nationsub/',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [vue()],
  worker: { format: 'es' },
  build: { target: 'es2022' },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
})
