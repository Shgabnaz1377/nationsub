# Persian speech models: the shipped ones vs a Persian fine-tune (brief phase 2.2)

Measured 2026-12-11 with the manual workflow *Persian speech model lab* ([run 48805010007](https://github.com/Shgabnaz1377/nationsub/actions/runs/48805010007)):
`scripts/eval/convert-whisper.py` converted the candidate to ONNX (optimum export, dynamic int8), and
`scripts/eval/asr-compare.ts` ran every model with transformers.js on the runner's CPU with the **same settings** as the
app's worker (Persian forced, timestamps, `no_repeat_ngram_size` 4, greedy, 30 s chunks), all in **q8** so the
comparison is fair (the app's WebGPU build of large-v3-turbo is fp16 encoder + q4 decoder). No VAD, no cue building:
this compares models, not the app. Clips: two sets of 25 real read FLEURS sentences (different sentences), the
synthetic colloquial clip, and the same with music and noise (`docs/eval/baseline.md` §5).

| model | licence | FLEURS 1 WER / CER | FLEURS 2 WER / CER | synthetic WER / CER | synthetic + music WER / CER | **all: WER / CER** | × real time (4 CPU cores) |
|---|---|---|---|---|---|---|---|
| `onnx-community/whisper-small` (the app's "Better" without WebGPU) | MIT / Apache-2.0 | 79.2% / 46.4% | 74.7% / 36.0% | 93.2% / 41.2% | 102.1% / 57.1% | **83.1% / 43.6%** | 3.72 |
| `onnx-community/whisper-large-v3-turbo` (the app's "Better" with WebGPU) | MIT | 29.2% / 11.3% | 34.7% / 13.9% | 81.8% / 44.8% | 71.6% / 40.1% | **44.9% / 20.5%** | 1.88 |
| `vhdm/whisper-large-fa-v1` (turbo fine-tuned on Persian), converted here | MIT (checked on the Hub) | 27.3% / 19.1% | 32.5% / 22.8% | 48.7% / 16.4% | 45.3% / 17.3% | **34.8% / 19.8%** | 2.12 |

## Verdict: not shipped

- **Its timestamps are broken.** It returns whole-second times and very long segments (one of 75 s: `11.00-86.00`),
  and in long-form decoding it **drops whole sentences**: on FLEURS 1 the 75 s segment holds one sentence and the next
  four are missing. That is why its CER on FLEURS is *worse* than turbo's (19.1% vs 11.3%) although its WER is a bit
  lower, and why its speech-onset timing was the worst of the three (15% within 0.5 s, against 31–36%). The brief's
  condition "without worse timing or new hallucinations" fails, and the app's cue timing depends on Whisper's
  segments.
- **Where it is better, it is clearly better:** on the colloquial lines it cut WER from 82% to 49% (synthetic) and from
  72% to 45% (with music), and its Persian is written properly (ZWNJ, written forms). A fine-tune that keeps timestamp
  training, or using it only for the text inside segments timed by turbo, could be worth a later experiment.
- **Not measured: real film clips.** The rule of the brief is that a model ships only if it wins on the WER of the real
  film clips. Those need Shabnaz's clips (`docs/eval/baseline.md` §3).
- **`BuzzASR/persian`** (MIT, a large-v3 fine-tune, 1.55 B parameters, about twice turbo's decoder size and much
  slower): not converted in this run. Same procedure: run the workflow with `candidate` = `BuzzASR/persian`.

## The more important finding: computers without WebGPU get whisper-small

On real Persian speech (FLEURS) whisper-small makes **2.5× more word errors** than large-v3-turbo (77% vs 32% WER).
Today a computer without WebGPU (or without fp16 shaders) gets whisper-small for "Better". On the runner's CPU, the q8
turbo ran at 1.9× real time in Node with 4 cores; in a browser the WASM path is slower (GitHub Pages cannot enable
the multi-threaded WASM build, which needs cross-origin isolation headers). Offering turbo q8 (encoder 645 MB + decoder
440 MB ≈ 1.1 GB, against 249 MB for small) as "Better" on WASM would change the default speech model on those
computers: **that needs Shabnaz's OK** and a speed measurement in a real browser.
