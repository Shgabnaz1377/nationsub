# Changelog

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
