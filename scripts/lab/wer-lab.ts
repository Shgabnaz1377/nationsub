/**
 * Accuracy lab (Node, CPU, transformers.js): how good is the transcript in each supported language, with the
 * language set and the models of Fast (whisper-base) and Better (whisper-small)? Real read speech from Google FLEURS
 * (CC BY 4.0), scored against FLEURS' own transcripts: word error rate (WER), and character error rate (CER), which is
 * the fair number for Chinese and Japanese (no spaces). Both on normalised text (lower case, no punctuation, Arabic
 * ي/ك as Persian ی/ک, ZWNJ as a space).
 *
 *   node --experimental-strip-types scripts/lab/wer-lab.ts <fleurs dir> [--n 10] [--models id@dtype,…]
 *
 * <fleurs dir>/<lang code>/*.wav plus <fleurs dir>/<lang code>/test.tsv (FLEURS: id, file, raw, normalised, …).
 * Writes <fleurs dir>/wer-report.md. Nothing of the data is committed.
 */
import { pipeline } from '@huggingface/transformers'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { getLanguage } from '../../src/lib/languages.ts'
import { editCount } from '../eval/metrics.ts'

const args = process.argv.slice(2)
const root = args.find((a, i) => !a.startsWith('--') && !['--n', '--models'].includes(args[i - 1] ?? ''))
if (!root) {
  console.error('usage: node --experimental-strip-types scripts/lab/wer-lab.ts <fleurs dir> [--n 10] [--models id@dtype,…]')
  process.exit(2)
}
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
const N = Number(opt('--n') ?? 10)
const MODELS = (opt('--models') ?? 'onnx-community/whisper-base@q8,onnx-community/whisper-small@q8').split(',')

function readAudio(path: string): Float32Array {
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', path, '-t', '30', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { maxBuffer: 64 << 20 })
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
}
export function normalise(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\u200c/g, ' ')
    .replace(/ي/g, 'ی')
    .replace(/ى/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
const words = (s: string) => (s ? s.split(' ') : [])
const chars = (s: string) => [...s.replace(/ /g, '')]

const langs = readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory() && existsSync(join(root, d, 'test.tsv'))).sort()
const refs = new Map<string, Map<string, string>>()
for (const code of langs) {
  const m = new Map<string, string>()
  for (const line of readFileSync(join(root, code, 'test.tsv'), 'utf8').split('\n')) {
    const cols = line.split('\t')
    if (cols.length >= 4) m.set(cols[1]!, cols[2]!) // the raw transcription; normalised the same way as the output
  }
  refs.set(code, m)
}
const rows = [MODELS.length === 1 ? `| language | clips | – | – | ${MODELS[0]!.split('/').pop()} WER | CER |` : '| language | clips | Fast WER | Fast CER | Better WER | Better CER |', '|---|---|---|---|---|---|']
const results = new Map<string, Record<string, { wer: number; cer: number; n: number }>>()
for (const spec of MODELS) {
  // id@dtype, or id@encoder+decoder (the app's Better on WebGPU is fp16 encoder + q4 decoder)
  const [id, dtype = 'q8'] = spec.split('@') as [string, string]
  const [enc, dec = enc] = dtype.split('+') as [string, string]
  const asr = await pipeline('automatic-speech-recognition', id, { dtype: { encoder_model: enc, decoder_model_merged: dec } as never, device: 'cpu' })
  for (const code of langs) {
    const files = readdirSync(join(root, code)).filter((f) => f.endsWith('.wav') && refs.get(code)!.has(f)).sort().slice(0, N)
    let wErr = 0, wLen = 0, cErr = 0, cLen = 0
    for (const f of files) {
      // the app's own decoding settings (src/worker/whisper.worker.ts), so the numbers are the app's
      const out = (await asr(readAudio(join(root, code, f)), {
        language: getLanguage(code).whisper,
        task: 'transcribe',
        return_timestamps: true,
        no_repeat_ngram_size: 4,
        num_beams: 1,
        do_sample: false,
        chunk_length_s: 30,
        stride_length_s: 5,
      } as never)) as { text: string }
      const ref = normalise(refs.get(code)!.get(f)!)
      const hyp = normalise(out.text)
      const w = editCount(words(ref), words(hyp))
      const c = editCount(chars(ref), chars(hyp))
      wErr += w.errors; wLen += w.refLength; cErr += c.errors; cLen += c.refLength
    }
    const r = results.get(code) ?? {}
    r[id] = { wer: wErr / Math.max(1, wLen), cer: cErr / Math.max(1, cLen), n: files.length }
    results.set(code, r)
    console.log(code, id, `WER ${(r[id]!.wer * 100).toFixed(0)}%`, `CER ${(r[id]!.cer * 100).toFixed(0)}%`)
  }
  await asr.dispose()
}
const pct = (x: number | undefined) => (x === undefined ? '–' : `${Math.round(x * 100)}%`)
const [fast, better] = MODELS.length === 1 ? [undefined, MODELS[0]!.split('@')[0]!] : MODELS.map((m) => m.split('@')[0]!)
for (const code of langs) {
  const r = results.get(code)!
  rows.push(`| ${getLanguage(code).english} (${code}) | ${(fast ? r[fast]?.n : undefined) ?? r[better!]?.n ?? 0} | ${pct(fast ? r[fast]?.wer : undefined)} | ${pct(fast ? r[fast]?.cer : undefined)} | ${pct(r[better!]?.wer)} | ${pct(r[better!]?.cer)} |`)
}
const report = `# Accuracy lab\n\nFLEURS read speech, first ${N} test clips per language (first 30 s), the language set by hand. Fast = ${fast}, Better = ${better} (q8, CPU).\nWER = word error rate, CER = character error rate, on normalised text. Lower is better; for Chinese and Japanese read the CER.\n\n${rows.join('\n')}\n`
writeFileSync(join(root, 'wer-report.md'), report)
console.log('\n' + report)
