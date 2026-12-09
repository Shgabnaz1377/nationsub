# Translation in NationSub: how subtitlers do it, what we built, what we measured

Written 2026-12-09 for v1.4. Problem from a real test of v1.3.3 (a 2:20 colloquial Persian TV clip, Chrome, WebGPU, 16 GB, "Best translation" on):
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
- **Batches:** 40 lines per request, each with the 8 previous lines and their translations, the story summary, the glossary and the user's note about the film.
- **System prompt:**
  - A subtitler persona; natural spoken English; ta'arof and idioms with examples; forms of address; register kept; no censoring or notes.
  - Names come from the glossary; a sentence spread over cues is split back by id.
  - Lines are at most 42 characters, at most 2 lines.
  - The model returns the corrected Persian in `fixed` when a word was obviously mis-heard.
- **Answer:** JSON `{lines:[{id,text,fixed}], summary, names}`, using Gemini `responseSchema` or Claude `output_config.format` json_schema. It is validated against the asked ids (missing, extra or repeated ids are rejected); then retried once with the problem stated, then split into halves down to single lines. A line that never comes back is left empty and counted.
- **Rate limits:**
  - Gemini's `RetryInfo.retryDelay` and Claude's `retry-after` are honoured.
  - A per-day quota, a bad key or an unknown model stops only the AI, with a plain message. Transcription goes on, and the missing lines are translated on the next run.
- **Gemini:**
  - REST from the browser with the `x-goog-api-key` header; a live CORS preflight from the Pages origin was allowed.
  - Default model `gemini-flash-latest`; `-lite-latest` and `-pro-latest` are offered and any id can be typed. Safety filters are set to `BLOCK_NONE` so swearing does not block a batch.
  - Free-tier limits are not published as fixed numbers. Third-party reports for autumn 2026 say about 5 requests/min and 20/day on Flash, and 15/min and 500/day on Flash-Lite. A full film (~2000 lines = ~50 requests) can therefore need Flash-Lite or a second day on the free tier.
  - **On the free tier Google may use what is sent to improve its products, and people may read it.** The consent box says so.
- **Claude:**
  - The official SDK in the browser (`dangerouslyAllowBrowser`, the user's own key), loaded only when used.
  - Default `claude-opus-5-5`; `claude-sonnet-5-5` and `claude-haiku-5-5` (cheapest) are offered.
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
