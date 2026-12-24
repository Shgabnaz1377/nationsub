import { ref, computed } from 'vue'
import { matchBrowserLanguage } from './lib/languages'
import { longStrings } from './i18n.long'
import { aiStrings } from './i18n.ai'
import { timingStrings } from './i18n.timing'
import { editStrings } from './i18n.edit'

type Dict = Record<string, string>

const en: Dict = {
  tagline: 'Subtitles for any video, in the language you want.',
  promise: 'Everything runs in your browser. Your video never leaves your computer: no server, no account, no cost.',
  drop: 'Drop a video or audio file here, or click to choose',
  dropHint: 'mp4, webm, mov, mkv (if your browser can play it), mp3, m4a, wav · up to 30 minutes',
  subtitlesIn: 'Subtitles in',
  spokenLang: 'Spoken language',
  auto: 'Auto-detect',
  quality: 'Quality',
  fast: 'Fast',
  better: 'Better',
  betterHint: 'Better is recommended for Persian: Fast is weak there.',
  webgpuGain: 'Measured on real speech: with WebGPU (Chrome or Edge on a computer), Better uses a bigger model that gets about {gpu}% of the letters wrong in {l}, against {here}% here.',
  saveFailed: 'This browser would not save your progress (its storage is full, or this is a private window). The work goes on, but download the subtitles before you close this tab.',
  weakLanguage: 'Speech recognition is still very weak for {l} (measured on real speech): expect many wrong words, and check every line.',
  betterHintLang: 'Better is recommended for {l}: Fast is weak there, and for some languages writes the wrong alphabet.',
  make: 'Make subtitles',
  cancel: 'Cancel',
  device: 'Running on {d}',
  webgpu: 'WebGPU (fast)',
  wasm: 'WASM (works everywhere, slower)',
  laptop: 'Works on a phone, but a laptop is much faster.',
  stagePreparing: 'Preparing audio',
  stageLoading: 'Loading models',
  stageListening: 'Listening',
  stageTranslating: 'Translating',
  detected: 'Detected language: {l}',
  detectedUnsure: 'Detected language: {l} (not sure: set it by hand if wrong)',
  confirmTitle: 'Download models?',
  confirmBody: 'The first time, your browser downloads these models. They are stored on your device, so the next run is instant and works offline.',
  confirmTotal: 'Total: about {n} MB',
  download: 'Download and continue',
  settings: 'Settings',
  clearModels: 'Clear downloaded models',
  cleared: 'Downloaded models removed.',
  interfaceLang: 'Interface language',
  errDecode: 'This file could not be read by your browser. Please convert it to mp4 (H.264/AAC) and try again.',
  errTooLong: 'This file is longer than 30 minutes. Please use a shorter clip.',
  errEmpty: 'No audio was found in this file.',
  errRun: 'Something went wrong: {m}',
  cancelled: 'Cancelled.',
  showing: 'Showing',
  original: 'Original',
  translated: 'Translated',
  start: 'Start',
  end: 'End',
  text: 'Text',
  downloadSrt: 'Download .srt',
  downloadVtt: 'Download .vtt',
  newFile: 'Choose another file',
  editHint: 'Click a row to jump to it. Edits show on the video straight away.',
  madeBy: 'Made by Shabnaz Ghaffari',
  noSpeech: 'No speech was found in this file.',
  file: '{f} · {a} / {b} MB',
}

