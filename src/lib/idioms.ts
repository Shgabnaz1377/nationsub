/**
 * Colloquial Persian -> plain written Persian, for the ON-DEVICE translators only.
 *
 * NLLB (and to a lesser degree TranslateGemma) learned mostly from written, formal Persian. Spoken forms
 * ("میخوام", "اومدی", "یه") and idioms ("دمت گرم" = thanks / well done, literally "may your breath be warm")
 * come out word by word. Here they are rewritten, before translation, into the plain Persian a translator
 * understands. Idioms become their MEANING (not a transliteration): a viewer does not know what
 * "dastet dard nakoneh" means, but "thank you" is exactly what a subtitler writes.
 *
 * Only whole words/phrases are replaced; anything not listed is left as it is.
 * The AI (LLM) path does NOT use this: it reads colloquial Persian directly.
 */

// Persian/Arabic letters (same range as glossary.ts)
const L = '\\u0620-\\u064A\\u066E-\\u06D3\\u06D5'
const ZW = '\\u200c'
/** whole phrase: not glued to other Persian letters; spaces inside may also be ZWNJ or absent */
const phrase = (p: string) => new RegExp(`(?<![${L}${ZW}])${p.replace(/ /g, `[\\s${ZW}]*`)}(?![${L}${ZW}])`, 'g')

/** Idioms and set phrases -> their meaning in plain Persian. Longest first (applied in order). */
export const IDIOMS: Array<[RegExp, string]> = [
  [phrase('چه خاکی (?:تو|به) سرم (?:بریزم|کنم)'), 'حالا چه کار کنم'],
  [phrase('قابل (?:شما|تو) رو نداره'), 'چیز مهمی نیست'],
  [phrase('قابلی نداره'), 'چیز مهمی نیست'],
  [phrase('ناقابله'), 'هدیه کوچکی است'],
  [phrase('دستت درد نکنه'), 'خیلی ممنون'],
  [phrase('دستتون درد نکنه'), 'خیلی ممنون'],
  [phrase('دمت گرم'), 'ممنون، عالی بود'],
  [phrase('دمتون گرم'), 'ممنون، عالی بود'],
  [phrase('(?:قربونت|قربانت) (?:برم|بشم|بروم)'), 'عزیزم'],
  [phrase('(?:فدات|فدایت) (?:شم|بشم)'), 'عزیزم'],
  [phrase('خسته نباشی(?:د)?'), 'خسته شدی، ممنون از زحمتت'],
  [phrase('تعارف نکن'), 'راحت باش'],
  [phrase('نوش جان'), 'بفرمایید، لذت ببرید'],
  [phrase('خیلی آقایی'), 'تو خیلی خوبی'],
  [phrase('جون من'), 'خواهش می‌کنم'],
  [phrase('تو رو خدا'), 'خواهش می‌کنم'],
  [phrase('به خدا'), 'قسم می‌خورم'],
  [phrase('بی معرفت'), 'بی‌وفا'],
  [phrase('گندشو در آوردی'), 'همه چیز را خراب کردی'],
  [phrase('گندش رو در آوردی'), 'همه چیز را خراب کردی'],
  [phrase('قاطی کردم'), 'عصبانی شدم'],
  [phrase('حوصله‌?شو ندارم'), 'حوصله‌اش را ندارم'],
  [phrase('دلم برات یه ذره شده بود'), 'خیلی دلم برایت تنگ شده بود'],
  [phrase('دستپختت حرف نداره'), 'آشپزی‌ات عالی است'],
  [phrase('به من چه'), 'به من ربطی ندارد'],
  [phrase('به تو چه'), 'به تو ربطی ندارد'],
  [phrase('عمراً'), 'امکان ندارد'],
  [phrase('خیالت راحت'), 'نگران نباش'],
  [phrase('بیخیالش'), 'فراموشش کن'],
  [phrase('بیخیال'), 'فراموشش کن'],
  [phrase('بی خیال'), 'فراموشش کن'],
  [phrase('سر ساعت'), 'دقیقاً سر وقت'],
  [phrase('یارو'), 'آن مرد'],
  [phrase('پکری'), 'ناراحتی'],
  [phrase('چته'), 'چه شده'],
  [phrase('به به'), 'به‌به، عالی است'],
  // «جون» after a family word is affection, not a name: «خاله جون» = Auntie
  [phrase('(خاله|عمه|عمو|دایی|مامان|بابا|داداش|آبجی|مادر|پدر) (?:جون|جان)'), '$1'],
  // «چشم» as an answer = "sure / right away" (not "eye")
  [/^چشم(?=[\s،,.!]|$)/, 'حتماً'],
]

