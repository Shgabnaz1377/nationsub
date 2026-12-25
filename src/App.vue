<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import '@fontsource/vazirmatn/400.css'
import '@fontsource/vazirmatn/700.css'
import Logo from './components/Logo.vue'
import { t, uiLang, setUiLang, uiDir, UI_STRINGS } from './i18n'
import { CORE_LANGUAGES, LANGUAGES, getLanguage, importLanguage, isRtl, isSupported } from './lib/languages'
import { AudioDecodeError } from './lib/audio'
import { bestTranslatorAvailable, defaultQuality, fastIsFine, veryWeak, needsNllb, translatorChoice, translatorPlan, whisperChoice, type AvoidList, type DeviceCaps, type Quality, type Translator } from './lib/config'
import { detectCaps } from './lib/device'
import { resolveOverlaps, wrapText, type Cue } from './lib/segments'
import { cueClock, downloadName, parseClock, parseSubtitles, subtitleBaseName, toSrt, toVtt } from './lib/subtitles'
import type { BurnJob, BurnSize } from './lib/burn'
import { addCueAfter, bilingualCues, countMatches, deleteCue, EditHistory, mergeWithNext, replaceAll, splitCue, toPlainText, type FindOptions } from './lib/editOps'
import { createEngine } from './lib/engine'
import { formatClock, formatDuration, guessSeconds } from './lib/estimate'
import { SubtitleJob, type Progress, type Tracks } from './lib/job'
import { resumeKey, resumeStore, type ResumeRecord } from './lib/resumeStore'
import { HOP_S, windowCount } from './lib/windows'
import { applyMap, scaleOf, shiftCues, syncLine, type SyncPoint } from './lib/sync'
import { webgpuGain } from './lib/accuracy'
import { decodeText } from './lib/decode'
import { cueChecks, tooLongLines } from './lib/checks'
import { persianWriting } from './lib/persianNormalize'
import { maxCpsFor, readingChars, retimeCues } from './lib/timing'
import { VAD_MODEL } from './lib/vad'
import { MIRROR_MODELS } from './lib/mirror'
import { resolveRange } from './lib/range'
import type { WorkerEvent } from './lib/protocol'
import { LEGACY_CACHE_NAME, MODEL_CACHE_NAME } from './lib/modelCache'
import { parseNames } from './lib/onDevice'
import { AiFatal, AiSubtitler, estimateRequests, packBatches, type AiStatus } from './lib/ai/subtitler'
import { aiClients, AI_PROVIDERS, loadAiSettings, saveAiSettings, forgetAiKey, geminiAvailable, type AiProvider } from './lib/ai/settings'
import { checkGeminiKey, DEFAULT_GEMINI_MODEL, GEMINI_LIMITS } from './lib/ai/gemini'
import { CLAUDE_LIMITS, DEFAULT_CLAUDE_MODEL } from './lib/ai/claude'

type Phase = 'idle' | 'confirm' | 'running' | 'paused' | 'done'

const engine = createEngine()
const phase = ref<Phase>('idle')
const file = ref<File | null>(null)
const videoUrl = ref('')
const target = ref(LANGUAGES[0]!.code)
const spoken = ref('auto')
const quality = ref<Quality>(defaultQuality('auto'))
// the default follows the spoken language until the user picks a quality by hand
let qualityPicked = false
const pickQuality = () => { qualityPicked = true }
watch(spoken, (s) => { if (!qualityPicked) quality.value = defaultQuality(s) })
const recommendBetter = computed(() => spoken.value === 'auto' || !fastIsFine(spoken.value))
const gpuGain = computed(() => (spoken.value === 'auto' ? null : webgpuGain(spoken.value)))
const error = ref('')
const notice = ref('')
const device = ref<'webgpu' | 'wasm' | ''>('')
const caps = ref<DeviceCaps>({ webgpu: false, f16: false })
const stage = ref<'preparing' | 'loading' | 'listening' | 'translating'>('preparing')
const detected = ref<{ lang: string; confident: boolean; guess: string; usedFallback: boolean } | null>(null)

// the language she last chose or confirmed: used when auto-detection is not sure
const LAST_SPOKEN_KEY = 'nationsub:lastSpoken'
function lastSpoken(): string | undefined {
  try { const v = localStorage.getItem(LAST_SPOKEN_KEY); return v && LANGUAGES.some((l) => l.code === v) ? v : undefined } catch { return undefined }
}
function rememberSpoken(code: string) {
  try { localStorage.setItem(LAST_SPOKEN_KEY, code) } catch { /* ignore */ }
}
const files = reactive<Record<string, { loaded: number; total: number; done: boolean }>>({})
const progress = ref<Progress>({ done: 0, total: null, eta: null, speed: null })
const rangeFrom = ref('')
const rangeTo = ref('')
const useBest = ref(false)
const probe = ref<{ duration: number | null } | null>(null)
const saved = ref<ResumeRecord | null>(null)
const tracks = reactive<Tracks>({ original: [], tailOriginal: [] })
const spokenResult = ref('en')
const view = ref<'original' | 'translated'>('original')
const video = ref<HTMLVideoElement | null>(null)
const currentTime = ref(0)
const showSettings = ref(false)
const appVersion = __APP_VERSION__
// On phones the long notes collapse into one short line; on larger screens they are open.
const phoneQuery = typeof matchMedia === 'function' ? matchMedia('(max-width: 640px), (max-height: 500px)') : null
const notesOpen = ref(!phoneQuery?.matches)
phoneQuery?.addEventListener?.('change', (e) => { notesOpen.value = !e.matches })
let job: SubtitleJob | null = null

// ONE list of cues; each carries its own translation, so the two languages can not drift apart
const hasTranslation = computed(() => tracks.original.some((c) => c.translation !== undefined))
const showingTranslated = computed(() => view.value === 'translated' && hasTranslation.value)
const committed = computed(() => tracks.original)
const cues = computed(() => [...tracks.original, ...tracks.tailOriginal])
const viewLang = computed(() => (showingTranslated.value ? target.value : spokenResult.value))
const viewRtl = computed(() => isRtl(viewLang.value))
const hasBoth = hasTranslation
/** the cues as they are shown, played and exported in the chosen language */
const shownCues = computed<Cue[]>(() =>
  showingTranslated.value ? cues.value.filter((c) => c.translation).map((c) => ({ ...c, text: c.translation! })) : cues.value,
)
const rowText = (c: Cue) => (showingTranslated.value ? (c.translation ?? '') : c.text)
function setRowText(c: Cue, v: string) {
  if (showingTranslated.value) c.translation = v
  else c.text = v
}
const translationPending = (c: Cue) => showingTranslated.value && c.translation === undefined
/**
 * Everything a row of the editor shows depends on. A film has thousands of rows: without this, every key
 * typed and every tick of the playing video re-rendered all of them (about 90 ms a key at 1,500 lines).
 */
const rowMemo = (c: Cue) => [c.text, c.translation, c.start, c.end, c.pending, isActive(c), c.id === selectedId.value, showingTranslated.value, viewRtl.value, uiLang.value, hasTranslation.value, target.value, spokenResult.value]
// ---- cues to check (src/lib/checks.ts): flagged rows, and a filter that shows only them ----
// remembered per cue until its text, times or the languages change: the count of flagged rows is taken
// on every key typed, and checking a few thousand lines each time made typing lag
const checkCache = new WeakMap<Cue, { key: string; reasons: ReturnType<typeof cueChecks> }>()
function checksOf(c: Cue) {
  if (c.pending) return []
  const tgt = hasTranslation.value ? target.value : null
  const sp = spokenResult.value || undefined
  const key = `${c.start}|${c.end}|${tgt}|${sp}|${(c.flags ?? []).join(",")}|${c.translation ?? "\u0000"}|${c.text}`
  const hit = checkCache.get(c)
  if (hit?.key === key) return hit.reasons
  const reasons = cueChecks(c, tgt, sp)
  checkCache.set(c, { key, reasons })
  return reasons
}
const toCheck = computed(() => tracks.original.filter((c) => checksOf(c).length).length)
const onlyCheck = ref(false)
const listedCues = computed(() => (onlyCheck.value ? tracks.original.filter((c) => checksOf(c).length) : cues.value))
watch(toCheck, (n) => { if (!n) onlyCheck.value = false })
/** downloads say they are machine-made (a NOTE in VTT; SRT has no comment syntax). Off in Settings. */
const MARK_KEY = 'nationsub:markMachine'
const markMachine = ref((() => { try { return localStorage.getItem(MARK_KEY) !== '0' } catch { return true } })())
watch(markMachine, (v) => { try { localStorage.setItem(MARK_KEY, v ? '1' : '0') } catch { /* ignore */ } })
const hasCues = computed(() => cues.value.length > 0)
const inResult = computed(() => (phase.value === 'running' && hasCues.value) || phase.value === 'paused' || phase.value === 'done')

// ---- subtitle track for the player (debounced: a new window can arrive every few seconds)
const vttUrl = ref('')
let vttTimer: ReturnType<typeof setTimeout> | undefined
function rebuildVtt() {
  if (vttUrl.value) URL.revokeObjectURL(vttUrl.value)
  vttUrl.value = URL.createObjectURL(new Blob([toVtt(shownCues.value, viewRtl.value)], { type: 'text/vtt' }))
}
/**
 * A fingerprint of what the cues show (FNV-1a over times, text, translation and marks). Watching it is far
 * cheaper than a deep watch of thousands of cue objects, which Vue walks property by property on every key.
 */
function cueSignature(list: Cue[]): string {
  let h = 0x811c9dc5
  for (const c of list) {
    const s = `${c.id}|${c.start}|${c.end}|${c.pending ? 1 : 0}|${c.flags?.join(',') ?? ''}|${c.translation ?? '\u0000'}|${c.text}\n`
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  }
  return `${list.length}:${h >>> 0}`
}
watch([() => cueSignature(cues.value), showingTranslated, viewRtl], () => {
  clearTimeout(vttTimer)
  vttTimer = setTimeout(rebuildVtt, 250)
})
rebuildVtt()
onBeforeUnmount(() => { if (vttUrl.value) URL.revokeObjectURL(vttUrl.value) })
watch(vttUrl, () => {
  setTimeout(() => {
    const tt = video.value?.textTracks
    if (tt && tt[0]) tt[0].mode = 'showing'
  }, 50)
})

// ---- saving edits
let saveTimer: ReturnType<typeof setTimeout> | undefined
watch(() => cueSignature(tracks.original), () => {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { void job?.persist() }, 1500)
})

// ---- models / estimate for the confirm dialog
const choice = computed(() => whisperChoice(quality.value, caps.value, spoken.value))
const wantsNllb = computed(() => needsNllb(spoken.value, target.value))
/** Persian (or unknown) speech with subtitles in another language: the case where the AI path is recommended */
const aiRecommended = computed(() => (spoken.value === 'fa' || spoken.value === 'auto') && target.value !== 'fa')
// translators that failed on this computer before (out of memory) are not tried, nor re-downloaded, again
const AVOID_KEY = 'nationsub:avoidTranslators'
const avoid = ref<AvoidList>((() => { try { return JSON.parse(localStorage.getItem(AVOID_KEY) ?? '{}') as AvoidList } catch { return {} } })())
function rememberFailure(kind: 'nllb' | 'gemma', device: 'webgpu' | 'wasm', dtype?: string, reason = '') {
  // TranslateGemma out of memory next to the speech model is not remembered: it is tried again alone after the
  // transcript. Only a build that answers nothing (fp16 overflow) or cannot load at all is skipped next time.
  if (kind === 'gemma' && /bad_alloc|out of memory|memory|allocat/i.test(reason)) return
  if (kind === 'gemma') avoid.value = { ...avoid.value, ...(dtype === 'q4' ? { gemmaQ4: true } : { gemmaQ4f16: true }) }
  else if (device === 'webgpu') avoid.value = { ...avoid.value, nllbWebgpu: true }
  try { localStorage.setItem(AVOID_KEY, JSON.stringify(avoid.value)) } catch { /* ignore */ }
}
const transChoiceBestMb = computed(() => translatorChoice('best', caps.value).approxMB)
const canBest = computed(() => quality.value === 'better' && bestTranslatorAvailable(caps.value) && wantsNllb.value)
const translator = computed<Translator>(() => (canBest.value && useBest.value ? 'best' : 'standard'))

