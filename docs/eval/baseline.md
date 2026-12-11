# Quality baseline (v1.4.1, before the timing work)

Measured with the quality harness (`npm run eval`, `scripts/eval/`): the **real** app (real Whisper, real
translator, not the mock), headless Chrome, on clips with a human (or exactly known) reference. Every number below
says where it was measured and on what. **No real film clip has been scored yet**: the owner's clips are needed for
that (section 3).

## 1. What the harness reports

Per clip and in total (`report.json` + `report.md`):

| metric | how |
|---|---|
| Persian **WER / CER** | against `ref.fa.srt`, all cue texts joined. Both sides normalised first (`src/lib/persianNormalize.ts`): ي/ی and ك/ک unified, diacritics, ZWNJ and tatweel removed, Persian/Arabic digits → 0-9, punctuation and bidi marks stripped; «می/نمی» and «ها/های» count as one word whether written joined, with a ZWNJ or with a space. CER is on characters without spaces. |
| **cue starts** within 200 ms / 500 ms / 1 s, mean / median start error, mean end error | every generated cue is matched to the reference cue it overlaps most (as the brief asks) |
| **speech onsets** within 500 ms | per reference cue, the earliest generated cue overlapping it: "does a subtitle appear when someone starts to speak". Use this one when the reference cues are long sentences (FLEURS): there the per-generated-cue error is not meaningful, because the app splits a long sentence into several cues. |
| **missed** | reference cues no generated cue overlaps |
| **hallucinations** | generated cues that overlap no reference cue |
| translation **chrF** (only with `ref.en.srt`) | corpus chrF of all generated English lines against all reference lines (`scripts/lib/chrf.ts`, the same scorer as `lab:translate`), plus the share of lines that are **empty or untranslated** (still mostly Persian script, or identical to the source) |
| **speed** | × real time (clip length / wall time from "Make subtitles" to done), device (WebGPU/WASM) and the exact model ids and precisions that ran (read from the app) |

## 2. Baseline numbers

### 2a. GitHub runner, v1.4.1 pipeline (measured 2026-12-11)

