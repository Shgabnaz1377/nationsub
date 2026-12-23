/**
 * Script lab (Node, CPU, transformers.js): when the spoken language is set by hand (as the README tells Urdu, Tajik
 * and Pashto speakers to do), does Whisper write it in that language's own script? Urdu could come out in Hindi's
 * Devanagari, Tajik in Persian's Arabic script. Transcribes real read speech from Google FLEURS (CC BY 4.0) with the
 * language forced, and reports the share of letters in the expected script.
 *
 *   node --experimental-strip-types scripts/lab/script-lab.ts <fleurs dir> [--n 5] [--models id@dtype,…]
 *
 * <fleurs dir>/<lang code>/*.wav. Writes <fleurs dir>/script-report.md. Nothing of the data is committed.
 */
import { pipeline } from '@huggingface/transformers'
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getLanguage, scriptOf, scriptShare } from '../../src/lib/languages.ts'

const args = process.argv.slice(2)
const root = args.find((a, i) => !a.startsWith('--') && !['--n', '--models'].includes(args[i - 1] ?? ''))
if (!root) {
  console.error('usage: node --experimental-strip-types scripts/lab/script-lab.ts <fleurs dir> [--n 5] [--models id@dtype,…]')
  process.exit(2)
}
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
const N = Number(opt('--n') ?? 5)
const MODELS = (opt('--models') ?? 'onnx-community/whisper-small@q8').split(',')

function readAudio(path: string): Float32Array {
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', path, '-t', '30', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { maxBuffer: 64 << 20 })
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
}
/** the other script it could have been written in */
const RIVAL: Record<string, string> = { ur: 'hi', hi: 'ur', tg: 'fa', fa: 'tg' }

const langs = readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory()).sort()
const rows = ['| model | spoken (set by hand) | clips | own script | other script | sample |', '|---|---|---|---|---|---|']
for (const spec of MODELS) {
  const [id, dtype = 'q8'] = spec.split('@') as [string, string]
  const asr = await pipeline('automatic-speech-recognition', id, { dtype: { encoder_model: dtype, decoder_model_merged: dtype } as never, device: 'cpu' })
  for (const code of langs) {
    const files = readdirSync(join(root, code)).filter((f) => /\.(wav|flac)$/i.test(f)).sort().slice(0, N)
    let own = 0, other = 0, sample = ''
    for (const f of files) {
      const out = (await asr(readAudio(join(root, code, f)), { language: getLanguage(code).whisper, task: 'transcribe' } as never)) as { text: string }
      const text = out.text.trim()
      sample ||= text.slice(0, 60)
      own += scriptShare(text, code)
      const rival = RIVAL[code]
      if (rival && scriptOf(rival) !== scriptOf(code)) other += scriptShare(text, rival)
    }
    const n = Math.max(1, files.length)
    const rival = RIVAL[code]
    rows.push(`| ${id.split('/').pop()} ${dtype} | ${code} | ${files.length} | ${Math.round((own / n) * 100)}% ${scriptOf(code)} | ${rival && scriptOf(rival) !== scriptOf(code) ? `${Math.round((other / n) * 100)}% ${scriptOf(rival)}` : '–'} | ${sample.replace(/\|/g, '/')} |`)
    console.log(rows.at(-1))
  }
  await asr.dispose()
}
const report = `# Script lab\n\nFLEURS read speech, first ${N} test clips per language, first 30 s, the spoken language set by hand.\n"own script" = mean share of letters in the language's own writing system.\n\n${rows.join('\n')}\n`
writeFileSync(join(root, 'script-report.md'), report)
console.log('\n' + report)