// ---- names of the film, and the opt-in AI translation (the user's own key; only subtitle TEXT is sent)
const NAMES_KEY = 'nationsub:names'
const namesText = ref((() => { try { return localStorage.getItem(NAMES_KEY) ?? '' } catch { return '' } })())
watch(namesText, (v) => { try { localStorage.setItem(NAMES_KEY, v) } catch { /* ignore */ } })
const names = computed(() => parseNames(namesText.value))
const ai = reactive(loadAiSettings())
watch(() => ({ ...ai }), (v) => saveAiSettings(v), { deep: true })
const aiOn = computed(() => ai.enabled && wantsNllb.value)
const aiProviderInfo = computed(() => AI_PROVIDERS[ai.provider])
const aiReady = computed(() => !aiOn.value || (!!ai.key.trim() && ai.consent))
const aiCheck = ref('')
const aiProgress = ref('')
const aiModelInUse = ref('')
/** models the key may use (from "Check key"): offered in the model box */
const aiKeyModels = ref<string[]>([])
const aiModelOptions = computed(() => {
  const list = aiProviderInfo.value.models.map((m) => ({ id: m.id, note: m.note }))
  if (ai.provider === 'gemini') for (const id of aiKeyModels.value) if (!list.some((m) => m.id === id) && /flash|pro/.test(id)) list.push({ id, note: '' })
  return list
})
const aiModelId = () => ai.model.trim() || (ai.provider === 'claude' ? DEFAULT_CLAUDE_MODEL : DEFAULT_GEMINI_MODEL)
const aiLimits = computed(() => (ai.provider === 'claude' ? CLAUDE_LIMITS : GEMINI_LIMITS))
function setProvider(p: AiProvider) {
  ai.provider = p
  ai.model = AI_PROVIDERS[p].models[0]!.id
  aiCheck.value = ''
}
async function checkKey() {
  aiCheck.value = t('aiChecking')
  try {
    const models = await checkGeminiKey(ai.key.trim())
    aiKeyModels.value = models
    aiCheck.value = t('aiKeyOk') + (models.length ? ` (${models.length} models)` : '')
  } catch (e) { aiCheck.value = e instanceof AiFatal ? aiStopText(e) : e instanceof Error ? e.message : String(e) }
}
/** "About N requests" before the film is transcribed: ~14 subtitle lines a minute of film. */
const aiEstimate = computed(() => {
  const min = rangeLength.value / 60
  if (!min) return ''
  const lines = Math.round(min * 14)
  const n = estimateRequests(lines, aiLimits.value)
  return t('aiEstimate', { n, lines, p: aiProviderInfo.value.name }) + (ai.provider === 'gemini' ? ' ' + t('aiEstimateFree') : '')
})
/** What the AI is doing, in plain words. */
function aiStatusText(s: AiStatus): string {
  const sec = (ms: number) => Math.max(1, Math.round(ms / 1000))
  switch (s.type) {
    case 'sending': aiModelInUse.value = s.model; return t('aiSending', { a: s.first, b: s.last, m: s.model, n: s.request, of: s.of })
    case 'busy': return t(s.status ? 'aiBusy' : 'aiBusyNet', { m: s.model, c: s.status, s: sec(s.waitMs), n: s.attempt, of: s.of })
    case 'switch': aiModelInUse.value = s.to; return t(s.status === 404 ? 'aiSwitchMissing' : 'aiSwitch', { a: s.from, b: s.to })
    case 'rateLimit': return t('aiMinute', { m: s.model, s: sec(s.waitMs) })
    case 'pacing': return t('aiPacing', { s: sec(s.waitMs) })
  }
}
/** Why the AI stopped, in plain words, with the provider's own message after it. */
function aiStopText(e: AiFatal): string {
  const key = ({ daily: 'aiStopDaily', busy: 'aiStopBusy', auth: 'aiStopAuth', model: 'aiStopModel', quota: 'aiStopQuota', other: 'aiStopOther' } as const)[e.kind]
  return t(key, { m: e.model || aiModelId() }) + ' ' + t('aiDetails', { d: e.message.slice(0, 240) })
}
/** The AI subtitler for a run: the chosen model first, then (Gemini) the fallbacks the key can use. */
async function makeSubtitler(from: string): Promise<AiSubtitler> {
  const key = ai.key.trim()
  const available = ai.provider === 'gemini' ? (aiKeyModels.value.length ? aiKeyModels.value : await geminiAvailable(key)) : []
  if (available.length) aiKeyModels.value = available
  const mock = !!import.meta.env.VITE_MOCK_WORKER
  return new AiSubtitler(aiClients(ai.provider, key, aiModelId(), available), {
    from,
    to: target.value,
    names: names.value.map((n) => ({ source: n.from, target: n.to })),
    notes: ai.notes,
    onStatus: (st) => { aiProgress.value = aiStatusText(st) },
    // the smoke test does not wait real seconds
    ...(mock ? { busyRetryMs: [30, 30, 30], sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 30))) } : {}),
  })
}
function forgetKey() {
  forgetAiKey()
  ai.key = ''
  aiCheck.value = ''
  notice.value = t('aiForgotten')
}
const runTranslator = computed<Translator | 'ai'>(() => (aiOn.value ? 'ai' : translator.value))
// with the speech model loaded the small CPU translator goes first; alone (after the speech model is released) the faster one
const transPlan = computed(() => translatorPlan(translator.value, caps.value, avoid.value, true))
const transPlanAlone = computed(() => translatorPlan(translator.value, caps.value, avoid.value, false))
const transChoice = computed(() => transPlan.value[0]!)
const modelList = computed(() => {
  const list = [{ name: choice.value.id, mb: choice.value.approxMB }]
  if (wantsNllb.value && !aiOn.value) list.push({ name: transChoice.value.id, mb: transChoice.value.approxMB })
  return list
})
const rangeResult = computed(() => resolveRange(rangeFrom.value, rangeTo.value, probe.value?.duration ?? null))
const range = computed(() => (rangeResult.value.ok ? rangeResult.value.range : null))
const rangeError = computed(() => (rangeResult.value.ok ? '' : t(({ format: 'errRangeFormat', order: 'errRangeOrder', beyond: 'errRangeBeyond' } as const)[rangeResult.value.error])))
const rangeLength = computed(() => (range.value ? range.value.to - range.value.from : (probe.value?.duration ?? 0)))
/** The speech detector (Silero VAD) is tiny and always downloaded with the speech model: listed, not confirmed separately. */
const vadMb = Math.round((MIRROR_MODELS.find((m) => m.id === VAD_MODEL.id)?.totalBytes ?? VAD_MODEL.approxMB * 1e6) / 1e5) / 10
const totalMb = computed(() => Math.round(modelList.value.reduce((s, m) => s + m.mb, 0) + vadMb))
const confirmedKey = (id: string) => `nationsub:downloaded:${id}`
/** The "downloaded" flag is only believed if the files are really in the browser cache (flags alone were wrong once). */
async function allConfirmed() {
  try { if (!modelList.value.every((m) => localStorage.getItem(confirmedKey(m.name)) === '1')) return false } catch { return false }
  if (import.meta.env.VITE_MOCK_WORKER) return true
  try {
    const urls: string[] = []
    for (const n of [MODEL_CACHE_NAME, LEGACY_CACHE_NAME]) urls.push(...(await (await caches.open(n)).keys()).map((r) => r.url))
    return modelList.value.every((m) => urls.some((u) => u.includes(`/${m.name}/resolve/`)))
  } catch { return false }
}
function markConfirmed() {
  // not when the browser refused to keep a file: the next run has to download again, and must say so
  if (cacheFailed.value) return
  try { modelList.value.forEach((m) => localStorage.setItem(confirmedKey(m.name), '1')) } catch { /* ignore */ }
}
const cacheFailed = ref(false)
const cacheWarning = ref('')
/** Ask the browser to keep the models for good, and warn if there is clearly not enough room. */
async function checkStorage() {
  cacheFailed.value = false; cacheWarning.value = ''
  try {
    const st = navigator.storage
    if (!st) return
    if (st.persist && !(await st.persisted?.())) await st.persist().catch(() => false)
    const est = await st.estimate?.()
    if (est?.quota && est.usage !== undefined) {
      const freeMb = Math.round((est.quota - est.usage) / 1048576)
      if (!(await allConfirmed()) && freeMb < totalMb.value * 1.15) cacheWarning.value = t('cacheNoRoom', { free: freeMb, need: totalMb.value })
    }
  } catch { /* storage info is optional */ }
}
const allConfirmedNow = ref(false) // true: models already downloaded, so the dialog only shows the estimate
const isLong = computed(() => rangeLength.value > 20 * 60)
const lenText = (sec: number) => {
  const d = formatDuration(sec)
  return d.h > 0 ? t('hm', d) : t('minutesOnly', { m: d.m })
}
const estimateText = computed(() => {
  const d = rangeLength.value
  if (!d) return ''
  const secs = guessSeconds(d, choice.value.device, quality.value, wantsNllb.value)
  return t('confirmEstimate', { len: lenText(d), t: lenText(secs) })
})

// ---- file handling
async function setFile(f: File | undefined | null) {
  if (!f) return
  if (videoUrl.value) URL.revokeObjectURL(videoUrl.value)
  file.value = f
  videoUrl.value = URL.createObjectURL(f)
  error.value = ''; notice.value = ''
  resetResult()
  imported.value = false; subsFile.value = null
  phase.value = 'idle'
  probe.value = null
  try {
    const { openAudioSource } = await import('./lib/source') // Mediabunny: loaded when a file is opened, not with the page
    const src = await openAudioSource(f) // reads only the file's header
    probe.value = { duration: src.duration }
    src.dispose()
  } catch (e) { fail(e) }
}
function resetResult() {
  job = null
  tracks.original = []; tracks.tailOriginal = []
  progress.value = { done: 0, total: null, eta: null, speed: null }
}
const SUBS_RE = /\.(srt|vtt|ass|ssa|sbv)$/i
function onPick(e: Event) { void openAny((e.target as HTMLInputElement).files?.[0]) }
function onDrop(e: DragEvent) { e.preventDefault(); void openAny(e.dataTransfer?.files?.[0]) }
/** a subtitle file dropped on the video box is opened as subtitles */
function openAny(f: File | undefined | null) { return f && SUBS_RE.test(f.name) ? importSubs(f) : setFile(f) }

