import { isSupported, scriptShare } from './languages'
/**
 * "Cues to check": the reasons a person should look at a cue, so a film can be reviewed in minutes instead of watched
 * whole. Pure; unit-tested in tests/checks.test.ts.
 */
import type { Cue } from './segments'
import { maxCpsFor, readingChars } from './timing'

export type CheckReason =
  /** the speech detector heard nothing under the cue (a possible invented line) */
  | 'noSpeech'
  /** too many characters per second to read (in the language shown), or too short on screen */
  | 'tooFast'
  | 'tooShort'
  /** a stock credit/outro line, or a line that repeats itself */
  | 'filler'
  | 'repetitive'
  /** the AI translator corrected the Persian transcript of this cue */
  | 'aiFixed'
  /** the translation is empty, or still in the spoken language */
  | 'noTranslation'
  /** the original line is mostly not in its language's writing system (Whisper wrote Tajik or Pashto in Latin letters, Hindi in Urdu script…) */
  | 'wrongScript'

/**
 * Why this cue should be checked (empty = fine). `target` is the subtitle language when the cue is translated;
 * `spoken` is the language of the original lines, to check their timing as they are now (after edits, or in an
 * opened file that NationSub did not time).
 */
export function cueChecks(c: Cue, target: string | null, spoken?: string): CheckReason[] {
  const out = new Set<CheckReason>()
  for (const f of c.flags ?? []) out.add(f)
  const dur = Math.max(0.001, c.end - c.start)
  if (spoken && c.text.trim()) {
    // a handful of letters (a name, "OK") says nothing about the script
    if (isSupported(spoken) && (c.text.match(/\p{L}/gu)?.length ?? 0) >= 8 && scriptShare(c.text, spoken) < 0.5) out.add('wrongScript')
    if (dur < 1 - 1e-6) out.add('tooShort')
    else if (readingChars(c.text) / dur > maxCpsFor(spoken) + 1e-6) out.add('tooFast')
  }
  if (target && c.translation !== undefined) {
    const tr = c.translation.trim()
    // "still in the source language": most letters are not in the subtitle language's writing system
    if (!tr || (isSupported(target) && scriptShare(tr, target) < 0.5) || tr.replace(/\s+/g, ' ') === c.text.trim().replace(/\s+/g, ' ')) out.add('noTranslation')
    else if (readingChars(tr) / dur > maxCpsFor(target) + 1e-6) out.add('tooFast')
  }
  return [...out]
}
