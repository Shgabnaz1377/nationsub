# NationSub

Subtitles for any video, in the language you want. Made first for **English, Italian and Persian (Farsi)** (also the interface languages); since v1.9 also Arabic, Armenian, Azerbaijani, Bengali, Chinese, Dutch, French, German, Greek, Hebrew, Hindi, Indonesian, Japanese, Korean, Pashto, Polish, Portuguese, Romanian, Russian, Spanish, Swedish, Tajik, Turkish, Ukrainian, Urdu and Vietnamese, both as the spoken language and as the subtitle language.

Live: https://shgabnaz1377.github.io/nationsub/

Version **1.9.0**. Everything below is also in `docs/CHANGELOG.md`.

## How to use

1. Open the site. A computer with **Chrome or Edge** is best: it has WebGPU, which is much faster. A phone works too, just slower.
2. **Drop a video or audio file** on the page (mp4, mkv, mov, webm, mp3, m4a, wav). Whole films are fine, up to 4 hours; 2 to 5 GB is no problem.
3. Choose **Subtitles in** (English, Italiano or فارسی). Leave the spoken language on *Auto-detect*, or set it by hand. For Persian, keep **Better** (it is chosen for you when the language is Persian or Auto).
4. Optional: fill **From / To** to do only part of the film. Optional: open **Names in this film** and write the names as heard = as written (`علی = Ali`), one per line; every translator keeps those spellings.
4a. Optional, **recommended for Persian → English** (the page highlights it, but it stays off until you turn it on): tick **AI translation (best quality)**, read and tick the consent box, choose Google Gemini (free key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey)) or Anthropic Claude (paid key), and paste your key. Only the subtitle **text** is sent to that AI; your video and its sound never leave the computer. See *AI translation* below.
5. Press **Make subtitles**. The first time, the page tells you which models will download and how big they are, and asks you to confirm. They are kept on your computer, so the next time it starts straight away.
6. **Watch and edit while it works.** Subtitles appear on the video and in the list as each piece is finished. Click a row to jump there, change the text or the times, and switch between *Translated* and *Original*.
7. **Download** `.srt` or `.vtt` (named `<film name>.<language>.srt`). You can download what is done so far at any time.
8. **Keep the tab in front** while it runs: Chrome slows background tabs to about a tenth of the speed (the page warns you if that happened).
9. You can stop with **Cancel** or close the tab. Open the same film again and the page offers *Continue from 1:12:30*; nothing is lost.

## Fixing subtitles by hand

When a run is finished (or stopped), the list has editing tools. Select a cue by clicking it, then:

* **Split** cuts it in two where the video is (or in the middle when the video is elsewhere); its text and its translation are cut at the word nearest the same point.
* **Merge with next** joins it with the cue after it (times, text and translation).
* **Add after** puts an empty cue in the gap after it (up to 2 s) and puts the cursor in it; **Delete** removes it.
* **Undo / Redo** (also Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y when the cursor is not in a text box) step back through every change of the list: text typing (one step per text box), times, timing tools, split, merge, add, delete and replace. Inside a text box the browser's own undo works on that text.
* **Find and replace** works on the language shown, with *Match case* and *Whole words* (also right for Persian: «علی» does not match inside «علیرضا»). *Find next* jumps to the next cue that has it.

**More downloads:** *Both languages* (`.srt`/`.vtt` named `<film>.<spoken>-<subtitle>.srt`): each subtitle shows the original line with its translation under it, each line with its own direction marks, for learning a language or checking a translation. *Text only* (`.txt`): one line per subtitle, no times.

## Video with the subtitles in the picture

