# Transcript accuracy per language: measured

How many words and letters the transcript gets wrong, per language, with the language set by hand.
Measured with the Accuracy lab (`.github/workflows/wer-lab.yml`, `scripts/lab/wer-lab.ts`, run 51481528015, 24 December 2026, with the app's own decoding settings: no 4-word phrase repeated, 30 s windows)
on Google FLEURS read speech (CC BY 4.0): the first 10 test clips per language (first 30 s each), scored against FLEURS' own transcripts.

- **Fast** = whisper-base, **Better** = whisper-small, both q8 on CPU. These are the models a browser **without WebGPU** gets. With WebGPU, Better uses whisper-large-v3-turbo: see [Better with WebGPU](#better-with-webgpu-whisper-large-v3-turbo) below.
- **WER** = word error rate, **CER** = character error rate, on normalised text (lower case, no punctuation, Arabic ي/ك as Persian ی/ک). Lower is better. Above 100% means the model added many words. (A first run, 51427494996, decoded without the app's repeat guard: Fast looped more, e.g. Persian WER 171% and Romanian 233%; this table replaces it.)
- For Chinese and Japanese read the CER: they have no spaces, so the "words" are whole sentences and the WER says little.
- Read speech is easier than films: a film with music, noise and casual speech will do worse.
- 10 clips per language is small. Read the numbers as "good", "usable", "weak" or "not usable", not as exact rates.

| language | clips | Fast WER | Fast CER | Better WER | Better CER |
|---|---|---|---|---|---|
| Spanish (es) | 10 | 11% | 3% | 5% | 1% |
| Italian (it) | 10 | 18% | 6% | 6% | 2% |
| Russian (ru) | 10 | 22% | 7% | 8% | 2% |
| English (en) | 10 | 8% | 4% | 8% | 3% |
| Portuguese (pt) | 10 | 16% | 7% | 8% | 4% |
| German (de) | 10 | 24% | 8% | 10% | 4% |
| Indonesian (id) | 10 | 39% | 14% | 19% | 5% |
| Ukrainian (uk) | 10 | 45% | 12% | 22% | 5% |
| Korean (ko) | 10 | 34% | 12% | 31% | 5% |
| Polish (pl) | 10 | 50% | 14% | 19% | 6% |
| Turkish (tr) | 10 | 45% | 11% | 24% | 6% |
| French (fr) | 10 | 37% | 18% | 18% | 8% |
| Dutch (nl) | 10 | 47% | 15% | 24% | 8% |
| Arabic (ar) | 10 | 49% | 17% | 36% | 10% |
| Swedish (sv) | 10 | 59% | 24% | 32% | 12% |
| Romanian (ro) | 10 | 68% | 23% | 37% | 12% |
| Azerbaijani (az) | 10 | 79% | 26% | 49% | 13% |
| Vietnamese (vi) | 10 | 44% | 26% | 27% | 14% |
| Urdu (ur) | 10 | 53% | 24% | 37% | 14% |
| Hebrew (he) | 10 | 71% | 25% | 45% | 14% |
| Japanese (ja) | 10 | 112% | 28% | 104% | 15% |
| Greek (el) | 10 | 65% | 24% | 40% | 16% |
| Persian (Farsi) (fa) | 10 | 92% | 44% | 52% | 19% |
| Chinese (Simplified) (zh) | 10 | 100% | 37% | 91% | 20% |
| Tajik (tg) | 10 | 123% | 114% | 93% | 26% |
| Armenian (hy) | 10 | 139% | 112% | 93% | 31% |
| Pashto (ps) | 10 | 100% | 112% | 93% | 61% |
| Hindi (hi) | 10 | 108% | 103% | 97% | 66% |
| Bengali (bn) | 10 | 112% | 101% | 143% | 141% |

(Rows sorted by Better CER.)

## Better with WebGPU (whisper-large-v3-turbo)

Run 51461675241 (24 December 2026), same clips and scoring, with the model and settings the app uses for *Better* on a computer with WebGPU: whisper-large-v3-turbo, full-precision encoder (the app uses fp16 on the GPU) and q4 decoder, and the app's own decoding (no 4-word phrase repeated, 30 s windows). The whisper-small columns are copied from the table above (same decoding settings).

| language | clips | Better without WebGPU WER | CER | Better with WebGPU WER | CER |
|---|---|---|---|---|---|
| Russian (ru) | 10 | 8% | 2% | 3% | 0% |
| Spanish (es) | 10 | 5% | 1% | 2% | 1% |
| Italian (it) | 10 | 6% | 2% | 4% | 1% |
| Polish (pl) | 10 | 19% | 6% | 5% | 2% |
| Portuguese (pt) | 10 | 8% | 4% | 6% | 2% |
| Ukrainian (uk) | 10 | 22% | 5% | 9% | 2% |
| Dutch (nl) | 10 | 24% | 8% | 10% | 2% |
| Turkish (tr) | 10 | 24% | 6% | 11% | 2% |
| English (en) | 10 | 8% | 3% | 5% | 3% |
| German (de) | 10 | 10% | 4% | 6% | 3% |
| Indonesian (id) | 10 | 19% | 5% | 11% | 3% |
| French (fr) | 10 | 18% | 8% | 8% | 4% |
| Romanian (ro) | 10 | 37% | 12% | 14% | 4% |
| Korean (ko) | 10 | 31% | 5% | 20% | 4% |
| Vietnamese (vi) | 10 | 27% | 14% | 9% | 5% |
| Greek (el) | 10 | 40% | 16% | 14% | 5% |
| Persian (Farsi) (fa) | 10 | 52% | 19% | 19% | 7% |
| Arabic (ar) | 10 | 36% | 10% | 23% | 7% |
| Japanese (ja) | 10 | 104% | 15% | 88% | 7% |
| Swedish (sv) | 10 | 32% | 12% | 14% | 8% |
| Azerbaijani (az) | 10 | 49% | 13% | 22% | 8% |
| Hebrew (he) | 10 | 45% | 14% | 31% | 8% |
| Urdu (ur) | 10 | 37% | 14% | 24% | 9% |
| Chinese (Simplified) (zh) | 10 | 91% | 20% | 94% | 9% |
| Hindi (hi) | 10 | 97% | 66% | 36% | 14% |
| Armenian (hy) | 10 | 93% | 31% | 62% | 17% |
| Pashto (ps) | 10 | 93% | 61% | 90% | 58% |
| Bengali (bn) | 10 | 143% | 141% | 95% | 67% |
| Tajik (tg) | 10 | 93% | 26% | 103% | 101% |

(Rows sorted by the WebGPU CER.)

- **Persian** gets about 1 letter in 14 wrong with WebGPU (CER 7%, WER 19%), against 1 in 5 without (19%, 50%).
- Large gains also for Hindi (66% → 14%), Chinese (20% → 9%), Japanese (15% → 7%), Greek, Romanian, Vietnamese and French.
- **Tajik is the exception**: turbo gets it far worse than whisper-small (101% against 26% of the letters wrong). So *Better* keeps whisper-small for Tajik even with WebGPU (`SMALL_BEATS_TURBO` in `src/lib/config.ts`), when Tajik is set by hand, which it has to be (auto-detect hears it as Persian).
- **Bengali and Pashto stay not usable** even with WebGPU (CER 67% and 58%), and Tajik is at best weak (26% of the letters, but 93% of the words wrong), so the warning on the page applies on every computer.
- A first run with an 8-bit decoder and no repeat guard (run 51439416283) looped on most non-Latin languages (Persian WER 706%). That is not what the app ships, and its numbers are not used.
- What the app does with this: when *Better* runs without WebGPU and the WebGPU model was measured to make at most half the errors for the language (and is itself usable), the page says so with the two numbers (`src/lib/accuracy.ts`).

## What the app does with this

- **Fast is the default only where it makes at most about 1 word in 4 wrong**: English (8%), Spanish (11%), Portuguese (16%), Italian (18%), Russian (22%) and German (24%). French (37% on Fast, 18% on Better) and Dutch (47% and 24%) start on Better. Every other language, and auto-detect, starts on Better.
- **Persian**: Fast is not usable (WER 92%), Better without WebGPU gets about 1 word in 2 wrong (WER 52%, CER 19%), Better with WebGPU about 1 in 5 (WER 19%, CER 7%). Persian starts on Better, and without WebGPU the page shows the two numbers.
- **Not usable on Better without WebGPU: Bengali, Hindi and Pashto** (CER 141%, 66%, 61%). Hindi becomes usable with WebGPU (14%), and the page says so; Bengali and Pashto do not, and the page warns that recognition is very weak, as it does for Tajik (CER 26% but WER 93%).
- Weak on Better without WebGPU: Persian (19%), Chinese (20%), Tajik (26%) and Armenian (31%).