const it: Dict = {
  tagline: 'Sottotitoli per qualsiasi video, nella lingua che vuoi.',
  promise: 'Tutto funziona nel tuo browser. Il video non lascia mai il tuo computer: nessun server, nessun account, nessun costo.',
  drop: 'Trascina qui un video o un audio, oppure clicca per sceglierlo',
  dropHint: 'mp4, webm, mov, mkv (se il browser lo legge), mp3, m4a, wav · fino a 30 minuti',
  subtitlesIn: 'Sottotitoli in',
  spokenLang: 'Lingua parlata',
  auto: 'Rileva automaticamente',
  quality: 'Qualità',
  fast: 'Veloce',
  better: 'Migliore',
  betterHint: 'Per il persiano si consiglia “Migliore”: “Veloce” è debole.',
  webgpuGain: 'Misurato su parlato reale: con WebGPU (Chrome o Edge su computer), “Migliore” usa un modello più grande che sbaglia circa il {gpu}% delle lettere in {l}, contro il {here}% qui.',
  saveFailed: 'Questo browser non salva i progressi (memoria piena o finestra privata). Il lavoro continua, ma scarica i sottotitoli prima di chiudere la scheda.',
  weakLanguage: 'Il riconoscimento vocale è ancora molto debole per {l} (misurato su parlato reale): aspettati molte parole sbagliate e controlla ogni riga.',
  betterHintLang: 'Per {l} si consiglia “Migliore”: “Veloce” è debole, e per alcune lingue scrive con l’alfabeto sbagliato.',
  make: 'Crea sottotitoli',
  cancel: 'Annulla',
  device: 'In esecuzione su {d}',
  webgpu: 'WebGPU (veloce)',
  wasm: 'WASM (funziona ovunque, più lento)',
  laptop: 'Funziona anche su telefono, ma con un portatile è molto più veloce.',
  stagePreparing: 'Preparazione audio',
  stageLoading: 'Caricamento modelli',
  stageListening: 'Ascolto',
  stageTranslating: 'Traduzione',
  detected: 'Lingua rilevata: {l}',
  detectedUnsure: 'Lingua rilevata: {l} (non sicuro: impostala a mano se sbagliata)',
  confirmTitle: 'Scaricare i modelli?',
  confirmBody: 'La prima volta il browser scarica questi modelli. Restano sul tuo dispositivo, quindi la volta dopo è immediato e funziona offline.',
  confirmTotal: 'Totale: circa {n} MB',
  download: 'Scarica e continua',
  settings: 'Impostazioni',
  clearModels: 'Elimina i modelli scaricati',
  cleared: 'Modelli scaricati eliminati.',
  interfaceLang: 'Lingua dell’interfaccia',
  errDecode: 'Il browser non riesce a leggere questo file. Convertilo in mp4 (H.264/AAC) e riprova.',
  errTooLong: 'Questo file supera i 30 minuti. Usa una clip più breve.',
  errEmpty: 'Nessun audio trovato in questo file.',
  errRun: 'Qualcosa è andato storto: {m}',
  cancelled: 'Annullato.',
  showing: 'Mostra',
  original: 'Originale',
  translated: 'Tradotto',
  start: 'Inizio',
  end: 'Fine',
  text: 'Testo',
  downloadSrt: 'Scarica .srt',
  downloadVtt: 'Scarica .vtt',
  newFile: 'Scegli un altro file',
  editHint: 'Clicca una riga per andare lì. Le modifiche si vedono subito sul video.',
  madeBy: 'Creato da Shabnaz Ghaffari',
  noSpeech: 'Nessun parlato trovato in questo file.',
  file: '{f} · {a} / {b} MB',
}