// ---- an existing subtitle file (.srt / .vtt): fix it, re-time it or translate it, without running Whisper ----
const subsFile = ref<File | null>(null)
const imported = ref(false)
/** earlier edits of this file were found and opened: offer the file as it is instead */
const importRestored = ref(false)
let importParsed: { cues: Cue[]; lang: string } | null = null
/** the save key of an opened file: its name and its exact content (FNV-1a), so a changed file starts afresh */
let importKeyNow = ''
function importKeyOf(name: string, text: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0
  return `import:${name}:${text.length}:${h.toString(16)}`
}
async function importSubs(f: File | undefined | null) {
  if (!f) return
  error.value = ''; notice.value = ''
  let text: string
  let encoding: string
  // old Persian, Arabic, Russian or Chinese files are often not UTF-8 (src/lib/decode.ts)
  try { ({ text, encoding } = decodeText(new Uint8Array(await f.arrayBuffer()))) } catch (e) { fail(e); return }
  const { cues: parsed, skipped, repaired } = parseSubtitles(text)
  if (!parsed.length) { error.value = t('importNone', { f: f.name }); return }
  const guess = importLanguage(parsed.map((c) => c.text), spoken.value, lastSpoken())
  // Persian typed on an Arabic keyboard, or saved as Windows-1256, has Arabic ي and ك: use the Persian letters
  if (guess === 'fa') for (const c of parsed) c.text = persianWriting(c.text)
  subsFile.value = f
  importParsed = { cues: parsed, lang: guess }
  importKeyNow = importKeyOf(f.name, text)
  const rec = await resumeStore.get(importKeyNow).catch(() => null)
  const restored = !!rec?.original.length
  openImported(restored ? rec!.original : parsed, restored ? rec!.spoken : guess)
  importRestored.value = restored
  notice.value = restored
    ? t('importRestored', { f: f.name })
    : t('importDone', { n: parsed.length, l: getLanguage(guess).native }) +
      (skipped ? ' ' + t('importSkipped', { n: skipped }) : '') +
      (repaired ? ' ' + t('importRepaired', { n: repaired }) : '') +
      (encoding !== 'utf-8' && !encoding.startsWith('utf-16') ? ' ' + t('importEncoding', { e: encoding }) : '')
}
function openImported(list: Cue[], lang: string, keepHistory = false) {
  const f = subsFile.value
  if (!f) return
  resetResult()
  if (!keepHistory) { history.clear(); historyTick.value++ }
  selectedId.value = null
  imported.value = true
  spokenResult.value = lang
  if (target.value === lang) target.value = lang === 'en' ? (LANGUAGES.find((l) => l.code !== 'en' && l.code === uiLang.value)?.code ?? LANGUAGES.find((l) => l.code !== 'en')!.code) : 'en'
  const duration = Math.max(1, ...list.map((c) => c.end))
  const key = importKeyNow
  const rec: ResumeRecord = {
    key, savedAt: Date.now(), nextWindow: windowCount(duration), windowCount: windowCount(duration), duration, spoken: lang,
    original: list, translated: null, asmOriginal: { pending: [], nextId: Math.max(0, ...list.map((c) => c.id)) + 1 }, asmTranslated: null, complete: true, range: null,
  }
  job = new SubtitleJob({
    file: f, target: target.value, spoken: lang, quality: 'fast', translator: 'standard', translatorPlan: transPlanAlone.value, translatorPlanAlone: transPlanAlone.value,
    engine, tracks, resume: rec, keyOverride: key, onSaveError, names: names.value, onProgress: () => undefined, onEvent,
  })
  view.value = list.some((c) => c.translation !== undefined) ? 'translated' : 'original'
  phase.value = 'done'
  void job.persist()
}
/** the file as it is, without the earlier edits (Undo brings the edits back) */
function importFresh() {
  if (!importParsed) return
  remember()
  openImported(importParsed.cues.map((c) => ({ ...c })), importParsed.lang, true)
  importRestored.value = false
  notice.value = t('importFreshDone')
}
function setImportLang(code: string) {
  spokenResult.value = code
  if (job) job.spoken = code
  void job?.persist()
}
/** the subtitle language changed: translations into the old one would be mislabeled, so they are removed (Undo brings them back) */
watch(target, (to, from) => {
  if (!imported.value || phase.value !== 'done' || !hasTranslation.value || to === from) return
  remember()
  for (const c of tracks.original) delete c.translation
  view.value = 'original'
  notice.value = t('importTargetChanged', { l: getLanguage(from).native })
})
/** a video for opened subtitles, to watch them on it (the subtitles stay as they are) */
const attachedVideo = ref<File | null>(null)
function attachVideo(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  if (videoUrl.value) URL.revokeObjectURL(videoUrl.value)
  videoUrl.value = URL.createObjectURL(f)
  attachedVideo.value = f
}

// ---- burn the subtitles into a copy of the video (src/lib/burn.ts), on this computer ----
const burnSource = computed(() => file.value ?? attachedVideo.value)
const burnSize = ref<BurnSize>('medium')
const burnBox = ref(false)
const burnTop = ref(false)
const burnRunning = ref(false)
const burnFraction = ref(0)
const burnNote = ref('')
let burnJob: BurnJob | null = null
const canBurn = computed(() => !!burnSource.value && (phase.value === 'done' || phase.value === 'paused') && !localRunning.value && !againRunning.value && shownCues.value.some((c) => !c.pending && c.text.trim()))
const burnBig = computed(() => (burnSource.value?.size ?? 0) > 1.5e9 && !('showSaveFilePicker' in window))
type SavePicker = (o: { suggestedName: string; types?: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<{ createWritable(): Promise<FileSystemWritableFileStream> }>
let burnMod: typeof import('./lib/burn') | null = null
async function burn() {
  const src = burnSource.value
  if (!src || burnRunning.value) return
  error.value = ''; burnNote.value = ''
  burnRunning.value = true
  burnFraction.value = 0
  let writable: FileSystemWritableFileStream | null = null
  let audio = 'none' as 'kept' | 'dropped' | 'none'
  void acquireWakeLock()
  acquireWebLock()
  try {
    burnMod = await import('./lib/burn') // Mediabunny's encoder side: loaded only when it is used
    const { burnedName, planBurn, prepareBurn } = burnMod
    await document.fonts?.load('700 40px Vazirmatn').catch(() => undefined)
    const cuesNow = shownCues.value.filter((c) => !c.pending).map((c) => ({ ...c }))
    const lang = viewLang.value
    // look at the file first (container and codec decide the name), then ask where to save it
    const plan = await planBurn(src)
    const name = burnedName(src.name, lang, plan.ext)
    const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker
    if (picker) {
      try {
        const handle = await picker({ suggestedName: name, types: [{ description: plan.ext.toUpperCase(), accept: { [plan.mime]: ['.' + plan.ext] } }] })
        writable = await handle.createWritable()
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return // the user closed the dialog
        writable = null // no permission (e.g. the click is too long ago): build it in memory instead
      }
    }
    burnJob = await prepareBurn({
      file: src, cues: cuesNow, style: { size: burnSize.value, box: burnBox.value, top: burnTop.value }, writable: writable ?? undefined,
      onProgress: (p) => { burnFraction.value = p },
      onAudio: (a) => { audio = a },
    }, plan)
    const blob = await burnJob.run()
    if (writable) await writable.close().catch(() => undefined)
    writable = null
    if (blob) download(name, blob)
    burnNote.value = t(blob ? 'burnDone' : 'burnSaved', { f: name }) + (audio === 'dropped' ? ' ' + t('burnNoSound') : '')
  } catch (e) {
    if (writable) await writable.abort().catch(() => undefined)
    if (burnMod && e instanceof burnMod.BurnError) {
      if (e.code === 'cancelled') burnNote.value = t('burnCancelled')
      else error.value = t(({ noVideo: 'burnNoVideo', noEncoder: 'burnNoEncoder', cannotRead: 'burnCannotRead' } as const)[e.code], { m: e.message })
    } else error.value = t('burnFailed', { m: e instanceof Error ? e.message : String(e) })
  } finally {
    burnJob = null
    burnRunning.value = false
    releaseWakeLock()
  }
}
function cancelBurn() { void burnJob?.cancel() }
// on-device translation of the lines that exist
const localRunning = ref(false)
const localStatus = ref('')
const localOnlyMissing = ref(true)
const canTranslateHere = computed(() => imported.value && phase.value === 'done' && !!tracks.original.length && spokenResult.value !== target.value)
const localMissing = computed(() => tracks.original.filter((c) => c.text.trim() && c.translation === undefined).length)
const localTranslator = computed(() => transPlanAlone.value[0]!)
const localDownloaded = computed(() => { try { return localStorage.getItem(confirmedKey(localTranslator.value.id)) === '1' } catch { return false } })
async function translateHere() {
  if (!job || localRunning.value) return
  error.value = ''; notice.value = ''
  localRunning.value = true
  localStatus.value = ''
  job.retarget(target.value)
  job.spoken = spokenResult.value
  Object.keys(files).forEach((k) => delete files[k])
  void acquireWakeLock()
  acquireWebLock()
  try {
    const only = localOnlyMissing.value && localMissing.value > 0
    const out = await job.translateExisting(only, (a, b) => { localStatus.value = t('translatingLines', { a, b }) })
    if (out === 'done') {
      try { localStorage.setItem(confirmedKey(localTranslator.value.id), '1') } catch { /* ignore */ }
      notice.value = t('importTranslated', { n: tracks.original.filter((c) => c.translation).length, l: getLanguage(target.value).native })
    } else notice.value = t('cancelled')
    if (hasTranslation.value) view.value = 'translated'
  } catch (e) {
    fail(e)
  } finally {
    localRunning.value = false
    localStatus.value = ''
    releaseWakeLock()
  }
}
function stopHere() { job?.cancel() }

function fail(e: unknown) {
  if (e instanceof AudioDecodeError) {
    error.value = t(({ tooLong: 'errTooLong', tooLongSmall: 'errTooLongSmall', empty: 'errEmpty', bigUnsupported: 'errBig', decode: 'errDecode', noAudio: 'errNoAudio' } as const)[e.code])
  } else error.value = t('errRun', { m: e instanceof Error ? e.message : String(e) })
}

// ---- resume lookup
watch([file, probe, target, quality, runTranslator, range, phase], async () => {
  saved.value = null
  const d = probe.value?.duration
  if (!file.value || !d || !rangeResult.value.ok || (phase.value !== 'idle' && phase.value !== 'confirm')) return
  const rec = await resumeStore.get(resumeKey({ name: file.value.name, size: file.value.size, duration: d, target: target.value, quality: quality.value, translator: runTranslator.value, range: range.value }))
  if (rec && (rec.original.length || rec.nextWindow > 0)) saved.value = rec
})
const savedTime = computed(() => (saved.value ? formatClock(Math.min(saved.value.duration, saved.value.nextWindow * HOP_S)) : ''))

// ---- run control
let pendingResume: ResumeRecord | null = null
async function begin(fresh: boolean) {
  if (!file.value) return
  error.value = ''; notice.value = ''
  if (!aiReady.value) { error.value = ai.key.trim() ? t('aiNeedConsent') : t('aiNeedKey'); return }
  if (fresh) {
    if (saved.value) void resumeStore.delete(saved.value.key)
    pendingResume = null
    resetResult()
  } else {
    pendingResume = saved.value
  }
  allConfirmedNow.value = await allConfirmed()
  if (!allConfirmedNow.value || isLong.value) { phase.value = 'confirm'; return }
  runPromise = go()
}
function openSaved() {
  if (!file.value || !saved.value) return
  pendingResume = saved.value
  runPromise = go()
}

let wakeLock: { release(): Promise<void> } | null = null
async function acquireWakeLock() {
  try {
    const nav = navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }
    wakeLock = (await nav.wakeLock?.request('screen')) ?? null
  } catch { /* not supported or refused: fine */ }
}
// A Web Lock held during a run: Chrome does not freeze or discard a background tab that holds one.
// (It does NOT stop Chrome from slowing a hidden tab down; only keeping the tab in front does that.)
let webLockRelease: (() => void) | null = null
function acquireWebLock() {
  try {
    const locks = (navigator as unknown as { locks?: { request(n: string, cb: () => Promise<void>): Promise<void> } }).locks
    if (!locks || webLockRelease) return
    void locks.request('nationsub-run', () => new Promise<void>((resolve) => { webLockRelease = resolve })).catch(() => undefined)
  } catch { /* not supported: fine */ }
}
function releaseWakeLock() {
  void wakeLock?.release().catch(() => undefined); wakeLock = null
  webLockRelease?.(); webLockRelease = null
}
const wasHidden = ref(false)
function onVisible() {
  if (phase.value !== 'running') return
  if (document.visibilityState === 'hidden') { wasHidden.value = true; return }
  if (!wakeLock) void acquireWakeLock()
}
function beforeUnload(e: BeforeUnloadEvent) {
  if (phase.value !== 'running' && !againRunning.value && !localRunning.value && !burnRunning.value) return
  e.preventDefault()
  e.returnValue = ''
}
onMounted(async () => {
  caps.value = await detectCaps()
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('beforeunload', beforeUnload)
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisible)
  window.removeEventListener('beforeunload', beforeUnload)
})

