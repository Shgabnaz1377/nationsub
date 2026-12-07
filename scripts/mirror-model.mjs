// Copy every file of one model from Hugging Face (pinned revision) into a GitHub Release, verifying sha256.
// Usage (in the Action): node scripts/mirror-model.mjs <release-tag>     env: GH_TOKEN, GITHUB_REPOSITORY, FORCE=true|false
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MAX_ASSET_BYTES, alreadyMirrored, downloadVerified, hubUrl, releaseNotes } from './lib/mirror-lib.mjs'

const tag = process.argv[2]
const manifest = JSON.parse(readFileSync(new URL('../mirror/models.json', import.meta.url), 'utf8'))
const model = manifest.models.find((m) => m.tag === tag)
if (!model) throw new Error(`Unknown tag ${tag}`)
const repo = process.env.GITHUB_REPOSITORY
const force = process.env.FORCE === 'true'
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const retry = async (label, fn, n = 4) => {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (e) {
      if (i >= n) throw e
      console.log(`${label} failed (${e.message}); retry ${i}/${n - 1}`)
      await new Promise((r) => setTimeout(r, 5000 * i))
    }
  }
}

for (const f of model.files) if (f.size >= MAX_ASSET_BYTES) throw new Error(`${f.path} is ${f.size} bytes: GitHub allows under 2 GiB per asset`)

const dir = join(process.env.RUNNER_TEMP ?? '/tmp', 'mirror', tag)
mkdirSync(dir, { recursive: true })

// the release (one per model)
let release = null
try {
  release = JSON.parse(gh('release', 'view', tag, '--repo', repo, '--json', 'assets'))
} catch {
  /* not there yet */
}
if (!release) {
  const notes = join(dir, 'notes.md')
  writeFileSync(notes, releaseNotes(model))
  gh('release', 'create', tag, '--repo', repo, '--title', `Model mirror: ${model.name}`, '--notes-file', notes, '--latest=false')
  release = { assets: [] }
}
const done = force ? new Set() : alreadyMirrored(model, release.assets)

let uploaded = 0
for (const f of model.files) {
  if (done.has(f.asset)) {
    console.log(`skip   ${f.asset} (already in the release, same size)`)
    continue
  }
  const dest = join(dir, f.asset)
  console.log(`fetch  ${f.path}  (${(f.size / 1e6).toFixed(1)} MB)`)
  await retry(`download ${f.path}`, () => downloadVerified(hubUrl(model, f.path), dest, f))
  console.log(`verify ok  sha256 ${f.sha256.slice(0, 12)}…`)
  await retry(`upload ${f.asset}`, async () => gh('release', 'upload', tag, dest, '--repo', repo, '--clobber'))
  uploaded++
}

// NOTICE and a manifest slice travel with every release
copyFileSync(new URL(`../mirror/notices/NOTICE-${tag}.txt`, import.meta.url), join(dir, 'NOTICE.txt'))
writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ schema: manifest.schema, models: [model] }, null, 2) + '\n')
gh('release', 'upload', tag, join(dir, 'NOTICE.txt'), join(dir, 'manifest.json'), '--repo', repo, '--clobber')

// final check: every expected asset is present with the right size
const after = JSON.parse(gh('release', 'view', tag, '--repo', repo, '--json', 'assets')).assets
const have = new Map(after.map((a) => [a.name, a.size]))
const bad = model.files.filter((f) => have.get(f.asset) !== f.size)
if (bad.length || !have.has('NOTICE.txt')) throw new Error(`Release ${tag} is incomplete: ${bad.map((b) => b.asset).join(', ') || 'NOTICE.txt'}`)
console.log(`\n${tag}: ${model.files.length} files verified, ${uploaded} uploaded this run, NOTICE.txt present.`)
if (process.env.GITHUB_STEP_SUMMARY)
  writeFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${tag}\n${model.files.length} files, ${uploaded} uploaded, all sha256 verified against ${model.id}@${model.revision.slice(0, 8)}\n`, { flag: 'a' })
