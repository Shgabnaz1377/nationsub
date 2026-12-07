// Can a web page on the app's origin download the mirrored files? Runs in a real browser on the Action runner.
// Informational: it never fails the run, it reports (job summary + annotations) so the app is only ever pointed at hosts that work.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

const repo = process.env.GITHUB_REPOSITORY
const origin = 'https://shgabnaz1377.github.io/nationsub/'
const manifest = JSON.parse(readFileSync(new URL('../mirror/models.json', import.meta.url), 'utf8'))
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8' })

const rows = []
const browser = await chromium.launch()
const page = await browser.newPage()
await page.goto(origin, { waitUntil: 'domcontentloaded' })
const tryFetch = (url, headers = {}) =>
  page.evaluate(async ([u, h]) => {
    try {
      const r = await fetch(u, { headers: h })
      const text = await r.text()
      return { ok: r.ok, status: r.status, bytes: text.length }
    } catch (e) {
      return { ok: false, error: String(e.message || e) }
    }
  }, [url, headers])

for (const m of manifest.models) {
  let assets
  try {
    assets = JSON.parse(gh('api', `repos/${repo}/releases/tags/${m.tag}`)).assets
  } catch {
    rows.push({ route: 'release', tag: m.tag, result: 'release not found (run the mirror first)' })
    continue
  }
  const notice = assets.find((a) => a.name === 'NOTICE.txt')
  if (!notice) continue
  const direct = await tryFetch(`https://github.com/${repo}/releases/download/${m.tag}/NOTICE.txt`)
  rows.push({ route: 'github.com/…/releases/download (the normal link)', tag: m.tag, ...direct })
  const viaApi = await tryFetch(`https://api.github.com/repos/${repo}/releases/assets/${notice.id}`, { Accept: 'application/octet-stream' })
  rows.push({ route: 'api.github.com/…/releases/assets/ID (octet-stream)', tag: m.tag, ...viaApi })
}
// candidates for a fallback that WOULD work from a page
rows.push({ route: 'raw.githubusercontent.com (file in the repo)', tag: '-', ...(await tryFetch(`https://raw.githubusercontent.com/${repo}/main/mirror/models.json`)) })
rows.push({ route: 'GitHub Pages (same site)', tag: '-', ...(await tryFetch(`${origin}favicon.svg`)) })
await browser.close()

const verdict = (route) => {
  const r = rows.filter((x) => x.route.startsWith(route))
  return r.length && r.every((x) => x.ok) ? 'WORKS from a browser' : 'BLOCKED from a browser'
}
const lines = [
  '### Can a web page on the app origin download these files?',
  `Origin used: ${origin}`,
  '',
  '| Route | Release | Result |',
  '|---|---|---|',
  ...rows.map((r) => `| ${r.route} | ${r.tag} | ${r.ok ? `OK (HTTP ${r.status}, ${r.bytes} bytes)` : `FAILED: ${r.error ?? r.result ?? 'HTTP ' + r.status}`} |`),
  '',
  `**Release downloads (github.com link): ${verdict('github.com')}**`,
  `**Release downloads (API route): ${verdict('api.github.com')}**`,
  `**raw.githubusercontent.com: ${verdict('raw.githubusercontent.com')}**`,
]
console.log(lines.join('\n'))
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n', { flag: 'a' })
console.log(`::notice title=CORS probe::releases(github.com)=${verdict('github.com')}; releases(API)=${verdict('api.github.com')}; raw=${verdict('raw.githubusercontent.com')}`)
