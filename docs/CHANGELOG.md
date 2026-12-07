# Changelog

## 1.3.1
- **Translation fix (found by the real-model check):** NLLB was translating several sentences per call, and in that batched mode it kept talking after the real translation in other languages ("Salve e benvenuto. Ciao. Pozdro. Witaj. Wir werden über…", Basque and Esperanto fragments, repeated sentences). Measured on the real model in int8 and full precision: one sentence per call is clean. The app now translates one piece per call.
- **Language check in the real-model check:** every translation and transcript is checked for letters and function words of other languages, a Latin-script mix in Persian, and repeated phrases. The test is itself tested on the real junk outputs (rejects them) and the real clean outputs (accepts them).
- **Not sure which language?** If auto-detection is not sure, the app uses the language you last chose or confirmed instead of a shaky guess, and shows a prominent alert (also on phones) with one-tap buttons to start again in the right language.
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
