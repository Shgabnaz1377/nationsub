# Changelog

## 1.4.0
- **Translation that understands context** (field report on v1.3.3: a 2:20 colloquial Persian clip came out literal and partly garbled, "so far away from reality").
- **TranslateGemma could not start** ("it returned no text for a test sentence"): not the prompt. The chat template renders correctly and the same q4f16 model answers on CPU ("Hello." -> "Ciao."). Gemma 3's activations overflow half precision on WebGPU (onnxruntime#26732, transformers#36822): the scores become NaN, every token is `<pad>`, and that decodes to "". Now the **q4** build (4-bit weights, full-precision maths, ~3.0 GB, as in Hugging Face's own TranslateGemma WebGPU demo) is tried first and needs no fp16 shaders; q4f16 only after it; a build is kept only if its test sentence comes back with text, and an empty answer says which tokens came back. A v1.3 "TranslateGemma failed" memory only skips q4f16. With Best on, TranslateGemma is the only candidate next to the speech model: if it does not fit there, the lines are translated after the transcript with TranslateGemma alone (v1.3 quietly used NLLB for the whole film and never tried TranslateGemma again).
- **On-device translation in context:** whole sentences across cues (split back over the same cues, so timing never moves); the 3 previous lines as context for TranslateGemma (earlier chat turns, the only form its template allows); colloquial Persian and idioms rewritten as their meaning before NLLB/TranslateGemma; a **Names in this film** list (`علی = Ali`) applied before every translator.
- **AI translation (opt-in, your own Gemini or Claude key):** batches of 40 lines with the previous lines, a running story summary and a glossary; strict JSON checked against the asked ids, retried with the problem explained, then split; rate limits waited out; obvious Whisper mis-hearings fixed in the same pass. Only the subtitle text is sent, after a one-time consent box (en/it/fa); the key stays in the browser with a *Forget key* button. BRIEF's network rule updated accordingly.
- **Background tabs:** a note to keep the tab in front (Chrome slows background tabs to about a tenth), a warning if it was hidden during a run, and a Web Lock while running (stops Chrome from freezing/discarding the tab; it cannot stop the slow-down).
- **Measured:** `tests/fixtures/fa-colloquial.json` (42 colloquial lines with natural reference English) and `npm run lab:translate` (real models, chrF). On it, lines with the wrong meaning (hand count): v1.3.3 NLLB 23/42, v1.4 NLLB 11/42, v1.4 TranslateGemma (CPU, q4f16) 4/42; chrF 52.0 → 55.5 (NLLB) and 52.3 (TranslateGemma, which paraphrases more). The AI path was tested only with a fake provider (no keys in the cloud). Results and research with sources: `docs/TRANSLATION.md`.

## 1.3.3
- **Translator out of memory, again (field report: "NLLB q4f16 on WebGPU ... | NLLB q8 on WASM: Can't create a session ... std::bad_alloc", on a laptop where v1.1 translated fine):**
  - Checked against v1.1: the CPU translator files are the same (`Xenova/nllb-200-distilled-600M`, `encoder_model_quantized.onnx` 399 MB and `decoder_model_merged_quantized.onnx` 453 MB, same library version), so it was not a different model. What changed since v1.1 is what is tried first and where: v1.2 started with the bigger WebGPU 4-bit NLLB (583 + 611 MB), and all candidates ran one after the other in the SAME worker. A WebAssembly heap never shrinks, so after the first failure the worker's memory was already used up and the CPU one failed too.
  - Now **every candidate runs in its own brand-new worker**: a failed one is terminated (its memory is really freed) before the next is started, and the pieces waiting are sent again.
  - Next to the speech model the plan is now only the CPU int8 NLLB, loaded exactly like v1.1 (`dtype: 'q8'`). The faster WebGPU translator is only tried when the speech model has been released (translating after the transcript), and then each candidate again gets a fresh worker.
  - After the speech worker is terminated the app waits 1.5 s before starting the translator, so the browser can take the memory back.
  - Errors now carry a memory note when Chrome provides one (JS heap used/limit, device memory), to tell "no room" from other causes next time.
  - Tests: a fake-worker test of the engine (failed candidate -> its worker is terminated, next one starts in a new worker, waiting pieces re-sent, late messages from a dead worker ignored, all reasons reported when nothing starts). The real-model check runs the real CPU translator next to real Whisper large-v3 on a runner.

