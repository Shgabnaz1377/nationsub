import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildUnits, continuesIntoNext, recentContext, splitTranslation, type PlanCue } from '../src/lib/contextPlan'
import { translateCueBatch } from '../src/lib/cueTranslate'
import { normalizeColloquial } from '../src/lib/idioms'
import { applyNames, cleanGemmaOutput, gemmaMessages, nllbPieces, parseNames, prepareSource } from '../src/lib/onDevice'
import { explainEmpty } from '../src/lib/translators'
import { chrf } from '../scripts/lib/chrf'

interface Line { id: number; fa: string; en: string; continues?: boolean }
const fixture = JSON.parse(readFileSync(new URL('./fixtures/fa-colloquial.json', import.meta.url), 'utf8')) as { names: Record<string, string>; scenes: Array<{ lines: Line[] }> }
const lines = fixture.scenes.flatMap((s) => s.lines)
const asCues = (ls: Line[], gap: (l: Line) => number = (l) => (l.continues ? 0.2 : 0.8)): PlanCue[] => {
  let t = 0
  return ls.map((l) => {
    const c = { id: l.id, start: t, end: t + 2.4, text: l.fa }
    t += 2.4 + gap(l)
    return c
  })
}

describe('the colloquial Persian fixture', () => {
  it('has about 40 lines with unique ids and a natural reference for each', () => {
    expect(lines.length).toBeGreaterThanOrEqual(40)
    expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length)
    for (const l of lines) {
      expect(l.fa).toMatch(/[؀-ۿ]/)
      expect(l.en.length).toBeGreaterThan(2)
    }
  })
})

describe('whole sentences across cues', () => {
  it('joins exactly the cues whose sentence goes on (marked in the fixture), nothing else', () => {
    const units = buildUnits(asCues(lines), 'fa')
    const joined = units.filter((u) => u.cueIds.length > 1).map((u) => u.cueIds)
    const expected = lines.filter((l) => l.continues).map((l) => [l.id, l.id + 1])
    expect(joined).toEqual(expected)
    // every cue is in exactly one unit, in order
    expect(units.flatMap((u) => u.cueIds)).toEqual(lines.map((l) => l.id))
  })
  it('never joins across a long pause', () => {
    const ls = lines.filter((l) => l.id === 21 || l.id === 22)
    expect(buildUnits(asCues(ls, () => 3), 'fa').map((u) => u.cueIds)).toEqual([[21], [22]])
  })
  it('a final colloquial «که» is emphasis, not a continuation', () => {
    expect(continuesIntoNext('بابا بیخیال کاری نکردم که', 'این یارو کیه', 'fa')).toBe(false)
    expect(continuesIntoNext('بابام همیشه میگفت', 'آدم باید رو حرفش بمونه', 'fa')).toBe(true) // reported speech
  })
  it('English/Italian: a lower-case next cue or a dangling word means the sentence goes on', () => {
    expect(continuesIntoNext('If you come early', 'we can go together.', 'en')).toBe(true)
    expect(continuesIntoNext('I went to the', 'Market.', 'en')).toBe(true)
    expect(continuesIntoNext('Fine.', 'we can go.', 'en')).toBe(false)
    expect(continuesIntoNext('Ciao', 'Come stai?', 'it')).toBe(false)
  })
  it('splits a translation back over its cues by length, at a comma when one is near', () => {
    expect(splitTranslation('If you come early tomorrow morning, we can go to the bazaar together.', [20, 24])).toEqual(['If you come early tomorrow morning,', 'we can go to the bazaar together.'])
    expect(splitTranslation('One two three', [1])).toEqual(['One two three'])
    expect(splitTranslation('Hi', [5, 5])).toEqual(['Hi', ''])
    const parts = splitTranslation('a b c d e f g h i j', [1, 1, 1])
    expect(parts.join(' ')).toBe('a b c d e f g h i j')
    expect(parts.every(Boolean)).toBe(true)
  })
  it('keeps the last n context lines, skipping empty ones', () => {
    const h = [{ source: 'a', target: 'A' }, { source: 'b', target: '' }, { source: 'c', target: 'C' }, { source: 'd', target: 'D' }]
    expect(recentContext(h, 2)).toEqual([{ source: 'c', target: 'C' }, { source: 'd', target: 'D' }])
  })
})

