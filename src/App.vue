<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import '@fontsource/vazirmatn/400.css'
import '@fontsource/vazirmatn/700.css'
import Logo from './components/Logo.vue'
import { t, uiLang, setUiLang, uiDir, UI_STRINGS } from './i18n'
import { LANGUAGES, getLanguage, isRtl } from './lib/languages'
import { decodeToMono16k, AudioDecodeError } from './lib/audio'
import { NLLB_MODEL, WHISPER_MODELS, type Quality } from './lib/config'
import { buildCues, resolveOverlaps, type Cue } from './lib/segments'
import { downloadName, toSrt, toVtt } from './lib/subtitles'
import { createEngine } from './lib/engine'
import type { WorkerEvent } from './lib/protocol'

type Phase = 'idle' | 'confirm' | 'running' | 'done'

const engine = createEngine()
const phase = ref<Phase>('idle')
const file = ref<File | null>(null)
const videoUrl = ref('')
const target = ref(LANGUAGES[0]!.code)
const spoken = ref('auto')
const quality = ref<Quality>('fast')
const error = ref('')
const notice = ref('')
const device = ref<'webgpu' | 'wasm' | ''>('')
const stage = ref<'preparing' | 'loading' | 'listening' | 'translating'>('preparing')
const stageFraction = ref(0)
const detected = ref<{ lang: string; confident: boolean } | null>(null)
const files = reactive<Record<string, { loaded: number; total: number; done: boolean }>>({})
const spokenResult = ref('en')
const tracks = reactive<{ original: Cue[]; translated: Cue[] | null }>({ original: [], translated: null })
const view = ref<'original' | 'translated'>('original')
const video = ref<HTMLVideoElement | null>(null)
const currentTime = ref(0)
const showSettings = ref(false)
let audio: Float32Array | null = null

const cues = computed(() => (view.value === 'translated' && tracks.translated ? tracks.translated : tracks.original))
const viewLang = computed(() => (view.value === 'translated' && tracks.translated ? target.value : spokenResult.value))
const viewRtl = computed(() => isRtl(viewLang.value))
const hasBoth = computed(() => !!tracks.translated)

const vttUrl = ref('')
watch([cues, viewRtl], () => {
  if (vttUrl.value) URL.revokeObjectURL(vttUrl.value)
  vttUrl.value = URL.createObjectURL(new Blob([toVtt(cues.value, viewRtl.value)], { type: 'text/vtt' }))
}, { immediate: true, deep: true })
onBeforeUnmount(() => { if (vttUrl.value) URL.revokeObjectURL(vttUrl.value) })

watch(vttUrl, () => {
  // make sure the freshly created track is showing
  setTimeout(() => {
    const tt = video.value?.textTracks
    if (tt && tt[0]) tt[0].mode = 'showing'
  }, 50)
})

const stages = ['preparing', 'loading', 'listening', 'translating'] as const
const stageLabel = (s: string) => t('stage' + s[0]!.toUpperCase() + s.slice(1))
const needsTranslate = computed(() => spoken.value === 'auto' || spoken.value !== target.value)

const modelList = computed(() => {
  const list = [{ name: WHISPER_MODELS[quality.value].id, mb: WHISPER_MODELS[quality.value].approxMB['gpu' in navigator ? 'webgpu' : 'wasm'] }]
  const needNllb = target.value !== 'en' && (spoken.value === 'auto' || spoken.value !== target.value)
  if (needNllb) list.push({ name: NLLB_MODEL.id + ' (only if translating)', mb: NLLB_MODEL.approxMB })
  return list
})
const totalMb = computed(() => modelList.value.reduce((s, m) => s + m.mb, 0))
const confirmedKey = (id: string) => `nationsub:downloaded:${id}`
function allConfirmed() {
  try { return modelList.value.every((m) => localStorage.getItem(confirmedKey(m.name.split(' ')[0]!)) === '1') } catch { return false }
}
function markConfirmed() {
  try { modelList.value.forEach((m) => localStorage.setItem(confirmedKey(m.name.split(' ')[0]!), '1')) } catch { /* ignore */ }
}

function setFile(f: File | undefined | null) {
  if (!f) return
  if (videoUrl.value) URL.revokeObjectURL(videoUrl.value)
  file.value = f
  videoUrl.value = URL.createObjectURL(f)
  error.value = ''; notice.value = ''
  phase.value = 'idle'
  tracks.original = []; tracks.translated = null
}
function onPick(e: Event) { setFile((e.target as HTMLInputElement).files?.[0]) }
function onDrop(e: DragEvent) { e.preventDefault(); setFile(e.dataTransfer?.files?.[0]) }

