/**
 * Builds mirror/models.json: for every model the app can load, the exact HF revision (commit SHA),
 * the exact files the app requests for every dtype/device it uses, and their sha256.
 *
 * Run (needs internet to the Hugging Face API):  npm run mirror:manifest
 * The app's own choices (src/lib/config.ts) are the source of truth for WHICH files; nothing here is guessed:
 * a requested file that does not exist on the Hub makes the script fail.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { bestTranslatorAvailable, translatorPlan, whisperChoice, type DeviceCaps, type Quality, type Translator } from '../src/lib/config.ts'

const HF = 'https://huggingface.co'
/** file name suffix per dtype: the same table transformers.js uses to build the file name */
const SUFFIX: Record<string, string> = { fp32: '', fp16: '_fp16', q8: '_quantized', int8: '_int8', uint8: '_uint8', q4: '_q4', bnb4: '_bnb4', q4f16: '_q4f16' }

interface Use { id: string; dtype: string | Record<string, string>; device: string; label: string }
const CAPS: DeviceCaps[] = [
  { webgpu: false, f16: false },
  { webgpu: true, f16: false },
  { webgpu: true, f16: true },
]
const uses: Use[] = []
for (const caps of CAPS) {
  const c = `${caps.webgpu ? 'webgpu' : 'wasm'}${caps.f16 ? '+fp16' : ''}`
  for (const q of ['fast', 'better'] as Quality[]) {
    const w = whisperChoice(q, caps)
    uses.push({ id: w.id, dtype: w.dtype, device: w.device, label: `${q} on ${c}` })
  }
  for (const t of ['standard', 'best'] as Translator[]) {
    if (t === 'best' && !bestTranslatorAvailable(caps)) continue
    // every candidate the app may fall back to, next to the speech model and alone
    for (const x of [...translatorPlan(t, caps, {}, true), ...translatorPlan(t, caps, {}, false)])
      uses.push({ id: x.id, dtype: x.dtype, device: x.device, label: `${t} translation on ${c}` })
  }
}

/** Silero VAD: loaded with every run, one file (same id and file as VAD_MODEL in src/lib/vad.ts; tests/mirror.test.ts checks) */
export const VAD = { id: 'onnx-community/silero-vad', file: 'onnx/model.onnx' }
uses.push({ id: VAD.id, dtype: 'fp32', device: 'wasm', label: 'speech detector, every run' })

/** the original models the converted ONNX repos were made from (for attribution and licences) */
const UPSTREAM: Record<string, { name: string; by: string; repo: string; source: string; notice: string }> = {
  'onnx-community/whisper-base': {
    name: 'Whisper base', by: 'OpenAI', repo: 'openai/whisper-base', source: 'https://github.com/openai/whisper',
    notice: 'Copyright (c) 2022 OpenAI. Whisper code and model weights are released under the MIT License (github.com/openai/whisper); the Hugging Face model card of this checkpoint lists Apache-2.0. Both are permissive: keep this notice.',
  },
  'onnx-community/whisper-small': {
    name: 'Whisper small', by: 'OpenAI', repo: 'openai/whisper-small', source: 'https://github.com/openai/whisper',
    notice: 'Copyright (c) 2022 OpenAI. Whisper code and model weights are released under the MIT License (github.com/openai/whisper); the Hugging Face model card of this checkpoint lists Apache-2.0. Both are permissive: keep this notice.',
  },
  'onnx-community/whisper-large-v3-turbo': {
    name: 'Whisper large-v3-turbo', by: 'OpenAI', repo: 'openai/whisper-large-v3-turbo', source: 'https://github.com/openai/whisper',
    notice: 'Copyright (c) 2022 OpenAI. Released under the MIT License (Hugging Face model card: mit). Permissive: keep this notice.',
  },
  'onnx-community/silero-vad': {
    name: 'Silero VAD v5', by: 'Silero Team', repo: 'snakers4/silero-vad', source: 'https://github.com/snakers4/silero-vad',
    notice: 'Copyright (c) 2020-present Silero Team. Released under the MIT License (github.com/snakers4/silero-vad). Permissive: keep this notice. ONNX files published by the onnx-community (Hub licence tag: mit).',
  },
  'Xenova/nllb-200-distilled-600M': {
    name: 'NLLB-200 distilled 600M', by: 'Meta AI (FAIR), No Language Left Behind team', repo: 'facebook/nllb-200-distilled-600M', source: 'https://github.com/facebookresearch/fairseq/tree/nllb',
    notice: 'Licensed under CC BY-NC 4.0: NON-COMMERCIAL use only, with attribution to Meta AI (FAIR). The ONNX conversion and quantization were made by Xenova (transformers.js). Do not use these files in a commercial product or service.',
  },
  'onnx-community/translategemma-text-4b-it-ONNX': {
    name: 'TranslateGemma 4B (text)', by: 'Google', repo: 'google/translategemma-4b-it', source: 'https://ai.google.dev/gemma',
    notice: 'Provided under the Gemma Terms of Use (https://ai.google.dev/gemma/terms) and the Gemma Prohibited Use Policy (https://ai.google.dev/gemma/prohibited_use_policy). Redistribution requires passing these terms on to recipients. The ONNX conversion was made by the onnx-community.',
  },
}

