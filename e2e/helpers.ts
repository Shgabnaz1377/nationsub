import { createWriteStream, mkdtempSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A WAV of `seconds` of a 400 Hz tone: 8 kHz, 8-bit, mono (so 2 hours is only 58 MB on disk). */
export async function longWav(seconds: number): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'nationsub-'))
  const path = join(dir, 'Long Film.wav')
  const rate = 8000, n = rate * seconds
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + n, 4); head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate, 28); head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34)
  head.write('data', 36); head.writeUInt32LE(n, 40)
  const second = Buffer.alloc(rate)
  for (let i = 0; i < rate; i++) second[i] = 128 + Math.round(Math.sin((2 * Math.PI * 400 * i) / rate) * 60)
  const out = createWriteStream(path)
  out.write(head)
  for (let s = 0; s < seconds; s++) if (!out.write(second)) await once(out, 'drain')
  out.end()
  await once(out, 'finish')
  return path
}