async function go() {
  if (!file.value) return
  detected.value = null
  lastWorkerError = ''
  await checkStorage()
  Object.keys(files).forEach((k) => delete files[k])
  stage.value = 'preparing'
  phase.value = 'running'
  wasHidden.value = false
  aiProgress.value = ''
  void acquireWakeLock()
  acquireWebLock()
  if (!job || pendingResume) {
    job = new SubtitleJob({
      file: file.value, target: target.value, spoken: spoken.value, fallbackSpoken: lastSpoken(), quality: quality.value, translator: runTranslator.value, translatorPlan: transPlan.value, translatorPlanAlone: transPlanAlone.value, onDefer: () => { notice.value = t('translatorDeferred') }, onSaveError, range: range.value, engine, tracks,
      resume: pendingResume, onProgress: (p) => { progress.value = p; if (job) spokenResult.value = job.spoken }, onEvent,
      names: names.value,
      ai: aiOn.value ? await makeSubtitler(spoken.value === 'auto' ? (lastSpoken() ?? 'fa') : spoken.value) : null,
      onAiStopped: (e) => { notice.value = t('aiStopped', { m: aiStopText(e) }) },
      onAiProgress: (n) => { aiProgress.value = t('aiProgress', { n, p: aiModelInUse.value || aiProviderInfo.value.name }) },
    })
    if (pendingResume) {
      spokenResult.value = pendingResume.spoken
      view.value = pendingResume.original.some((c) => c.translation !== undefined) ? 'translated' : 'original'
    }
    pendingResume = null
  }
  if (job.complete) { // saved, finished subtitles: nothing to run
    releaseWakeLock()
    phase.value = 'done'
    return
  }
  try {
    const outcome = await job.run()
    if (outcome === 'done') {
      markConfirmed()
      if (job.aiFailedLines) notice.value = t('aiFailedLines', { n: job.aiFailedLines })
      if (!tracks.original.length) { phase.value = 'idle'; error.value = noSpeechMessage(job.stats); return }
      phase.value = 'done'
    } else {
      phase.value = hasCues.value || (job.nextWindow > 0) ? 'paused' : 'idle'
      if (phase.value === 'idle') notice.value = t('cancelled')
    }
  } catch (e) {
    phase.value = hasCues.value ? 'paused' : 'idle'
    fail(e)
  } finally {
    releaseWakeLock()
  }
}

// "No speech" must say why. A worker error always wins over that message.
let lastWorkerError = ''
function noSpeechMessage(s: { read: number; silent: number; empty: number; withText: number }) {
  if (lastWorkerError) return t('errRun', { m: lastWorkerError })
  const where = range.value ? t('noSpeechIn', { a: formatClock(range.value.from), b: formatClock(range.value.to) }) : t('noSpeech')
  if (s.read > 0 && s.silent === s.read) return where + ' ' + t('noSpeechAllSilent', { n: s.read })
  return where + ' ' + t('noSpeechDetail', { n: s.read, s: s.silent, e: s.empty })
}

function onEvent(e: WorkerEvent) {
  switch (e.type) {
    // which models really ran: read by the quality harness (scripts/eval), harmless otherwise
    case 'device': device.value = e.device; if (e.model) document.documentElement.dataset.speechModel = e.model; break
    case 'translatorReady': document.documentElement.dataset.translatorModel = e.model; break
    case 'host':
      modelHost.value = { host: hostName(e.host), failed: e.failed.map((f) => `${hostName(f.host)} (${f.reason.slice(0, 80)})`).join(', ') }
      document.documentElement.dataset.modelHost = e.host
      break
    case 'vad': document.documentElement.dataset.vad = e.ok ? VAD_MODEL.id : `unavailable: ${e.reason ?? ''}`; break
    case 'stage': stage.value = e.stage; break
    case 'file': files[e.file] = { loaded: e.loaded, total: e.total, done: e.done }; break
    case 'translatorFallback':
      rememberFailure(e.fromKind, e.fromDevice, e.fromDtype, e.reason)
      notice.value = e.to ? t('translatorFellBack', { from: e.from, to: e.to, why: e.reason.slice(0, 160) }) : t('translatorFallback')
      break
    case 'error': lastWorkerError = e.message; break
    case 'cache':
      if (e.status === 'failed') {
        cacheFailed.value = true
        cacheWarning.value = t('cacheRefused', { f: e.file, mb: Math.round(e.bytes / 1048576), why: (e.reason ?? '').slice(0, 160) })
        try { modelList.value.forEach((m) => localStorage.removeItem(confirmedKey(m.name))) } catch { /* ignore */ }
      }
      break
    case 'detected': detected.value = { lang: e.lang, confident: e.confident, guess: e.guess, usedFallback: e.usedFallback }; spokenResult.value = e.lang; if (e.confident) rememberSpoken(e.lang); break
    case 'windowResult': markConfirmed(); break
  }
}
// show the translation as soon as the first translated cue exists
let shownTranslated = false
watch(hasTranslation, (v) => { if (v && !shownTranslated) { shownTranslated = true; view.value = 'translated' } if (!v) shownTranslated = false })

function cancel() { job?.cancel() }

// ---- "Translate again with AI": on the transcript that exists, without running Whisper again
const againOpen = ref(false)
const againRunning = ref(false)
const againOnlyMissing = ref(true)
const againStatus = ref('')
const canAiAgain = computed(() => (phase.value === 'done' || phase.value === 'paused') && !!tracks.original.length && spokenResult.value !== target.value && !localRunning.value)
const againMissing = computed(() => tracks.original.filter((c) => c.text.trim() && !c.translation).length)
const againLines = computed(() => tracks.original.filter((c) => c.text.trim() && (!againOnlyMissing.value || !c.translation)))
const againEstimate = computed(() => {
  const n = packBatches(againLines.value.map((c) => ({ id: c.id, text: c.text })), aiLimits.value).length
  return t('aiEstimateExact', { n, lines: againLines.value.length, p: aiProviderInfo.value.name }) + (ai.provider === 'gemini' ? ' ' + t('aiEstimateFree') : '')
})
function openAgain() {
  againOpen.value = !againOpen.value
  againOnlyMissing.value = againMissing.value > 0
  againStatus.value = ''
}
async function runAgain() {
  if (!job || againRunning.value) return
  error.value = ''
  if (!ai.key.trim()) { error.value = t('aiNeedKey'); return }
  if (!ai.consent) { error.value = t('aiNeedConsent'); return }
  if (!againLines.value.length) { againStatus.value = t('aiAgainNothing'); return }
  againRunning.value = true
  aiModelInUse.value = ''
  againStatus.value = ''
  aiProgress.value = ''
  void acquireWakeLock()
  try {
    const sub = await makeSubtitler(spokenResult.value)
    const stopped = await job.translateWithAi(sub, againOnlyMissing.value, (done, total) => { againStatus.value = t('aiAgainProgress', { a: done, b: total, m: aiModelInUse.value || sub.model }) })
    if (stopped) notice.value = t('aiStopped', { m: aiStopText(stopped) })
    else if (!sub.cancelled) {
      notice.value = t('aiAgainDone', { n: tracks.original.filter((c) => c.translation).length, m: sub.model }) + (sub.failedLines ? ' ' + t('aiFailedLines', { n: sub.failedLines }) : '')
      againOpen.value = false
    }
    if (hasTranslation.value) view.value = 'translated'
  } catch (e) {
    fail(e)
  } finally {
    againRunning.value = false
    aiProgress.value = ''
    releaseWakeLock()
  }
}
function stopAgain() { job?.stopAi() }

// "Not sure which language" -> one tap: stop, forget the wrong start, run again with that language
let runPromise: Promise<void> = Promise.resolve()
async function restartWithLanguage(code: string) {
  const j = job
  j?.cancel()
  await runPromise
  if (j?.key) await resumeStore.delete(j.key)
  spoken.value = code
  rememberSpoken(code)
  resetResult()
  runPromise = go()
}
function confirmGo() { runPromise = go() }
function continueRun() { error.value = ''; runPromise = go() }
function startOverFromPaused() { if (job?.key) void resumeStore.delete(job.key); resetResult(); phase.value = 'idle' }

// ---- editor
function seek(c: Cue) {
  if (video.value) { video.value.currentTime = c.start + 0.01; currentTime.value = c.start }
}
function onTime() { currentTime.value = video.value?.currentTime ?? 0 }
function isActive(c: Cue) { return currentTime.value >= c.start && currentTime.value < c.end }
function editTime(c: Cue, field: 'start' | 'end', ev: Event, record = true) {
  const input = ev.target as HTMLInputElement
  const v = parseClock(input.value)
  // not a time, or an end at or before the start (a cue of 1 ms that is never seen): not taken
  if (v === null || (field === 'end' && v <= c.start)) { input.value = cueClock(c[field]); return }
  if (record) remember()
  // a start moved past the end takes the end along (the cue keeps its length)
  if (field === 'start' && v >= c.end) c.end = Math.round((v + (c.end - c.start)) * 1000) / 1000
  c[field] = v
  fixOverlaps()
  // typed as plain seconds ("75.5"): shown back as a time ("1:15.5") even when the value did not change
  input.value = cueClock(c[field])
}
/** Up / Down in a time box move it by 0.1 s (1 s with Shift), as the number box it replaced did */
function nudgeTime(c: Cue, field: 'start' | 'end', ev: KeyboardEvent, dir: 1 | -1) {
  // Alt+↑/↓ moves to the previous/next cue (onEditorKey), also from a time box: that is not a nudge
  if (ev.altKey || ev.ctrlKey || ev.metaKey) return
  ev.preventDefault()
  const input = ev.target as HTMLInputElement
  const now = parseClock(input.value) ?? c[field]
  input.value = cueClock(Math.max(0, Math.round((now + dir * (ev.shiftKey ? 1 : 0.1)) * 1000) / 1000))
  // a run of presses on the same box (a key held down) is one Undo step
  const at = performance.now()
  const same = lastNudge && lastNudge.id === c.id && lastNudge.field === field && at - lastNudge.at < 1500
  lastNudge = { id: c.id, field, at }
  editTime(c, field, ev, !same)
}
let lastNudge: { id: number; field: 'start' | 'end'; at: number } | null = null
/** the browser would not store the progress: say so once, so the subtitles are downloaded before the tab closes */
function onSaveError() { error.value = t('saveFailed') }
function fixOverlaps() {
  const fixed = resolveOverlaps(committed.value)
  committed.value.splice(0, committed.value.length, ...fixed)
}

// ---- timing tools (src/lib/sync.ts): shift, two-point sync, [ and ] keys ----
/** where the model files come from (Hugging Face or the mirror), shown while they load */
const modelHost = ref<{ host: string; failed: string } | null>(null)
const hostName = (u: string) => { try { return new URL(u).host } catch { return u } }
const selectedId = ref<number | null>(null)
const selected = computed(() => committed.value.find((c) => c.id === selectedId.value) ?? null)
const shiftMs = ref(500)
const syncPoints = ref<SyncPoint[]>([])
const syncNote = ref('')
function pick(c: Cue) {
  seek(c)
  if (!c.pending) selectedId.value = c.id
}
/**
 * Subtitle rules on the whole list (for opened files and hand edits): no overlaps, a small gap between cues,
 * at most 7 s, and long enough to read the longer of the two lines at the reading speed of the language shown
 * (the end moves into the silence after the cue, never into the next one). Undoable.
 */
