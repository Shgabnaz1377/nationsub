/**
 * Turns per-clip scores into report.json / report.md for the quality harness. Pure: unit-tested in tests/eval.test.ts.
 */
import { pooledTiming, type TextScore, type TimingScore, type TranslationScore } from './metrics.ts'

export interface ClipReport {
  clip: string
  /** clip length, seconds */
  duration: number
  /** wall-clock seconds from "Make subtitles" to done */
  seconds: number
  /** true when this run also downloaded model files (the speed figure then includes the download) */
  includesDownload: boolean
  device: string
  models: string[]
  cues: number
  text: TextScore | null
  timing: TimingScore | null
  translation: TranslationScore | null
  error?: string
}

export interface RunReport {
  label: string
  date: string
  app: string
  settings: Record<string, string>
  clips: ClipReport[]
  total: {
    clips: number
    failed: number
    duration: number
    seconds: number
    /** words in error / reference words, all clips pooled */
    wer: number | null
    cer: number | null
    timing: TimingScore | null
    chrf: number | null
    emptyOrUntranslatedShare: number | null
    xRealTime: number | null
  }
}

export function totals(clips: ClipReport[]): RunReport['total'] {
  const ok = clips.filter((c) => !c.error)
  const sum = (f: (c: ClipReport) => number) => ok.reduce((a, c) => a + f(c), 0)
  const withText = ok.filter((c) => c.text)
  const refWords = withText.reduce((a, c) => a + c.text!.words.refLength, 0)
  const refChars = withText.reduce((a, c) => a + c.text!.chars.refLength, 0)
  const withTiming = ok.filter((c) => c.timing)
  const timing = withTiming.length
    ? pooledTiming({
        cues: withTiming.reduce((a, c) => a + c.timing!.cues, 0),
        startErrors: withTiming.flatMap((c) => c.timing!.startErrors),
        endErrors: withTiming.flatMap((c) => c.timing!.endErrors),
        missed: withTiming.reduce((a, c) => a + c.timing!.missed, 0),
        referenceCues: withTiming.reduce((a, c) => a + c.timing!.referenceCues, 0),
        hallucinated: withTiming.reduce((a, c) => a + c.timing!.hallucinated, 0),
        onsetErrors: withTiming.flatMap((c) => c.timing!.onsetErrors),
      })
    : null
  const withTr = ok.filter((c) => c.translation)
  const trLines = withTr.reduce((a, c) => a + c.translation!.lines, 0)
  const duration = sum((c) => c.duration)
  const seconds = sum((c) => c.seconds)
  return {
    clips: clips.length,
    failed: clips.length - ok.length,
    duration,
    seconds,
    wer: refWords ? withText.reduce((a, c) => a + c.text!.words.errors, 0) / refWords : null,
    cer: refChars ? withText.reduce((a, c) => a + c.text!.chars.errors, 0) / refChars : null,
    timing,
    // chrF does not pool linearly; the mean over clips weighted by lines is reported
    chrf: trLines ? withTr.reduce((a, c) => a + c.translation!.chrf * c.translation!.lines, 0) / trLines : null,
    emptyOrUntranslatedShare: trLines ? withTr.reduce((a, c) => a + c.translation!.empty + c.translation!.untranslated, 0) / trLines : null,
    xRealTime: seconds > 0 ? duration / seconds : null,
  }
}

const pct = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${(x * 100).toFixed(1)}%`)
const sec = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${x.toFixed(2)} s`)
const num = (x: number | null | undefined, d = 1) => (x === null || x === undefined ? '–' : x.toFixed(d))

/** Raw per-cue error arrays are kept in report.json but left out of the Markdown. */
export function toMarkdown(r: RunReport): string {
  const t = r.total
  const lines = [
    `# NationSub quality report: ${r.label}`,
    '',
    `${r.date} · app ${r.app} · ${Object.entries(r.settings).map(([k, v]) => `${k} ${v}`).join(' · ')}`,
    '',
    '## Total',
    '',
    '| metric | value |',
    '|---|---|',
    `| clips (failed) | ${t.clips} (${t.failed}) |`,
    `| Persian WER / CER | ${pct(t.wer)} / ${pct(t.cer)} |`,
    `| cue starts within 200 ms / 500 ms / 1 s | ${pct(t.timing?.within200)} / ${pct(t.timing?.within500)} / ${pct(t.timing?.within1000)} |`,
    `| start error mean / median, end error mean | ${sec(t.timing?.meanStartError)} / ${sec(t.timing?.medianStartError)}, ${sec(t.timing?.meanEndError)} |`,
    `| speech onsets: subtitle within 500 ms / median error | ${pct(t.timing?.onsetWithin500)} / ${sec(t.timing?.onsetMedian)} |`,
    `| reference cues missed | ${t.timing ? `${t.timing.missed} of ${t.timing.referenceCues}` : '–'} |`,
    `| generated cues over no speech (hallucinations) | ${t.timing ? `${t.timing.hallucinated} of ${t.timing.cues}` : '–'} |`,
    `| translation chrF | ${num(t.chrf)} |`,
    `| empty or untranslated lines | ${pct(t.emptyOrUntranslatedShare)} |`,
    `| speed | ${t.xRealTime === null ? '–' : `${t.xRealTime.toFixed(2)}× real time`} (${num(t.duration, 0)} s of audio in ${num(t.seconds, 0)} s) |`,
    '',
    '## Per clip',
    '',
    '| clip | length | WER | CER | starts ≤ 500 ms | median start err | missed | halluc. | chrF | empty/untr. | × real time | device | models |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...r.clips.map((c) =>
      c.error
        ? `| ${c.clip} | ${num(c.duration, 0)} s | **failed**: ${c.error.replace(/\|/g, '/').slice(0, 200)} |||||||||||`
        : `| ${c.clip} | ${num(c.duration, 0)} s | ${pct(c.text?.wer)} | ${pct(c.text?.cer)} | ${pct(c.timing?.within500)} | ${sec(c.timing?.medianStartError)} | ${c.timing ? `${c.timing.missed}/${c.timing.referenceCues}` : '–'} | ${c.timing ? `${c.timing.hallucinated}/${c.timing.cues}` : '–'} | ${num(c.translation?.chrf)} | ${pct(c.translation?.emptyOrUntranslatedShare)} | ${(c.duration / Math.max(c.seconds, 1e-9)).toFixed(2)}${c.includesDownload ? ' (incl. download)' : ''} | ${c.device} | ${c.models.join(', ')} |`,
    ),
    '',
  ]
  return lines.join('\n')
}

/** report.json without the long per-cue arrays repeated in the total (they stay per clip). */
export function toJson(r: RunReport): string {
  return JSON.stringify(r, (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 10000) / 10000 : v), 2)
}