const fa: Dict = {
  tagline: 'زیرنویس برای هر ویدیو، به زبانی که می‌خواهید.',
  promise: 'همه‌چیز در مرورگر شما اجرا می‌شود. ویدیو هرگز از رایانهٔ شما خارج نمی‌شود: بدون سرور، بدون حساب کاربری، بدون هزینه.',
  drop: 'ویدیو یا فایل صوتی را اینجا رها کنید، یا برای انتخاب کلیک کنید',
  dropHint: 'mp4، webm، mov، mkv (اگر مرورگر بخواند)، mp3، m4a، wav · تا ۳۰ دقیقه',
  subtitlesIn: 'زیرنویس به',
  spokenLang: 'زبان گفتار',
  auto: 'تشخیص خودکار',
  quality: 'کیفیت',
  fast: 'سریع',
  better: 'بهتر',
  betterHint: 'برای فارسی «بهتر» پیشنهاد می‌شود؛ حالت «سریع» برای فارسی ضعیف است.',
  webgpuGain: 'روی گفتار واقعی سنجیده شده: با WebGPU (Chrome یا Edge روی رایانه)، «بهتر» از مدلی بزرگ‌تر استفاده می‌کند که در {l} حدود {gpu}٪ حروف را اشتباه می‌نویسد، در برابر {here}٪ اینجا.',
  saveFailed: 'این مرورگر پیشرفت کار را ذخیره نمی‌کند (حافظه‌اش پر است یا پنجرهٔ خصوصی است). کار ادامه دارد، اما پیش از بستن این زبانه زیرنویس‌ها را دانلود کنید.',
  weakLanguage: 'تشخیص گفتار برای {l} هنوز خیلی ضعیف است (روی گفتار واقعی سنجیده شده): منتظر کلمه‌های اشتباه زیاد باشید و همهٔ خط‌ها را بازبینی کنید.',
  betterHintLang: 'برای {l} «بهتر» پیشنهاد می‌شود؛ «سریع» آنجا ضعیف است و برای بعضی زبان‌ها با الفبای اشتباه می‌نویسد.',
  make: 'ساخت زیرنویس',
  cancel: 'لغو',
  device: 'در حال اجرا روی {d}',
  webgpu: 'WebGPU (سریع)',
  wasm: 'WASM (همه‌جا کار می‌کند، کندتر)',
  laptop: 'روی گوشی هم کار می‌کند، اما با لپ‌تاپ خیلی سریع‌تر است.',
  stagePreparing: 'آماده‌سازی صدا',
  stageLoading: 'بارگذاری مدل‌ها',
  stageListening: 'گوش دادن',
  stageTranslating: 'ترجمه',
  detected: 'زبان تشخیص‌داده‌شده: {l}',
  detectedUnsure: 'زبان تشخیص‌داده‌شده: {l} (مطمئن نیستم؛ اگر اشتباه است دستی انتخاب کنید)',
  confirmTitle: 'مدل‌ها دانلود شوند؟',
  confirmBody: 'بار اول مرورگر این مدل‌ها را دانلود می‌کند. روی دستگاه شما ذخیره می‌شوند، پس دفعهٔ بعد فوری است و بدون اینترنت هم کار می‌کند.',
  confirmTotal: 'مجموع: حدود {n} مگابایت',
  download: 'دانلود و ادامه',
  settings: 'تنظیمات',
  clearModels: 'پاک کردن مدل‌های دانلودشده',
  cleared: 'مدل‌های دانلودشده پاک شدند.',
  interfaceLang: 'زبان رابط',
  errDecode: 'مرورگر نتوانست این فایل را بخواند. لطفاً آن را به mp4 (H.264/AAC) تبدیل کنید و دوباره امتحان کنید.',
  errTooLong: 'این فایل بیش از ۳۰ دقیقه است. لطفاً کلیپ کوتاه‌تری انتخاب کنید.',
  errEmpty: 'صدایی در این فایل پیدا نشد.',
  errRun: 'مشکلی پیش آمد: {m}',
  cancelled: 'لغو شد.',
  showing: 'نمایش',
  original: 'اصلی',
  translated: 'ترجمه‌شده',
  start: 'شروع',
  end: 'پایان',
  text: 'متن',
  downloadSrt: 'دانلود .srt',
  downloadVtt: 'دانلود .vtt',
  newFile: 'انتخاب فایل دیگر',
  editHint: 'روی یک سطر کلیک کنید تا ویدیو به آنجا برود. ویرایش‌ها بلافاصله روی ویدیو دیده می‌شوند.',
  madeBy: 'ساختهٔ شبناز غفاری',
  noSpeech: 'گفتاری در این فایل پیدا نشد.',
  file: '{f} · {a} / {b} مگابایت',
}

export const UI_STRINGS: Record<string, Dict> = {
  en: { ...en, ...longStrings.en, ...aiStrings.en, ...timingStrings.en, ...editStrings.en },
  it: { ...it, ...longStrings.it, ...aiStrings.it, ...timingStrings.it, ...editStrings.it },
  fa: { ...fa, ...longStrings.fa, ...aiStrings.fa, ...timingStrings.fa, ...editStrings.fa },
}

const STORAGE_KEY = 'nationsub:ui'

function initial(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved && saved in UI_STRINGS) return saved
  } catch {
    /* storage unavailable */
  }
  const langs = typeof navigator !== 'undefined' ? [...(navigator.languages ?? []), navigator.language] : []
  for (const l of langs) {
    const m = matchBrowserLanguage(l)
    if (m && m in UI_STRINGS) return m
  }
  return 'en'
}

export const uiLang = ref(initial())

export function setUiLang(code: string) {
  if (!(code in UI_STRINGS)) return
  uiLang.value = code
  try {
    localStorage.setItem(STORAGE_KEY, code)
  } catch {
    /* ignore */
  }
}

export function translate(lang: string, key: string, vars: Record<string, string | number> = {}): string {
  // "1 subtitle", not "1 subtitles": a `key_one` string, where the language has one, is used when n is 1
  const one = vars.n === 1 ? (UI_STRINGS[lang]?.[key + '_one'] ?? (lang === 'en' || !UI_STRINGS[lang]?.[key] ? UI_STRINGS.en![key + '_one'] : undefined)) : undefined
  const s = one ?? UI_STRINGS[lang]?.[key] ?? UI_STRINGS.en![key] ?? key
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''))
}

export const t = (key: string, vars: Record<string, string | number> = {}) => translate(uiLang.value, key, vars)
export const uiDir = computed(() => (uiLang.value === 'fa' ? 'rtl' : 'ltr'))
