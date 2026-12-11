/**
 * Translation lab: runs the REAL on-device translators (Node, onnxruntime CPU) over tests/fixtures/fa-colloquial.json
 * with exactly the code the app uses (src/lib/translators.ts, cueTranslate.ts), and scores them against the
 * natural reference English with chrF.
 *
 *   npm run lab:translate                       (models from Hugging Face)
 *   NATIONSUB_MODELS=/path/to/models npm run lab:translate   (a local folder in Hub layout, e.g. from the mirror)
 *   LAB=nllb-v133,nllb-v14 npm run lab:translate              (only some configurations)
 *
 * Writes docs/translation-lab/<config>.json. Not part of `npm test` (it downloads gigabytes).
 */
import { AutoModelForCausalLM, AutoTokenizer, env, pipeline } from '@huggingface/transformers'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { test } from 'vitest'
import { translateCueBatch } from '../../src/lib/cueTranslate'
import type { ContextLine, PlanCue } from '../../src/lib/contextPlan'
import { applyGlossary } from '../../src/lib/glossary'
import { parseNames, type NameEntry } from '../../src/lib/onDevice'
import { joinTranslation, planTranslation } from '../../src/lib/translatePlan'
import { gemmaTranslate, nllbTranslate, type Translate } from '../../src/lib/translators'
import { nllbPieces } from '../../src/lib/onDevice'
import { chrf, corpusChrf } from '../lib/chrf'

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Line { id: number; fa: string; en: string; continues?: boolean }
const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/fa-colloquial.json', import.meta.url), 'utf8')) as {
  names: Record<string, string>
  scenes: Array<{ title: string; lines: Line[] }>
}
const lines: Line[] = fixture.scenes.flatMap((s) => s.lines)
const names: NameEntry[] = parseNames(Object.entries(fixture.names).map(([a, b]) => `${a} = ${b}`).join('\n'))

/** cue times as Whisper would give them: 2.4 s lines, short pause, longer pause between scenes */
function cues(): PlanCue[] {
  const out: PlanCue[] = []
  let t = 0
  for (const s of fixture.scenes) {
    for (const l of s.lines) {
      out.push({ id: l.id, start: t, end: t + 2.4, text: l.fa })
      t += 2.4 + (l.continues ? 0.2 : 0.8)
    }
    t += 5
  }
  return out
}

const NLLB = 'Xenova/nllb-200-distilled-600M'
const GEMMA = 'onnx-community/translategemma-text-4b-it-ONNX'
if (process.env.NATIONSUB_MODELS) {
  env.localModelPath = process.env.NATIONSUB_MODELS.replace(/\/?$/, '/')
  env.allowRemoteModels = false
}
const manifest = JSON.parse(readFileSync(new URL('../../mirror/models.json', import.meta.url), 'utf8')) as { models: Array<{ id: string; revision: string }> }
const rev = (id: string) => (process.env.NATIONSUB_MODELS ? undefined : manifest.models.find((m) => m.id === id)?.revision)

const loaded = new Map<string, Promise<any>>()
const nllbPipe = (dtype: string) => {
  const k = `nllb:${dtype}`
  if (!loaded.has(k)) loaded.set(k, pipeline('translation', NLLB, { dtype: dtype as any, revision: rev(NLLB) }))
  return loaded.get(k)!
}
const gemmaModel = (dtype: string) => {
  const k = `gemma:${dtype}`
  if (!loaded.has(k))
    loaded.set(k, (async () => ({ tok: await AutoTokenizer.from_pretrained(GEMMA, { revision: rev(GEMMA) }), model: await AutoModelForCausalLM.from_pretrained(GEMMA, { dtype: dtype as any, device: 'cpu', revision: rev(GEMMA) }) }))())
  return loaded.get(k)!
}

/** v1.3.3: each cue alone, split into sentences, food glossary, nothing else (how the app worked before v1.4) */
async function v133(tr: Translate, prep: (s: string) => string = (s) => s): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  for (const l of lines) {
    const plan = planTranslation([prep(l.fa)], 'fa')
    const r = await tr('fa', 'en', plan.segments)
    out.set(l.id, joinTranslation(plan, r)[0] ?? '')
  }
  return out
}
/** v1.4: whole sentences over cues, names fixed, previous lines as context (what the job does now) */
async function v14(tr: Translate): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  const history: ContextLine[] = []
  const all = cues()
  // the job translates the cues of one ~26 s window at a time: about 8 lines
  for (let i = 0; i < all.length; i += 8) {
    const r = await translateCueBatch(all.slice(i, i + 8), { spoken: 'fa', names, history, translate: (texts, context) => tr('fa', 'en', texts, context) })
    r.forEach((v, k) => out.set(k, v))
  }
  return out
}

