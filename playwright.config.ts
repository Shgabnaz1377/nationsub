import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: { testIdAttribute: 'data-test', baseURL: 'http://localhost:4173/nationsub/', launchOptions: { executablePath: process.env.PW_CHROMIUM || undefined } },
  webServer: {
    // The mock worker is compiled in only for this build: CI never downloads models.
    command: 'VITE_MOCK_WORKER=1 npx vite build --outDir dist-e2e && npx vite preview --outDir dist-e2e --port 4173 --strictPort',
    url: 'http://localhost:4173/nationsub/',
    timeout: 120_000,
    reuseExistingServer: false,
  },
})