function start() {
  if (!file.value) return
  if (!allConfirmed()) { phase.value = 'confirm'; return }
  go()
}

async function go() {
  if (!file.value) return
  error.value = ''; notice.value = ''; detected.value = null
  Object.keys(files).forEach((k) => delete files[k])
  stage.value = 'preparing'; stageFraction.value = 0
  phase.value = 'running'
  try {
    if (!audio) audio = await decodeToMono16k(file.value)
  } catch (e) {
    phase.value = 'idle'
    audio = null
    if (e instanceof AudioDecodeError) {
      error.value = t(e.code === 'tooLong' ? 'errTooLong' : e.code === 'empty' ? 'errEmpty' : 'errDecode')
    } else error.value = t('errDecode')
    return
  }
  if (phase.value !== 'running') return // cancelled while decoding
  engine.run({ type: 'run', audio: audio.slice(), quality: quality.value, spoken: spoken.value, target: target.value }, onEvent)
}

function onEvent(e: WorkerEvent) {
  if (phase.value !== 'running') return
  switch (e.type) {
    case 'device': device.value = e.device; break
    case 'stage': stage.value = e.stage; stageFraction.value = 0; break
    case 'stageProgress': stageFraction.value = e.fraction; break
    case 'file': files[e.file] = { loaded: e.loaded, total: e.total, done: e.done }; break
    case 'detected': detected.value = { lang: e.lang, confident: e.confident }; break
    case 'error': phase.value = 'idle'; error.value = t('errRun', { m: e.message }); break
    case 'result': {
      markConfirmed()
      spokenResult.value = e.spoken
      tracks.original = buildCues(e.original)
      tracks.translated = e.translated ? buildCues(e.translated) : null
      if (!tracks.original.length) { phase.value = 'idle'; error.value = t('noSpeech'); return }
      view.value = tracks.translated ? 'translated' : 'original'
      phase.value = 'done'
      break
    }
  }
}

function cancel() {
  engine.cancel()
  phase.value = 'idle'
  notice.value = t('cancelled')
}

function seek(c: Cue) {
  if (video.value) { video.value.currentTime = c.start + 0.01; currentTime.value = c.start }
}
function onTime() { currentTime.value = video.value?.currentTime ?? 0 }
function isActive(c: Cue) { return currentTime.value >= c.start && currentTime.value < c.end }

function editTime(c: Cue, field: 'start' | 'end', ev: Event) {
  const v = parseFloat((ev.target as HTMLInputElement).value)
  if (!Number.isFinite(v) || v < 0) return
  c[field] = Math.round(v * 1000) / 1000
  const fixed = resolveOverlaps(cues.value)
  cues.value.splice(0, cues.value.length, ...fixed)
}