const CONFIGS: Record<string, { about: string; run: () => Promise<Map<number, string>> }> = {
  'nllb-v133': { about: 'NLLB-200 600M int8 (q8), v1.3.3 pipeline: line by line, sentence split, food glossary', run: async () => v133(oneByOneNllb(await nllbPipe('q8'))) },
  'nllb-v14': { about: 'NLLB-200 600M int8 (q8), v1.4: colloquial->written Persian + idioms as meaning, names, whole sentences', run: async () => v14(nllbTranslate(await nllbPipe('q8'))) },
  'gemma-q4f16-v133': { about: 'TranslateGemma 4B q4f16 (CPU), v1.3.3 way: line by line, no context', run: async () => { const g = await gemmaModel('q4f16'); return v133(gemmaTranslate(g.tok, g.model, { contextLines: 0, prepare: (t, l) => applyGlossary(t, l) })) } },
  'gemma-q4f16-ctx-raw': { about: 'TranslateGemma 4B q4f16 (CPU), v1.4 context (3 previous lines) + names, colloquial Persian as it is', run: async () => { const g = await gemmaModel('q4f16'); return v14(gemmaTranslate(g.tok, g.model, { prepare: (t, l) => applyGlossary(t, l) })) } },
  'gemma-q4f16-v14': { about: 'TranslateGemma 4B q4f16 (CPU), v1.4: context + names + idioms rewritten as their meaning', run: async () => { const g = await gemmaModel('q4f16'); return v14(gemmaTranslate(g.tok, g.model)) } },
  'gemma-q4-v14': { about: 'TranslateGemma 4B q4 (fp32 maths, CPU), v1.4', run: async () => { const g = await gemmaModel('q4'); return v14(gemmaTranslate(g.tok, g.model)) } },
  // v1.8, brief phase 3.3: permissively licensed alternatives to NLLB (CC BY-NC), same v1.4 preparation as nllb-v14
  'm2m100-v14': { about: 'M2M100 418M (Meta, MIT) int8 (q8), Xenova ONNX, v1.4 preparation', run: async () => v14(pieceTranslate(await genericPipe('Xenova/m2m100_418M'), { src_lang: 'fa', tgt_lang: 'en' })) },
  'opusmul-v14': { about: 'OPUS-MT mul-en (Helsinki-NLP, Apache-2.0) int8 (q8), Xenova ONNX, v1.4 preparation', run: async () => v14(pieceTranslate(await genericPipe('Xenova/opus-mt-mul-en'), {})) },
}
const genericPipe = (id: string) => {
  if (!loaded.has(id)) loaded.set(id, pipeline('translation', id, { dtype: 'q8' as any }))
  return loaded.get(id)!
}
/** Like the app's NLLB translator (colloquial rewrite, one piece per call), for any transformers.js translation model. */
function pieceTranslate(pipe: any, langArgs: Record<string, string>): Translate {
  return async (spoken, _target, texts) => {
    const out: string[] = []
    for (const text of texts) {
      const parts: string[] = []
      for (const piece of nllbPieces(text, spoken)) {
        const r = await pipe([piece], { ...langArgs, max_new_tokens: Math.min(200, Math.ceil(piece.split(/\s+/).length * 3.5) + 10), no_repeat_ngram_size: 4 })
        parts.push(String((Array.isArray(r) ? r[0] : r)?.translation_text ?? '').trim())
      }
      out.push(parts.filter(Boolean).join(' '))
    }
    return out
  }
}
/** the v1.3.3 NLLB worker: one piece per call, no colloquial rewrite */
function oneByOneNllb(nllb: any): Translate {
  return async (_s, _t, texts) => {
    const out: string[] = []
    for (const text of texts) {
      const r = await nllb([text], { src_lang: 'pes_Arab', tgt_lang: 'eng_Latn', max_new_tokens: Math.min(200, Math.ceil(text.split(/\s+/).length * 3.5) + 10), no_repeat_ngram_size: 4 })
      out.push(String((Array.isArray(r) ? r[0] : r)?.translation_text ?? ''))
    }
    return out
  }
}

const wanted = (process.env.LAB ?? 'nllb-v133,nllb-v14,gemma-q4f16-v133,gemma-q4f16-ctx-raw,gemma-q4f16-v14').split(',').filter(Boolean)
const OUT = new URL('../../docs/translation-lab/', import.meta.url)

for (const name of wanted) {
  test(name, { timeout: 4 * 3600_000 }, async () => {
    const c = CONFIGS[name]
    if (!c) throw new Error(`unknown configuration ${name}`)
    const t0 = Date.now()
    const got = await c.run()
    const secs = (Date.now() - t0) / 1000
    const hyps = lines.map((l) => got.get(l.id) ?? '')
    const refs = lines.map((l) => l.en)
    const result = {
      config: name,
      about: c.about,
      ranAt: new Date().toISOString(),
      where: process.env.GITHUB_ACTIONS ? 'GitHub Actions runner (CPU)' : 'cloud container (CPU, Node, onnxruntime-node)',
      seconds: Math.round(secs),
      chrfPooled: Math.round(corpusChrf(hyps, refs) * 10) / 10,
      chrfMeanLine: Math.round((lines.reduce((a, l, i) => a + chrf(hyps[i]!, l.en), 0) / lines.length) * 10) / 10,
      lines: lines.map((l, i) => ({ id: l.id, fa: l.fa, ref: l.en, out: hyps[i], chrf: Math.round(chrf(hyps[i]!, l.en)) })),
    }
    mkdirSync(OUT, { recursive: true })
    writeFileSync(new URL(`${name}.json`, OUT), JSON.stringify(result, null, 2) + '\n')
    console.log(`\n### ${name}: chrF ${result.chrfPooled} (mean line ${result.chrfMeanLine}), ${result.seconds}s\n` + result.lines.map((l) => `${l.id}. ${l.fa}\n    ref: ${l.ref}\n    out: ${l.out}`).join('\n'))
  })
}
