# NationSub

Subtitles for any video, in the language you want. **English, Italian and Persian (Farsi)** first, both as the spoken language and as the subtitle language.

Live: https://shgabnaz1377.github.io/nationsub/

## Privacy promise

**Everything runs in your browser.** Your video never leaves your computer: there is no server, no account, no API key, no analytics. The only network traffic is the one-time download of the speech and translation models (from Hugging Face), and you are asked before it starts. The ONNX runtime and the Persian font are bundled with the site, so no CDN or Google Fonts call is made.

## How it works

1. **Audio**: the file is decoded with the Web Audio API and resampled to 16 kHz mono (mp4, webm, mov, mkv where the browser can decode it, mp3, m4a, wav; up to 30 minutes). If the browser cannot read it, the app says so and suggests converting to mp4.
2. **Speech to text**: Whisper via [transformers.js](https://github.com/huggingface/transformers.js) in a Web Worker (WebGPU when available, otherwise WASM; the UI shows which). Timestamps, 30 s chunks with stride for long files.
   The spoken language is auto-detected. transformers.js does not detect the language on its own (it silently assumes English), so NationSub runs one decoder step on the first 30 seconds and picks the most likely of the supported languages; you can also set it by hand.
3. **Translate**: to English with Whisper's own `translate` task (no second model); to Italian or Persian with NLLB-200 (`eng_Latn`, `ita_Latn`, `pes_Arab`).
4. **Segments**: chunks are merged or split into at most 2 lines of about 42 characters, 1 to 7 seconds each, no overlaps.
5. **Show and fix**: video with the subtitles on top and an editable list (start, end, text). Click a row to seek. Switch between the original and the translated text.
6. **Download** `.srt` and `.vtt` named `<video name>.<lang>.srt`.

Persian is shown right to left in the player and the editor. In SRT/VTT every Persian line is wrapped in RLE…PDF (U+202B … U+202C) so punctuation and numbers land on the correct side in common players.

## Models and sizes

| Use | Model | Download: WASM / WebGPU |
| --- | --- | --- |
| Fast | `onnx-community/whisper-base` | ~77 MB / ~206 MB |
| Better (recommended for Persian) | `onnx-community/whisper-small` | ~249 MB / ~586 MB |
| Translate to Italian/Persian | `Xenova/nllb-200-distilled-600M` | ~895 MB (always WASM, int8) |

Sizes are the real file sizes of the files the app requests (read from the Hub in December 2026); WebGPU uses a full-precision encoder, so it downloads more. The app shows per-file progress. The browser caches the models, so the second run is instant and works offline. "Settings → Clear downloaded models" removes them.

**Model ids.** All three ids were checked on the Hugging Face Hub in December 2026 and still exist (`whisper-base` updated Nov 2026, `whisper-small` Jun 2025, NLLB Mar 2026); no replacement was needed. If one ever moves, change it in `src/lib/config.ts`.

**Hugging Face may be slow or blocked in some countries (for example Iran).** The model host is one constant, `MODEL_HOST` in `src/lib/config.ts`, so it can later point at a self-hosted mirror.

## Develop

```
npm install
npm run dev        # http://localhost:5173/nationsub/
npm run lint && npm run typecheck && npm test && npm run build
npm run e2e        # Playwright smoke test with the worker mocked (no model downloads)
```

CI runs lint, typecheck, Vitest, build and the Playwright smoke test on every PR; `main` is deployed to GitHub Pages by `.github/workflows/deploy.yml` (Vite base `/nationsub/`).

## Next

Not in version 1: burning subtitles into the video file (ffmpeg.wasm), YouTube links, accounts, any server. More languages are planned; the language list lives in `src/lib/languages.ts` and nothing else assumes three.

Made by [Shabnaz Ghaffari](https://www.shabnazghaffari.com/projects).