function save(ext: 'srt' | 'vtt') {
  const body = ext === 'srt' ? toSrt(cues.value, viewRtl.value) : toVtt(cues.value, viewRtl.value)
  const url = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = downloadName(file.value?.name ?? 'subtitles', viewLang.value, ext)
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function clearModels() {
  try { await caches.delete('transformers-cache') } catch { /* ignore */ }
  try { Object.keys(localStorage).filter((k) => k.startsWith('nationsub:downloaded:')).forEach((k) => localStorage.removeItem(k)) } catch { /* ignore */ }
  notice.value = t('cleared')
}

const mb = (n: number) => (n / 1048576).toFixed(1)
const spokenName = computed(() => (detected.value ? getLanguage(detected.value.lang).native : ''))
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
        <button class="ghost" data-test="settings" @click="showSettings = !showSettings">{{ t('settings') }}</button>
      </div>
    </header>

    <section v-if="showSettings" class="card settings">
      <button data-test="clear-models" @click="clearModels">{{ t('clearModels') }}</button>
    </section>

    <main>
      <h1>{{ t('tagline') }}</h1>
      <p class="promise" data-test="promise">🔒 {{ t('promise') }}</p>

      <p v-if="error" class="error" role="alert" data-test="error">{{ error }}</p>
      <p v-if="notice" class="notice" role="status" data-test="notice">{{ notice }}</p>

      <section v-if="phase !== 'done'" class="card">
        <label class="drop" @dragover.prevent @drop="onDrop">
          <input type="file" accept="video/*,audio/*,.mkv" data-test="file" @change="onPick" />
          <strong>{{ file ? file.name : t('drop') }}</strong>
          <small>{{ t('dropHint') }}</small>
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
            <select v-model="quality" data-test="quality">
              <option value="fast">{{ t('fast') }}</option>
              <option value="better">{{ t('better') }}</option>
            </select>
          </label>
        </div>
        <small v-if="quality === 'fast' && (target === 'fa' || spoken === 'fa')" class="hint">{{ t('betterHint') }}</small>
        <small class="hint">{{ t('laptop') }}</small>

        <div v-if="phase === 'confirm'" class="confirm" data-test="confirm" role="dialog">
          <h2>{{ t('confirmTitle') }}</h2>
          <p>{{ t('confirmBody') }}</p>
          <ul><li v-for="m in modelList" :key="m.name"><code>{{ m.name }}</code> · ~{{ m.mb }} MB</li></ul>
          <p><strong>{{ t('confirmTotal', { n: totalMb }) }}</strong></p>
          <button class="primary" data-test="confirm-go" @click="go">{{ t('download') }}</button>
          <button class="ghost" @click="phase = 'idle'">{{ t('cancel') }}</button>
        </div>

        <div v-if="phase === 'running'" class="progress" data-test="progress">
          <ol class="stages">
            <li v-for="s in stages" v-show="s !== 'translating' || needsTranslate" :key="s"
                :class="{ on: s === stage, done: stages.indexOf(s) < stages.indexOf(stage) }" :data-stage="s">
              {{ stageLabel(s) }}
            </li>
          </ol>
          <p v-if="device" class="hint">{{ t('device', { d: t(device) }) }}</p>
          <p v-if="detected" class="hint" data-test="detected">{{ t(detected.confident ? 'detected' : 'detectedUnsure', { l: spokenName }) }}</p>
          <div v-if="stage === 'loading'">
            <div v-for="(f, name) in files" :key="name" class="file">
              <span>{{ t('file', { f: String(name).split('/').pop() ?? '', a: mb(f.loaded), b: mb(f.total) }) }}</span>
              <progress :value="f.loaded" :max="f.total || 1" />
            </div>
            <progress v-if="!Object.keys(files).length" />
          </div>
          <progress v-else-if="stage === 'preparing'" />
          <progress v-else :value="stageFraction" max="1" />
          <button class="ghost" data-test="cancel" @click="cancel">{{ t('cancel') }}</button>
        </div>

        <button v-if="phase === 'idle'" class="primary" data-test="make" :disabled="!file" @click="start">{{ t('make') }}</button>
      </section>

      <section v-else class="result">
        <div class="player">
          <video ref="video" :src="videoUrl" controls playsinline data-test="video" @timeupdate="onTime">
            <track :key="vttUrl" kind="subtitles" :src="vttUrl" :srclang="viewLang" :label="getLanguage(viewLang).native" default />
          </video>
          <div class="bar">
            <div v-if="hasBoth" class="switch" role="group" :aria-label="t('showing')">
              <button :class="{ active: view === 'translated' }" data-test="view-translated" @click="view = 'translated'">{{ t('translated') }} · {{ getLanguage(target).native }}</button>
              <button :class="{ active: view === 'original' }" data-test="view-original" @click="view = 'original'">{{ t('original') }} · {{ getLanguage(spokenResult).native }}</button>
            </div>
            <button class="primary" data-test="dl-srt" @click="save('srt')">{{ t('downloadSrt') }}</button>
            <button class="primary" data-test="dl-vtt" @click="save('vtt')">{{ t('downloadVtt') }}</button>
            <button class="ghost" data-test="new-file" @click="phase = 'idle'">{{ t('newFile') }}</button>
          </div>
        </div>
        <div class="editor">
          <p class="hint">{{ t('editHint') }}</p>
          <div class="rows" data-test="rows">
            <div v-for="c in cues" :key="c.id" class="row" :class="{ active: isActive(c) }" data-test="row" @click="seek(c)">
              <input type="number" step="0.1" min="0" :value="c.start" :aria-label="t('start')" dir="ltr" @click.stop @change="editTime(c, 'start', $event)" />
              <input type="number" step="0.1" min="0" :value="c.end" :aria-label="t('end')" dir="ltr" @click.stop @change="editTime(c, 'end', $event)" />
              <textarea v-model="c.text" rows="2" :dir="viewRtl ? 'rtl' : 'ltr'" :class="{ rtl: viewRtl }" :aria-label="t('text')" data-test="row-text" @click.stop />
            </div>
          </div>
        </div>
      </section>
    </main>

    <footer>
      <a href="https://www.shabnazghaffari.com/projects" target="_blank" rel="noopener">{{ t('madeBy') }}</a>
    </footer>
  </div>
</template>