describe('translateCueBatch (what the job runs for on-device translators)', () => {
  it('sends one text per sentence with the previous lines as context, and gives every cue its part', async () => {
    const cues = asCues(lines.filter((l) => l.id >= 20 && l.id <= 22))
    const calls: Array<{ texts: string[]; context: unknown[] }> = []
    const history = [{ source: 'قبلی', target: 'Before.' }]
    const res = await translateCueBatch(cues, {
      spoken: 'fa',
      history,
      translate: async (texts, context) => {
        calls.push({ texts, context })
        return texts.map((t) => (t.startsWith('اگه') ? 'If you come early tomorrow morning, we can go to the bazaar together.' : 'Shut up. You are worse.'))
      },
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.texts).toEqual(['خفه شو بابا خودت بدتری', 'اگه فردا صبح زود بیای میتونیم با هم بریم بازار'])
    expect(calls[0]!.context).toEqual([{ source: 'قبلی', target: 'Before.' }])
    expect(res.get(20)).toBe('Shut up. You are worse.')
    expect(res.get(21)).toBe('If you come early tomorrow morning,')
    expect(res.get(22)).toBe('we can go to the bazaar together.')
    expect(history.map((h) => h.target)).toContain('If you come early tomorrow morning, we can go to the bazaar together.')
  })
})

describe('colloquial Persian for the on-device translators', () => {
  it('turns idioms into their meaning, not a transliteration', () => {
    expect(normalizeColloquial('داداش دمت گرم خیلی آقایی', 'fa')).toBe('برادر ممنون، عالی بود تو خیلی خوبی')
    expect(normalizeColloquial('دستت درد نکنه عزیزم', 'fa')).toBe('خیلی ممنون عزیزم')
    expect(normalizeColloquial('قربونت برم', 'fa')).toBe('عزیزم')
    expect(normalizeColloquial('خاله جون خوش اومدی', 'fa')).toBe('خاله خوش آمدی')
    expect(normalizeColloquial('چشم هر چی شما بگید', 'fa')).toBe('حتماً هر چی شما بگویید')
  })
  it('rewrites spoken verb forms and the object marker «رو»', () => {
    expect(normalizeColloquial('نمیدونم چی میخوای', 'fa')).toBe('نمی‌دانم چی می‌خواهی')
    expect(normalizeColloquial('غذا رو بیار', 'fa')).toBe('غذا را بیار')
  })
  it('does not touch words that only contain a listed form, nor other languages', () => {
    expect(normalizeColloquial('بازار', 'fa')).toBe('بازار')
    expect(normalizeColloquial('یارویی', 'fa')).toBe('یارویی')
    expect(normalizeColloquial('dammit', 'en')).toBe('dammit')
  })
  it('NLLB gets short written-Persian sentences with food names kept', () => {
    expect(nllbPieces('یه کوبیده میخوام. دوغ هم بیار', 'fa')).toEqual(['یک kubideh می‌خواهم.', 'doogh هم بیار'])
  })
})

describe('names of the film', () => {
  it('reads "as heard = as written" lines and replaces whole words only', () => {
    const n = parseNames('علی = Ali\nمریم: Maryam\n\nbad line\nرضا -> Reza')
    expect(n).toEqual([{ from: 'علی', to: 'Ali' }, { from: 'مریم', to: 'Maryam' }, { from: 'رضا', to: 'Reza' }])
    expect(applyNames('علی و علیرضا و مریم', n)).toBe('Ali و علیرضا و Maryam')
    expect(prepareSource('علی\nبیا   بیا بیا بیا', 'fa', n)).toBe('Ali بیا')
  })
})

describe('TranslateGemma prompt', () => {
  it("uses the model's own chat-template shape: one item per user turn, earlier lines as alternating turns", () => {
    const m = gemmaMessages('سلام', 'fa', 'en', [{ source: 'الف', target: 'A' }])
    expect(m).toEqual([
      { role: 'user', content: [{ type: 'text', source_lang_code: 'fa', target_lang_code: 'en', text: 'الف' }] },
      { role: 'assistant', content: 'A' },
      { role: 'user', content: [{ type: 'text', source_lang_code: 'fa', target_lang_code: 'en', text: 'سلام' }] },
    ])
  })
  it('tidies the answer', () => {
    expect(cleanGemmaOutput('"Hello there."<end_of_turn>')).toBe('Hello there.')
    expect(cleanGemmaOutput('Translation: Hi.\n\nNote: casual')).toBe('Hi.')
    expect(cleanGemmaOutput('Just don\'t forget the *tahdig*!')).toBe("Just don't forget the tahdig!")
    expect(cleanGemmaOutput('I haven\'t done anything."')).toBe("I haven't done anything.")
    expect(cleanGemmaOutput('He said "go" now')).toBe('He said "go" now')
  })
  it('explains an empty answer: only <pad> = fp16 overflow on the GPU', () => {
    expect(explainEmpty([0, 0, 0, 0], '<pad><pad><pad><pad>')).toMatch(/half-precision \(fp16\)/)
    expect(explainEmpty([], '')).toMatch(/no tokens/)
    expect(explainEmpty([106], '<end_of_turn>')).toMatch(/only special tokens/)
  })
})

describe('chrF', () => {
  it('is 100 for identical text, 0 for nothing in common, and higher for closer text', () => {
    expect(chrf('Thank you, dear.', 'Thank you, dear.')).toBeCloseTo(100)
    expect(chrf('xyz', 'abc')).toBe(0)
    expect(chrf('Thanks, dear', 'Thank you, dear.')).toBeGreaterThan(chrf('Your hand not hurt', 'Thank you, dear.'))
  })
})

describe('v1.8 glossary and idioms (general Persian, not the fixture)', () => {
  it('keeps more dishes and breads as their usual names', async () => {
    const { applyGlossary } = await import('../src/lib/glossary')
    expect(applyGlossary('امشب فسنجون داریم با زرشک پلو', 'fa')).toBe('امشب fesenjan داریم با zereshk polo')
    expect(applyGlossary('یه جوجه کباب و یه کشک بادمجون', 'fa')).toBe('یه joojeh kabab و یه kashk-e bademjan')
    expect(applyGlossary('برو دو تا نون سنگک بگیر', 'fa')).toBe('برو دو تا نون sangak بگیر')
    expect(applyGlossary('آبگوشت و دیزی', 'fa')).toBe('abgoosht و dizi')
    expect(applyGlossary('آش رشته و کله پاچه و شله زرد', 'fa')).toBe('ash reshteh و kalleh pacheh و sholeh zard')
    // «بربری» is a bread only when bread is around; otherwise it is left alone
    expect(applyGlossary('نون بربری تازه', 'fa')).toBe('نون barbari تازه')
    expect(applyGlossary('قوم بربری', 'fa')).toBe('قوم بربری')
  })
  it("rewrites ta'arof, blessings and slang as their meaning", () => {
    const n = (s: string) => normalizeColloquial(s, 'fa')
    expect(n('قدمت روی چشم')).toBe('خیلی خوش آمدی')
    expect(n('وای زحمت کشیدی')).toBe('وای لطف کردی، ممنون')
    expect(n('اختیار دارید')).toBe('نه، خواهش می‌کنم')
    expect(n('شرمنده دیر شد')).toBe('ببخشید دیر شد')
    expect(n('نوکرتم داداش')).toBe('خیلی ارادت دارم برادر')
    expect(n('سلامت باشی')).toBe('ممنون')
    expect(n('سرت سلامت باشه')).toBe('تسلیت می‌گویم')
    expect(n('خدا رحمتش کنه')).toBe('روحش شاد')
    expect(n('خدا بد نده')).toBe('امیدوارم چیز بدی نباشد')
    expect(n('ایول بابا')).toBe('آفرین بابا')
    expect(n('منو سر کار گذاشتی')).toBe('مرا فریب دادی')
    expect(n('خالی نبند')).toBe('دروغ نگو')
    expect(n('انقدر گیر نده')).toBe('انقدر سخت نگیر')
    expect(n('کم آوردم دیگه')).toBe('دیگر نمی‌توانم')
  })
  it('kinship words in their spoken forms', () => {
    const n = (s: string) => normalizeColloquial(s, 'fa')
    expect(n('آبجی کجاست')).toBe('خواهر کجاست')
    expect(n('زن‌داداش اومد')).toBe('همسر برادر آمد')
    expect(n('شوهرخاله زنگ زد')).toBe('همسر خاله زنگ زد')
    expect(n('مامان‌بزرگ و بابابزرگ')).toBe('مادربزرگ و پدربزرگ')
  })
  it('leaves look-alikes alone', () => {
    const n = (s: string) => normalizeColloquial(s, 'fa')
    expect(n('سلامتی همه')).toBe('سلامتی همه') // not «سلامت باشی»
    expect(n('شرمندگی')).toBe('شرمندگی') // a noun, not the apology
    expect(n('چاکرمنش')).toBe('چاکرمنش')
  })
})