function fixTiming() {
  const list = committed.value
  if (!list.length) return
  const lang = viewLang.value
  const probe = list.map((c) => ({ ...c, text: readingChars(c.translation ?? '') > readingChars(c.text) ? c.translation! : c.text }))
  const { cues: timed } = retimeCues(probe, null, { maxCps: maxCpsFor(lang) })
  const byId = new Map(timed.map((c) => [c.id, c]))
  const changed = list.filter((c) => { const n = byId.get(c.id)!; return Math.abs(n.start - c.start) > 0.0005 || Math.abs(n.end - c.end) > 0.0005 }).length
  if (!changed) { syncNote.value = t('fixTimingNone'); return }
  remember()
  for (const c of list) { const n = byId.get(c.id)!; c.start = n.start; c.end = n.end }
  list.sort((a, b) => a.start - b.start)
  syncNote.value = t('fixTimingDone', { n: changed })
}
/**
 * Line breaks on the whole list (for opened files and hand edits): each line and its translation re-wrapped into at
 * most 2 balanced lines of 42 characters (16 in Chinese and Japanese). The words stay as they are. Undoable.
 */
function fixLines() {
  const list = committed.value
  const rewrap = (x: string) => wrapText(x.replace(/\s*\n\s*/g, ' ').trim())
  const changed = list.filter((c) => tooLongLines(c.text) || (c.translation !== undefined && tooLongLines(c.translation)))
  if (!changed.length) { syncNote.value = t('fixLinesNone'); return }
  remember()
  for (const c of changed) {
    if (tooLongLines(c.text)) c.text = rewrap(c.text)
    if (c.translation !== undefined && tooLongLines(c.translation)) c.translation = rewrap(c.translation)
  }
  const still = changed.filter((c) => tooLongLines(c.text) || (c.translation !== undefined && tooLongLines(c.translation))).length
  syncNote.value = t('fixLinesDone', { n: changed.length }) + (still ? ' ' + t('fixLinesStill', { n: still }) : '')
}
function shift(fromSelected: boolean) {
  if (!Number.isFinite(shiftMs.value) || !shiftMs.value) return
  if (fromSelected && !selected.value) return
  remember()
  shiftCues(committed.value, shiftMs.value, fromSelected ? selected.value!.id : undefined)
  fixOverlaps()
}
function markSync() {
  if (!selected.value || !video.value) return
  const p = { was: selected.value.start, now: Math.round(video.value.currentTime * 1000) / 1000 }
  syncPoints.value = [...syncPoints.value.filter((x) => Math.abs(x.was - p.was) > 0.001), p].slice(-2)
  syncNote.value = ''
}
function applySync() {
  const [a, b] = syncPoints.value
  const f = a && b ? syncLine(a, b) : null
  if (!f) { syncNote.value = t('syncBadPoints'); return }
  remember()
  applyMap(committed.value, f)
  fixOverlaps()
  syncNote.value = t('syncDone', { s: (scaleOf(a!, b!) ?? 1).toFixed(5) })
  syncPoints.value = []
}
/** [ = start of the selected cue at the video's time, ] = its end (not while typing in a field) */
/** Alt+↑/↓: previous/next cue (selects it, jumps the video there, puts the cursor in its text); Alt+P: play/pause;
 * Alt+R: play the selected cue again from its start. They work while typing, so a line can be fixed without the mouse. */
function onEditorKey(e: KeyboardEvent): boolean {
  if (!e.altKey || e.ctrlKey || e.metaKey || !inResult.value) return false
  const list = listedCues.value.filter((c) => !c.pending)
  const k = e.key.toLowerCase()
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!list.length) return false
    const i = list.findIndex((c) => c.id === selectedId.value)
    const j = i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))
    const c = list[j]!
    selectedId.value = c.id
    seek(c)
    focusRow(c.id)
    return true
  }
  if (e.code === 'KeyP' || k === 'p') {
    const v = video.value
    if (!v) return false
    if (v.paused) void v.play().catch(() => undefined)
    else v.pause()
    return true
  }
  if (e.code === 'KeyR' || k === 'r') {
    const c = selected.value
    if (!c || !video.value) return false
    seek(c)
    void video.value.play().catch(() => undefined)
    return true
  }
  return false
}
function onKey(e: KeyboardEvent) {
  if (onEditorKey(e)) { e.preventDefault(); return }
  // Ctrl/Cmd+F in the editor opens the page's own Find and replace (the browser's find does not reach text inside
  // the boxes of a long list, and cannot replace); a second Ctrl/Cmd+F there gives the browser's find
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f' && canEdit.value) {
    const box = document.querySelector<HTMLDetailsElement>('[data-test="find"]')
    const input = box?.querySelector<HTMLInputElement>('[data-test="find-text"]')
    if (box && input && document.activeElement !== input) {
      e.preventDefault()
      box.open = true
      void nextTick(() => { input.focus(); input.select() })
      return
    }
  }
  const el = e.target as HTMLElement | null
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return
  // Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl+Y: the list's own undo (inside a text box the browser's undo works on its text)
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
    if (!canEdit.value) return
    e.preventDefault()
    if (e.key.toLowerCase() === 'y' || e.shiftKey) redo()
    else undo()
    return
  }
  if (e.key !== '[' && e.key !== ']') return
  const c = selected.value
  if (!c || !video.value) return
  const now = Math.round(video.value.currentTime * 1000) / 1000
  if (e.key === ']' && now <= c.start) return
  remember()
  if (e.key === '[') {
    c.start = now
    if (c.end <= now) c.end = Math.round((now + 1) * 1000) / 1000
  } else {
    c.end = now
  }
  e.preventDefault()
  fixOverlaps()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

// ---- editing the list by hand (src/lib/editOps.ts): split, merge, add, delete, find and replace, undo ----
/** structure may change only while nothing writes to the list: not during a run or an AI pass */
const canEdit = computed(() => (phase.value === 'done' || phase.value === 'paused') && !againRunning.value && !localRunning.value && !burnRunning.value)
const history = new EditHistory(200)
const historyTick = ref(0) // makes canUndo/canRedo reactive
const canUndo = computed(() => (historyTick.value, history.canUndo))
const canRedo = computed(() => (historyTick.value, history.canRedo))
/** snapshot of the list BEFORE a change */
function remember() { history.record(committed.value); historyTick.value++ }
function setList(list: typeof tracks.original) { tracks.original = list }
function undo() {
  const prev = history.undo(committed.value)
  historyTick.value++
  if (prev) { setList(prev); editNote.value = t('editUndone') }
}
function redo() {
  const next = history.redo(committed.value)
  historyTick.value++
  if (next) { setList(next); editNote.value = t('editRedone') }
}
// typing: one undo step per text box visit (taken on the first keystroke, so a click alone adds none)
let typingSnap = false
function onRowFocus(c: Cue) { if (!c.pending) selectedId.value = c.id; typingSnap = false }
function onRowInput(c: Cue, v: string) {
  if (!typingSnap) { remember(); typingSnap = true }
  setRowText(c, v)
}
const editNote = ref('')
function editOp(op: 'split' | 'merge' | 'add' | 'delete') {
  if (!canEdit.value) return
  editNote.value = ''
  const id = selectedId.value
  const list = committed.value
  if (op === 'add') {
    remember()
    const r = addCueAfter(list, selected.value ? id : null)
    setList(r.cues); fixOverlaps()
    selectedId.value = r.id
    editNote.value = t('editAdded')
    focusRow(r.id)
    return
  }
  if (id === null || !selected.value) return
  const next = op === 'split' ? splitCue(list, id, video.value?.currentTime) : op === 'merge' ? mergeWithNext(list, id) : deleteCue(list, id)
  if (!next) { editNote.value = t(op === 'split' ? 'editCantSplit' : op === 'merge' ? 'editCantMerge' : 'editCantDelete'); return }
  remember()
  const i = list.findIndex((c) => c.id === id)
  setList(next); fixOverlaps()
  if (op === 'delete') selectedId.value = committed.value[Math.min(i, committed.value.length - 1)]?.id ?? null
  editNote.value = t(op === 'split' ? 'editSplitDone' : op === 'merge' ? 'editMerged' : 'editDeleted')
}
function focusRow(id: number) {
  setTimeout(() => {
    const el = document.querySelector<HTMLTextAreaElement>(`[data-cue="${id}"] textarea`)
    el?.focus(); el?.scrollIntoView({ block: 'nearest' })
  }, 30)
}
// find and replace, in the language shown
const findText = ref('')
const replaceText = ref('')
const findOpts = reactive<FindOptions>({ caseSensitive: false, wholeWord: false })
const findCount = computed(() => countMatches(committed.value.map(rowText), findText.value, findOpts))
const findNote = ref('')
function doReplaceAll() {
  if (!canEdit.value || !findCount.value) return
  remember()
  const n = findCount.value
  for (const c of committed.value) {
    const before = rowText(c)
    const after = replaceAll(before, findText.value, replaceText.value, findOpts)
    if (after !== before) setRowText(c, after)
  }
  findNote.value = t('findReplaced', { n })
}
let findPos = -1
function findNext() {
  const q = findText.value
  if (!q) return
  const list = committed.value
  for (let k = 1; k <= list.length; k++) {
    const i = (findPos + k) % list.length
    if (countMatches([rowText(list[i]!)], q, findOpts)) {
      findPos = i
      onlyCheck.value = false
      selectedId.value = list[i]!.id
      seek(list[i]!)
      focusRow(list[i]!.id)
      return
    }
  }
}
watch(findText, () => { findPos = -1; findNote.value = '' })
// a new film starts with an empty history
watch(file, () => { history.clear(); historyTick.value++; selectedId.value = null })

function download(name: string, body: string | Blob) {
  const url = URL.createObjectURL(typeof body === 'string' ? new Blob([body], { type: 'text/plain;charset=utf-8' }) : body)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), typeof body === 'string' ? 1000 : 60_000)
}
const machineNote = (translated: boolean) => {
  if (!markMachine.value) return ''
  // an opened subtitle file was made by someone else: only a machine translation is NationSub's
  if (imported.value) return translated ? `Machine-translated by NationSub v${appVersion}, not reviewed by a person.` : ''
  return `Machine-generated by NationSub v${appVersion} (speech recognition${translated ? ' and machine translation' : ''}), not reviewed by a person.`
}
/** "Film.fa.srt" opened → downloads named "Film.en.srt", not "Film.fa.en.srt" */
const baseName = computed(() => file.value?.name ?? (subsFile.value ? subtitleBaseName(subsFile.value.name, isSupported) + '.x' : 'subtitles'))
function save(ext: 'srt' | 'vtt') {
  const note = machineNote(showingTranslated.value)
  const body = ext === 'srt' ? toSrt(shownCues.value, viewRtl.value) : toVtt(shownCues.value, viewRtl.value, note)
  download(downloadName(baseName.value, viewLang.value, ext), body)
}
/** both languages in each cue: the original on top, the translation under it */
function saveBoth(ext: 'srt' | 'vtt') {
  const both = bilingualCues(cues.value.filter((c) => !c.pending))
  const body = ext === 'srt' ? toSrt(both, 'auto') : toVtt(both, 'auto', machineNote(true))
  download(downloadName(baseName.value, `${spokenResult.value}-${target.value}`, ext), body)
}
function saveText() {
  download(downloadName(baseName.value, viewLang.value, 'txt'), toPlainText(shownCues.value))
}

async function clearModels() {
  try { await caches.delete(LEGACY_CACHE_NAME); await caches.delete(MODEL_CACHE_NAME) } catch { /* ignore */ }
  try { Object.keys(localStorage).filter((k) => k.startsWith('nationsub:downloaded:') || k === AVOID_KEY).forEach((k) => localStorage.removeItem(k)) } catch { /* ignore */ }
  avoid.value = {}
  notice.value = t('cleared')
}