const tagOf = (id: string) => 'models-' + id.split('/')[1]!.toLowerCase().replace(/-onnx$/, '').replace(/[^a-z0-9.]+/g, '-')

async function json(url: string) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return r.json() as Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any
}
async function sha256Of(url: string) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex')
}

const bases = (id: string) => (id.includes('translategemma') ? ['model'] : ['encoder_model', 'decoder_model_merged'])
const dtypeFor = (u: Use, base: string) => (typeof u.dtype === 'string' ? u.dtype : u.dtype[base] ?? 'fp32')

const ids = [...new Set(uses.map((u) => u.id))]
const models = []
for (const id of ids) {
  const info = await json(`${HF}/api/models/${id}?blobs=true`)
  const sha: string = info.sha
  const sib = new Map<string, { size: number; sha256?: string }>(
    info.siblings.map((s: any) => [s.rfilename, { size: s.size ?? s.lfs?.size ?? 0, sha256: s.lfs?.sha256 }]), // eslint-disable-line @typescript-eslint/no-explicit-any
  )
  const want = new Map<string, string[]>() // path -> uses
  const add = (p: string, label: string) => {
    if (!sib.has(p)) throw new Error(`${id}: the app requests ${p} but it is not on the Hub at ${sha}`)
    want.set(p, [...(want.get(p) ?? []), label])
  }
  for (const u of uses.filter((x) => x.id === id)) {
    if (id === VAD.id) {
      add(VAD.file, u.label) // no config or tokenizer: the app passes the config itself
      continue
    }
    for (const f of ['config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json']) add(f, u.label)
    if (id.includes('whisper')) add('preprocessor_config.json', u.label)
    if (id.includes('translategemma')) add('chat_template.jinja', u.label) // chat template for apply_chat_template
    for (const base of bases(id)) {
      const file = `onnx/${base}${SUFFIX[dtypeFor(u, base)]}.onnx`
      add(file, u.label)
      for (const p of sib.keys()) if (p.startsWith(file + '_data')) add(p, u.label) // external weights: .onnx_data, .onnx_data_1, ...
    }
  }
  const files = []
  for (const [path, labels] of [...want].sort(([a], [b]) => a.localeCompare(b))) {
    const s = sib.get(path)!
    const url = `${HF}/${id}/resolve/${sha}/${path}`
    const sha256 = s.sha256 ?? (s.size < 60e6 ? await sha256Of(url) : '')
    if (!sha256) throw new Error(`${id}/${path}: no sha256 available`)
    files.push({ path, size: s.size, sha256, asset: path.replace(/\//g, '__'), usedBy: [...new Set(labels)] })
  }
  const up = UPSTREAM[id]!
  // the VAD's upstream is a GitHub repository, not a Hub model
  const upInfo = id === VAD.id ? { cardData: { license: 'mit' } } : await json(`${HF}/api/models/${up.repo}`)
  models.push({
    id,
    tag: tagOf(id),
    revision: sha,
    name: up.name,
    by: up.by,
    upstream: { repo: up.repo, hubLicense: upInfo.cardData?.license ?? null, source: up.source },
    notice: up.notice,
    conversionRepoLicense: info.cardData?.license ?? null,
    files,
    totalBytes: files.reduce((a, f) => a + f.size, 0),
  })
}

const out = { schema: 1, models }
writeFileSync(new URL('../mirror/models.json', import.meta.url), JSON.stringify(out, null, 2) + '\n')
mkdirSync(new URL('../mirror/notices/', import.meta.url), { recursive: true })
for (const m of models) {
  const lines = [
    `NOTICE for the NationSub model mirror: ${m.tag}`,
    '='.repeat(60),
    '',
    `Model:      ${m.name}`,
    `By:         ${m.by}`,
    `Original:   https://huggingface.co/${m.upstream.repo}  (Hub licence tag: ${m.upstream.hubLicense ?? 'none'})`,
    `Source:     ${m.upstream.source}`,
    `Files from: https://huggingface.co/${m.id}  at the exact revision ${m.revision}`,
    '',
    'LICENCE',
    '-------',
    m.notice,
    '',
    'WHAT THIS RELEASE IS',
    '--------------------',
    'An unmodified copy of the files that the NationSub web app (https://shgabnaz1377.github.io/nationsub/)',
    'downloads for this model, taken from the Hugging Face repository named above at the revision named above.',
    'Every file is checked against the sha256 below before it is uploaded. NationSub makes no claim to these models.',
    'Asset names use "__" in place of "/" (onnx__encoder_model.onnx = onnx/encoder_model.onnx).',
    '',
    'FILES (sha256, bytes, path)',
    '---------------------------',
    ...m.files.map((f) => `${f.sha256}  ${String(f.size).padStart(11)}  ${f.path}`),
    '',
  ]
  writeFileSync(new URL(`../mirror/notices/NOTICE-${m.tag}.txt`, import.meta.url), lines.join('\n'))
  console.log(m.tag.padEnd(36), m.revision.slice(0, 8), (m.totalBytes / 1e6).toFixed(0).padStart(6), 'MB', String(m.files.length).padStart(2), 'files', '| upstream licence:', m.upstream.hubLicense)
}
