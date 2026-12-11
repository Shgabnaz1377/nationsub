/**
 * Speech-model comparison (Node, CPU, transformers.js): the same clips, the same decoding settings as the app's worker
 * (Persian forced, timestamps, no_repeat_ngram_size 4, greedy, 30 s chunks), different Whisper models. Scores the
 * transcript with the harness metrics (normalised WER/CER, segment-timestamp timing) and the speed.
 *
 *   node --experimental-strip-types scripts/eval/asr-compare.ts <clips folder> <model> [<model> …]
 *
 * <model> = a Hub id (`onnx-community/whisper-large-v3-turbo`) or a local folder in transformers.js layout, optionally
 * with `@<dtype>` (default q8 for encoder and decoder). This compares MODELS under identical conditions; it is not the
 * app's pipeline (no VAD, no cue building): use `npm run eval` for that.
 */
import { pipeline, env } from '@huggingface/transformers'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { parseSrt, textScore, timingScore, type SrtCue } from './metrics.ts'

const [folder, ...models] = process.argv.slice(2)
if (!folder || !models.length) {
  console.error('usage: node --experimental-strip-types scripts/eval/asr-compare.ts <clips folder> <model>[@dtype] …')
  process.exit(2)
}

/** 16 kHz mono 16-bit PCM WAV (what the clip builders write) → Float32Array */
function readWav(path: string): Float32Array {
  const b = readFileSync(path)
  if (b.toString('ascii', 0, 4) !== 'RIFF') throw new Error(`${path}: not a WAV file`)
  let p = 12
  let rate = 0
  let channels = 1
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4)
    const size = b.readUInt32LE(p + 4)
    if (id === 'fmt ') {
      channels = b.readUInt16LE(p + 10)
      rate = b.readUInt32LE(p + 12)
      if (b.readUInt16LE(p + 22) !== 16) throw new Error(`${path}: only 16-bit PCM`)
    }
    if (id === 'data') {
      if (rate !== 16000 || channels !== 1) throw new Error(`${path}: needs 16 kHz mono (got ${rate} Hz, ${channels} ch)`)
      const n = size >> 1
      const out = new Float32Array(n)
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(p + 8 + i * 2) / 32768
      return out
    }
    p += 8 + size + (size & 1)
  }
  throw new Error(`${path}: no data chunk`)
}

interface Clip { name: string; audio: Float32Array; ref: SrtCue[] }
const root = resolve(folder)
const clips: Clip[] = readdirSync(root)
  .filter((d) => statSync(join(root, d)).isDirectory() && existsSync(join(root, d, 'clip.wav')) && existsSync(join(root, d, 'ref.fa.srt')))
  .sort()
  .map((d) => ({ name: d, audio: readWav(join(root, d, 'clip.wav')), ref: parseSrt(readFileSync(join(root, d, 'ref.fa.srt'), 'utf8')) }))

const rows: string[] = []
const pct = (x: number | null) => (x === null ? '–' : `${(x * 100).toFixed(1)}%`)
for (const spec of models) {
  const [id, dtype = 'q8'] = spec.split('@') as [string, string?]
  const local = existsSync(id)
  if (local) {
    env.localModelPath = resolve(id, '..') + '/'
    env.allowLocalModels = true
  }
  const name = local ? basename(id) : id
  const t0 = Date.now()
  const asr = (await pipeline('automatic-speech-recognition', name, { dtype: { encoder_model: dtype, decoder_model_merged: dtype } as never, device: 'cpu' })) as unknown as (a: Float32Array, o: Record<string, unknown>) => Promise<{ text: string; chunks?: Array<{ text: string; timestamp: [number, number | null] }> }>
  const loadS = (Date.now() - t0) / 1000
  let words = 0
  let wordErr = 0
  let chars = 0
  let charErr = 0
  let audioS = 0
  let wallS = 0
  const starts: number[] = []
  for (const c of clips) {
    const t1 = Date.now()
    const out = await asr(c.audio, { language: 'persian', task: 'transcribe', return_timestamps: true, no_repeat_ngram_size: 4, num_beams: 1, do_sample: false, chunk_length_s: 30, stride_length_s: 5 })
    const secs = (Date.now() - t1) / 1000
    const hyp: SrtCue[] = (out.chunks ?? [{ text: out.text, timestamp: [0, c.audio.length / 16000] }]).map((x) => ({ start: x.timestamp[0], end: x.timestamp[1] ?? x.timestamp[0] + 1, text: x.text }))
    const ts = textScore(c.ref, hyp)
    const tm = timingScore(c.ref, hyp)
    words += ts.words.refLength
    wordErr += ts.words.errors
    chars += ts.chars.refLength
    charErr += ts.chars.errors
    audioS += c.audio.length / 16000
    wallS += secs
    starts.push(...tm.onsetErrors)
    rows.push(`| ${name}@${dtype} | ${c.name} | ${pct(ts.wer)} | ${pct(ts.cer)} | ${pct(tm.onsetWithin500)} | ${tm.hallucinated}/${tm.cues} | ${(c.audio.length / 16000 / secs).toFixed(2)} |`)
    console.log(rows.at(-1))
    writeFileSync(join(root, c.name, `asr-${name.replace(/\//g, '_')}.txt`), hyp.map((h) => `${h.start.toFixed(2)}-${h.end.toFixed(2)} ${h.text}`).join('\n'))
  }
  const onset = starts.length ? starts.filter((e) => e <= 0.5).length / starts.length : null
  rows.push(`| **${name}@${dtype}** | **all** (load ${loadS.toFixed(0)} s) | **${pct(wordErr / words)}** | **${pct(charErr / chars)}** | ${pct(onset)} | | **${(audioS / wallS).toFixed(2)}** |`)
  console.log(rows.at(-1))
  await (asr as unknown as { dispose?: () => Promise<void> }).dispose?.()
}

const md = ['### Speech models compared (CPU, transformers.js, same settings)', '', '| model | clip | WER | CER | onsets ≤ 500 ms | halluc. | × real time |', '|---|---|---|---|---|---|---|', ...rows, ''].join('\n')
console.log('\n' + md)
writeFileSync(join(root, 'asr-compare.md'), md)
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n', { flag: 'a' })