**Video with the subtitles in the picture** (under *More downloads*) makes a copy of the film with the subtitles drawn into every frame, in the language shown (switch *Translated / Original* first), for phones, social media and players that cannot load subtitle files. Text size (small, medium, large), an optional dark box behind the text, and *At the top* for films that already have text at the bottom; Persian lines are drawn right to left in Vazirmatn. It runs on this computer with WebCodecs ([Mediabunny](https://mediabunny.dev)): each frame is decoded, the cue on screen at that moment is drawn on it, and the frame is encoded again (H.264 in mp4 when the browser can encode it, otherwise VP9/VP8 in WebM); the sound is copied as it is when the new file can hold it, otherwise re-encoded, and the page says if it could not be kept. Chrome and Edge ask where to save it and write it straight to disk, so a film of several GB does not need to fit in memory; other browsers build it in memory and download it (the page warns above 1.5 GB). It takes about as long as the film, often longer, because every frame is encoded again. Checked in the browser tests on a real H.264/AAC mp4: text is in the frames where a cue is on screen and not in the gaps, and the copy has picture and sound.

## Languages

29 languages can be spoken in the film and chosen for the subtitles: English, Italiano, فارسی first, then Arabic, Armenian, Azerbaijani, Bengali, Chinese (Simplified), Dutch, French, German, Greek, Hebrew, Hindi, Indonesian, Japanese, Korean, Pashto, Polish, Portuguese, Romanian, Russian, Spanish, Swedish, Tajik, Turkish, Ukrainian, Urdu, Vietnamese. All of them are languages that Whisper, NLLB-200 and TranslateGemma know (checked against TranslateGemma's own chat template). Auto-detect chooses among all of them. Measured on 15 real clips per language ([docs/eval/language-detection.md](docs/eval/language-detection.md)): Arabic, Chinese, English, Hindi, Italian, Japanese, Korean, Persian, Russian, Spanish and Turkish are found right on almost every clip, but **Urdu is heard as Hindi** (the app then offers Urdu in one tap), **Tajik is heard as Persian** and **Pashto is often unsure**, so set those three by hand. Set by hand, Urdu comes out in Urdu script and Tajik in Cyrillic with *Better*; *Fast* writes Tajik, Pashto and Hindi in Latin letters or the wrong script, so keep *Better* for them (the page says so, and *Cues to check* flags lines in the wrong alphabet). *Fast* is the default only for English, Spanish, Italian, Portuguese, Russian and German, where Whisper base was measured to get at most about 1 word in 4 wrong; every other language starts on *Better*. How good the transcript is in each language, measured on real read speech ([docs/eval/accuracy.md](docs/eval/accuracy.md)): without WebGPU, *Better* is good (at most 6% of the letters wrong) for Spanish, Italian, Russian, English, German, Portuguese, Indonesian, Korean, Ukrainian, Polish and Turkish; usable (up to about 16%) for French, Dutch, Arabic, Romanian, Swedish, Azerbaijani, Hebrew, Urdu, Vietnamese, Japanese and Greek; weak for Persian, Chinese, Tajik and Armenian; **not usable for Bengali, Hindi and Pashto**. With WebGPU, *Better* uses whisper-large-v3-turbo and does much better: Persian goes from 19% of the letters wrong to 7%, Hindi from 66% to 14%, Chinese from 20% to 9%, and every language except Hindi (14%), Armenian (17%), Bengali, Pashto and Tajik is then at or under 9%. Without WebGPU, the page shows that gain where it is large. Tajik is the exception: turbo writes it far worse than whisper-small, so *Better* keeps whisper-small for Tajik. Bengali and Pashto stay not usable, and Tajik weak, on every computer: the page says recognition is very weak when one of them is set. The Persian-specific help (glossary, idioms, colloquial rewriting, the AI's Persian notes) is used only for Persian; right-to-left marks go on Persian, Arabic, Urdu, Pashto and Hebrew lines. "Not translated" in *Cues to check* now means the line is mostly not in the subtitle language's writing system (any script, not only Persian). Chinese and Japanese are written without spaces, so lines are wrapped, cues split and translations cut between characters (`src/lib/units.ts`), at about 16 characters a line instead of 42, with the reading speeds of the Netflix style guides (9 characters/s for Chinese, 4 for Japanese). The interface itself stays in English, Italian and Persian.

## Works offline after the first visit

After the page has been opened once, it opens again without internet (a service worker keeps the page's own files; the speech and translation models were already kept on the computer). Useful when the internet is cut or slow: open the page and make subtitles as usual. The file reader and the video maker are loaded only when first used (the first page load went from 911 kB to 271 kB of script), so open one film once while online to have everything.

## Keyboard

In the editor, also while typing: **Alt+↑ / Alt+↓** previous/next cue (the video jumps there and the cursor goes into its text), **Alt+P** play/pause, **Alt+R** play the selected cue again. Outside text boxes: **Ctrl+Z / Ctrl+Shift+Z** undo/redo, **[ / ]** set the selected cue's start/end to the video's time. An automatic accessibility check (axe-core, WCAG 2.1 A/AA) runs in the browser tests on the start screen and the editor, in English and Persian, light and dark; it found and fixed low colour contrast of the blue accent (now 5.3:1 on white) and of white text on the blue buttons in dark mode.

## Subtitles you already have (.srt, .vtt, .ass)

Under the drop box, **Or open a subtitle file** opens an `.srt`, `.vtt`, `.ass` or `.ssa` (also when it is dropped on the video box). Files that are not UTF-8 are read in the encoding they were saved in (old Persian and Arabic Windows-1256, Russian Windows-1251, Greek, Hebrew, Chinese GBK, Japanese Shift_JIS, Korean EUC-KR, Western Windows-1252; `src/lib/decode.ts`), and the page says which one it used. In Persian files, Arabic ي and ك become Persian ی and ک. From `.ass` only the Dialogue lines are kept, without styles, positions or drawings. Nothing is transcribed: the file is read into the same editor, so it can be fixed, re-timed (timing tools, two-point sync, and **Fix timing**, which removes overlaps, leaves a small gap, keeps cues under 7 s and long enough to read), and **Fix line breaks**, which re-wraps lines that are too long into at most 2 lines of 42 characters, 16 in Chinese and Japanese and downloaded again. Markup (`<i>`, `{\an8}`), cue numbers, NOTE and STYLE blocks and direction marks are dropped; broken blocks are skipped and counted. The language is guessed from the text (Persian from its script, English and Italian from common words) and can be changed. **Translate into … on this computer** translates it with the same on-device translator (downloaded once, the page shows its size first; nothing leaves the computer), or with **Translate again with AI** using your own key. Open the video too to watch them on it. Edits are saved in the browser: opening the same file again brings them back (with a button to open the file as it is instead). Downloads are named after the film (`Film.fa.srt` translated into English downloads as `Film.en.srt`), and the `.vtt` note says *machine-translated*, never *speech recognition*, because NationSub did not make the original.

## Long films

A film is never loaded as a whole. The audio is read from your file in small pieces, so memory stays flat for any length (limit 4 hours). Keep the tab open and the computer awake while it runs (the page asks the screen to stay on where the browser allows it, and warns before the tab is closed). Progress is saved after every piece. The progress bar shows minutes done of the total and the time left, measured from the real speed. On a computer without WebGPU a 3-hour film can take many hours, and the start dialog says so with an estimate.

## Only part of the film (From / To)

Type a start and/or an end as `mm:ss` or `h:mm:ss` (for example *From* `4:30` to skip an advert, or *To* `15:00` to test the first quarter of an hour). On a phone keypad that has no colon, just type digits: `1500` means 15:00 and `13000` means 1:30:00. Only that part is processed; progress, the time left and saved progress count inside it, and the subtitle times stay those of the whole film.

## On a phone

The page fits any phone screen with no sideways scrolling (checked at 360, 390 and 412 px wide in portrait and 844 px wide in landscape). While you work, the video and the *Translated / Original* switch stay pinned at the top and the cue list scrolls underneath; the progress bar and *Cancel* stay in view; buttons are at least 44 px high; the text fields are 16 px so iPhones do not zoom in; long notes fold into one line you can tap. A laptop is still much faster.

## Privacy promise

**Everything runs in your browser.** Your video never leaves your computer: there is no server, no account, no analytics. The one exception is opt-in: if you turn on *AI translation* and paste your own key, the **text** of the subtitles (never audio or video) is sent from your browser to the AI you chose. Your film is opened on your computer and read in small pieces; it is never uploaded. The only network traffic is the one-time download of the speech and translation models (from Hugging Face), and you are asked before it starts. The ONNX runtime and the Persian font are bundled with the site, so no CDN or Google Fonts call is made.

## AI translation (opt-in, your own key)

Off by default. On-device translation (NLLB, TranslateGemma) stays the default, and nothing leaves the computer then.

With **AI translation** on, the app works like a human subtitler with an assistant (the approach of LLM-Subtrans, gemini-srt-translator and VideoLingo; details and sources in `docs/TRANSLATION.md`):

* Lines go to the AI in **a few large batches** (up to 250 lines / ~20k tokens per request for Gemini, 150 for Claude), each with the 8 lines before it (already translated), a **running summary of the story** that the AI updates after every batch, the film's **names** (yours first, then the ones it found) and your optional note about the film. A 70–90 minute film (~800–1200 lines) needs about 4–6 requests; the settings show "About N requests" before you start. Gemini's free tier allows roughly 5 requests a minute and 20 a day per model, so requests are paced at least 13 s apart.
* The prompt asks for natural spoken subtitles (ta'arof and idioms as what an English speaker would say, slang stays slang, no censoring, no explanations), at most 42 characters per line and 2 lines, and the same id for every line, so the timing never moves. A sentence that runs over two cues is translated as one and split back over the same cues.
* In the same pass the AI fixes **obvious Whisper mis-hearings** in the Persian (it returns the corrected line, which replaces the transcript line; you can still edit it).
* The answer is JSON `{id, text, fixed}` and is **checked against the ids that were asked**: an answer with an extra or repeated id is rejected whole, asked again with the problem explained, then split in halves down to single lines. If ids are only *missing*, the lines that are surely right are kept and only the rest (plus the line just before each gap) is asked again.
* Errors are told apart and shown in plain words (en/it/fa) with the model's name: **Google busy (HTTP 500/503, network, no answer in 5 min)** → retries after 5 s, 15 s and 30 s, then the **next model** (Flash-Lite, then other Flash models the key has), and the app says which model it is using; **per-minute limit (429)** → waits the time Google asks, at most 3 times; **daily limit (429 per day)**, **bad key (400/401/403)** or **unknown model (404)** → stops at once. Nothing ever waits forever, and every line already translated is kept and saved.
* **Translate again with AI** (on finished or stopped results): translate the transcript you already have, with another model, provider or key, **without running Whisper again**. By default only the lines without a translation are sent; "All lines" replaces the translation.
* A batch goes out while Whisper keeps listening only once it is full; what is left is sent at the end, packed into as few requests as possible. Cancel stops it at once.

Providers: **Google Gemini** (AI Studio key; models `gemini-flash-latest` (default), `gemini-flash-lite-latest`, `gemini-pro-latest`, or any id; free tier with daily limits; on the free tier Google may use what you send to improve its products) and **Anthropic Claude** (`claude-opus-5-6` default, `claude-sonnet-5-6`, `claude-haiku-5-5`, and `claude-opus-5-5` for organizations with zero data retention; paid; called from the browser with the official SDK). The key is stored only in this browser (localStorage), never logged, never put in a URL, and **Forget key** removes it. Only the text of the lines, the story summary, the names and your note are sent.

## How it works

1. **Audio, in pieces.** The file is never loaded whole. [Mediabunny](https://mediabunny.dev) (MIT, WebCodecs) reads the audio track by byte ranges (mp4, mov, mkv, webm, mp3, m4a, wav, ogg…), decodes it a little at a time, mixes it to mono and resamples to 16 kHz. About 30 s windows (26 s of their own plus 2 s of overlap on each side, so words at the edges are not cut) go to the worker one at a time. Memory stays flat whatever the length; limit **4 hours**. Formats Mediabunny cannot open (for example AC-3 audio in Chrome) use the old whole-file `decodeAudioData` path, which is capped at 30 minutes and 300 MB; bigger files get a plain message asking for mp4 with AAC audio.
2. **Speech to text.** Whisper via [transformers.js](https://github.com/huggingface/transformers.js) in a Web Worker (WebGPU when available, otherwise WASM; the UI shows which). Every window is transcribed on its own (nothing is carried over between windows, so a loop cannot spread), with a no-repeat guard in the decoder. **v1.5:** before Whisper runs, a small speech detector ([Silero VAD](https://github.com/snakers4/silero-vad) v5, 2.2 MB, MIT, on the CPU) marks where people speak in the window; a window with no speech in its own part is not transcribed at all (music, silence, noise), which also stops Whisper from inventing lines there. If the speech detector cannot load, the old loudness check is used instead. The spoken language is detected on the first window with speech (transformers.js cannot do this itself, so NationSub reads Whisper's language token); you can also set it by hand.
3. **Translate.** Whisper's own "translate" task is **not used** (nonsense and loops in real tests). Speech is always transcribed in the spoken language, then translated, English included. Each cue is translated as its own unit and its translation is stored on that same cue (same id, same times), so the two languages can never drift apart; a translation is also capped relative to its source length and loops are collapsed. Each cue is split into sentences (after . ؟ ? ! … and at commas ، , ؛; a one-word fragment stays with its neighbour), every sentence is translated on its own in a batch, and the pieces are joined again inside the same cue: NLLB drops later sentences of long inputs, short pieces do not suffer from this. Before translating from Persian, a small glossary keeps food names and forms of address as transliterations (kubideh, kabab barg, gheymeh, ghormeh sabzi, doogh, tahdig, joon, jan, khanum, agha, plus the idioms *ghorbanet beram*, *dastet dard nakoneh*, *noosh-e jan*): they are replaced by their Latin spelling, which translators copy through unchanged. Add entries in `src/lib/glossary.ts`.
   **v1.4, in context:** a sentence that Whisper cut over two cues (it ends in «اگه…», a conjunction, "he always said…", a comma; and the pause is short) is translated once and split back over the same cues by length, so the timing never changes. TranslateGemma also gets the **3 previous lines with their translations** as earlier chat turns (the only form its chat template allows). For the on-device translators, colloquial Persian is first rewritten as written Persian and **idioms become their meaning** (`src/lib/idioms.ts`: «دمت گرم» → "thanks, well done", «دستت درد نکنه» → "thank you", «قربونت برم» → "dear"), because NLLB translates them word by word. The film's **names** list is applied before any translator. NLLB still translates sentence by sentence (it drops later sentences of long inputs).
   Two on-device translators: **standard** is NLLB-200 distilled 600M (`eng_Latn`, `ita_Latn`, `pes_Arab`) running on WebGPU (4-bit weights, fp16) when available, otherwise int8 on WASM. **Best translation** is an opt-in checkbox shown with "Better" on a WebGPU computer: TranslateGemma 4B (`onnx-community/translategemma-text-4b-it-ONNX`, Google's Gemma terms of use). v1.4 loads the **q4** build first (4-bit weights, full-precision maths, about 3.0 GB: what Hugging Face's own TranslateGemma WebGPU demo uses), then the smaller q4f16 build only on GPUs with fp16 shaders, and keeps a build only if a test sentence comes back with text. In v1.3 only q4f16 was tried and it "returned no text": Gemma 3's numbers overflow half precision on WebGPU, every token becomes `<pad>` and decodes to nothing (see `docs/TRANSLATION.md`); the error message now names this. If it cannot load (memory, network), the app says so and carries on with the standard translator. There is **no** transformers.js-compatible quantized NLLB 1.3B/3.3B on the Hub (the only 1.3B ONNX build uses an old unmerged-decoder layout, is non-commercial and unvetted), so TranslateGemma is the strongest model that works with this stack.
4. **Cues.** Chunks are merged or split into at most 2 lines of about 42 characters, 1 to 7 seconds each, no overlaps. Cues across windows are joined so nothing is doubled; a phrase repeated 3+ times in a row is collapsed and a cue that repeats the previous one is dropped.
   **v1.5, timing on speech** (`src/lib/timing.ts`): Whisper's segment times are approximate and its segments are glued end to start, so a line often appeared during the silence before it was spoken. Each finished cue now starts at the speech onset the detector heard (a start in silence moves forward to the first speech inside the cue; a start inside speech moves back to its onset if that is at most 0.5 s earlier) and ends at the last speech offset, the same way. Then the subtitle rules: at least 1 s and at most 7 s on screen, at most ~17 characters per second for English/Italian and ~15 for Persian (the cue is extended into the silence after it if there is room, otherwise flagged), at least 2 frames (83 ms) between cues, no overlaps.
   **Hallucinations** (`src/lib/hallucination.ts`): a cue that is only a subtitle credit or a channel outro («زیرنویس توسط …», «ممنون که تماشا کردید», "Thanks for watching", "Sottotitoli creati dalla comunità Amara.org") is dropped when no speech was heard under it, and flagged when there was; a long line that is mostly repetition is flagged.
5. **Show and fix, while it runs.** Cues appear in the editor and on the video as each window finishes; finished cues can be edited at once (the newest one stays open until the next window has been heard). A progress bar shows minutes done / total and the time left, from the speed measured live. You can download the partial SRT/VTT at any time.
   **Cues to check** (v1.6): a cue a person should look at shows why (no speech heard under it, too fast to read, too short, looks like a subtitle credit, repeats itself, AI corrected the transcript, not translated), and *Show only cues to check (N)* lists only those. Downloaded `.vtt` files carry a hidden note that they are machine-made and not reviewed (Settings to turn it off; `.srt` has no place for a note and is unchanged).
   **Timing tools** (v1.5, above the cue list; en/it/fa): *Move all cues* or *Move from the selected cue on* by ± milliseconds; **two-point sync**: select an early cue, play to where its line really starts, press *This cue starts now*, do the same with a late cue, then *Re-time all cues*: every cue moves on the straight line through the two corrections, which also fixes drift (e.g. subtitles made for 25 fps on a 23.976 fps copy); keys **[** and **]** set the start / end of the selected cue to the video's current time. Clicking or typing in a row selects it.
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
| Translation, best (opt-in, WebGPU) | `onnx-community/translategemma-text-4b-it-ONNX` | ~3.0 GB (q4, tried first) / ~2.7 GB (q4f16, fp16 GPUs only) |
| AI translation (opt-in) | Gemini or Claude, with your own key | nothing to download |
| Speech detector (every run, v1.5) | `onnx-community/silero-vad` (Silero VAD v5, fp32, CPU) | 2.2 MB (listed in the download dialog; it does not ask separately) |

Sizes are the real file sizes of the files the app requests (read from the Hub, December 2026); the confirm dialog shows them before anything downloads and the app shows per-file progress. The browser caches the models, so the second run is instant and works offline. "Settings → Clear downloaded models" removes them. All ids were checked on the Hub in December 2026 and exist; if one ever moves, change it in `src/lib/config.ts`.

**Hugging Face may be slow or blocked in some countries (for example Iran).** v1.7: the app can try **a mirror and Hugging Face in order** (mirror first by default). A network error, a CORS refusal or a server error moves on to the next host, the progress card says where the models come from ("Models from …", and which host was not reachable), and **every file is checked against its sha256** from `mirror/models.json` while it downloads, whichever host sent it (a file that does not match is refused, never used). The mirror is off until the owner sets one up: see *Model mirror on Cloudflare R2* below. `MODEL_HOST` in `src/lib/config.ts` is still Hugging Face's address.

## Model mirror, pinned versions and licences

**Pinned versions.** `mirror/models.json` pins every model to an exact Hugging Face commit and lists the exact files the app requests for each device/precision, with sizes and sha256. The app loads those exact revisions (`src/lib/mirror.ts`), so a model author changing their repository can never change what the app downloads. A unit test checks that the manifest covers every file the app can request; after changing a model or precision in `src/lib/config.ts`, run `npm run mirror:manifest` (needs internet) to refresh it.

**GitHub Releases archive.** The manual workflow *Mirror models to GitHub Releases* (Actions tab → Run workflow) copies those files from Hugging Face into one release per model (`models-whisper-base`, `models-whisper-small`, `models-whisper-large-v3-turbo`, `models-nllb-200-distilled-600m`, `models-translategemma-text-4b-it`, and since v1.5 `models-silero-vad`), checks every sha256, keeps each asset under GitHub's 2 GiB limit, and adds a `NOTICE.txt` and a manifest to every release. Asset names use `__` for `/` (`onnx__encoder_model_fp16.onnx` = `onnx/encoder_model_fp16.onnx`). It is safe to run again: assets already there with the right size are skipped (tick *force* to redo them).

**Why the app does not load from the Releases.** GitHub Releases cannot be used by a web page: the download link redirects to `release-assets.githubusercontent.com`, and neither the redirect nor the file carries `Access-Control-Allow-Origin`. A real browser on the app's own origin gets "Failed to fetch" (checked in headless Chromium against a public release, and re-checked by the workflow's *cors-probe* job on the project's own releases, which reports the result in its summary). So no broken fallback is shipped: the app still loads from Hugging Face (`MODEL_HOST` in `src/lib/config.ts`), and the Releases are a verified, licensed archive that can be put behind any static host later.

**What would work as a GitHub-only fallback** (not built; it needs the owner's OK because it adds several GB to the repository): `raw.githubusercontent.com` does send `Access-Control-Allow-Origin: *`. Files could live on a dedicated `models` branch, split into parts under git's 100 MB file limit, and the app would try Hugging Face first and rejoin the parts from `raw.githubusercontent.com` if it fails. Cost: Fast + Better + the standard translator are about 4.9 GB of git objects (TranslateGemma adds 2.7 GB), well past GitHub's 5 GB repository guidance. GitHub Pages also sends the header but a site is limited to 1 GB, which cannot hold the large Whisper encoder (1.27 GB).

### Licences of the models

The mirror only redistributes unmodified copies, each release with its own `NOTICE.txt`. The app itself is not a licence grant for the models.

| Model | Made by | Licence | Note |
| --- | --- | --- | --- |
| Whisper large-v3-turbo | OpenAI | MIT | keep the notice |
| Whisper base, small | OpenAI | MIT (OpenAI's repository); the Hugging Face cards of these two list Apache-2.0 | both permissive: keep the notice |
| NLLB-200 distilled 600M | Meta AI (FAIR) | **CC BY-NC 4.0** | **non-commercial use only**, attribution required; ONNX conversion by Xenova |
| TranslateGemma 4B (opt-in) | Google | Gemma Terms of Use (+ Prohibited Use Policy) | terms must be passed on; ONNX conversion by the onnx-community |

Because NLLB is non-commercial, NationSub (which uses it for every translation) must stay a non-commercial project. v1.8 measured the permissively licensed translators that run in the browser today (M2M100 418M, MIT: chrF 42.3; OPUS-MT mul→en, Apache-2.0: 40.2; NLLB: 55.6 on the same fixture): none is close, so NLLB stays the default until the owner decides otherwise (`docs/TRANSLATION.md` §7).

### Model mirror on Cloudflare R2 (for Iran)

The workflow *Deploy the model mirror to Cloudflare R2* (Actions tab, manual) copies the verified archive from the Releases to a Cloudflare R2 bucket, in exactly the layout the app asks for, sets the CORS rule a web page needs and checks one file from the outside (header and sha256). **Cloudflare Pages cannot be used**: it refuses files over 25 MiB, and the Whisper encoder is 1.2 GB; R2 (Cloudflare's file storage) has no such limit and charges nothing for downloads. Nothing was set up yet; the one-time setup is the owner's:

1. **Cloudflare account** (free) at dash.cloudflare.com → **R2** → enable it (Cloudflare asks for a payment method; all models together are about 7.6 GB, inside R2's free 10 GB at the time of writing: check the current pricing).
2. **Create a bucket**, e.g. `nationsub-models`.
3. **Public address** for the bucket: *Settings → Custom domains* (recommended: a domain or subdomain you own, e.g. `models.example.org`), or *Settings → Public development URL* (`https://pub-….r2.dev`, rate-limited, fine for a test).
4. **API token**: R2 → *Manage API tokens* → *Create API token* → permission *Object Read & Write*, limited to that bucket. Keep the *Access Key ID* and *Secret Access Key*. The *Account ID* is on the R2 overview page.
5. **GitHub**: repository *Settings → Secrets and variables → Actions*.
   - *Secrets*: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.
   - *Variables*: `R2_BUCKET` (the bucket name) and `MODEL_MIRROR` (the public address from step 3, ending with `/`).
6. Run **Deploy the model mirror to Cloudflare R2** (tags `all`, or e.g. `models-whisper-large-v3-turbo,models-silero-vad,models-nllb-200-distilled-600m`). It stops with a plain message if something from steps 1–5 is missing.
7. Run **Deploy to GitHub Pages** once (or merge anything): the app is built with `MODEL_MIRROR` and tries it first. To try Hugging Face first instead, add the variable `MODEL_MIRROR_FIRST` = `0` and pass it to the build in `deploy.yml` (`VITE_MODEL_MIRROR_FIRST`).
8. **Check:** open the site, make subtitles on a short clip; the progress card says "Models from models.example.org".

Not tested: whether R2 (or the chosen domain) is reachable from Iran without a VPN. Cloudflare is widely used by Iranian sites, but `r2.dev` addresses or some ranges may be filtered; a custom domain is the safer choice. After a model update (new revision in `mirror/models.json`), run *Mirror models to GitHub Releases* and then this workflow again.

### If Hugging Face ever goes away

In plain words: **a full copy of every model the app uses is kept on GitHub**, in this repository's *Releases* (one release per model, each with its licence notice). Every file was checked against its exact checksum when it was copied. The live app still loads from Hugging Face, because a web page is not allowed to read files straight from a GitHub Release (see above). If Hugging Face disappears, or is blocked where you are, you put the files back online yourself, once:

1. **Download the five releases** (`models-whisper-base`, `models-whisper-small`, `models-whisper-large-v3-turbo`, `models-nllb-200-distilled-600m`, `models-translategemma-text-4b-it`): on the Releases page click each file, or with the GitHub command line: `gh release download models-whisper-base --repo Shgabnaz1377/nationsub --dir downloads/models-whisper-base` (repeat for each tag). About 7.6 GB in all (4.9 GB without the optional TranslateGemma).
2. **Check and arrange them:** `npm run mirror:restore -- downloads models-site`. This checks every file's size and checksum against `mirror/models.json` and builds a folder `models-site/` in exactly the layout the app asks for (`<model>/resolve/<version>/<file>`), with a `_headers` file.
3. **Upload `models-site/` to any static host that sends CORS headers**, meaning it answers with `Access-Control-Allow-Origin: *` (or at least allows `https://shgabnaz1377.github.io`). Cloudflare Pages and Netlify read the `_headers` file by themselves; on S3/R2-style storage add a CORS rule that allows GET from that address; a university or company web server can set the header in its configuration. A single file can be over 1 GB, so check the host allows that.
4. **Point the app at it:** in `src/lib/config.ts` change `MODEL_HOST` to your address, for example `'https://models.example.org/'` (with the final slash), commit, and merge. The site redeploys by itself. Nothing else changes: the exact model versions are already in the file paths.
5. **Check:** open the site, press F12, tab *Network*, make subtitles on a short clip, and see that the model files now come from your address.

Keep the `NOTICE.txt` files with the copies and remember the licences below: NLLB is **non-commercial**.

## How long does a movie take?

The confirm dialog shows a **rough guess** before the run (about 12x real time for Fast and 5x for Better on WebGPU, 1.5x and 0.5x on WASM, plus a third when translating). These are guesses, not measurements: speed varies a lot between computers. Once the run starts, the progress bar shows the speed it actually measures ("2.3× real time") and the time left.

v1.2 speed work: translation moved to WebGPU and into its own worker, overlapping with transcription, and translation is batched. **These gains have not been measured yet** (the model CDN was not reachable where this was built); the "× real time" figure on the progress bar is there so a real clip can show it. On v1.1 a 70-minute film took about 75-80 minutes on WebGPU with "Better".

## Quality notes

* **v1.5, measured with the quality harness** (GitHub runner, no GPU, so "Better" = whisper-small on WASM; three clips: 25 real read FLEURS sentences, 42 synthetic colloquial lines, the same with music and noise; details in `docs/eval/baseline.md`): see the table in `docs/eval/baseline.md` section 2b. Speech onsets with a subtitle within 0.5 s went from 51% to 71% (median error 0.46 s → 0.10 s); on the two synthetic clips, whose reference cues are single lines like real subtitles, cue starts within 0.5 s went from 59% to 85% and from 58% to 88% (median error 0.4 s → 0.09 s). Recognition (WER) does not change: the same windows reach Whisper. **Real film clips have not been measured yet** (they need Shabnaz's clips and her laptop); the 85% target of the brief is reached on the clean synthetic clip only.
* **Word-level timestamps: not used.** transformers.js gets word times from Whisper's cross-attention (`return_timestamps: 'word'`), and none of the three ONNX exports the app pins (`onnx-community/whisper-base`, `whisper-small`, `whisper-large-v3-turbo`) outputs cross-attentions (checked: their merged decoders have only `logits` and the key/value caches as outputs, though `generation_config.json` has the alignment heads). The `onnx-community/*_timestamped` exports do, but switching would make every user download the speech model again (1.6 GB for large-v3-turbo) and their Hub cards carry no licence tag. Cue edges come from the speech detector instead.
* v1.4 (from a real v1.3.3 test, 2:20 colloquial Persian TV clip): the English was literal and partly garbled, and TranslateGemma "returned no text" and fell back to NLLB. Fixes: TranslateGemma q4 first, context-aware on-device translation, the opt-in AI translation. Measured on a 42-line colloquial fixture (CPU, the real models): see `docs/TRANSLATION.md`. Some of the garble came from the transcription (Whisper), which only the AI path can repair.
* v1.2 (from a real v1.1 test): Persian transcript was near-perfect but the English was weak ("kubide" became "cowboy", "barg" became "leaves", the second sentence of a cue was dropped). Fixes: sentence-by-sentence translation, the glossary, the opt-in TranslateGemma translator. **Not yet re-measured** on real audio: please re-test.
* A real test on a 45 s Persian restaurant dialogue (Chrome, WebGPU, Fast) detected Persian correctly but misspelled words, and Whisper's built-in translation looped. That is why "Better" now uses large-v3-turbo on WebGPU, translation always goes through NLLB, and loops are guarded against. The automated re-check of that dialogue could not be run where this was built (the model CDN was blocked), so the improvement is **not yet measured**: please re-test with "Better".
* Mixed-in music and silence: windows with no speech are skipped (no hallucinated "Thank you."; v1.5: decided by the speech detector, not by loudness). Language detection uses the first window with sound, so a film that opens with another language needs the spoken language set by hand.
* 5.1 audio is mixed to mono with the centre channel (dialogue) counting double.

## Develop

```
npm install
npm run dev        # http://localhost:5173/nationsub/
npm run lint && npm run typecheck && npm test && npm run build
npm run e2e        # Playwright smoke + phone tests with the worker mocked (no model downloads)
npm run mirror:manifest   # refresh mirror/models.json after changing a model or precision in src/lib/config.ts (needs internet)
npm run mirror:restore -- <downloaded releases> <output folder>   # see "If Hugging Face ever goes away"
npm run vlc-pack   # rewrite docs/vlc-check/ (test video + subtitle files for the VLC check)
bash scripts/vlc-check.sh   # play that pack through real VLC (cvlc + ffmpeg, not as root) and check timing and RTL
npm run lab:translate   # real on-device translators on tests/fixtures/fa-colloquial.json, scored with chrF (downloads GBs; NATIONSUB_MODELS=<folder> for local files)
npm run eval -- <folder with clips> [--chrome] [--target fa]   # quality harness: the real app on your clips, scored against human subtitles (docs/eval/baseline.md)
```

### Measuring quality

`npm run eval -- <folder>` runs the real app (real models, headless Chrome, WebGPU when available) on every clip in a folder (`<clip>/clip.mp4` + `ref.fa.srt`, optional `ref.en.srt`) and writes `report.md` / `report.json`: Persian WER/CER after normalisation, cue timing against human timing (starts within 200/500/1000 ms, missed speech, hallucinations), translation chrF and untranslated lines, and speed with the device and models used. Clips stay in your own folder, never in the repository. What clips to prepare, how to run it and the current numbers: `docs/eval/baseline.md`. The manual workflow *Quality harness* runs it on a GitHub runner on clips it builds itself (synthetic Persian with exact timing, and real read Persian from Google FLEURS).

CI runs lint, typecheck, Vitest, build and the Playwright tests (worker mocked, including a generated 2-hour file and the phone layouts) on every PR; `main` is deployed to GitHub Pages by `.github/workflows/deploy.yml` (Vite base `/nationsub/`). Two manual workflows exist in the Actions tab: *Mirror models to GitHub Releases* (fills the archive) and *Real-model check (manual)* (runs the real app with real models on generated English, Italian and Persian speech and checks that every output is really in the right language; the WASM path only, since the runner has no GPU). `scripts/nllb-lab.mjs` is the experiment that found the NLLB batching problem; *Translation lab* runs `npm run lab:translate` on a runner (for configurations that need files the cloud session cannot download).

## Next

Not yet: YouTube links, accounts, any server. Languages live in `src/lib/languages.ts`.

Made by [Shabnaz Ghaffari](https://www.shabnazghaffari.com/projects).
