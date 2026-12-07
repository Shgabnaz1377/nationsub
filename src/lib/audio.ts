import { FALLBACK_MAX_MINUTES, SAMPLE_RATE } from './config'

export class AudioDecodeError extends Error {
  constructor(
    public code: 'decode' | 'tooLong' | 'tooLongSmall' | 'empty' | 'bigUnsupported' | 'noAudio',
    message: string,
  ) {
    super(message)
  }
}

/** FALLBACK ONLY (formats Mediabunny cannot open, small files). Loads the whole file: never use for movies. */
/** Decode any browser-decodable audio/video file to 16 kHz mono Float32. */
export async function decodeToMono16k(file: File): Promise<Float32Array> {
  const data = await file.arrayBuffer()
  const Ctx: typeof AudioContext =
    window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  const ctx = new Ctx()
  let decoded: AudioBuffer
  try {
    decoded = await ctx.decodeAudioData(data)
  } catch {
    throw new AudioDecodeError('decode', 'decode')
  } finally {
    void ctx.close()
  }
  if (decoded.duration <= 0) throw new AudioDecodeError('empty', 'empty')
  if (decoded.duration > FALLBACK_MAX_MINUTES * 60) throw new AudioDecodeError('tooLongSmall', 'tooLongSmall')

  const length = Math.ceil(decoded.duration * SAMPLE_RATE)
  const offline = new OfflineAudioContext(1, length, SAMPLE_RATE)
  const src = offline.createBufferSource()
  src.buffer = decoded // multi-channel is down-mixed to mono by the 1-channel destination
  src.connect(offline.destination)
  src.start()
  const rendered = await offline.startRendering()
  return rendered.getChannelData(0)
}
