# Transcript accuracy per language: measured

How many words and letters the transcript gets wrong, per language, with the language set by hand.
Measured with the Accuracy lab (`.github/workflows/wer-lab.yml`, `scripts/lab/wer-lab.ts`, run 51427494996, 23 December 2026)
on Google FLEURS read speech (CC BY 4.0): the first 10 test clips per language (first 30 s each), scored against FLEURS' own transcripts.

- **Fast** = whisper-base, **Better** = whisper-small, both q8 on CPU. These are the models a browser **without WebGPU** gets. With WebGPU, Better uses whisper-large-v3-turbo: see [Better with WebGPU](#better-with-webgpu-whisper-large-v3-turbo) below.
- **WER** = word error rate, **CER** = character error rate, on normalised text (lower case, no punctuation, Arabic ي/ك as Persian ی/ک). Lower is better. Above 100% means the model added many words, usually by repeating itself.
- For Chinese and Japanese read the CER: they have no spaces, so the "words" are whole sentences and the WER says little.
- Read speech is easier than films: a film with music, noise and casual speech will do worse.
- 10 clips per language is small. Read the numbers as "good", "usable", "weak" or "not usable", not as exact rates.

| language | clips | Fast WER | Fast CER | Better WER | Better CER |
|---|---|---|---|---|---|
| Italian (it) | 10 | 18% | 6% | 6% | 2% |
| Spanish (es) | 10 | 10% | 2% | 5% | 2% |
| English (en) | 10 | 10% | 5% | 8% | 3% |
| Russian (ru) | 10 | 21% | 7% | 9% | 3% |
| Ukrainian (uk) | 10 | 47% | 13% | 18% | 3% |
| German (de) | 10 | 23% | 7% | 9% | 4% |
| Indonesian (id) | 10 | 40% | 15% | 15% | 4% |
| Portuguese (pt) | 10 | 19% | 8% | 8% | 4% |
| Korean (ko) | 10 | 38% | 13% | 29% | 5% |
| Polish (pl) | 10 | 53% | 14% | 18% | 5% |
| Dutch (nl) | 10 | 50% | 17% | 22% | 6% |
| Turkish (tr) | 10 | 41% | 11% | 25% | 6% |
| Arabic (ar) | 10 | 46% | 32% | 31% | 9% |
| French (fr) | 10 | 37% | 18% | 18% | 9% |
| Swedish (sv) | 10 | 59% | 23% | 27% | 10% |
| Greek (el) | 10 | 65% | 23% | 37% | 12% |
| Romanian (ro) | 10 | 233% | 85% | 36% | 12% |
| Azerbaijani (az) | 10 | 77% | 25% | 45% | 13% |
| Hebrew (he) | 10 | 69% | 24% | 45% | 13% |
| Urdu (ur) | 10 | 52% | 24% | 34% | 13% |
| Vietnamese (vi) | 10 | 43% | 27% | 25% | 13% |
| Japanese (ja) | 10 | 104% | 25% | 104% | 15% |
| Persian (Farsi) (fa) | 10 | 171% | 81% | 50% | 19% |
| Chinese (Simplified) (zh) | 10 | 100% | 39% | 96% | 20% |
| Armenian (hy) | 10 | 150% | 163% | 85% | 26% |
| Hindi (hi) | 10 | 139% | 129% | 65% | 49% |
| Pashto (ps) | 10 | 131% | 159% | 96% | 63% |
| Tajik (tg) | 10 | 113% | 105% | 128% | 79% |
| Bengali (bn) | 10 | 487% | 258% | 113% | 113% |

(Rows sorted by Better CER.)

## Better with WebGPU (whisper-large-v3-turbo)

Run 51461675241 (24 December 2026), same clips and scoring, with the model and settings the app uses for *Better* on a computer with WebGPU: whisper-large-v3-turbo, full-precision encoder (the app uses fp16 on the GPU) and q4 decoder, and the app's own decoding (no 4-word phrase repeated, 30 s windows). The whisper-small columns are copied from the table above for comparison; they were decoded with the library's defaults, without the repeat guard.

| language | clips | Better without WebGPU WER | CER | Better with WebGPU WER | CER |
|---|---|---|---|---|---|
| Russian (ru) | 10 | 9% | 3% | 3% | 0% |
| Spanish (es) | 10 | 5% | 2% | 2% | 1% |
| Italian (it) | 10 | 6% | 2% | 4% | 1% |
| Polish (pl) | 10 | 18% | 5% | 5% | 2% |
| Portuguese (pt) | 10 | 8% | 4% | 6% | 2% |
| Ukrainian (uk) | 10 | 18% | 3% | 9% | 2% |
| Dutch (nl) | 10 | 22% | 6% | 10% | 2% |
| Turkish (tr) | 10 | 25% | 6% | 11% | 2% |
| English (en) | 10 | 8% | 3% | 5% | 3% |
| German (de) | 10 | 9% | 4% | 6% | 3% |
| Indonesian (id) | 10 | 15% | 4% | 11% | 3% |
| French (fr) | 10 | 18% | 9% | 8% | 4% |
| Romanian (ro) | 10 | 36% | 12% | 14% | 4% |
| Korean (ko) | 10 | 29% | 5% | 20% | 4% |
| Vietnamese (vi) | 10 | 25% | 13% | 9% | 5% |
| Greek (el) | 10 | 37% | 12% | 14% | 5% |
| Persian (Farsi) (fa) | 10 | 50% | 19% | 19% | 7% |
| Arabic (ar) | 10 | 31% | 9% | 23% | 7% |
| Japanese (ja) | 10 | 104% | 15% | 88% | 7% |
| Swedish (sv) | 10 | 27% | 10% | 14% | 8% |
| Azerbaijani (az) | 10 | 45% | 13% | 22% | 8% |
| Hebrew (he) | 10 | 45% | 13% | 31% | 8% |
| Urdu (ur) | 10 | 34% | 13% | 24% | 9% |
| Chinese (Simplified) (zh) | 10 | 96% | 20% | 94% | 9% |
| Hindi (hi) | 10 | 65% | 49% | 36% | 14% |
| Armenian (hy) | 10 | 85% | 26% | 62% | 17% |
| Pashto (ps) | 10 | 96% | 63% | 90% | 58% |
| Bengali (bn) | 10 | 113% | 113% | 95% | 67% |
| Tajik (tg) | 10 | 128% | 79% | 103% | 101% |

(Rows sorted by the WebGPU CER.)

- **Persian** gets about 1 letter in 14 wrong with WebGPU (CER 7%, WER 19%), against 1 in 5 without (19%, 50%).
- Large gains also for Hindi (49% → 14%), Chinese (20% → 9%), Japanese (15% → 7%), Greek, Romanian, Vietnamese and French.
- **Bengali, Pashto and Tajik stay not usable** even with WebGPU (CER 67%, 58% and 101%), so the warning on the page applies on every computer.
- A first run with an 8-bit decoder and no repeat guard (run 51439416283) looped on most non-Latin languages (Persian WER 706%). That is not what the app ships, and its numbers are not used.
- What the app does with this: when *Better* runs without WebGPU and the WebGPU model was measured to make at most half the errors for the language (and is itself usable), the page says so with the two numbers (`src/lib/accuracy.ts`).

## What the app does with this

- **Fast is the default only where it makes at most about 1 word in 4 wrong**: English (10%), Spanish (10%), Italian (18%), Portuguese (19%), Russian (21%) and German (23%). French (37% on Fast, 18% on Better) and Dutch (50% and 22%) used to start on Fast; they now start on Better. Every other language, and auto-detect, starts on Better.
- **Persian**: Fast is not usable (WER 171%, it loops), Better without WebGPU gets about 1 word in 2 wrong (WER 50%, CER 19%). Persian already starts on Better. With WebGPU it uses whisper-large-v3-turbo: CER 7%, WER 19% (below).
- **Not usable even on Better: Bengali, Pashto and Tajik** (CER 63–113% without WebGPU, 58–101% with it). When one of these is set, the page now says recognition is still very weak there.
- Weak on Better: Hindi (CER 49%) and Armenian (26%).
