// Usage: node scripts/restore-layout.mjs <folder with the downloaded release assets> <output folder> [release-tag,...]
// Verifies every file against mirror/models.json (size + sha256) and lays them out for a static web host.
import { readFileSync } from 'node:fs'
import { restoreLayout } from './lib/restore-lib.mjs'

const [src, out, tags] = process.argv.slice(2)
if (!src || !out) {
  console.error('Usage: node scripts/restore-layout.mjs <downloaded assets folder> <output folder> [tag,tag]')
  process.exit(2)
}
const manifest = JSON.parse(readFileSync(new URL('../mirror/models.json', import.meta.url), 'utf8'))
const { copied, problems } = await restoreLayout(manifest, src, out, { only: tags ? tags.split(',') : undefined })
console.log(`${copied} files verified (size + sha256) and placed in ${out}`)
if (problems.length) {
  console.error('\nProblems:\n  ' + problems.join('\n  '))
  process.exit(1)
}
console.log('Upload that folder to any static host that sends CORS headers, then set MODEL_HOST (see README).')