// ---- progress display
const stages = ['preparing', 'loading', 'listening', 'translating'] as const
const stageLabel = (s: string) => t('stage' + s[0]!.toUpperCase() + s.slice(1))
const needsTranslate = computed(() => wantsNllb.value)
const mb = (n: number) => (n / 1048576).toFixed(1)
const shownFiles = computed(() => Object.entries(files).filter(([, f]) => stage.value === 'loading' || !f.done))
const spokenName = computed(() => (detected.value ? getLanguage(detected.value.lang).native : ''))
const guessName = computed(() => (detected.value ? getLanguage(detected.value.guess).native : ''))
const unsure = computed(() => !!detected.value && !detected.value.confident)
/** Auto-detect hears spoken Urdu as Hindi (they sound almost the same; Language detection lab, FLEURS): offer a one-tap fix. */
const CONFUSED_WITH: Record<string, string[]> = { hi: ['ur'] }
/** one-tap buttons when detection is not sure: its guess, the last choice and the app's three; the rest in a list */
const quickLangs = computed(() => {
  const codes = [...new Set([detected.value?.guess, lastSpoken(), ...CORE_LANGUAGES].filter((c): c is string => !!c && LANGUAGES.some((l) => l.code === c)))]
  return codes.map((c) => getLanguage(c))
})
const fraction = computed(() => (progress.value.total ? Math.min(1, progress.value.done / progress.value.total) : 0))
const progressLine = computed(() => {
  const p = progress.value
  if (!p.total) return ''
  return t('progressText', { done: formatClock(p.done), total: formatClock(p.total) })
})
const speedLine = computed(() => (progress.value.speed ? t('speedLine', { x: progress.value.speed.toFixed(1) }) : ''))
const etaLine = computed(() => (progress.value.eta === null ? t('etaUnknown') : t('etaLeft', { eta: formatClock(progress.value.eta) })))
watch([uiLang], () => { document.documentElement.lang = uiLang.value; document.documentElement.dir = uiDir.value }, { immediate: true })
</script>

<template>
  <div class="app" :dir="uiDir" :class="{ fa: uiLang === 'fa' }">
    <header>
      <div class="brand"><Logo /><span class="name">NationSub</span></div>
      <div class="head-actions">
        <label class="sr-only" for="ui-lang">{{ t('interfaceLang') }}</label>
        <select id="ui-lang" :value="uiLang" @change="setUiLang(($event.target as HTMLSelectElement).value)">
          <option v-for="(_, code) in UI_STRINGS" :key="code" :value="code">{{ getLanguage(code).native }}</option>
        </select>
        <button class="ghost settings-btn" data-test="settings" :aria-label="t('settings')" @click="showSettings = !showSettings"><span aria-hidden="true">⚙</span><span class="lbl"> {{ t('settings') }}</span></button>
      </div>
    </header>

    <section v-if="showSettings" class="card settings">
      <button data-test="clear-models" @click="clearModels">{{ t('clearModels') }}</button>
      <label class="check"><input v-model="markMachine" type="checkbox" data-test="mark-machine" /><span>{{ t('markMachine') }}</span></label>
    </section>

    <main :class="{ busy: phase === 'running' || phase === 'paused' || inResult }">
      <h1>{{ t('tagline') }}</h1>
      <details class="notes" :open="notesOpen" @toggle="notesOpen = ($event.target as HTMLDetailsElement).open">
        <summary class="promise" data-test="privacy-short">🔒 {{ t('privacyShort') }} <span class="more">{{ t('moreInfo') }}</span></summary>
        <p class="promise" data-test="promise">🔒 {{ t('promise') }}</p>
        <p class="promise file-promise" data-test="promise-file">💻 {{ t('promiseFile') }}</p>
      </details>

      <p v-if="error" class="error" role="alert" data-test="error">{{ error }}</p>
      <p v-if="cacheWarning" class="notice warn" role="alert" data-test="cache-warning">{{ cacheWarning }}</p>
      <p v-if="notice" class="notice" role="status" data-test="notice">{{ notice }}</p>

      <section v-if="phase === 'idle' || phase === 'confirm'" class="card">
        <label class="drop" @dragover.prevent @drop="onDrop">
          <input type="file" accept="video/*,audio/*,.mkv" data-test="file" @change="onPick" />
          <strong>{{ file ? file.name : t('drop') }}</strong>
          <small v-if="probe?.duration" data-test="duration">{{ formatClock(probe.duration) }}</small>
          <small>{{ t('dropHint') }}</small>
        </label>
        <label class="open-subs" data-test="open-subs-label">
          <input type="file" accept=".srt,.vtt,.ass,.ssa,.sbv,text/vtt,application/x-subrip" data-test="open-subs" @change="importSubs(($event.target as HTMLInputElement).files?.[0])" />
          <span>📄 {{ t('importOpen') }}</span>
          <small class="hint">{{ t('importOpenHint') }}</small>
        </label>

        <div class="controls">
          <label>{{ t('subtitlesIn') }}
            <select v-model="target" data-test="target">
              <option v-for="l in LANGUAGES" :key="l.code" :value="l.code">{{ l.native }}</option>
            </select>
          </label>
          <label>{{ t('spokenLang') }}
            <select v-model="spoken" data-test="spoken">
              <option value="auto">{{ t('auto') }}</option>
              <option v-for="l in LANGUAGES" :key="l.code" :value="l.code">{{ l.native }}</option>
            </select>
          </label>
          <label>{{ t('quality') }}
            <select v-model="quality" data-test="quality" @change="pickQuality">
              <option value="fast">{{ t('fast') }}</option>
              <option value="better">{{ t('better') }}<template v-if="recommendBetter"> · {{ spoken === 'fa' || spoken === 'auto' ? t('recommended') : t('recommendedLang', { l: getLanguage(spoken).native }) }}</template></option>
            </select>
          </label>
        </div>
        <small v-if="recommendBetter" class="hint" data-test="better-hint">{{ spoken === 'fa' || spoken === 'auto' ? t('betterHint') : t('betterHintLang', { l: getLanguage(spoken).native }) }}</small>
        <small v-if="spoken !== 'auto' && veryWeak(spoken)" class="hint warn" data-test="weak-language">{{ t('weakLanguage', { l: getLanguage(spoken).native }) }}</small>
        <small v-if="quality === 'better' && choice.id.includes('large')" class="hint" data-test="large-hint">{{ t('betterLarge') }}</small>
        <small v-if="quality === 'better' && !choice.id.includes('large') && gpuGain" class="hint" data-test="webgpu-gain">{{ t('webgpuGain', { l: getLanguage(spoken).native, gpu: gpuGain.webgpu, here: gpuGain.here }) }}</small>
        <details class="tips" :open="notesOpen" @toggle="notesOpen = ($event.target as HTMLDetailsElement).open">
          <summary class="hint">ℹ️ {{ t('tipsShort') }}</summary>
          <small class="hint">{{ t('laptop') }}</small>
          <small class="hint" data-test="webgpu-tip">{{ t('webgpuTip') }}</small>
        </details>

        <fieldset v-if="wantsNllb" class="ai" :class="{ recommended: aiRecommended }" data-test="ai">
          <p v-if="aiRecommended" class="ai-badge" data-test="ai-recommended">⭐ {{ t('aiRecommended') }}</p>
          <label class="check">
            <input v-model="ai.enabled" type="checkbox" data-test="ai-toggle" />
            <span>{{ t('aiToggle') }}<small class="hint"> {{ t('aiToggleHint') }}</small></span>
          </label>
          <ul v-if="aiRecommended && !ai.enabled" class="ai-choice" data-test="ai-choice">
            <li><strong>{{ t('aiChoiceLocalTitle') }}</strong> {{ t('aiChoiceLocal') }}</li>
            <li><strong>{{ t('aiChoiceAiTitle') }}</strong> {{ t('aiChoiceAi') }}</li>
          </ul>
          <template v-if="ai.enabled">
            <div class="consent" data-test="ai-consent" role="note">
              <strong>{{ t('aiConsentTitle') }}</strong>
              <p>{{ t('aiConsentBody', { p: aiProviderInfo.name }) }}</p>
              <label class="check"><input v-model="ai.consent" type="checkbox" data-test="ai-consent-box" /><span>{{ t('aiConsentAgree') }}</span></label>
            </div>
            <div class="controls">
              <label>{{ t('aiProvider') }}
                <select :value="ai.provider" data-test="ai-provider" @change="setProvider(($event.target as HTMLSelectElement).value as 'gemini' | 'claude')">
                  <option v-for="(p, id) in AI_PROVIDERS" :key="id" :value="id">{{ p.name }}</option>
                </select>
              </label>
              <label>{{ t('aiModel') }}
                <input v-model="ai.model" type="text" list="ai-models" autocomplete="off" spellcheck="false" dir="ltr" data-test="ai-model" />
              </label>
            </div>
            <datalist id="ai-models">
              <option v-for="m in aiModelOptions" :key="m.id" :value="m.id">{{ m.note }}</option>
            </datalist>
            <small class="hint">{{ t('aiModelHint') }}</small>
            <label class="block">{{ t('aiKey') }}
              <input v-model="ai.key" type="password" autocomplete="off" spellcheck="false" dir="ltr" data-test="ai-key" />
            </label>
            <small class="hint"><a :href="aiProviderInfo.keyUrl" target="_blank" rel="noopener">{{ ai.provider === 'gemini' ? t('aiKeyHintGemini') : t('aiKeyHintClaude') }}</a></small>
            <div class="actions">
              <button v-if="ai.provider === 'gemini'" class="ghost" data-test="ai-check" :disabled="!ai.key.trim()" @click="checkKey">{{ t('aiCheck') }}</button>
              <button class="ghost" data-test="ai-forget" :disabled="!ai.key" @click="forgetKey">{{ t('aiForget') }}</button>
            </div>
            <small v-if="aiCheck" class="hint" data-test="ai-check-result">{{ aiCheck }}</small>
            <label class="block">{{ t('aiNotes') }}
              <input v-model="ai.notes" type="text" :placeholder="t('aiNotesPlaceholder')" data-test="ai-notes" />
            </label>
            <small v-if="aiEstimate" class="hint" data-test="ai-estimate">{{ aiEstimate }}</small>
          </template>
        </fieldset>

        <details v-if="wantsNllb" class="names" data-test="names">
          <summary class="hint">{{ t('namesTitle') }}</summary>
          <textarea v-model="namesText" rows="3" dir="auto" data-test="names-text" :placeholder="'علی = Ali'" />
          <small class="hint">{{ t('namesHint') }}</small>
        </details>

        <label v-if="canBest && !aiOn" class="check" data-test="best-translation">
          <input v-model="useBest" type="checkbox" data-test="best-translation-box" />
          <span>{{ t('bestTranslation', { mb: transChoiceBestMb }) }}<small class="hint"> {{ t('bestTranslationHint') }}</small></span>
        </label>

        <fieldset class="range" data-test="range">
          <legend>{{ t('rangeTitle') }}</legend>
          <label>{{ t('rangeFrom') }}
            <input v-model="rangeFrom" type="text" inputmode="numeric" dir="ltr" placeholder="0:00" data-test="range-from" :aria-invalid="!rangeResult.ok" />
          </label>
          <label>{{ t('rangeTo') }}
            <input v-model="rangeTo" type="text" inputmode="numeric" dir="ltr" :placeholder="probe?.duration ? formatClock(probe.duration) : '0:00'" data-test="range-to" :aria-invalid="!rangeResult.ok" />
          </label>
          <small v-if="rangeError" class="error" data-test="range-error">{{ rangeError }}</small>
          <small v-else-if="range" class="hint" data-test="range-note">{{ t('rangeNote', { a: formatClock(range.from), b: formatClock(range.to) }) }}</small>
          <small v-else class="hint">{{ t('rangeHint') }}</small>
        </fieldset>

        <div v-if="saved" class="resume" data-test="resume">
          <p>{{ saved.complete ? t('savedDone') : t('savedFound') }}</p>
          <button v-if="saved.complete" class="primary" data-test="open-saved" @click="openSaved">{{ t('openSaved') }}</button>
          <button v-else class="primary" data-test="continue-saved" @click="begin(false)">{{ t('continueFrom', { t: savedTime }) }}</button>
          <button class="ghost" data-test="start-over" @click="begin(true)">{{ t('startOver') }}</button>
        </div>

        <div v-if="phase === 'confirm'" class="confirm" data-test="confirm" role="dialog">
          <h2>{{ allConfirmedNow ? t('confirmLongTitle') : t('confirmTitle') }}</h2>
          <template v-if="!allConfirmedNow">
            <p>{{ t('confirmBody') }}</p>
            <ul>
              <li v-for="m in modelList" :key="m.name"><code>{{ m.name }}</code> · ~{{ m.mb }} MB</li>
              <li data-test="vad-model"><code>{{ VAD_MODEL.id }}</code> · ~{{ vadMb }} MB · {{ t('vadModel') }}</li>
            </ul>
            <p v-if="wantsNllb && !aiOn" class="hint">{{ t('confirmNllb') }}</p>
            <p v-if="aiOn" class="hint" data-test="ai-no-download">{{ t('aiNoDownload') }}</p>
            <p v-if="aiOn && aiEstimate" class="hint" data-test="confirm-ai-estimate">{{ aiEstimate }}</p>
            <p><strong>{{ t('confirmTotal', { n: totalMb }) }}</strong></p>
          </template>
          <p v-if="estimateText" data-test="estimate">{{ estimateText }}</p>
          <p v-if="isLong" class="hint" data-test="device-note">{{ choice.device === 'wasm' ? t('confirmWasm') : t('confirmGpu') }}</p>
          <p class="hint">{{ t('confirmKeepOpen') }}</p>
          <button class="primary" data-test="confirm-go" @click="confirmGo">{{ allConfirmedNow ? t('start') : t('download') }}</button>
          <button class="ghost" @click="phase = 'idle'">{{ t('cancel') }}</button>
        </div>

        <button v-if="phase === 'idle'" class="primary" data-test="make" :disabled="!file || !rangeResult.ok" @click="begin(true)">{{ t('make') }}</button>
      </section>

      <div v-if="phase === 'running' || phase === 'paused' || inResult" class="layout" :class="{ split: inResult }">
        <div class="stack">
          <section v-if="phase === 'running'" class="card progress" data-test="progress">
            <div class="progress-head">
              <ol class="stages">
                <li v-for="s in stages" v-show="s !== 'translating' || needsTranslate" :key="s"
                    :class="{ on: s === stage, done: stages.indexOf(s) < stages.indexOf(stage) }" :data-stage="s">
                  {{ stageLabel(s) }}
                </li>
              </ol>
              <button class="ghost cancel" data-test="cancel" @click="cancel">{{ t('cancel') }}</button>
            </div>
            <p v-if="device" class="hint extra" data-test="device-used" :data-device="device">{{ t('device', { d: t(device) }) }} · {{ t('keepOpen') }}</p>
            <p class="hint" data-test="keep-front">{{ t('keepFront') }}</p>
            <p v-if="wasHidden" class="notice warn" role="status" data-test="was-hidden">{{ t('wasHidden') }}</p>
            <p v-if="aiOn && aiProgress" class="hint" data-test="ai-progress">{{ aiProgress }}</p>
            <p v-if="aiOn && aiModelInUse" class="hint" data-test="ai-model-in-use">{{ t('aiModelInUse', { m: aiModelInUse }) }}</p>
            <p v-if="detected && detected.confident" class="hint" data-test="detected">
{{ t('detected', { l: spokenName }) }}
              <template v-for="alt in (CONFUSED_WITH[detected.lang] ?? [])" :key="alt"> · <button class="link" :data-test="'confused-' + alt" @click="restartWithLanguage(alt)">{{ t('detectedMaybe', { l: getLanguage(alt).native }) }}</button></template>
            </p>
            <div v-if="unsure" class="unsure" role="alert" data-test="detect-unsure">
              <p>
