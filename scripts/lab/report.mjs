// Prints the markdown tables of docs/TRANSLATION.md from docs/translation-lab/*.json (run after `npm run lab:translate`).
import { readFileSync, readdirSync } from 'node:fs'
const dir = new URL('../../docs/translation-lab/', import.meta.url)
const order = ['nllb-v133', 'nllb-v14', 'gemma-q4f16-v133', 'gemma-q4f16-ctx-raw', 'gemma-q4f16-v14', 'gemma-q4-v14']
const all = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => { const r = JSON.parse(readFileSync(new URL(f, dir), 'utf8')); return [r.config, r] }))
const runs = order.filter((k) => all[k]).map((k) => all[k])
console.log('| configuration | what | chrF (pooled) | mean line chrF | time (CPU) |\n|---|---|---|---|---|')
for (const r of runs) console.log(`| \`${r.config}\` | ${r.about} | **${r.chrfPooled}** | ${r.chrfMeanLine} | ${r.seconds} s |`)
const ex = (process.argv[2] ?? '').split(',').filter(Boolean).map(Number)
const cols = (process.argv[3] ?? 'nllb-v133,nllb-v14,gemma-q4f16-v14').split(',').filter((k) => all[k])
if (ex.length) {
  console.log(`\n| # | Persian (as Whisper would give it) | reference | ${cols.map((c) => `\`${c}\``).join(' | ')} |\n|---|---|---|${cols.map(() => '---').join('|')}|`)
  for (const id of ex) {
    const l = all[cols[0]].lines.find((x) => x.id === id)
    console.log(`| ${id} | ${l.fa} | ${l.ref} | ${cols.map((c) => all[c].lines.find((x) => x.id === id).out.replace(/\|/g, '/')).join(' | ')} |`)
  }
}
