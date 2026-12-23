/**
 * Language-detection lab (Node, CPU, transformers.js): does auto-detect still pick Persian, and as surely, now that
 * it chooses among all the supported languages instead of three? Runs the app's own detection (src/lib/detect.ts,
 * the first decoder step on the first 30 s) on real read speech from Google FLEURS (CC BY 4.0) in several languages,
 * with the 3 original candidates and with all of them, and writes a table of accuracy and "sure" rates.
 *
 *   node --experimental-strip-types scripts/lab/detect-lab.ts <fleurs dir> [--n 12] [--models id@dtype,…]
 *
 * <fleurs dir>/<lang code>/*.wav (any format ffmpeg reads; the workflow puts FLEURS' test clips there).
 * Writes <fleurs dir>/detect-report.md. Nothing of the data is committed.
 */
import { AutoProcessor, Tensor, WhisperForConditionalGeneration } from '@huggingface/transformers'
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LANGUAGES, CORE_LANGUAGES } from '../../src/lib/languages.ts'
import { pickLanguage, type LangCandidate } from '../../src/lib/detect.ts'

const args = process.argv.slice(2)
const root = args.find((a, i) => !a.startsWith('--') && !['--n', '--models'].includes(args[i - 1] ?? ''))
if (!root) {
  console.error('usage: node --experimental-strip-types scripts/lab/detect-lab.ts <fleurs dir> [--n 12] [--models id@dtype,…]')
  process.exit(2)
}
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
const N = Number(opt('--n') ?? 12)
const MODELS = (opt('--models') ?? 'onnx-community/whisper-base@q8,onnx-community/whisper-small@q8').split(',')

function readAudio(path: string): Float32Array {
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', path, '-t', '30', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { maxBuffer: 64 << 20 })
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
}

const langs = readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory()).sort()
const clips = langs.map((code) => ({
  code,
  files: readdirSync(join(root, code)).filter((f) => /\.(wav|flac|mp3|ogg)$/i.test(f)).sort().slice(0, N).map((f) => join(root, code, f)),
}))
const rows: string[] = ['| model | spoken | clips | right of 3 | sure of 3 | right of all | sure of all | mean p (all) | wrong picks (all) |', '|---|---|---|---|---|---|---|---|---|']
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–')
for (const spec of MODELS) {
  const [id, dtype = 'q8'] = spec.split('@') as [string, string]
  const processor = await AutoProcessor.from_pretrained(id)
  const model = await WhisperForConditionalGeneration.from_pretrained(id, { dtype: { encoder_model: dtype, decoder_model_merged: dtype } as never, device: 'cpu' })
  const gen = model.generation_config as unknown as { decoder_start_token_id: number; lang_to_id: Record<string, number> }
  const all: LangCandidate[] = LANGUAGES.map((l) => ({ code: l.code, id: gen.lang_to_id[`<|${l.code}|>`]! }))
  const core = all.filter((c) => CORE_LANGUAGES.includes(c.code))
  for (const { code, files } of clips) {
    let r3 = 0, s3 = 0, rA = 0, sA = 0, pSum = 0
    const wrong: Record<string, number> = {}
    for (const f of files) {
      const inputs = await processor(readAudio(f))
      const decoder_input_ids = new Tensor('int64', BigInt64Array.from([BigInt(gen.decoder_start_token_id)]), [1, 1])
      const out = await model({ ...inputs, decoder_input_ids })
      const logits = out.logits.data as Float32Array
      const a = pickLanguage(logits, core)
      const b = pickLanguage(logits, all)
      if (a.lang === code) { r3++; if (a.confident) s3++ }
      if (b.lang === code) { rA++; if (b.confident) sA++ } else wrong[b.lang] = (wrong[b.lang] ?? 0) + 1
      pSum += b.ranked.find((x) => x.code === code)?.p ?? 0
    }
    const n = files.length
    const inCore = CORE_LANGUAGES.includes(code)
    rows.push(`| ${id.split('/').pop()} ${dtype} | ${code} | ${n} | ${inCore ? pct(r3, n) : '(not offered)'} | ${inCore ? pct(s3, n) : '–'} | ${pct(rA, n)} | ${pct(sA, n)} | ${(pSum / Math.max(1, n)).toFixed(2)} | ${Object.entries(wrong).map(([k, v]) => `${k}×${v}`).join(' ') || '–'} |`)
    console.log(rows.at(-1))
  }
  await model.dispose()
}
const report = `# Language detection lab\n\nFLEURS read speech, first ${N} test clips per language, first 30 s; "sure" = probability ≥ 0.6 (the app's rule).\n"of 3" = choosing among en/it/fa only (v1.8); "of all" = among all ${LANGUAGES.length} supported languages (v1.9).\n\n${rows.join('\n')}\n`
writeFileSync(join(root, 'detect-report.md'), report)
console.log('\n' + report)