<strong>{{ t('detectUnsure', { g: guessName }) }}</strong>
                <template v-if="detected!.usedFallback"> {{ t('detectUsing', { l: spokenName }) }}</template>
</p>
              <p class="hint">{{ t('detectSetByHand') }}</p>
              <div class="actions">
                <button v-for="l in quickLangs" :key="l.code" class="ghost" :data-test="'set-lang-' + l.code" @click="restartWithLanguage(l.code)">{{ l.native }}</button>
                <select class="other-lang" :aria-label="t('otherLanguage')" data-test="set-lang-other" @change="restartWithLanguage(($event.target as HTMLSelectElement).value)">
                  <option value="" selected disabled>{{ t('otherLanguage') }}</option>
                  <option v-for="l in LANGUAGES.filter((x) => !quickLangs.includes(x))" :key="l.code" :value="l.code">{{ l.native }}</option>
                </select>
              </div>
            </div>
            <p v-if="modelHost && (stage === 'loading' || modelHost.failed)" class="hint" data-test="model-host">{{ t('modelHost', { h: modelHost.host }) }}<template v-if="modelHost.failed"> · {{ t('modelHostFailed', { f: modelHost.failed }) }}</template></p>
            <div v-if="shownFiles.length" data-test="downloads">
              <div v-for="[name, f] in shownFiles" :key="name" class="file">
                <span>{{ t('file', { f: String(name).split('/').pop() ?? '', a: mb(f.loaded), b: mb(f.total) }) }}</span>
                <progress :value="f.loaded" :max="f.total || 1" />
              </div>
            </div>
            <progress v-if="stage === 'loading' && !shownFiles.length" />
            <template v-else-if="stage !== 'loading'">
              <progress v-if="progress.total" :value="fraction" max="1" data-test="bar" />
              <progress v-else />
              <p v-if="progress.translating" class="progress-text" data-test="translating-text">{{ t('translatingLines', { a: progress.translating.done, b: progress.translating.total }) }}</p>
              <p v-else-if="progress.total" class="progress-text" data-test="progress-text">{{ progressLine }} · {{ etaLine }}<template v-if="speedLine"> · {{ speedLine }}</template></p>
            </template>
          </section>

          <section v-if="phase === 'paused'" class="card paused" data-test="paused">
            <p>{{ t('paused') }}</p>
            <p v-if="progress.total" class="progress-text">{{ progressLine }}</p>
            <div class="actions">
              <button class="primary" data-test="continue" @click="continueRun">{{ t('continueFrom', { t: formatClock(Math.min(progress.total ?? Infinity, (job?.nextWindow ?? 0) * HOP_S)) }) }}</button>
              <button class="ghost" data-test="start-over-paused" @click="startOverFromPaused">{{ t('startOver') }}</button>
            </div>
          </section>

          <div v-if="inResult && videoUrl" class="player">
            <video ref="video" :src="videoUrl" controls playsinline data-test="video" @timeupdate="onTime">
              <track :key="vttUrl" kind="subtitles" :src="vttUrl" :srclang="viewLang" :label="getLanguage(viewLang).native" default />
            </video>
            <div v-if="hasBoth" class="switch" role="group" :aria-label="t('showing')">
              <button :class="{ active: view === 'translated' }" data-test="view-translated" @click="view = 'translated'">{{ t('translated') }} · {{ getLanguage(target).native }}</button>
              <button :class="{ active: view === 'original' }" data-test="view-original" @click="view = 'original'">{{ t('original') }} · {{ getLanguage(spokenResult).native }}</button>
            </div>
          </div>
        </div>

        <div v-if="inResult" class="side">
          <div class="actions">
            <button class="primary" data-test="dl-srt" @click="save('srt')">{{ t('downloadSrt') }}</button>
            <button class="primary" data-test="dl-vtt" @click="save('vtt')">{{ t('downloadVtt') }}</button>
            <button v-if="phase === 'done'" class="ghost wide" data-test="new-file" @click="phase = 'idle'">{{ t('newFile') }}</button>
          </div>
          <details class="more-dl" data-test="more-downloads">
            <summary class="hint">{{ t('moreDownloads') }}</summary>
            <div class="actions">
              <button v-if="hasBoth" class="ghost" data-test="dl-both-srt" @click="saveBoth('srt')">{{ t('downloadBoth', { x: '.srt' }) }}</button>
              <button v-if="hasBoth" class="ghost" data-test="dl-both-vtt" @click="saveBoth('vtt')">{{ t('downloadBoth', { x: '.vtt' }) }}</button>
              <button class="ghost" data-test="dl-txt" @click="saveText">{{ t('downloadTxt') }}</button>
            </div>
            <small v-if="hasBoth" class="hint">{{ t('downloadBothHint') }}</small>
          </details>
          <details v-if="canBurn || burnRunning" class="more-dl burn" data-test="burn" :open="burnRunning">
            <summary class="hint">🎞 {{ t('burnTitle') }}</summary>
            <p class="hint">{{ t('burnHelp', { l: getLanguage(viewLang).native }) }}</p>
            <div class="find-opts">
              <label>{{ t('burnSize') }}
                <select v-model="burnSize" :disabled="burnRunning" data-test="burn-size">
                  <option value="small">{{ t('burnSmall') }}</option>
                  <option value="medium">{{ t('burnMedium') }}</option>
                  <option value="large">{{ t('burnLarge') }}</option>
                </select>
              </label>
              <label class="check"><input v-model="burnBox" type="checkbox" :disabled="burnRunning" data-test="burn-box" /><span>{{ t('burnBox') }}</span></label>
              <label class="check"><input v-model="burnTop" type="checkbox" :disabled="burnRunning" data-test="burn-top" /><span>{{ t('burnTop') }}</span></label>
            </div>
            <p v-if="burnBig" class="hint warn" data-test="burn-big">{{ t('burnBig') }}</p>
            <div class="actions">
              <button v-if="!burnRunning" class="ghost" data-test="burn-start" @click="burn">{{ t('burnStart') }}</button>
              <button v-else class="ghost" data-test="burn-cancel" @click="cancelBurn">{{ t('cancel') }}</button>
            </div>
            <template v-if="burnRunning">
              <progress :value="burnFraction" max="1" data-test="burn-bar" />
              <p class="hint" role="status">{{ t('burnProgress', { p: Math.round(burnFraction * 100) }) }}</p>
            </template>
          </details>
          <p v-if="burnNote" class="hint" role="status" data-test="burn-note">{{ burnNote }}</p>
          <p v-if="phase !== 'done'" class="hint">{{ t('partialNote') }}</p>
          <p v-if="phase !== 'running' && detected && detected.confident && CONFUSED_WITH[detected.lang]" class="hint" data-test="detected-after">
            {{ t('detected', { l: spokenName }) }}
            <template v-for="alt in CONFUSED_WITH[detected.lang]" :key="alt"> · <button class="link" :data-test="'confused-after-' + alt" @click="restartWithLanguage(alt)">{{ t('detectedMaybe', { l: getLanguage(alt).native }) }}</button></template>
          </p>
          <section v-if="imported && inResult" class="card import-panel" data-test="import-panel">
            <p class="hint"><strong>📄 {{ subsFile?.name }}</strong></p>
            <div class="controls">
              <label>{{ t('importLang') }}
                <select :value="spokenResult" :disabled="localRunning" data-test="import-lang" @change="setImportLang(($event.target as HTMLSelectElement).value)">
                  <option v-for="l in LANGUAGES" :key="l.code" :value="l.code">{{ l.native }}</option>
                </select>
              </label>
              <label>{{ t('importTarget') }}
                <select v-model="target" :disabled="localRunning || againRunning" data-test="import-target">
                  <option v-for="l in LANGUAGES" :key="l.code" :value="l.code">{{ l.native }}</option>
                </select>
              </label>
            </div>
            <template v-if="canTranslateHere || localRunning">
              <p class="hint" data-test="translate-here-note">{{ t(localDownloaded ? 'importTranslateReady' : 'importTranslateDownload', { m: localTranslator.id, mb: localTranslator.approxMB }) }}</p>
              <template v-if="hasTranslation && localMissing">
                <label class="check"><input v-model="localOnlyMissing" type="radio" :value="true" :disabled="localRunning" data-test="translate-here-missing" /><span>{{ t('aiAgainMissing', { n: localMissing }) }}</span></label>
                <label class="check"><input v-model="localOnlyMissing" type="radio" :value="false" :disabled="localRunning" data-test="translate-here-all" /><span>{{ t('aiAgainAll', { n: tracks.original.filter((c) => c.text.trim()).length }) }}</span></label>
              </template>
              <div class="actions">
                <button v-if="!localRunning" class="primary" data-test="translate-here" @click="translateHere">{{ t(hasTranslation && !localMissing ? 'importTranslateAgain' : 'importTranslate', { l: getLanguage(target).native }) }}</button>
                <button v-else class="ghost" data-test="translate-here-stop" @click="stopHere">{{ t('cancel') }}</button>
              </div>
              <p v-if="localStatus" class="hint" role="status" data-test="translate-here-status">{{ localStatus }}</p>
              <div v-if="localRunning && shownFiles.length">
                <div v-for="[name, f] in shownFiles" :key="name" class="file">
                  <span>{{ t('file', { f: String(name).split('/').pop() ?? '', a: mb(f.loaded), b: mb(f.total) }) }}</span>
                  <progress :value="f.loaded" :max="f.total || 1" />
                </div>
              </div>
              <progress v-if="localRunning && !localStatus" />
            </template>
            <button v-if="importRestored" class="ghost wide" data-test="import-fresh" @click="importFresh">{{ t('importFresh') }}</button>
            <label v-if="!videoUrl" class="open-subs" data-test="import-video-label">
              <input type="file" accept="video/*,audio/*,.mkv" data-test="import-video" @change="attachVideo" />
              <span>🎬 {{ t('importAddVideo') }}</span>
            </label>
          </section>
          <div v-if="canAiAgain" class="again" data-test="ai-again-box">
            <button class="ghost wide" data-test="ai-again" :disabled="againRunning" @click="openAgain">🤖 {{ t('aiAgain') }}<template v-if="againMissing"> · {{ t('aiAgainMissingShort', { n: againMissing }) }}</template></button>
            <div v-if="againOpen || againRunning" class="card again-panel" data-test="ai-again-panel">
              <p class="hint">{{ t('aiAgainTitle') }}</p>
              <div class="controls">
                <label>{{ t('aiProvider') }}
                  <select :value="ai.provider" :disabled="againRunning" data-test="ai-again-provider" @change="setProvider(($event.target as HTMLSelectElement).value as 'gemini' | 'claude')">
                    <option v-for="(p, id) in AI_PROVIDERS" :key="id" :value="id">{{ p.name }}</option>
                  </select>
                </label>
                <label>{{ t('aiModel') }}
                  <input v-model="ai.model" type="text" list="ai-models-again" autocomplete="off" spellcheck="false" dir="ltr" :disabled="againRunning" data-test="ai-again-model" />
                </label>
              </div>
              <datalist id="ai-models-again">
                <option v-for="m in aiModelOptions" :key="m.id" :value="m.id">{{ m.note }}</option>
              </datalist>
              <label class="block">{{ t('aiKey') }}
                <input v-model="ai.key" type="password" autocomplete="off" spellcheck="false" dir="ltr" :disabled="againRunning" data-test="ai-again-key" />
              </label>
              <label v-if="!ai.consent" class="check"><input v-model="ai.consent" type="checkbox" data-test="ai-again-consent" /><span>{{ t('aiConsentAgree') }}</span></label>
              <label class="check"><input v-model="againOnlyMissing" type="radio" :value="true" :disabled="againRunning" data-test="ai-again-missing" /><span>{{ t('aiAgainMissing', { n: againMissing }) }}</span></label>
              <label class="check"><input v-model="againOnlyMissing" type="radio" :value="false" :disabled="againRunning" data-test="ai-again-all" /><span>{{ t('aiAgainAll', { n: tracks.original.filter((c) => c.text.trim()).length }) }}</span></label>
              <small class="hint" data-test="ai-again-estimate">{{ againEstimate }}</small>
              <p v-if="againRunning && aiProgress" class="hint" data-test="ai-again-progress">{{ aiProgress }}</p>
              <p v-if="againStatus" class="hint" data-test="ai-again-status">{{ againStatus }}</p>
              <div class="actions">
                <button v-if="!againRunning" class="primary" data-test="ai-again-start" @click="runAgain">{{ t('aiAgainStart') }}</button>
                <button v-else class="ghost" data-test="ai-again-stop" @click="stopAgain">{{ t('aiAgainStop') }}</button>
              </div>
            </div>
          </div>
          <div class="editor">
            <p class="hint">{{ t('editHint') }}</p>
            <div v-if="canEdit" class="edit-bar" role="toolbar" :aria-label="t('editTools')" data-test="edit-bar">
              <button class="ghost" data-test="undo" :disabled="!canUndo" :title="t('undoKey')" @click="undo">↶ {{ t('undo') }}</button>
              <button class="ghost" data-test="redo" :disabled="!canRedo" :title="t('redoKey')" @click="redo">↷ {{ t('redo') }}</button>
              <button class="ghost" data-test="split" :disabled="!selected" :title="t('splitHint')" @click="editOp('split')">✂ {{ t('split') }}</button>
              <button class="ghost" data-test="merge" :disabled="!selected" @click="editOp('merge')">⤓ {{ t('merge') }}</button>
              <button class="ghost" data-test="add" @click="editOp('add')">＋ {{ t(selected ? 'addAfter' : 'addFirst') }}</button>
              <button class="ghost" data-test="delete" :disabled="!selected" @click="editOp('delete')">🗑 {{ t('deleteCue') }}</button>
            </div>
            <p v-if="editNote" class="hint" role="status" data-test="edit-note">{{ editNote }}</p>
            <p class="hint keys" data-test="edit-keys">{{ t('editKeys') }}</p>
            <details v-if="canEdit" class="sync card" data-test="find">
              <summary>{{ t('findTitle') }}</summary>
              <div class="sync-row">
                <label>{{ t('findLabel') }}
                  <input v-model="findText" type="search" dir="auto" data-test="find-text" @keydown.enter.prevent="findNext" />
                </label>
                <label>{{ t('replaceLabel') }}
                  <input v-model="replaceText" type="text" dir="auto" data-test="replace-text" />
                </label>
              </div>
              <div class="find-opts">
                <label class="check"><input v-model="findOpts.caseSensitive" type="checkbox" data-test="find-case" /><span>{{ t('findCase') }}</span></label>
                <label class="check"><input v-model="findOpts.wholeWord" type="checkbox" data-test="find-word" /><span>{{ t('findWord') }}</span></label>
              </div>
              <div class="sync-row">
                <button class="ghost" data-test="find-next" :disabled="!findCount" @click="findNext">{{ t('findNext') }}</button>
                <button class="ghost" data-test="replace-all" :disabled="!findCount" @click="doReplaceAll">{{ t('replaceAll', { n: findCount }) }}</button>
              </div>
              <p v-if="findText" class="hint" role="status" data-test="find-count">{{ findNote || t('findCount', { n: findCount }) }}</p>
            </details>
            <details class="sync card" data-test="sync-tools">
              <summary>{{ t('syncTitle') }}</summary>
              <p class="hint" data-test="sync-selected">{{ selected ? t('syncSelected', { n: committed.indexOf(selected) + 1, t: formatClock(selected.start) }) : t('syncSelectFirst') }}</p>
              <div class="sync-row">
                <label>{{ t('syncShiftLabel') }}
                  <input v-model.number="shiftMs" type="number" step="100" inputmode="numeric" dir="ltr" data-test="shift-ms" />
                </label>
                <button class="ghost" data-test="shift-all" @click="shift(false)">{{ t('syncShiftAll') }}</button>
                <button class="ghost" data-test="shift-from" :disabled="!selected" @click="shift(true)">{{ t('syncShiftFrom') }}</button>
              </div>
              <div class="sync-row">
                <button class="ghost" data-test="fix-timing" @click="fixTiming">{{ t('fixTiming') }}</button>
                <button class="ghost" data-test="fix-lines" @click="fixLines">{{ t('fixLines') }}</button>
              </div>
              <p class="hint">{{ t('fixTimingHelp') }} {{ t('fixLinesHelp') }}</p>
              <p class="hint"><strong>{{ t('syncTwoTitle') }}</strong> {{ t('syncTwoHelp') }}</p>
              <div class="sync-row">
                <button class="ghost" data-test="sync-mark" :disabled="!selected" @click="markSync">{{ t('syncMark', { t: formatClock(currentTime) }) }}</button>
                <button class="ghost" data-test="sync-apply" :disabled="syncPoints.length < 2" @click="applySync">{{ t('syncApply') }}</button>
                <button v-if="syncPoints.length" class="ghost" data-test="sync-clear" @click="syncPoints = []">{{ t('syncClear') }}</button>
              </div>
              <p v-for="(p, i) in syncPoints" :key="i" class="hint" dir="ltr" data-test="sync-point">{{ t('syncPoint', { n: i + 1, a: p.was.toFixed(3), b: p.now.toFixed(3) }) }}</p>
              <p v-if="syncNote" class="hint" role="status" data-test="sync-note">{{ syncNote }}</p>
              <p class="hint">{{ t('syncKeys') }}</p>
            </details>
            <label v-if="toCheck || onlyCheck" class="check only-check"><input v-model="onlyCheck" type="checkbox" data-test="only-check" /><span>{{ t('onlyCheck', { n: toCheck }) }}</span></label>
            <div class="rows" data-test="rows">
              <div v-for="c in listedCues" :key="(c.pending ? 'p' : 'c') + c.id" v-memo="rowMemo(c)" class="row" :class="{ active: isActive(c), pending: c.pending, selected: !c.pending && c.id === selectedId }" data-test="row" :data-cue="c.id" :title="c.pending ? t('stillFinishing') : ''" @click="pick(c)" @focusin="onRowFocus(c)">
                <div class="times" dir="ltr">
                  <input type="text" spellcheck="false" autocomplete="off" :value="cueClock(c.start)" :disabled="c.pending" :aria-label="t('start')" :title="t('timeHint')" @click.stop @change="editTime(c, 'start', $event)" @keydown.up="nudgeTime(c, 'start', $event, 1)" @keydown.down="nudgeTime(c, 'start', $event, -1)" />
                  <span aria-hidden="true">→</span>
                  <input type="text" spellcheck="false" autocomplete="off" :value="cueClock(c.end)" :disabled="c.pending" :aria-label="t('end')" :title="t('timeHint')" @click.stop @change="editTime(c, 'end', $event)" @keydown.up="nudgeTime(c, 'end', $event, 1)" @keydown.down="nudgeTime(c, 'end', $event, -1)" />
                </div>
                <p v-if="checksOf(c).length" class="row-check" data-test="row-check">⚠ {{ checksOf(c).map((r) => t('check_' + r)).join(' · ') }}</p>
                <textarea :value="rowText(c)" rows="2" :disabled="c.pending || translationPending(c)" :placeholder="translationPending(c) ? '…' : ''" :dir="viewRtl ? 'rtl' : 'ltr'" :lang="viewLang || undefined" :class="{ rtl: viewRtl }" :aria-label="t('text')" data-test="row-text" @click.stop @input="onRowInput(c, ($event.target as HTMLTextAreaElement).value)" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>

    <footer>
      <a href="https://www.shabnazghaffari.com/projects" target="_blank" rel="noopener">{{ t('madeBy') }}</a>
      <small class="ver" data-test="version">NationSub v{{ appVersion }}</small>
    </footer>
  </div>
</template>
