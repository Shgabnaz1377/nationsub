# Translation in NationSub: how subtitlers do it, what we built, what we measured

Written 2026-12-09 for v1.4; section 6 added the same day for v1.4.1 (the AI path in real use). Problem from a real test of v1.3.3 (a 2:20 colloquial Persian TV clip, Chrome, WebGPU, 16 GB, "Best translation" on):
TranslateGemma "could not start (it returned no text for a test sentence)", NLLB took over, and the English was literal or garbled
("Bennis's household items invite you to watch this series.", "Two of two of two.").
Two separate causes are behind that garble. **Whisper** mis-heard some words, and only a translator that reads context can repair that. **NLLB** translated word by word, line by line, with no idea of the scene.

Sources were read on 2026-12-09. The cloud session could not open ai.google.dev, developer.chrome.com or arxiv.org; claims that rest only on search snippets from those sites are marked *(snippet)*.

## 1. How people translate subtitles with LLMs today

| Tool | Batch | Context given | Running summary | Glossary | Output / validation | Errors |
|---|---|---|---|---|---|---|
| [LLM-Subtrans](https://github.com/machinewrapped/llm-subtrans) (source read) | 10–100 lines; new scene after a ≥ 60 s gap | film description, names, terminology, up to 10 earlier batch/scene summaries in a `<context>` block | model writes `<summary>` + `<scene>` every batch, fed forward | user names + model `<terminology>` | numbered `#N Original>/Translation>`; unmatched lines → error | split batch in half; retry "do NOT merge lines… leads to incorrect timings" |
| [gemini-srt-translator](https://github.com/MaKTaiL/gemini-srt-translator) (source read) | up to 1000 lines | previous 50 lines + their translations as a fake earlier turn | – | optional description | strict JSON schema `[{index,text}]`; unexpected/empty index rejected | 429/503 → wait 60 s; quota → 2nd key; stop after 3 errors |
| [VideoLingo](https://github.com/Huanshere/VideoLingo) (source read) | ~600 chars / ≤ 10 sentences | 3 previous + 2 next lines, whole-video summary, terms | summary from a first pass | extracted terms | JSON per line; count must match | re-splits ASR into sentences first, LLM re-aligns the translation to the cue parts |
| [Subtitle Edit](https://niksedk.github.io/subtitleedit-avalonia/features/auto-translate.html) | (not verified) | – | – | – | Ollama, Claude, ChatGPT, Groq… | – |

What they agree on, and what NationSub now does in its AI mode:
1. **Batches of many numbered lines**, never one line at a time.
2. **The previous lines with their translations** as context.
3. **A running story summary** written by the model itself, passed to the next batch.
4. **A per-film glossary** of names and terms: the user's first, extended by the model.
5. **Same ids in, same ids out**, checked by code, then retry and split. This is what keeps timings from drifting.
6. **Fix Whisper errors from context** (LLM-Subtrans has a "Whispered" preset: "If the input seems wrong, try to determine what it should read from the context").
7. **Keep profanity and register**; idioms become their equivalent, not a gloss (LLM-Subtrans: "Al mal tiempo, / buena cara." → "When life gives you lemons, / make lemonade.", meaning spread over two cues, count kept).
8. **Whole sentences across cues**: VideoLingo re-splits into sentences and re-aligns afterwards. LLM-Subtrans lets meaning flow between neighbouring numbered lines.

Papers, abstracts only:
- ACL 2025 SRW, [movie subtitle translation with meta-information + dialogue context](https://preview.aclanthology.org/landing_page/2025.acl-srw.22.pdf): both together work best, but the gains are modest.
- CASAT (AAAI 2025), [context- and style-aware subtitle translation](https://ojs.aaai.org/index.php/AAAI/article/download/34698/36853): context helps; very large contexts do not help consistently. A recent window plus a summary is the useful part.
- [Findings of EMNLP 2025, discourse-aware LLM translation](https://aclanthology.org/2025.findings-emnlp.1324.pdf): conversational dialogue is "inherently challenging".
- [WMT25 General MT findings](https://aclanthology.org/2025.wmt-1.22): evaluation moved to whole documents; most top systems are LLMs.

## 2. TranslateGemma: why it "returned no text", and the fix

- **The prompt was right.** The model's own `chat_template.jinja` expects exactly what v1.3 sent: one user item `{type:'text', source_lang_code:'fa', target_lang_code:'en', text}`. `fa`, `fa-IR` and `en` are all in its language table. I rendered the template with transformers.js 4.3.2 in Node: one `<bos>`, then "You are a professional English (en) to Italian (it) translator…". The **same q4f16 model on CPU** answered "Ciao." to "Hello." (ids `150917, 236761, 106`), so the files and the template work.
- **The cause is half precision on the GPU.** Gemma 3's activations exceed fp16's range. On WebGPU, fp16/q4f16 Gemma 3 produces junk while the same model is fine on WASM or in fp32 ([onnxruntime#26732](https://github.com/microsoft/onnxruntime/issues/26732)); Gemma 3 4B in float16 gives empty output ([transformers#36822](https://github.com/huggingface/transformers/issues/36822)). NaN scores make greedy decoding pick token 0 (`<pad>`); `skip_special_tokens` removes it, and the result is "". That matches the report exactly. **I could not reproduce it here**: the cloud's software WebGPU (SwiftShader) has no `shader-f16`, so q4f16 cannot run on it at all.
- **Hugging Face's own TranslateGemma WebGPU demo uses `dtype: "q4"`** (4-bit weights, fp32 maths), not q4f16 ([space source](https://huggingface.co/spaces/webml-community/TranslateGemma-WebGPU/raw/main/src/ai/Translator.ts)).
- **v1.4:**
  - Try **q4 on WebGPU first** (~3.0 GB; it needs no fp16 shaders, so more GPUs qualify), then q4f16, then NLLB.
  - A build is kept only if its test sentence returns text.
  - If the answer is empty, the error now names the tokens: "only padding tokens (n × `<pad>`): the GPU's half-precision (fp16) maths overflowed".
  - `eos_token_id: [1, 106]` (`<end_of_turn>`) is passed explicitly.
  - Her old "TranslateGemma failed" memory skips only q4f16.
- **Context in TranslateGemma.** The template allows only one item per turn, but it accepts alternating user/assistant turns. The 3 previous lines therefore go in as earlier turns with their translations. That is template-legal but not an officially evaluated use; the input limit is 2K tokens.

## 3. Chrome's built-in AI: no Persian

- **Translator API:** Chrome 138+, desktop only. Persian is not in the published language lists *(snippet)*; it translates sentence by sentence with no context.
- **Prompt API (Gemini Nano):** on web pages from Chrome 148 *(snippet, third-party)*. The documented input/output languages are en, ja, es, de, fr *(snippet)*. No Persian.
- Not used. A runtime check (`Translator.availability({sourceLanguage:'fa', targetLanguage:'en'})`) could be added if that ever changes.

## 4. What v1.4 does

**On device (the default; nothing leaves the computer)**
- **Whole sentences across cues** (`src/lib/contextPlan.ts`):
  - A cue continues into the next when it ends in a conjunction, opens a condition with «اگه/اگر/وقتی/چون» that never closes, ends in a verb of saying («میگفت»), or ends in a comma, and the pause is ≤ 1.5 s.
  - A final colloquial «که» is emphasis, not a continuation.
  - The sentence is translated once and split back over its cues by source length, preferring a cut at punctuation.
  - On the fixture this rule joins exactly the 3 sentence pairs that really run over two cues, and nothing else.
- **Context:** TranslateGemma sees the 3 previous lines and their translations.
- **Colloquial → written Persian, idioms → meaning** (`src/lib/idioms.ts`), for NLLB and TranslateGemma:
  - «دمت گرم» → «ممنون، عالی بود»; «دستت درد نکنه» → «خیلی ممنون»; «قربونت برم» → «عزیزم».
  - Spoken verb forms become written ones: «میخوام» → «می‌خواهم».
  - NLLB had translated «دمت گرم» as "you're very warm". TranslateGemma also took it literally: "Warm greetings, brother" in a CPU test.
- **Names in this film:** typed by the user, applied before every translator.

**AI translation (opt-in, the user's own key; only text is sent)** (`src/lib/ai/`)
- **Batches** (v1.4.1, see section 6): as few large requests as possible (Gemini up to 250 lines / ~20k estimated tokens, Claude 150 / 10k), each with the 8 previous lines and their translations, the story summary, the glossary and the user's note about the film.
- **System prompt:**
  - A subtitler persona; natural spoken English; ta'arof and idioms with examples; forms of address; register kept; no censoring or notes.
  - Names come from the glossary; a sentence spread over cues is split back by id.
  - Lines are at most 42 characters, at most 2 lines.
  - The model returns the corrected Persian in `fixed` when a word was obviously mis-heard.
- **Answer:** JSON `{lines:[{id,text,fixed}], summary, names}`, using Gemini `responseSchema` or Claude `output_config.format` json_schema. It is validated against the asked ids: an extra or repeated id rejects the whole answer; it is retried once with the problem stated, then split into halves down to single lines. When ids are only missing (v1.4.1), the lines that are surely right are kept and only the rest, plus the line just before each gap (it may have swallowed the missing one), is asked again. A line that never comes back is left empty and counted.
- **Errors and rate limits:** see section 6 (v1.4.1 replaced the v1.4 behaviour, which treated HTTP 503 as "slow down" and waited for many minutes).
- **Gemini:**
  - REST from the browser with the `x-goog-api-key` header; a live CORS preflight from the Pages origin was allowed.
  - Default model `gemini-flash-latest`; `-lite-latest` and `-pro-latest` are offered and any id can be typed. Safety filters are set to `BLOCK_NONE` so swearing does not block a batch.
  - Free-tier limits are not published as fixed numbers. Third-party reports for autumn 2026 say about 5 requests/min and 20/day on Flash, and 15/min and 500/day on Flash-Lite. With v1.4's 40-line batches a full film needed ~25–50 requests; v1.4.1 packs ~1000 lines into 4–6 (section 6). The real test's AI Studio page showed, for Flash on the free tier: **RPM 5, TPM 250K, RPD 20**.
  - **On the free tier Google may use what is sent to improve its products, and people may read it.** The consent box says so.
- **Claude:**
  - The official SDK in the browser (`dangerouslyAllowBrowser`, the user's own key), loaded only when used.
  - Default `claude-opus-5-6`; `claude-sonnet-5-6`, `claude-haiku-5-5` (cheapest) and `claude-opus-5-5` (for organizations with zero data retention, which Opus 5.6 does not serve) are offered.
  - Structured JSON output, effort `medium`, and the server-side refusal fallback on Opus/Sonnet. No free tier.

## 5. Measurements

### What could really be run here, and what could not

| Path | Run for real? | How |
|---|---|---|
| NLLB-200 600M int8 (the WASM translator) | **yes** | Node + onnxruntime CPU, the app's own code (`src/lib/translators.ts`, `cueTranslate.ts`), models from the repo's GitHub Releases mirror (the Hugging Face CDN is blocked in this cloud) |
| TranslateGemma 4B **q4f16** | **yes, on CPU only** | same; CPU maths does not overflow like the GPU, so this measures translation quality, not the WebGPU bug |
| TranslateGemma 4B **q4** (what the browser now tries first) | **yes, on a GitHub runner (CPU)** | its files are not in the mirror yet and the HF CDN is blocked here, so the *Translation lab* workflow ran it ([run 48294405785](https://github.com/Shgabnaz1377/nationsub/actions/runs/48294405785)); `docs/translation-lab/gemma-q4-v14.json` was rebuilt from that job's log (the artifact host is blocked here) |
| Anything on **WebGPU** | **no** | the cloud has only a software GPU without fp16; Shabnaz's laptop must confirm that q4 starts and returns text |
| **AI translation** (Gemini / Claude) | **no real calls** | no keys in the cloud (on purpose). Unit tests and a Playwright test use a fake provider: batching, context, summary, glossary, id validation, retry/split, rate limits, "only text is sent". They prove the plumbing, **not the translation quality** |

### Scores on the fixture (42 colloquial lines, `tests/fixtures/fa-colloquial.json`)

The fixture was written for this work: family talk, ta'arof, slang, idioms, mild swearing, 3 sentences that run over two cues, and a natural reference subtitle for each line. It is **not** from a real film, and the idiom table (`src/lib/idioms.ts`) was written with it in view. Numbers for the `-v14` rows with idiom rewriting are therefore **flattering**, and a real film will contain idioms that are not in the table.

| configuration | what | chrF (pooled) | mean line chrF | time (CPU) |
|---|---|---|---|---|
| `nllb-v133` | NLLB-200 600M int8 (q8), v1.3.3 pipeline: line by line, sentence split, food glossary | **52** | 39.6 | 118 s |
| `nllb-v14` | NLLB-200 600M int8 (q8), v1.4: colloquial->written Persian + idioms as meaning, names, whole sentences | **55.5** | 44.3 | 122 s |
| `gemma-q4f16-v133` | TranslateGemma 4B q4f16 (CPU), v1.3.3 way: line by line, no context | **52.2** | 39.4 | 256 s |
| `gemma-q4f16-ctx-raw` | TranslateGemma 4B q4f16 (CPU), v1.4 context (3 previous lines) + names, colloquial Persian as it is | **50.5** | 37.3 | 587 s |
| `gemma-q4f16-v14` | TranslateGemma 4B q4f16 (CPU), v1.4: context + names + idioms rewritten as their meaning | **52.3** | 40.2 | 510 s |
| `gemma-q4-v14` | TranslateGemma 4B **q4** (fp32 maths, the build the browser now tries first), CPU on a GitHub runner, v1.4, with the output tidy-up | **52.7** | 40.6 | 562 s |

chrF scores character overlap with the reference (0–100). It rewards literal wording and punishes a correct paraphrase. **Lines with the wrong meaning** were counted by hand: a line counts when a viewer would understand something different from the Persian. This is my reading, not blind, one reviewer:

| configuration | lines with the wrong meaning (of 42) |
|---|---|
| `nllb-v133` (what v1.3.3 did) | **23** |
| `nllb-v14` | **11** |
| `gemma-q4f16-v133` (TranslateGemma, line by line) | **9** |
| `gemma-q4f16-v14` (TranslateGemma with context + idioms) | **4** |
| `gemma-q4-v14` (same, q4 build) | **4** (the same lines: 7, 10, 20, 26) |

Reading both together:
- **v1.4 on-device is clearly better than v1.3.3.** NLLB went from 23 to 11 wrong lines (chrF 52.0 → 55.5). TranslateGemma with context and idioms went from 9 to 4.
- **TranslateGemma is the better translator** even though its chrF is lower: it paraphrases ("Thank you, brother. You're really good.") where NLLB stays word-for-word.
- **Context alone, without the idiom rewrite, did not raise chrF** (`ctx-raw`: 50.5). It did fix the sentences that run over two cues (21–24, 33–34), but TranslateGemma still read idioms literally. Context and the idiom rewrite together work.
- **On 42 lines a difference of 1–2 chrF points is noise.**
- **Speed (CPU, 4 cores):** NLLB ~3 s/line, TranslateGemma ~6 s/line without context and ~12 s/line with 3 lines of context (longer prompt). Other work ran on the same machine during some runs, so treat the times as rough. On a GPU both are much faster. A real film is ~2000 lines.
- The TranslateGemma output tidy-up (markdown `*tahdig*`, a stray quote) was added after these runs. The tables show the raw output.

### Side by side (the same lines, real model outputs)

| # | Persian (as Whisper would give it) | reference | `nllb-v133` | `nllb-v14` | `gemma-q4f16-v133` | `gemma-q4f16-v14` |
|---|---|---|---|---|---|---|
| 3 | قابل شما رو نداره ناقابله | It's nothing, really. Just a little something. | He can't help you. He's incomparable. | It's not important. It's a small gift. | I wish I could meet you, truly. | It’s not a big deal; it’s just a small gift. |
| 4 | دستت درد نکنه عزیزم بشین بشین | Thank you, sweetheart. Sit, sit. | Dastet dard nakoneh, my dear, please sit down. | Thank you so much, honey. Sit down. | My dear, please sit down. | Thank you so much, dear. Please, sit down. |
| 9 | به به دستپختت حرف نداره خاله | Mmm! Your cooking is amazing, Auntie. | It's okay with your handcuffs, Aunt. | To, great, your cooking is great, Auntie. | Your skills are remarkable, Auntie. | Wonderful, your cooking is excellent, Auntie. |
| 10 | نوش جان بازم بکش تعارف نکن | Enjoy! Have some more, don't be shy. | Noosh-e-jan, don't introduce yourself again. | Come on, enjoy yourself. | Let the wishes flow freely, without formalities. | Please, enjoy! Have a comfortable time and cook freely. |
| 11 | داداش دمت گرم خیلی آقایی | Thanks, bro. You're the best. | You're very warm, brother. | Thank you, brother. That was great. You're so good. | Bro, you're awesome. | Thank you, brother. You’re really good. |
| 12 | بابا بیخیال کاری نکردم که | Come on, forget it. It was nothing. | Dad, I never stopped doing that. | Dad, forget it. I did nothing. | Dad, don't worry, I haven't done anything." | Dad, please forget about it. I didn't do anything. |
| 15 | چته چرا امروز پکری | What's up with you? Why so down today? | Why are you pissing today? | What's wrong? Why are you upset today? | Why is Chete so grumpy today? | What’s wrong? Why are you upset today? |
| 20 | خفه شو بابا خودت بدتری | Oh, shut up. You're worse. | Shut up, Dad. You're worse than that. | Shut up, Dad. You're worse than that. | You're such a drama queen, you know? | Just calm down, man, you're making it worse. |
| 21 | اگه فردا صبح زود بیای | If you come early tomorrow morning, | If you come early tomorrow morning, | If you come early tomorrow morning, | If you could come over early tomorrow morning. | If you come over early tomorrow morning, |
| 22 | میتونیم با هم بریم بازار | we can go to the bazaar together. | We can go to the market together. | we can go to the market together. | We could go to the market together. | we could go to the market together. |
| 27 | چه خاکی تو سرم بریزم حالا | What the hell do I do now? | What a mess I'm getting myself into right now. | What am I supposed to do now? | What am I supposed to do now? | Now what should I do? |
| 30 | بچه پررو با من درست حرف بزن | You cheeky brat! Watch how you talk to me. | Baby, talk to me straight. | Baby, talk to me straight. | Talk to me nicely, you little show-off. | Talk to me respectfully. |
| 33 | خدا بیامرزه بابامو همیشه میگفت | God rest my father's soul, he always said | God forbid, my dad always said. | God forgive my father. He always said you | May God rest his soul; my father always used to say it. | May God rest his soul; my father always used to say |
| 34 | آدم باید رو حرفش بمونه | a man has to keep his word. | You have to keep it together. | should keep your mouth shut. | He needs to stick to his word. | that people should stick to their word. |
| 38 | قربونت برم منم دلم برات یه ذره شده بود | Oh, sweetheart, I missed you so much too. | I was a little bit worried about you. | Honey, I missed you too. | I missed you a little. | I missed you too, my dear. |
| 39 | خسته نباشی بیا یه چایی بخور | You must be tired. Come have some tea. | Don't get tired. Come and have some tea. | You're tired. Thank you for your trouble. Come have a cup of tea. | Let's relax and have some tea. | You look tired. Thank you for your hard work. Would you like a cup of tea? |
| 40 | چشم هر چی شما بگید | Sure, whatever you say. | The eye, whatever you say. | I'm sure you'll say whatever you want. | Whatever you say. | Okay, anything you say. |


### What the AI path would add (not measured)

Every remaining error above is one that a subtitler reading the scene would not make: «بچه پررو» = "cheeky brat", «خفه شو بابا» = "oh, shut up" (here «بابا» is "man", not "Dad"), «چشم» = "sure", «بی معرفت» = "you never call". The AI prompt names exactly these cases, sees 8 previous lines and a story summary, and can also repair Whisper's mis-hearings, which no on-device translator can. **None of that has been measured** (no keys here). The first real test is Shabnaz's clip.

To re-run: `NATIONSUB_MODELS=<folder in Hub layout> LAB=nllb-v133,nllb-v14,gemma-q4f16-v14 npm run lab:translate`, then `node scripts/lab/report.mjs`.


## 6. v1.4.1: the AI path in real use, and the fix

**What happened** (Shabnaz's laptop, 2026-12-09; a 70-minute Persian film; Gemini with a new free AI Studio key; model `gemini-flash-latest`):
- `POST …/models/gemini-flash-latest:generateContent` returned **HTTP 503** (Google overloaded), not 429.
- v1.4 mapped every 5xx to the same class as a 429 ("slow down") and backed off 2 s, 4 s, … up to 120 s, 8 times per request, for every batch. The screen showed "The AI asked to slow down: waiting 64 s… 120 s…" and "Translating the lines: 0 of 5" for 10+ minutes. Nothing was translated.
- Her AI Studio rate-limit page (free tier, Flash text model): **RPM 5, TPM 250K, RPD 20**; 6 already used that day.
- Batches of 40 lines while Whisper streams (and the leftover lines as a separate small batch) would need ~25–30 requests for a 70-minute film: more than a whole day's free quota even with no errors.

**What v1.4.1 does** (`src/lib/ai/subtitler.ts`, `gemini.ts`, `job.ts`):

| Google answers | Meaning | v1.4.1 reaction | Shown (en/it/fa) |
|---|---|---|---|
| 500 / 502 / 503 / 504, network error, no answer in 5 min | Google busy | retry after **5 s, 15 s, 30 s**; then the **next model** | "gemini-flash-latest is overloaded (HTTP 503). Trying again in 15 s (2 of 3)…", "… switching to gemini-flash-lite-latest", "AI model in use: …" |
| every model in the list busy | – | **stop** (after ≤ 50 s of waits per model), keep everything | "Google's servers stayed overloaded on every model tried …" |
| 429 with a per-minute quota / `retryDelay` | per-minute limit | wait Google's delay (5–65 s), **at most 3 times**, then stop | "Per-minute limit … waiting 34 s" |
| 429 with a `…PerDay…` quota id (or "per day" in the message) | **daily limit** | **stop at once** (one call, no retry) | "Today's free limit for gemini-flash-latest is used up. Continue tomorrow, or choose another model (e.g. gemini-flash-lite-latest, which has its own daily limit) or another key, then press *Translate again with AI*" |
| 400 `API_KEY_INVALID`, 401, 403 | key refused | stop | "The API key was refused …" |
| 404, or 400 "model … not found" | no such model | stop if it is the model the user chose; **skip** if it is a fallback | "The model … does not exist or this key cannot use it" |

Every message ends with Google's own text ("Details: …"), so the real reason is visible.

**Model fallback order** (Gemini only; Claude has its own server-side fallback): the chosen model, then `gemini-flash-lite-latest` (a different, less loaded pool, with a much larger free daily limit), then the newest numbered Flash-Lite and Flash models **that the key's own model list contains**. The list is fetched at the start of a run with the key only (`GET /v1beta/models`, no subtitle text; *Check key* fills it too). Without the list, the fixed fallbacks are `gemini-flash-lite-latest`, `gemini-flash-latest`, `gemini-2.5-flash`, `gemini-2.5-flash-lite`; ids the key does not have are skipped (404). Current model ids could not be checked on Google's own pages: ai.google.dev is blocked from the cloud session, and web search results conflicted (e.g. `gemini-3-flash-preview` vs `gemini-3.8-flash`). That is why the app relies on the `-latest` aliases and on the key's own list instead of hard-coded version numbers. The model box now accepts any id (suggestions from the list and from *Check key*).

**Request budget:**
- Lines are packed by **estimated tokens** (Latin ≈ 4 characters a token, Persian ≈ 2.5, counted on the safe side; a line costs its text in, about as much out, plus JSON). Gemini: ≤ 250 lines and ≤ 20k tokens of lines per request. That leaves wide room under 250K TPM and the model's output limit. Claude: ≤ 150 lines / 10k, so the answer fits `max_tokens` 16000 without streaming.
- Batches are **balanced**, e.g. 1000 lines → 4 requests of ~250, not 3 × 300 + 1 × 100.
- While Whisper listens, a batch goes out **only when it is full**. At the end, everything left is packed into as few requests as possible.
- Requests are at least **13 s apart** (5 per minute).
- **Unit test:** 1000 cues of real colloquial Persian from the fixture → ≤ 6 requests, none smaller than 150 lines, each < 60k characters. The same 1000 cues streamed through the job, 4 per window → ≤ 6 requests.
- **Not measured on the real Gemini:** how long one 250-line request takes (the UI warns "a big batch can take 1–3 minutes"), and whether Flash drops ids more often in big batches. If it drops ids, only the missing lines (and the line before each gap) are asked again.
- The UI shows "About N requests to Gemini" in the settings (≈ 14 lines per minute of film), in the confirm dialog, and exactly in the new panel.

**Translate again with AI:** on finished or stopped results. The user picks the provider, the model or a new key and translates the existing transcript **without running Whisper**: only the lines without a translation (the default), or all lines. In "all lines" mode the old translation stays until its new one arrives, so a stop half-way loses nothing. The story summary and the names found are saved with the film (`aiState` in the resume record) and carried into the next run. The already translated lines are sent as context, never translated again.

**Tests** (`tests/ai.test.ts`, fake providers, no keys):
- 503 → 5/15/30 s → next model, and the status says which one.
- All models busy → stop after bounded waits, with the first batch kept.
- A fallback 404 is skipped; a 404 on the chosen model stops.
- A timeout counts as busy.
- Per-minute 429 waits, then stops.
- Pacing: calls at 0, 13, 26 s.
- Daily 429 → one call, stop, saved. "Translate again" then sends only the missing ids, with the saved summary and the earlier lines as context.
- "All lines" stopped half-way keeps the old text.
- 1000-cue packing, and the streaming job with 1000 cues.
- Strict ids: an extra id rejects the whole answer.
- The model chain filters out image, TTS and live models.

**Playwright** (`e2e/ai.spec.ts`, mock build):
- 503 on Flash → the lines come from Flash-Lite with no error shown.
- Daily limit → a plain notice, then *Translate again with AI* with another model finishes every line while Whisper's window count stays the same.

**Still not tested here:** real Gemini/Claude calls (no keys in the cloud, on purpose).

## 7. v1.8: the licence question (NLLB is non-commercial)

Every on-device translation uses NLLB-200 600M, which is **CC BY-NC 4.0** (non-commercial only). Permissively licensed
alternatives that transformers.js can load today, measured on the same 42-line colloquial fixture with the same v1.4
preparation (colloquial → written Persian, idioms as meaning, names, whole sentences, one piece per call), CPU, q8,
GitHub runner ([Translation lab run 48812370773](https://github.com/Shgabnaz1377/nationsub/actions/runs/48812370773)):

| model | licence | size (q8) | chrF (pooled) | mean line chrF | time for 42 lines | example (#11 «داداش دمت گرم خیلی آقایی», ref. "Thanks, bro. You're the best.") |
|---|---|---|---|---|---|---|
| NLLB-200 distilled 600M (`Xenova/nllb-200-distilled-600M`), **current default** | CC BY-NC 4.0 | ~0.9 GB | **55.6** | 44.4 | 40 s | Thank you, brother. That was great. You're so good. |
| M2M100 418M (`Xenova/m2m100_418M`, Meta) | MIT | ~0.5 GB | 42.3 | 30.9 | 27 s | Brother thanks, Great you are very good. |
| OPUS-MT mul→en (`Xenova/opus-mt-mul-en`, Helsinki-NLP) | Apache-2.0 | ~0.08 GB | 40.2 | 20.8 | 7 s | The brother of Meon, You were exalted with glory. … |
| TranslateGemma 4B q4 (opt-in "Best", WebGPU) — from section 5 | Gemma Terms of Use (commercial use allowed, with a prohibited-use policy) | ~3.0 GB | 52.7 | 40.6 | 562 s | Thank you, brother. You're really good. |

(NLLB's 55.6 here vs 55.5 in section 5: the v1.8 additions to `idioms.ts` and `glossary.ts` are general Persian, not
fixture lines, and change the fixture score by 0.1, which is noise.)

Reading it:
- **No permissive model that runs in the browser today comes close to NLLB** on colloquial Persian. M2M100 loses 13
  chrF points and garbles idioms; OPUS-MT mul→en was trained largely on religious text and answers like a Bible.
- **TranslateGemma** is the only alternative of similar quality (fewer wrong-meaning lines than NLLB in section 5, a
  slightly lower chrF), and its terms allow commercial use, but it needs WebGPU and a 3 GB download, so it cannot be
  the default for every computer.
- **The AI path** (Gemini/Claude, opt-in) has no model licence issue on the user's side; it is the user's own account.
- Not measured: `Helsinki-NLP/opus-mt-tc-bible-big-iir-en` (Apache-2.0, needs an ONNX conversion; also partly
  Bible-trained), `Helsinki-NLP/opus-mt-tc-big-fa-itc` (CC BY 4.0, fa→Italian; needs conversion), MADLAD-400 3B
  (Apache-2.0, too big for a browser translator next to Whisper).

**Decision for the owner (not changed):** keep NLLB as the default (better, but NationSub must stay non-commercial),
or move the default to a permissive model and accept clearly worse on-device English. Nothing was switched.
