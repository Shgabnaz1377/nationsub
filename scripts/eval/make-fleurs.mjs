// Builds a test clip of REAL human Persian speech from Google's FLEURS dataset (fa_ir, CC BY 4.0): read sentences by
// several speakers, joined with pauses. The reference timing is where the speech really is in each recording (the
// leading and trailing silence is cut with ffmpeg at -40 dB, so it is exact to ~10 ms); the reference text is FLEURS'
// own transcription. Read news-style sentences, not film dialogue: good for comparing models and pipelines, not a
// substitute for real film clips.
//
//   node scripts/eval/make-fleurs.mjs <fleurs dir with test.tsv and audio/test/*.wav> <out folder> [--n 30] [--skip 0] [--en <en_us test.tsv>]
//
// FLEURS is n-way parallel (the same sentence id in every language), so with --en the English sentences become
// ref.en.srt (a translation reference written by FLEURS' translators, with the Persian cue times).
//
// The data is downloaded by the workflow (.github/workflows/quality-eval.yml); nothing of it is committed.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [src, out] = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !['--n', '--skip', '--en'].includes(all[i - 1]))
if (!src || !out) {
  console.error('usage: node scripts/eval/make-fleurs.mjs <fleurs dir> <out folder> [--n 30] [--skip 0]')
  process.exit(2)
}
const opt = (k, d) => {
  const i = process.argv.indexOf(k)
  return i > 0 ? Number(process.argv[i + 1]) : d
}
const N = opt('--n', 30)
const SKIP = opt('--skip', 0)
const RATE = 16000
// FLEURS tsv: id, file name, raw transcription, normalised transcription, characters, samples, gender
const rows = readFileSync(join(src, 'test.tsv'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => l.split('\t'))
  .filter((r) => r.length >= 3)
// one recording per sentence id (FLEURS has several speakers per sentence)
const seen = new Set()
const picked = []
for (const r of rows) {
  if (seen.has(r[0])) continue
  seen.add(r[0])
  const wav = [join(src, 'audio', 'test', r[1]), join(src, 'test', r[1]), join(src, r[1])].find(existsSync)
  if (!wav) continue
  picked.push({ id: r[0], wav, text: r[2] })
}
const use = picked.slice(SKIP)
if (!use.length) throw new Error('no FLEURS recordings found under ' + src)
mkdirSync(out, { recursive: true })
const tmp = join(out, '.parts')
mkdirSync(tmp, { recursive: true })
const probe = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim())
const ts = (t) => {
  const ms = Math.round(t * 1000)
  const p = (n, w = 2) => String(n).padStart(w, '0')
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`
}

const pauses = [0.6, 1.2, 0.4, 2.0, 0.8, 1.5]
let t = 1.5
const parts = []
const cues = []
for (const [i, u] of use.entries()) {
  if (cues.length >= N) break
  const clean = join(tmp, `${i}.wav`)
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', u.wav, '-af', 'silenceremove=start_periods=1:start_threshold=-40dB,areverse,silenceremove=start_periods=1:start_threshold=-40dB,areverse', '-ar', String(RATE), '-ac', '1', clean])
  let d = NaN
  try {
    d = probe(clean)
  } catch {
    /* an empty file after trimming */
  }
  // a recording that is all below -40 dB, or longer than one Whisper input, is skipped
  if (!Number.isFinite(d) || d < 0.5 || d > 28) continue
  parts.push({ file: clean, at: t })
  cues.push({ id: u.id, start: t, end: t + d, text: u.text })
  t += d + pauses[cues.length % pauses.length]
}
const total = t + 2
const inputs = parts.flatMap((p) => ['-i', p.file])
const filter = `${parts.map((p, i) => `[${i}:a]adelay=${Math.round(p.at * 1000)}:all=1[d${i}]`).join(';')};${parts.map((_, i) => `[d${i}]`).join('')}amix=inputs=${parts.length}:normalize=0:duration=longest,apad=whole_dur=${total.toFixed(3)}[out]`
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...inputs, '-filter_complex', filter, '-map', '[out]', '-ar', String(RATE), '-ac', '1', join(out, 'clip.wav')])
// A FLEURS sentence is often longer than a subtitle; the reference is one cue per sentence, which is fine for WER and
// for where speech starts, but cue-to-cue start errors inside a long sentence are not meaningful (see baseline.md).
writeFileSync(join(out, 'ref.fa.srt'), cues.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c.text}\n`).join('\n'))
const enAt = process.argv.indexOf('--en')
if (enAt > 0) {
  const en = new Map(readFileSync(process.argv[enAt + 1], 'utf8').split('\n').map((l) => l.split('\t')).filter((r) => r.length >= 3).map((r) => [r[0], r[2]]))
  const both = cues.filter((c) => en.has(c.id))
  writeFileSync(join(out, 'ref.en.srt'), both.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${en.get(c.id)}\n`).join('\n'))
  console.log(`  English reference for ${both.length} of ${cues.length} sentences`)
}
execFileSync('rm', ['-rf', tmp])
console.log(`${out}: ${cues.length} sentences, ${total.toFixed(1)} s`)
