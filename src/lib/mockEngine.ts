import type { RunRequest, WorkerEvent } from './protocol'

/** Fake worker used only by the Playwright smoke test (VITE_MOCK_WORKER=1). */
export function mockRun(req: RunRequest, emit: (e: WorkerEvent) => void): () => void {
  const timers: ReturnType<typeof setTimeout>[] = []
  const at = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms))
  const spoken = req.spoken === 'auto' ? 'en' : req.spoken
  at(10, () => emit({ type: 'device', device: 'wasm' }))
  at(20, () => emit({ type: 'stage', stage: 'loading' }))
  at(40, () => emit({ type: 'file', file: 'mock.onnx', loaded: 50, total: 100, done: false }))
  at(80, () => emit({ type: 'file', file: 'mock.onnx', loaded: 100, total: 100, done: true }))
  if (req.spoken === 'auto') at(90, () => emit({ type: 'detected', lang: spoken, confident: true }))
  at(100, () => emit({ type: 'stage', stage: 'listening' }))
  if (req.target !== spoken) at(300, () => emit({ type: 'stage', stage: 'translating' }))
  const original = [
    { text: 'Hello and welcome.', timestamp: [0, 2] as [number, number] },
    { text: 'This is a short test clip.', timestamp: [2, 5] as [number, number] },
  ]
  const translated =
    req.target === spoken
      ? null
      : [
          { text: 'سلام و خوش آمدید.', timestamp: [0, 2] as [number, number] },
          { text: 'این یک کلیپ آزمایشی کوتاه است.', timestamp: [2, 5] as [number, number] },
        ]
  // keep the run alive long enough for the cancel test to interrupt it
  at(1500, () => emit({ type: 'result', spoken, original, translated }))
  return () => timers.forEach(clearTimeout)
}
