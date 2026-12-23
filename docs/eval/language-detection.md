# Language detection: measured

How well auto-detect picks the spoken language, measured on real speech.
Run on GitHub Actions with `.github/workflows/detect-lab.yml` and `scripts/lab/detect-lab.ts`
(run 51380310536, 23 December 2026), the same Whisper models and the same rule the app uses.

- Speech: FLEURS read speech, the first 15 test clips per language, first 30 seconds of each.
- "sure" means the top language has probability 0.6 or more. Below that the app does not trust the guess and asks.
- "of 3" means choosing among English, Italian and Persian only, as v1.8 did. "of all" means choosing among all 29 supported languages, as v1.9 does.
- 15 clips per language is small: one clip is 7 points. Read the numbers as "works", "weak" or "fails", not as exact rates.

| model | spoken | clips | right of 3 | sure of 3 | right of all | sure of all | mean p (all) | wrong picks (all) |
|---|---|---|---|---|---|---|---|---|
| whisper-base q8 | ar | 15 | (not offered) | – | 100% | 100% | 0.99 | – |
| whisper-base q8 | en | 15 | 100% | 100% | 100% | 100% | 0.99 | – |
| whisper-base q8 | es | 15 | (not offered) | – | 100% | 100% | 0.99 | – |
| whisper-base q8 | fa | 15 | 100% | 100% | 93% | 93% | 0.86 | ar×1 |
| whisper-base q8 | hi | 15 | (not offered) | – | 100% | 100% | 0.86 | – |
| whisper-base q8 | it | 15 | 100% | 100% | 100% | 100% | 0.99 | – |
| whisper-base q8 | ja | 15 | (not offered) | – | 100% | 100% | 0.99 | – |
| whisper-base q8 | ko | 15 | (not offered) | – | 100% | 100% | 0.99 | – |
| whisper-base q8 | ps | 15 | (not offered) | – | 60% | 20% | 0.32 | bn×2 ar×2 en×2 |
| whisper-base q8 | ru | 15 | (not offered) | – | 100% | 100% | 0.98 | – |
| whisper-base q8 | tg | 15 | (not offered) | – | 0% | 0% | 0.03 | fa×14 he×1 |
| whisper-base q8 | tr | 15 | (not offered) | – | 100% | 100% | 0.99 | – |
| whisper-base q8 | ur | 15 | (not offered) | – | 20% | 13% | 0.36 | hi×12 |
| whisper-base q8 | zh | 15 | (not offered) | – | 100% | 100% | 0.99 | – |
| whisper-small q8 | ar | 15 | (not offered) | – | 100% | 100% | 0.99 | – |
| whisper-small q8 | en | 15 | 100% | 100% | 100% | 100% | 0.99 | – |
| whisper-small q8 | es | 15 | (not offered) | – | 100% | 100% | 0.98 | – |
| whisper-small q8 | fa | 15 | 100% | 100% | 100% | 100% | 0.98 | – |
| whisper-small q8 | hi | 15 | (not offered) | – | 100% | 93% | 0.87 | – |
| whisper-small q8 | it | 15 | 100% | 100% | 100% | 100% | 0.98 | – |
| whisper-small q8 | ja | 15 | (not offered) | – | 100% | 100% | 0.99 | – |
| whisper-small q8 | ko | 15 | (not offered) | – | 100% | 100% | 0.98 | – |
| whisper-small q8 | ps | 15 | (not offered) | – | 60% | 33% | 0.44 | bn×1 ur×1 ar×2 en×2 |
| whisper-small q8 | ru | 15 | (not offered) | – | 100% | 100% | 0.99 | – |
| whisper-small q8 | tg | 15 | (not offered) | – | 0% | 0% | 0.01 | fa×15 |
| whisper-small q8 | tr | 15 | (not offered) | – | 100% | 100% | 0.98 | – |
| whisper-small q8 | ur | 15 | (not offered) | – | 0% | 0% | 0.17 | hi×15 |
| whisper-small q8 | zh | 15 | (not offered) | – | 100% | 100% | 1.00 | – |

## What this means

- Arabic, Chinese, English, Hindi, Italian, Japanese, Korean, Russian, Spanish and Turkish are detected right on every clip with both models.
- Persian: whisper-small 15 of 15. whisper-base 14 of 15 among all languages (one clip went to Arabic), 15 of 15 when only en/it/fa were offered.
- **Urdu is heard as Hindi** (base 3 of 15 right, small 0 of 15). Spoken Urdu and Hindi are very close; Whisper usually writes it as Hindi. When detection says Hindi, the app offers "maybe Urdu" in one tap, and Urdu speakers should set the language by hand.
- **Tajik is heard as Persian** on every clip. Tajik is Persian written in Cyrillic, so Whisper picks the Persian label. Set Tajik by hand. The app does not offer "maybe Tajik" on Persian, because that would show on every Persian video, the app's main language.
- **Pashto is weak**: 9 of 15 right, and mostly not sure (3 to 5 of 15), so the app usually asks. Set Pashto by hand.
- The languages not in this table (Armenian, Azerbaijani, Bengali, Dutch, French, German, Greek, Hebrew, Indonesian, Polish, Portuguese, Romanian, Swedish, Ukrainian, Vietnamese) were offered as candidates but not measured as spoken languages.

## When the language is set by hand: which alphabet?

Measured with the Script lab (`.github/workflows/script-lab.yml`, `scripts/lab/script-lab.ts`, 23 December 2026): the first 5 FLEURS test clips per language, the language forced as the app does when it is set by hand, and the share of letters in the language's own alphabet.

| model | spoken (set by hand) | own alphabet | the other one |
|---|---|---|---|
| whisper-base (Fast) | Persian | 100% Arabic script | 0% Cyrillic |
| whisper-base (Fast) | Urdu | 100% Arabic script | 0% Devanagari |
| whisper-base (Fast) | Tajik | 0% Cyrillic (written in Latin letters) | 0% Arabic script |
| whisper-base (Fast) | Pashto | 20% Arabic script (mostly Latin letters) | – |
| whisper-base (Fast) | Hindi | 0% Devanagari | 19% Arabic script (Urdu) |
| whisper-small (Better) | Persian | 100% Arabic script | 0% Cyrillic |
| whisper-small (Better) | Urdu | 100% Arabic script | 0% Devanagari |
| whisper-small (Better) | Tajik | 100% Cyrillic | 0% Arabic script |
| whisper-small (Better) | Pashto | 60% Arabic script | – |
| whisper-small (Better) | Hindi | 100% Devanagari | 0% Arabic script |

- Set by hand, **Urdu is written in Urdu script** with both models, and **Tajik in Cyrillic with Better**.
- **Fast is not usable for Tajik, Pashto and Hindi**: it writes them in Latin letters or the wrong script. These languages already start on Better. If Fast is chosen anyway, the app now says Better is recommended, and *Cues to check* flags every line that is mostly not in the language's own alphabet ("not in the language's own alphabet").
- The words are rough even when the alphabet is right: these are small models on read speech. The samples in the run show many wrong words for Pashto, Tajik and Hindi.
