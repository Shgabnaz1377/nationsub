// Builds a SYNTHETIC test clip for the quality harness from tests/fixtures/fa-colloquial.json (lines written for
// this project, not from a film): every Persian line is spoken by espeak-ng, separated by known pauses, so the gold
// timing is exact. Optional background noise or music-like tones under the speech.
//
//   node scripts/eval/make-synthetic.mjs <out folder> [--noise] [--music] [--lines 42]
//
// Writes <out>/clip.wav, ref.fa.srt, ref.en.srt. The voice is robotic, so the scores are a FLOOR for recognition
// and say little about real films; they are for checking the harness and for before/after comparisons of the
// pipeline (timing, windowing), not for quoting as "Persian WER".
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
const out = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--lines')
if (!out) {
  console.error('usage: node scripts/eval/make-synthetic.mjs <out folder> [--noise] [--music] [--lines N]')
  process.exit(2)
}
const nLines = Number(args[args.indexOf('--lines') + 1]) || Infinity
const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/fa-colloquial.json', import.meta.url), 'utf8'))
const lines = fixture.scenes.flatMap((s, si) => s.lines.map((l, i) => ({ ...l, sceneStart: i === 0 && si > 0 }))).slice(0, nLines)
mkdirSync(out, { recursive: true })
const tmp = join(out, '.parts')
mkdirSync(tmp, { recursive: true })

const RATE = 16000
const ts = (t) => {
  const ms = Math.round(t * 1000)
  const p = (n, w = 2) => String(n).padStart(w, '0')
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`
}
const probe = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim())

// pauses: short inside a scene (varied, like dialogue), long between scenes; the first speech starts at 2.0 s
const pauses = [0.5, 0.9, 0.35, 1.4, 0.7, 2.2, 0.45, 1.1]
let t = 2.0
const parts = []
const cues = []
lines.forEach((l, i) => {
  if (l.sceneStart) t += 4
  const raw = join(tmp, `${i}.raw.wav`)
  const clean = join(tmp, `${i}.wav`)
  execFileSync('espeak-ng', ['-v', 'fa', '-s', '150', '-w', raw, l.fa])
  // cut the silence espeak puts around the words, so the reference times are the speech itself
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', raw, '-af', 'silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse', '-ar', String(RATE), '-ac', '1', clean])
  const d = probe(clean)
  parts.push({ file: clean, at: t })
  cues.push({ start: t, end: t + d, fa: l.fa, en: l.en })
  t += d + pauses[i % pauses.length]
})
const total = t + 3

const inputs = parts.flatMap((p) => ['-i', p.file])
const delays = parts.map((p, i) => `[${i}:a]adelay=${Math.round(p.at * 1000)}:all=1[d${i}]`).join(';')
const mix = `${parts.map((_, i) => `[d${i}]`).join('')}amix=inputs=${parts.length}:normalize=0:duration=longest,apad=whole_dur=${total.toFixed(3)}[speech]`
let filter = `${delays};${mix}`
const extra = []
if (args.includes('--noise') || args.includes('--music')) {
  // a soft background under everything: pink noise (fixed seed: the same clip every time), and/or a slow chord
  const bg = []
  if (args.includes('--noise')) {
    extra.push('-f', 'lavfi', '-i', `anoisesrc=color=pink:amplitude=0.03:seed=42:sample_rate=${RATE}:duration=${total.toFixed(3)}`)
    bg.push(parts.length + bg.length)
  }
  if (args.includes('--music')) {
    extra.push('-f', 'lavfi', '-i', `aevalsrc='0.04*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*0.25*t))+0.03*sin(2*PI*277*t)+0.03*sin(2*PI*330*t)':s=${RATE}:d=${total.toFixed(3)}`)
    bg.push(parts.length + bg.length)
  }
  filter += `;[speech]${bg.map((i) => `[${i}:a]`).join('')}amix=inputs=${bg.length + 1}:normalize=0:duration=first[out]`
} else filter += ';[speech]anull[out]'
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...inputs, ...extra, '-filter_complex', filter, '-map', '[out]', '-ar', String(RATE), '-ac', '1', join(out, 'clip.wav')])

const srt = (key) => cues.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c[key]}\n`).join('\n')
writeFileSync(join(out, 'ref.fa.srt'), srt('fa'))
writeFileSync(join(out, 'ref.en.srt'), srt('en'))
execFileSync('rm', ['-rf', tmp])
console.log(`${out}: ${cues.length} lines, ${total.toFixed(1)} s`)