Workflow *Quality harness*, [run 48798804077](https://github.com/Shgabnaz1377/nationsub/actions/runs/48798804077),
commit `02c79c4` (= `main` v1.4.1 + the harness; the app code is v1.4.1's except that every model request is pinned).
Runner: 4 CPU cores, **no GPU**, so the app took its WASM path: **"Better" = `whisper-small` (q8)** and NLLB-200 600M
(q8). On a laptop with WebGPU, "Better" is `whisper-large-v3-turbo`, which is much stronger for Persian: **these
recognition numbers are not what Shabnaz's laptop gives**. Settings: spoken Persian (set by hand), subtitles in
English, standard translator.

| clip | what | length | WER | CER | starts ≤ 500 ms | median start err | speech onsets ≤ 500 ms | missed | halluc. | chrF | × real time |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `fleurs-fa-read` | 25 real read sentences (FLEURS fa_ir test), pauses 0.4–2 s | 401 s | 70.0% | 31.4% | 12.0%\* | 4.78 s\* | see total | 0/25 | 0/75 | 51.2 | 0.89 |
| `synthetic-clean` | 42 colloquial lines, espeak-ng voice, exact timing | 165 s | 79.2% | 31.0% | 59.0% | 0.39 s | | 2/42 | 4/43 | 40.2 | 0.67 |
| `synthetic-music-noise` | the same + a chord and pink noise under it | 165 s | 76.3% | 26.8% | 52.5% | 0.44 s | | 1/42 | 2/42 | 39.2 | 0.78 |
| **total** | | 732 s | **73.4%** | **30.4%** | **34.4%** | 0.96 s | **48.1%** (median 0.54 s) | 3/109 | 6/160 | **45.1** | **0.80** |

Also in the total: starts within 200 ms 22.1%, within 1 s 50.6%; mean start error 3.20 s, mean end error 3.24 s;
empty or untranslated English lines 0.0%.

\* FLEURS reference cues are whole sentences of 5–28 s, and the app (correctly) splits them into several cues, so
the per-generated-cue start error is large by construction there. The speech-onset column is the meaningful timing
number for FLEURS.

How to read it:
- **Timing is the weak point**, as the brief says: only a third of the cues start within 0.5 s of the speech, and the
  error comes from Whisper's segment timestamps (segments are glued end to start, so a cue often appears during the
  silence before the line).
- **Recognition on the runner is poor because it is whisper-small**, not large-v3-turbo. The synthetic voice is
  robotic, so its WER is a floor; FLEURS is real speech but read, not film dialogue.
- **chrF 45** for NLLB here is lower than on the colloquial fixture (55.5 in `docs/TRANSLATION.md`) because the
  translation is of Whisper's mis-heard Persian, not of the correct text.
- The music-and-noise clip used random noise in this run (a different clip each run); the seed is fixed now, so later runs compare like with like. The other two clips are identical in every run.
- The speed column is wall time on 4 runner cores. (The "incl. download" note in that run's raw report was a harness
  bug: it counted transformers.js' 1-byte size probes as downloads. Fixed; the models were loaded by the warm-up.)

### 2b. After the v1.5 timing work (VAD, cues on speech, subtitle rules, hallucination filter)

Same workflow, same three clips (the noise seed was fixed before both of these runs, so the clips are identical):
before = `main` v1.4.2 ([run 48804889316](https://github.com/Shgabnaz1377/nationsub/actions/runs/48804889316)),
after = branch `claude/timing-vad` ([run 48804895145](https://github.com/Shgabnaz1377/nationsub/actions/runs/48804895145)).
GitHub runner, WASM, whisper-small + NLLB q8, as in 2a.

| metric | before (v1.4.2) | after (v1.5) |
|---|---|---|
| cue starts within 200 ms / 500 ms / 1 s, all clips | 23.4% / 35.7% / 51.3% | **46.1% / 49.4% / 53.9%** |
| … synthetic clean (single-line reference cues) | 59.0% within 500 ms, median error 0.39 s | **84.6%**, median **0.09 s** |
| … synthetic with music and noise | 57.5%, median 0.42 s | **87.5%**, median **0.09 s** |
| … FLEURS (whole-sentence reference cues\*) | 12.0% | 10.7% |
| speech onsets with a subtitle within 500 ms / median error | 50.5% / 0.46 s | **71.3% / 0.10 s** |
| mean start / end error | 3.19 s / 3.29 s | 3.07 s / 3.29 s |
| reference lines missed | 2 of 109 | 1 of 109 |
| generated cues over no speech | 6 of 160 | 6 of 160 |
| Persian WER / CER | 73.2% / 30.4% | 73.2% / 30.4% (unchanged: the same windows reach Whisper) |
| chrF / empty or untranslated | 44.9 / 0.0% | 44.9 / 0.0% |
| speed | 0.84× real time | 0.84× real time (the speech detector costs nothing measurable here) |

\* see the note under 2a: on FLEURS the per-cue start error is large by construction; the onset row is the one to read.

The brief's target (≥ 85% of cue starts within 500 ms) is met on the two synthetic clips, whose reference cues are
single subtitle lines like a film's. It is **not yet shown on real film clips**: overlapping speakers, music and
whispering are exactly where the speech detector can be wrong.

### 2c. Laptop with WebGPU (large-v3-turbo), real film clips

**Not measured yet.** Needs Shabnaz's clips (section 3) and her laptop (section 4). Until then, no claim about real
films is made anywhere in the docs.

## 3. What Shabnaz should prepare (real film clips)

The harness is only as good as its clips. Please prepare **5–10 clips of 2–5 minutes** each, one per kind of scene:

| # | kind | why |
|---|---|---|
| 1 | colloquial comedy (fast talk, slang, ta'arof), e.g. a scene from *Yal* | the everyday case |
| 2 | family drama, calm dialogue | the easy case: should be near perfect |
| 3 | **music under the dialogue** | Whisper invents lines on music; the VAD must not cut real speech |
| 4 | **overlapping speakers** (an argument, a dinner table) | timing and missed speech |
| 5 | a **regional accent** (e.g. Isfahani, Mashhadi, Shirazi, Tehrani street talk) | recognition |
| 6 | a **quiet or whispered** scene | the VAD and the loudness check must not skip it |
| 7–10 (optional) | a scene with a long silence, a phone call, a crowd, a song | hallucinations and the no-speech skip |

For every clip, in its own folder:

```
nationsub-clips/                ← anywhere on your computer, NOT in the repository
  01-yal-s01e01-comedy/
    clip.mp4                    ← the 2–5 minute excerpt (mp4, mkv, mov, webm, m4a, mp3 or wav)
    ref.fa.srt                  ← a careful Persian transcript, timed by a person (start = when the line is spoken)
    ref.en.srt                  ← optional: good English subtitles for the same clip
  02-family-drama/
    ...
```

- **Never commit clips, frames or their transcripts to this repository**: it is public and the films are copyrighted.
  The harness reads the folder you give it and writes its reports into that same folder.
- Cutting a clip without re-encoding: `ffmpeg -ss 00:12:30 -to 00:16:30 -i film.mkv -c copy clip.mkv` (or re-encode
  with `-c:a aac` if the cut is off).
- **`ref.fa.srt` is the gold standard**, so it must be right: what is really said (colloquial spelling is fine, the
  normaliser handles ی/ي, ZWNJ, digits and punctuation), and times where each line really starts and ends. The
  easiest way: run NationSub on the clip, then fix every line and every time by hand in Subtitle Edit or Aegisub
  while watching (use the waveform), and save as `ref.fa.srt`. Do not leave NationSub's own mistakes in it.
- One subtitle per spoken line, as a professional subtitler would cut it (at most 2 lines of ~42 characters).
- `ref.en.srt`: natural English subtitles (like a streaming service), same cue times as `ref.fa.srt` if possible.

## 4. How to run it on your laptop

```
git pull
npm ci
npm run eval -- ~/nationsub-clips --chrome            # Better + standard translator, English subtitles
npm run eval -- ~/nationsub-clips --chrome --target fa --out transcript-only
npm run eval -- ~/nationsub-clips --chrome --translator best --out gemma
```

- `--chrome` uses your installed Google Chrome, which has WebGPU on a laptop with a GPU (the report says `webgpu` or
  `wasm` for every clip, and the exact models; `--headed` shows the window if headless Chrome gets no GPU).
- The first run downloads the models into a separate browser profile (`~/.cache/nationsub-eval`) and keeps them; the
  harness first loads them on the first minute of the first clip (not scored), so the speed figures do not include
  the download.
- Reports: `~/nationsub-clips/report.md` (all clips) and `<clip>/report.md`, plus what the app made
  (`<clip>/report.out.fa.srt`, `report.out.en.srt`) to compare by eye. `--out <name>` keeps several runs apart.
- To compare two versions: run on `main`, `git checkout` the other branch, run again with another `--out`.
- `NATIONSUB_MODELS=<folder>` serves the models from a folder (Hub layout, or the `npm run mirror:restore` layout)
  instead of downloading them.

## 5. Test clips the harness can build by itself

For CI and for checks without film clips (nothing of these is committed; the workflow builds them each time):

- `node scripts/eval/make-synthetic.mjs <out> [--music] [--noise]`: the 42 lines of `tests/fixtures/fa-colloquial.json`
  spoken by espeak-ng with known pauses, so the gold timing is exact; `ref.en.srt` is the fixture's natural English.
  The voice is robotic: recognition scores on it are a floor and say little about films.
- `node scripts/eval/make-fleurs.mjs <fleurs dir> <out> --en <en tsv>`: real read Persian from Google FLEURS (fa_ir
  test, CC BY 4.0), with FLEURS' parallel English as the translation reference. Real voices, but read news-style
  sentences, not film dialogue.
- The manual workflow **Quality harness** (Actions tab, or a push to an `eval/**` branch) builds all three and runs
  the harness on a GitHub runner (no GPU: the WASM path, so "Better" = whisper-small, not large-v3-turbo).