/** Frequent spoken forms -> written forms (whole words). */
export const SPOKEN: Array<[string, string]> = [
  ['میخوام', 'می‌خواهم'], ['می‌خوام', 'می‌خواهم'], ['میخوای', 'می‌خواهی'], ['می‌خوای', 'می‌خواهی'], ['میخواد', 'می‌خواهد'], ['می‌خواد', 'می‌خواهد'],
  ['نمیخوام', 'نمی‌خواهم'], ['نمی‌خوام', 'نمی‌خواهم'],
  ['میدونم', 'می‌دانم'], ['می‌دونم', 'می‌دانم'], ['نمیدونم', 'نمی‌دانم'], ['نمی‌دونم', 'نمی‌دانم'], ['میدونی', 'می‌دانی'], ['می‌دونی', 'می‌دانی'],
  ['میتونم', 'می‌توانم'], ['می‌تونم', 'می‌توانم'], ['میتونی', 'می‌توانی'], ['می‌تونی', 'می‌توانی'], ['میتونیم', 'می‌توانیم'], ['می‌تونیم', 'می‌توانیم'],
  ['نمیتونم', 'نمی‌توانم'], ['نمی‌تونم', 'نمی‌توانم'],
  ['میگه', 'می‌گوید'], ['می‌گه', 'می‌گوید'], ['میگم', 'می‌گویم'], ['می‌گم', 'می‌گویم'], ['میگفت', 'می‌گفت'], ['بگید', 'بگویید'], ['بگی', 'بگویی'],
  ['میزنه', 'می‌زند'], ['می‌زنه', 'می‌زند'], ['میزنم', 'می‌زنم'],
  ['میکنم', 'می‌کنم'], ['می‌کنه', 'می‌کند'], ['میکنه', 'می‌کند'], ['نمیکنم', 'نمی‌کنم'],
  ['میاد', 'می‌آید'], ['می‌آد', 'می‌آید'], ['نمیای', 'نمی‌آیی'], ['نمی‌ای', 'نمی‌آیی'], ['بیای', 'بیایی'], ['میای', 'می‌آیی'],
  ['نمیمونم', 'نمی‌مانم'], ['نمی‌مونم', 'نمی‌مانم'], ['بمونه', 'بماند'], ['بمونی', 'بمانی'],
  ['میرم', 'می‌روم'], ['می‌رم', 'می‌روم'], ['میره', 'می‌رود'], ['می‌ره', 'می‌رود'], ['بریم', 'برویم'], ['برم', 'بروم'],
  ['اومدی', 'آمدی'], ['اومد', 'آمد'], ['اومدم', 'آمدم'], ['اومدن', 'آمدند'],
  ['خونه', 'خانه'], ['خونه‌ی', 'خانه‌ی'], ['خودته', 'خودت است'], ['اونجام', 'آنجا هستم'], ['اونجا', 'آنجا'], ['اون', 'آن'], ['اینا', 'این‌ها'], ['اونا', 'آن‌ها'],
  ['یه', 'یک'], ['چیه', 'چیست'], ['کیه', 'کیست'], ['حرف نداره', 'عالی است'],
  ['نداره', 'ندارد'], ['داره', 'دارد'], ['بشین', 'بنشین'], ['گشنه‌شونه', 'گرسنه هستند'], ['گشنمه', 'گرسنه‌ام'],
  ['مامان', 'مادر'], ['بابامو', 'پدرم را'], ['بابام', 'پدرم'], ['داداش', 'برادر'], ['ولش', 'رهایش'],
  ['دیوونه', 'دیوانه'], ['راستشو', 'راستش را'], ['زنگ میزنم', 'تلفن می‌کنم'], ['زنگ میزنه', 'تلفن می‌کند'],
  ['بهت', 'به تو'], ['برات', 'برایت'], ['ازت', 'از تو'], ['باهات', 'با تو'], ['منتظرت', 'منتظر تو'],
  ['یادت نره', 'فراموش نکن'],
]
const SPOKEN_RE: Array<[RegExp, string]> = SPOKEN.filter(([a, b]) => a !== b).map(([a, b]) => [phrase(a), b])

/** «رو» after a word = the object marker «را» (colloquial). Not at the start («رو» alone can mean "on"). */
const RO = new RegExp(`(?<=[${L}][${L}${ZW}]*\\s)رو(?![${L}${ZW}])`, 'g')

/** Rewrite colloquial Persian as plain written Persian (other languages unchanged). */
export function normalizeColloquial(text: string, lang: string): string {
  if (lang !== 'fa') return text
  let out = text
  for (const [re, to] of IDIOMS) out = out.replace(re, to)
  for (const [re, to] of SPOKEN_RE) out = out.replace(re, to)
  out = out.replace(RO, 'را')
  // trailing colloquial particles that only add tone («ها», «دیگه», «که» at the very end)
  out = out.replace(new RegExp(`\\s+(?:ها|دیگه|که)(?=[\\s.!?؟]*$)`), '')
  return out.replace(/\s+/g, ' ').trim()
}
