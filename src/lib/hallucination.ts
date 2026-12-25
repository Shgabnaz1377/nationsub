/**
 * Whisper's known hallucinations: on music, noise or silence it writes lines it learnt from subtitled videos
 * («زیرنویس توسط …», «ممنون که تماشا کردید», "Thank you for watching"), or loops on a phrase. Pure; unit-tested.
 *
 * Rule used by the job (job.ts):
 *  - a cue made only of such a phrase AND with no speech under it (VAD) is dropped;
 *  - the same phrase where the VAD did hear speech is kept but flagged (someone may really say "thanks for watching");
 *  - a cue that is mostly repetition is flagged (the check Whisper itself does with the gzip compression ratio).
 */
import { isCjkText } from './units'
import { normalizeForScoring } from './persianNormalize'

/** Lines that are subtitle credits or channel outros, never film dialogue. Normalised (see persianNormalize.ts). */
const CREDIT_PREFIXES = [
  'زیرنویس توسط', 'زیرنویس از', 'ترجمه و زیرنویس', 'ترجمه از', 'ترجمه توسط', 'تهیه زیرنویس',
  'subtitles by', 'subtitled by', 'subtitle by', 'translated by', 'captions by', 'transcribed by', 'transcript by',
  'sottotitoli a cura di', 'sottotitoli creati dalla comunità amara org', 'sottotitoli di', 'traduzione di', 'sottotitoli e revisione a cura di',
  'amara org',
  'subtítulos realizados por la comunidad de amara org', 'subtítulos por', 'sous titres réalisés par la communauté d amara org', 'sous titres par', 'sous titrage',
  'untertitel der amara org community', 'untertitel im auftrag des zdf', 'untertitel von', 'legendas pela comunidade amara org', 'legendas por',
  'субтитры сделал', 'субтитры создавал', 'редактор субтитров', 'altyazı',
]
const OUTROS = [
  'ممنون که تماشا کردید', 'مرسی که تماشا کردید', 'ممنون از تماشای شما', 'با تشکر از تماشای شما', 'ممنون از توجه شما',
  'لطفا سابسکرایب کنید', 'لطفا کانال ما را سابسکرایب کنید', 'کانال ما را دنبال کنید', 'لایک و سابسکرایب یادتون نره', 'سابسکرایب یادتون نره',
  'thank you for watching', 'thanks for watching', 'thank you so much for watching', 'please subscribe', 'please like and subscribe',
  'like and subscribe', 'dont forget to subscribe', 'subscribe to my channel', 'see you in the next video',
  'grazie per la visione', 'grazie a tutti per la visione', 'iscriviti al canale', 'grazie per aver guardato',
  'gracias por ver el video', 'gracias por ver', 'suscríbete al canal', 'merci d avoir regardé cette vidéo', 'merci d avoir regardé', 'abonnez vous',
  'vielen dank fürs zuschauen', 'danke fürs zuschauen', 'obrigado por assistir', 'спасибо за просмотр', 'подписывайтесь на канал', 'izlediğiniz için teşekkürler',
  'شكرا على المشاهدة', 'اشترك في القناة',
  // Whisper's best-known invented lines in other languages (it learned them from fansub and video credits):
  // Arabic, Chinese, Japanese, Korean, Russian
  'ترجمة نانسي قنقر', 'شكرا لكم على المشاهدة', 'اشتركوا في القناة', 'لا تنسوا الاشتراك في القناة',
  '字幕由amara org社区提供', '请不吝点赞 订阅 转发 打赏支持明镜与点点栏目', '优优独播剧场 yoyo television series exclusive', '優優独播剧场 yoyo television series exclusive',
  '谢谢观看', '感谢观看', '请订阅我的频道', '字幕志愿者',
  'ご視聴ありがとうございました', 'ご視聴ありがとうございます', 'チャンネル登録をお願いします', 'チャンネル登録よろしくお願いします',
  '시청해주셔서 감사합니다', '시청해 주셔서 감사합니다', '구독과 좋아요 부탁드립니다', '구독 좋아요 부탁드립니다',
  'продолжение следует', 'субтитры подогнал симон', 'субтитры делал dimatorzok', 'редактор субтитров а синецкая корректор а егорова',
].map((p) => normalizeForScoring(p))
const PREFIXES = CREDIT_PREFIXES.map((p) => normalizeForScoring(p))

/** The cue is nothing but a credit line or a channel outro (in Persian, English or Italian). */
export function isFillerLine(text: string): boolean {
  let n = normalizeForScoring(text)
  if (!n) return false
  // a credit names someone after the prefix («زیرنویس توسط علی»): the whole line is the credit, if it is short
  for (const p of PREFIXES) if (n.startsWith(p + ' ') || n === p) return n.split(' ').length <= p.split(' ').length + 4
  const before = n
  for (const o of OUTROS) n = n.split(o).join(' ')
  // only outro phrases were there (a short line like "ok" is not one)
  return n !== before && n.replace(/\s+/g, '').length <= 2
}

/**
 * How repetitive a line is, 0 (no repeated 4-character pieces) to ~1 (one piece over and over). Plays the role of
 * Whisper's gzip compression-ratio test (a ratio above 2.4 = a loop) without needing zlib in the browser.
 */
export function repetition(text: string): number {
  const s = normalizeForScoring(text).replace(/ /g, '')
  if (s.length < 8) return 0
  const grams = new Set<string>()
  for (let i = 0; i + 4 <= s.length; i++) grams.add(s.slice(i, i + 4))
  return 1 - grams.size / (s.length - 3)
}

/** A line at least this long and at least this repetitive is flagged (a normal sentence scores under 0.2). */
export const REPETITION_LIMIT = { minChars: 24, score: 0.5 }

export type Verdict = { action: 'keep' } | { action: 'flag'; reason: 'filler' | 'repetitive' } | { action: 'drop'; reason: 'filler' }

/** `speech`: true = the VAD heard speech under the cue, false = it heard none, null = no VAD. */
export function judgeCue(text: string, speech: boolean | null): Verdict {
  if (isFillerLine(text)) return speech === false ? { action: 'drop', reason: 'filler' } : { action: 'flag', reason: 'filler' }
  const n = normalizeForScoring(text).replace(/ /g, '')
  // a Chinese or Japanese character carries about what 2–3 Latin letters do: the length bar is lower
  const minChars = isCjkText(text) ? REPETITION_LIMIT.minChars / 2 : REPETITION_LIMIT.minChars
  if (n.length >= minChars && repetition(text) >= REPETITION_LIMIT.score) return { action: 'flag', reason: 'repetitive' }
  return { action: 'keep' }
}