## 1.3.2
- **Models are kept between runs (bug: a fully downloaded Whisper large was downloaded again after a reload):** transformers.js put a 1.2 GB file into the browser cache in one piece and ignored a failed write, while the app's "downloaded" flag was set anyway. Now: models go into our own cache (`src/lib/modelCache.ts`) in 64 MB parts, the index entry is written last, every file is read back and its size checked, and the app is told whether each file was really kept. If the browser refuses (quota, private window), a warning names the file and the reason, and the "downloaded" flag is **not** set, so the next run honestly asks to download again. The flag is also checked against the real cache contents. The app asks the browser to keep the data (`navigator.storage.persist()`) and warns before a run if `estimate()` shows too little free room. Files cached by older versions are still found. Tests: a 300 MB file in real Chromium, page reload, zero downloads on the second run; refused writes; missing parts.

## 1.3.1
- **Translation fix (found by the real-model check):** NLLB was translating several sentences per call, and in that batched mode it kept talking after the real translation in other languages ("Salve e benvenuto. Ciao. Pozdro. Witaj. Wir werden über…", Basque and Esperanto fragments, repeated sentences). Measured on the real model in int8 and full precision: one sentence per call is clean. The app now translates one piece per call.
- **Language check in the real-model check:** every translation and transcript is checked for letters and function words of other languages, a Latin-script mix in Persian, and repeated phrases. The test is itself tested on the real junk outputs (rejects them) and the real clean outputs (accepts them).
- **Not sure which language?** If auto-detection is not sure, the app uses the language you last chose or confirmed instead of a shaky guess, and shows a prominent alert (also on phones) with one-tap buttons to start again in the right language.
- **Out of memory fix (found on a real 2:20 Persian clip, Windows/WebGPU):** the translator could not start next to the large speech model ("Can't create a session ... std::bad_alloc"), leaving the English empty. Now: translators are tried in order (Best on WebGPU, then NLLB on WebGPU in q4, then NLLB on the CPU/wasm in q8); each is started and tested on a sentence, and a failure is reported with its real reason and the next one is tried. If none can start next to the speech model, the speech model is released after the transcript is done and the translator starts alone ("Translating lines..." is shown). A failure is remembered so the next run does not retry it (cleared by *Clear downloaded models*). If no translator can start at all, the real error is shown and the Persian transcript is kept.
- **"No speech was found" is only for real silence:** if a window failed with an error, that error is shown; if the model returned nothing, the message counts what was read. A zero-audio file gets its own message.
- **From/To on real containers:** the streaming reader falls back to reading from the start if a file does not seek. Tests run real mp4 (AAC) and mkv (Opus) films with ranges. The real-model run on a GitHub runner (CPU) produced cues inside the range for mp4 and mkv, and "no speech" only for the tone-only range.
- `scripts/nllb-lab.mjs`: the experiment that found the batching problem (runs real NLLB with several settings; branches `lab/**` run it in Actions).

## 1.3.0
- **Finish:** every item of the "Done when" list in `docs/BRIEF.md` is closed or marked with what is still for a person (VLC, real GPU).
- Model mirror: every model is pinned to an exact Hugging Face commit; a manual workflow copies all model files into GitHub Releases (sha256 checked, licence NOTICE in each release); `npm run mirror:restore` puts them back online on any static host (README: *If Hugging Face ever goes away*).
- Real-model check workflow (manual): the real app, real models, generated English/Italian/Persian speech.
- VLC check pack in `docs/vlc-check/`.
- Version shown in the page footer.

## 1.2.x
- Phone layout: no sideways scroll, pinned player, 44 px tap targets, compact cue rows, collapsible notes.
- Cancel saves exactly where it stopped; saves are serialised (fixed a flaky resume test).
- Quality defaults to Better for Persian and Auto; hint reads "Better is recommended for Persian".
- English can no longer drift out of line with Persian: each translation is stored on its own cue.
- Sentence-by-sentence translation, Persian glossary, opt-in TranslateGemma translator, translation in its own worker, From/To range.

## 1.1
- Full-length films: streaming audio in overlapping windows (4 hours), cues as they finish, progress and time left, resume, wake lock.
- Whisper translate replaced by NLLB; large-v3-turbo for Better on WebGPU; repetition guards.

## 1.0
- In-browser subtitles in English, Italian and Persian: Whisper + NLLB in a Web Worker, editor, SRT/VTT with right-to-left marks, three interface languages, GitHub Pages.
