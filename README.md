# NationSub

Subtitles for any video, in the language you want. **English, Italian and Persian (Farsi)** first, both as the spoken language and as the subtitle language.

Live: https://shgabnaz1377.github.io/nationsub/

## Privacy promise

**Everything runs in your browser.** Your video never leaves your computer: there is no server, no account, no API key, no analytics. Your film is opened on your computer and read in small pieces; it is never uploaded. The only network traffic is the one-time download of the speech and translation models (from Hugging Face), and you are asked before it starts. The ONNX runtime and the Persian font are bundled with the site, so no CDN or Google Fonts call is made.

## How it works

1. **Audio, in pieces.** The file is never loaded whole. [Mediabunny](https://mediabunny.dev) (MIT, WebCodecs) reads the audio track by byte ranges (mp4, mov, mkv, webm, mp3, m4a, wav, ogg…), decodes it a little at a time, mixes it to mono and resamples to 16 kHz. About 30 s windows (26 s of their own plus 2 s of overlap on each side, so words at the edges are not cut) go to the worker one at a time. Memory stays flat whatever the length; limit **4 hours**. Formats Mediabunny cannot open (for example AC-3 audio in Chrome) use the old whole-file `decodeAudioData` path, which is capped at 30 minutes and 300 MB; bigger files get a plain message asking for mp4 with AAC audio.
2. **Speech to text.** Whisper via [transformers.js](https://github.com/huggingface/transformers.js) in a Web Worker (WebGPU when available, otherwise WASM; the UI shows which). Every window is transcribed on its own (nothing is carried over between windows, so a loop cannot spread), with a no-repeat guard in the decoder, and silent windows are skipped. The spoken language is detected on the first window with sound (transformers.js cannot do this itself, so NationSub reads Whisper's language token); you can also set it by hand.
3. **Translate.** Whisper's own "translate" task is **not used** (nonsense and loops in real tests). Speech is always transcribed in the spoken language, then translated, English included. Each cue is translated as its own unit and its translation is stored on that same cue (same id, same times), so the two languages can never drift apart; a translation is also capped relative to its source length and loops are collapsed. Each cue is split into sentences (after . ؟ ? ! … and at commas ، , ؛; a one-word fragment stays with its neighbour), every sentence is translated on its own in a batch, and the pieces are joined again inside the same cue: NLLB drops later sentences of long inputs, short pieces do not suffer from this. Before translating from Persian, a small glossary keeps food names and forms of address as transliterations (kubideh, kabab barg, gheymeh, ghormeh sabzi, doogh, tahdig, joon, jan, khanum, agha, plus the idioms *ghorbanet beram*, *dastet dard nakoneh*, *noosh-e jan*): they are replaced by their Latin spelling, which translators copy through unchanged. Add entries in `src/lib/glossary.ts`.
   Two translators: **standard** is NLLB-200 distilled 600M (`eng_Latn`, `ita_Latn`, `pes_Arab`) running on WebGPU (4-bit weights, fp16) when available, otherwise int8 on WASM. **Best translation** is an opt-in checkbox shown only with "Better" on a WebGPU computer with fp16 shaders: TranslateGemma 4B (`onnx-community/translategemma-text-4b-it-ONNX`, 4-bit/fp16, about 2.7 GB, Google's Gemma terms of use). If it cannot load (memory, network), the app says so and carries on with the standard translator. There is **no** transformers.js-compatible quantized NLLB 1.3B/3.3B on the Hub (the only 1.3B ONNX build uses an old unmerged-decoder layout, is non-commercial and unvetted), so TranslateGemma is the strongest model that works with this stack.
4. **Cues.** Chunks are merged or split into at most 2 lines of about 42 characters, 1 to 7 seconds each, no overlaps. Cues across windows are joined so nothing is doubled; a phrase repeated 3+ times in a row is collapsed and a cue that repeats the previous one is dropped.
5. **Show and fix, while it runs.** Cues appear in the editor and on the video as each window finishes; finished cues can be edited at once (the newest one stays open until the next window has been heard). A progress bar shows minutes done / total and the time left, from the speed measured live. You can download the partial SRT/VTT at any time.
6. **Resume.** After every window the finished cues and the position are saved in IndexedDB, keyed by file name + size + duration + subtitle language + quality. Open the same file again and it offers "Continue from 1:12:30"; a finished run reopens instantly. Everything stays on this computer.
7. **Faster by overlapping.** Translation runs in its own worker, so Whisper hears window N+1 while window N is being translated (at most 2 windows ahead, so a resume never repeats much). Saved progress always points at the last window finished in *both* tracks. transformers.js generates Whisper chunks one after another (there is no batch API for them), so transcription itself is not batched; NLLB translation is batched (8 pieces per call).
7a. **From / To.** Optional boxes (mm:ss or h:mm:ss) skip an opening advert or test only 0-15 minutes. Only the windows that own the range are decoded and run; progress, the time left and saved progress count inside the range; cue times stay those of the whole film. Different ranges are saved separately.
8. **Long-run safety.** Screen Wake Lock while running (where supported), a warning before closing the tab during a run, and a plain note that WebGPU (Chrome/Edge) is much faster.
9. **Download** `.srt` and `.vtt` named `<video name>.<lang>.srt`.

Persian is shown right to left in the player and the editor. In SRT/VTT every Persian line is wrapped in RLE…PDF (U+202B … U+202C) so punctuation and numbers land on the correct side in common players.

## Models and sizes

| Use | Model | Download |
| --- | --- | --- |
| Fast | `onnx-community/whisper-base` | ~77 MB (WASM) / ~206 MB (WebGPU) |
| Better, WebGPU with fp16 (recommended for Persian) | `onnx-community/whisper-large-v3-turbo` (fp16 encoder + 4-bit decoder) | ~1.6 GB |
| Better, no WebGPU or no fp16 | `onnx-community/whisper-small` | ~249 MB (WASM) / ~586 MB (WebGPU) |
| Translation, standard | `Xenova/nllb-200-distilled-600M` | ~1.25 GB (WebGPU, 4-bit/fp16) / ~895 MB (WASM, int8) |
| Translation, best (opt-in, WebGPU + fp16) | `onnx-community/translategemma-text-4b-it-ONNX` | ~2.7 GB |

Sizes are the real file sizes of the files the app requests (read from the Hub, December 2026); the confirm dialog shows them before anything downloads and the app shows per-file progress. The browser caches the models, so the second run is instant and works offline. "Settings → Clear downloaded models" removes them. All ids were checked on the Hub in December 2026 and exist; if one ever moves, change it in `src/lib/config.ts`.

**Hugging Face may be slow or blocked in some countries (for example Iran).** The model host is one constant, `MODEL_HOST` in `src/lib/config.ts`, so it can later point at a self-hosted mirror.

## How long does a movie take?

The confirm dialog shows a **rough guess** before the run (about 12x real time for Fast and 5x for Better on WebGPU, 1.5x and 0.5x on WASM, plus a third when translating). These are guesses, not measurements: speed varies a lot between computers. Once the run starts, the progress bar shows the speed it actually measures ("2.3× real time") and the time left.

v1.2 speed work: translation moved to WebGPU and into its own worker, overlapping with transcription, and translation is batched. **These gains have not been measured yet** (the model CDN was not reachable where this was built); the "× real time" figure on the progress bar is there so a real clip can show it. On v1.1 a 70-minute film took about 75-80 minutes on WebGPU with "Better".

## Quality notes

* v1.2 (from a real v1.1 test): Persian transcript was near-perfect but the English was weak ("kubide" became "cowboy", "barg" became "leaves", the second sentence of a cue was dropped). Fixes: sentence-by-sentence translation, the glossary, the opt-in TranslateGemma translator. **Not yet re-measured** on real audio: please re-test.
* A real test on a 45 s Persian restaurant dialogue (Chrome, WebGPU, Fast) detected Persian correctly but misspelled words, and Whisper's built-in translation looped. That is why "Better" now uses large-v3-turbo on WebGPU, translation always goes through NLLB, and loops are guarded against. The automated re-check of that dialogue could not be run where this was built (the model CDN was blocked), so the improvement is **not yet measured**: please re-test with "Better".
* Mixed-in music and silence: windows with no sound are skipped (no hallucinated "Thank you."). Language detection uses the first window with sound, so a film that opens with another language needs the spoken language set by hand.
* 5.1 audio is mixed to mono with the centre channel (dialogue) counting double.

## Develop

```
npm install
npm run dev        # http://localhost:5173/nationsub/
npm run lint && npm run typecheck && npm test && npm run build
npm run e2e        # Playwright smoke test with the worker mocked (no model downloads)
```

CI runs lint, typecheck, Vitest, build and the Playwright smoke test (worker mocked, including a generated 2-hour file) on every PR; `main` is deployed to GitHub Pages by `.github/workflows/deploy.yml` (Vite base `/nationsub/`).

## Next

Not yet: burning subtitles into the video file (ffmpeg.wasm), YouTube links, accounts, any server. More languages are planned; the language list lives in `src/lib/languages.ts` and nothing else assumes three.

Made by [Shabnaz Ghaffari](https://www.shabnazghaffari.com/projects).
