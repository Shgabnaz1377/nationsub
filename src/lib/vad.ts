/**
 * Voice activity detection with Silero VAD v5 (MIT, ~2.2 MB ONNX), run by the ONNX runtime that transformers.js
 * already ships, in the speech worker. It finds where people speak, so that
 *  - a window with no speech is skipped (no Whisper run, no hallucinated "Thank you for watching"), and
 *  - cue edges can be moved onto real speech (timing.ts).
 * If the model cannot load, the worker falls back to the old loudness (RMS) check and cue times stay Whisper's.
 */
import { speechRegions, type SpeechRegion, type VadOptions } from './timing'

export const VAD_MODEL = { id: 'onnx-community/silero-vad', file: 'onnx/model.onnx', approxMB: 2.2 }
/** Silero v5 at 16 kHz: 512 new samples per call (32 ms), plus the last 64 samples of the previous call as context. */
export const VAD_FRAME = 512
export const VAD_CONTEXT = 64
export const VAD_FRAME_S = VAD_FRAME / 16000

/** The parts of transformers.js this needs (kept small so tests can fake it). */
export interface VadModel {
  (feeds: Record<string, unknown>): Promise<{ output: { data: ArrayLike<number> }; stateN: unknown }>
}
export type MakeTensor = (type: 'float32' | 'int64', data: Float32Array | BigInt64Array, dims: number[]) => unknown

/** Speech probability for every 32 ms frame of `audio` (16 kHz mono). The recurrent state starts fresh per call. */
export async function vadProbabilities(model: VadModel, tensor: MakeTensor, audio: Float32Array): Promise<Float32Array> {
  const frames = Math.ceil(audio.length / VAD_FRAME)
  const out = new Float32Array(frames)
  const sr = tensor('int64', BigInt64Array.from([16000n]), [])
  let state = tensor('float32', new Float32Array(2 * 128), [2, 1, 128])
  const x = new Float32Array(VAD_CONTEXT + VAD_FRAME)
  for (let f = 0; f < frames; f++) {
    // context = the last 64 samples of the previous input (zeros at the start)
    x.copyWithin(0, VAD_FRAME, VAD_FRAME + VAD_CONTEXT)
    if (f === 0) x.fill(0, 0, VAD_CONTEXT)
    const piece = audio.subarray(f * VAD_FRAME, (f + 1) * VAD_FRAME)
    x.set(piece, VAD_CONTEXT)
    if (piece.length < VAD_FRAME) x.fill(0, VAD_CONTEXT + piece.length)
    const r = await model({ input: tensor('float32', x.slice(), [1, x.length]), sr, state })
    out[f] = r.output.data[0] ?? 0
    state = r.stateN
  }
  return out
}

/** Speech regions (absolute seconds) of a window that starts at `audioFrom` in the film. */
export async function detectSpeech(model: VadModel, tensor: MakeTensor, audio: Float32Array, audioFrom: number, opts: Partial<VadOptions> = {}): Promise<SpeechRegion[]> {
  return speechRegions(await vadProbabilities(model, tensor, audio), VAD_FRAME_S, audioFrom, opts)
}

/**
 * Is there speech this window has to transcribe? Only speech in (or within `margin` of) the window's own part counts:
 * speech that lies wholly in the overlap belongs to the neighbouring window.
 */
export const hasSpeechIn = (speech: SpeechRegion[], keepFrom: number, keepTo: number, margin = 0.5) =>
  speech.some((r) => r.end > keepFrom - margin && r.start < keepTo + margin)
