# NationSub: build brief

Read this whole file before you start. It is the spec for the first version.

## What it is

NationSub makes subtitles for any video, in the language you want. You drop in a video, pick
the language you want the subtitles in, and get subtitles you can watch in place, fix by hand
and download.

Version 1 supports **English, Italian and Persian (Farsi)**, both as the language spoken in the
video and as the subtitle language. More languages come later, so nothing may be hard-wired to
three.

**Everything runs in the browser.** The video never leaves the user's computer: no server, no
API keys, no bills. This is the main promise of the app; say it on the first screen.

## Stack

- Vue 3 + TypeScript + Vite, static site (same family as her other apps: devkit, physics-playground).
- `@huggingface/transformers` (transformers.js v3) inside a **Web Worker**, so the page never freezes.
  Use WebGPU when the browser has it, otherwise WASM. Show which one is in use.
- Deploy: GitHub Pages from `main` with a GitHub Actions workflow; base path `/nationsub/`.
  Live address: https://shgabnaz1377.github.io/nationsub/
- Tests: Vitest for the logic, one Playwright smoke test of the main flow (mock the worker so CI
  never downloads models).

## How it works

1. **Get the audio.** Decode the file with the Web Audio API (`decodeAudioData`, then resample to
   16 kHz mono with an `OfflineAudioContext`). Accept common video and audio files (mp4, webm, mov,
   mkv where the browser can decode it, mp3, m4a, wav). If decoding fails, say so plainly and
   suggest converting to mp4. Version 1.1: stream the audio instead (see "Version 1.1: full-length movies"); the 30 minute limit now only applies to the whole-file fallback.
2. **Speech to text.** Whisper through transformers.js with timestamps (`return_timestamps: true`,
   chunked long-form). Two quality settings the user can pick:
   - *Fast*: `onnx-community/whisper-base` (or the closest current ONNX build)
   - *Better*: `onnx-community/whisper-large-v3-turbo` on WebGPU (fp16 shaders), `onnx-community/whisper-small` otherwise; recommend this for Persian, where base is weak. (v1.1: small proved too weak.)
   The spoken language is auto-detected; the user can also set it by hand.
3. **Translate** each segment when the subtitle language differs from the spoken one:
   - v1.1: Whisper's `task: 'translate'` is NOT used (nonsense and repetition loops in a real test); always transcribe, then translate with NLLB-200 (`Xenova/nllb-200-distilled-600M`, codes `eng_Latn`, `ita_Latn`, `pes_Arab`).
   Check these model ids still exist on the Hub before using them; if a better maintained ONNX
   build exists, use it and write down why in the README.
4. **Segments.** Merge or split Whisper chunks into readable subtitles: at most 2 lines,
   about 42 characters per line, 1 to 7 seconds each, no overlaps.
5. **Show and fix.** Video player with the subtitles on top (a `<track>` from a generated VTT blob)
   and next to it an editable list: start, end, text. Clicking a row seeks the video. Edits update
   the subtitles live. Allow keeping both the original and the translated text and switching between them.
6. **Download** `.srt` and `.vtt`, file name `<video name>.<lang>.srt`.

## Persian and right-to-left

- Persian subtitles must read right to left in the player and in the editor (`dir="rtl"` on those rows).
- In SRT/VTT, wrap each Persian line in RLE/PDF or start it with an RLM mark, so punctuation and
  numbers land on the correct side in common players (VLC, browsers). Test this with a line that
  ends in "?" and one that holds a number.
- Use a font with good Persian glyphs (Vazirmatn via fontsource, bundled, no Google Fonts call).

## Model downloads

- Before the first download, show what will download and how big it is, and ask the user to confirm.
- Show a progress bar per file. Models are cached by the browser; say that the second run is instant.
- Offer a "clear downloaded models" button in settings.
- Note in the README: Hugging Face may be slow or blocked in Iran. Leave a single place in the code
  (one constant) for the model host, so it can later point at a self-hosted mirror.

