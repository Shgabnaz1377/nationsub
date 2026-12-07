// Experiment: why does NLLB (q8, WASM path) produce multilingual junk? Real model, Node (onnxruntime-node), several settings.
import { pipeline } from '@huggingface/transformers'
import { readFileSync, writeFileSync } from 'node:fs'

const manifest = JSON.parse(readFileSync(new URL('../mirror/models.json', import.meta.url), 'utf8'))
const nllbRev = manifest.models.find((m) => m.id.includes('nllb')).revision
const ID = 'Xenova/nllb-200-distilled-600M'

const SETS = [
  { name: 'en->it', src: 'eng_Latn', tgt: 'ita_Latn', texts: ['Hello and welcome.', 'Today we are going to talk about the weather.', 'It is a sunny day and the sky is blue.', 'Please remember to bring your umbrella tomorrow.'] },
  { name: 'en->fa', src: 'eng_Latn', tgt: 'pes_Arab', texts: ['Hello and welcome.', 'Today we are going to talk about the weather.', 'Please remember to bring your umbrella tomorrow.'] },
  { name: 'fa->en', src: 'pes_Arab', tgt: 'eng_Latn', texts: ['سلام، خوش آمدید.', 'امروز هوا آفتابی است.', 'آسمان آبی است.', 'لطفاً فردا چتر خود را بیاورید.', 'یک kubideh و یک doogh می‌خواهم.'] },
  { name: 'it->en', src: 'ita_Latn', tgt: 'eng_Latn', texts: ['Buongiorno a tutti.', 'Oggi parliamo del tempo.', 'È una giornata di sole e il cielo è azzurro.'] },
]
const words = (t) => t.split(/\s+/).length
const CONFIGS = [
  { name: 'A current app: batch of 8, max_new_tokens by words, no_repeat_ngram 4', mode: 'batch', kw: (b) => ({ max_new_tokens: Math.min(200, Math.ceil(Math.max(...b.map(words)) * 3.5) + 10), no_repeat_ngram_size: 4 }) },
  { name: 'B one sentence per call, max_new_tokens by words, no_repeat_ngram 4', mode: 'single', kw: (b) => ({ max_new_tokens: Math.min(200, Math.ceil(words(b[0]) * 3.5) + 10), no_repeat_ngram_size: 4 }) },
  { name: 'C one per call, max_new_tokens by words, NO no_repeat', mode: 'single', kw: (b) => ({ max_new_tokens: Math.min(200, Math.ceil(words(b[0]) * 3.5) + 10) }) },
  { name: 'D one per call, max_length 256 (v1.1 style)', mode: 'single', kw: () => ({ max_length: 256, no_repeat_ngram_size: 4 }) },
  { name: 'E one per call, defaults only', mode: 'single', kw: () => ({}) },
  { name: 'F one per call, beams 4', mode: 'single', kw: (b) => ({ num_beams: 4, max_new_tokens: Math.min(200, Math.ceil(words(b[0]) * 3.5) + 10), no_repeat_ngram_size: 4 }) },
]
const DTYPES = (process.env.DTYPES ?? 'q8,fp32').split(',')
const out = []
for (const dtype of DTYPES) {
  const t = await pipeline('translation', ID, { dtype, revision: nllbRev })
  for (const c of CONFIGS) {
    for (const s of SETS) {
      const res = []
      if (c.mode === 'batch') {
        for (let i = 0; i < s.texts.length; i += 8) {
          const batch = s.texts.slice(i, i + 8)
          const r = await t(batch, { src_lang: s.src, tgt_lang: s.tgt, ...c.kw(batch) })
          res.push(...r.map((x) => x.translation_text))
        }
      } else {
        for (const x of s.texts) res.push((await t([x], { src_lang: s.src, tgt_lang: s.tgt, ...c.kw([x]) }))[0].translation_text)
      }
      out.push(`#### ${dtype} | ${c.name} | ${s.name}\n` + s.texts.map((x, i) => `- ${x}  ->  ${res[i]}`).join('\n'))
      console.log(out.at(-1))
    }
  }
}
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, '### NLLB lab\n' + out.join('\n\n') + '\n', { flag: 'a' })
