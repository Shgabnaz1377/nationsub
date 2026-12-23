# Transcript accuracy per language: measured

How many words and letters the transcript gets wrong, per language, with the language set by hand.
Measured with the Accuracy lab (`.github/workflows/wer-lab.yml`, `scripts/lab/wer-lab.ts`, run 51427494996, 23 December 2026)
on Google FLEURS read speech (CC BY 4.0): the first 10 test clips per language (first 30 s each), scored against FLEURS' own transcripts.

- **Fast** = whisper-base, **Better** = whisper-small, both q8 on CPU. These are the models a browser **without WebGPU** gets. With WebGPU, Better uses whisper-large-v3-turbo, which is not in this table.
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

## What the app does with this

- **Fast is the default only where it makes at most about 1 word in 4 wrong**: English (10%), Spanish (10%), Italian (18%), Portuguese (19%), Russian (21%) and German (23%). French (37% on Fast, 18% on Better) and Dutch (50% and 22%) used to start on Fast; they now start on Better. Every other language, and auto-detect, starts on Better.
- **Persian**: Fast is not usable (WER 171%, it loops), Better without WebGPU gets about 1 word in 2 wrong (WER 50%, CER 19%). Persian already starts on Better. With WebGPU it uses whisper-large-v3-turbo, which is not in this table.
- **Not usable even on Better without WebGPU: Bengali, Pashto and Tajik** (CER 63–113%). When one of these is set, the page now says recognition is still very weak there.
- Weak on Better: Hindi (CER 49%) and Armenian (26%).