## Interface

- Interface languages: English, Italian, Persian (RTL layout when Persian). Pick the browser
  language by default, with a switcher.
- One clear flow on one screen: Drop video, then "Subtitles in: English / Italiano / فارسی",
  then Make subtitles, then a progress bar with stages (Preparing audio, Listening, Translating),
  then the player and editor.
- A cancel button that stops the worker.
- Works on a phone screen, but say that a laptop is faster.
- Name and logo text: **NationSub**. Simple, clean, a flag-neutral globe/speech-bubble mark drawn in SVG.
- Footer: "Made by Shabnaz Ghaffari" linking to https://www.shabnazghaffari.com/projects

## Not in version 1

Burning subtitles into the video file (ffmpeg.wasm), YouTube links, accounts, any server.
List them in the README under "Next".

## Done when

Status (checked off with the evidence):

- [x] A 1-minute English clip gives correct English subtitles, plus Italian and Persian translations.
      *Real-model check, run 51413678399 (23 December 2026, WASM path, generated speech): English auto-detected, transcript word overlap 100%, Italian and Persian translations pass the keyword and language checks. The WebGPU path was checked by hand in Chrome (Persian near-perfect).*
- [x] An Italian clip and a Persian clip work the same way, both auto-detected.
      *Same run: Italian auto-detected and transcribed, Italian → English passes; Persian set by hand, and auto-detected with the last choice, transcribes and translates into English. The generated (synthetic) Persian voice alone is heard as English, and the app says it is not sure and shows the language buttons (a known limit of synthetic speech). On real read Persian (FLEURS, `docs/eval/language-detection.md`) auto-detect is right on 15 of 15 clips with whisper-small and 14 of 15 with whisper-base.*
- [x] Persian subtitles display right to left in the player, the editor and VLC.
      *Player and editor: browser tests assert `dir=rtl` and right alignment; seen in Chrome. VLC: VLC 3.0.20 itself drew the pack's Persian SRT and VTT (23 December 2026, `scripts/vlc-check.sh`): every line reads right to left with the full stop and question marks at the left end, `10:30` and the English words in order ([frames](vlc-check/vlc-frames.png): left with the marks, middle the same text without them, where VLC puts the punctuation on the wrong side; right the VTT). Every PR that touches the subtitle writers runs this again (`.github/workflows/vlc-check.yml`). A person with VLC on Windows or macOS is still welcome to look: steps in `docs/vlc-check/`.*
- [x] SRT and VTT downloads open in VLC with correct timing.
      *Same check: in VLC's output every English and Persian subtitle, SRT and VTT, appears within a third of a second of its start (the delay is VLC's transcode, a few frames, different on every run) and goes within one frame of its end; the hidden `NOTE` of a VTT never shows.*
- [x] Editing a row changes the subtitles shown on the video. *(Playwright: the generated VTT track changes on edit; the edited text is also saved.)*
- [x] Cancel works mid-run; a second run on the same page works. *(Playwright, plus a unit test that cancels at 8 different moments; the saved position equals the one on screen.)*
- [x] Vitest covers: SRT/VTT formatting (timestamps, RTL marks), segment merge/split rules,
      language-code mapping. Playwright smoke test passes with the worker mocked. *(126 unit tests; 15 Playwright tests incl. a generated 2-hour film and the phone layouts.)*
- [x] `npm run build` passes with no type errors; CI runs lint, typecheck, tests and build on every PR.
- [x] Deployed to GitHub Pages; open the live site in a browser and check the console has no errors. *(Checked after every release with headless Playwright; the only message is the harmless "No available adapters" warning when a browser has no GPU.)*
- [x] README: what it is, the privacy promise, how it works, models used and their sizes, "Next". *(Plus how to use, long films, From/To, phone, model mirror and licences.)*

## Working rules

- Work on a branch, open a PR, merge when CI is green. One PR per meaningful step is fine.
- Never add a server or analytics. Network calls: none, except the model downloads and the explicit opt-in AI translation (v1.4: the user's own Gemini/Claude key, subtitle text only, after a consent box).
- When it is live, tell Shabnaz the URL. Adding NationSub to her /projects page is done separately
  in the `shabkiyan` repo (`app/data/projects.ts` + `projects.items.nationsub` in the 4 locale files).

## Version 1.1: full-length movies

Shabnaz's real use is Persian feature films of about 3 hours (2 to 5 GB mp4/mkv). Added in v1.1:

- Streaming audio: never load the whole file. Mediabunny demuxes and decodes the audio track in pieces; each piece is resampled to 16 kHz mono and about 30 s windows (small overlap) go to the worker one at a time. Memory stays flat. Limit 4 hours. The old `decodeAudioData` path remains only as a fallback for formats Mediabunny cannot open (30 minute and 300 MB cap).
- Progressive output: cues appear in the editor and on the video as each window finishes; progress bar with minutes done / total and time left from the measured speed; partial SRT/VTT download at any time.
- Resume: finished cues and position saved in IndexedDB keyed by file name + size + duration + target language + quality; "Continue from 1:12:30".
- Long-run safety: Screen Wake Lock, warning before closing the tab, honest WebGPU/WASM time estimate in the confirm dialog.
- UI says in en/it/fa that the movie is opened on her computer and never uploaded.
- Quality (from a real test): Whisper translate never used; large-v3-turbo as the WebGPU "Better" model; repetition guards (no-repeat n-gram, no carry-over between windows, repeated cues dropped).

## Version 1.2: translation quality, speed, range

From a real Chrome test of v1.1 (WebGPU, Better): Persian transcript near-perfect, English weak, and a 70 minute film took about as long as it lasts.

- Translation: split every cue into sentences (. ؟ ! and ،) and translate each separately; Persian glossary for food names and forms of address (kubideh, barg, gheymeh, ghormeh sabzi, doogh, tahdig, joon, khanum, agha) kept as transliterations; opt-in bigger translator for Better with its download size shown (no compatible NLLB 1.3B/3.3B ONNX exists, so TranslateGemma 4B), automatic fallback to the standard one.
- Speed: NLLB on WebGPU when available, batched translate calls, translation in its own worker overlapping transcription of the next window. (Whisper batching is not possible in transformers.js.)
- Range: optional From/To (mm:ss or h:mm:ss); resume and progress respect it; cue times stay relative to the whole film.
- Keep: streaming, 4 hour cap, resume, nothing uploaded.
- Alignment fix (real 70 min film): translation is stored ON each cue (same id and times), translated as its own unit and capped relative to the source; the English is never re-segmented, so it cannot drift from the Persian.

## Version 1.4: translation that understands context

From a real Chrome test of v1.3.3 (2:20 colloquial Persian TV clip, "Best translation" on): TranslateGemma q4f16 "returned no text for a test sentence" and fell back to NLLB; the English was literal and partly garbled.

- TranslateGemma: q4 (fp32 maths) first, q4f16 only after it; an empty answer reports its tokens (fp16 overflow on WebGPU).
- On-device in context: whole sentences across cues, re-split to the original timings; previous lines as context for TranslateGemma; colloquial Persian and idioms rewritten as their meaning for the on-device models; a per-film names list.
- Opt-in AI translation with the user's own key (Gemini / Claude): batches of 40 lines with context, running summary and glossary; strict JSON validated by id; retry/split; rate limits; Whisper error fixes in the same pass; only text is sent, after a consent box in en/it/fa; key kept in the browser with *Forget key*.
- Keep-the-tab-in-front warning (Chrome throttles background tabs) and a Web Lock while running.
- Research and measurements: `docs/TRANSLATION.md`; fixture `tests/fixtures/fa-colloquial.json`; lab `npm run lab:translate`.
