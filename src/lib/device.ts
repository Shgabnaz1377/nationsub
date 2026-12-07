import type { DeviceCaps } from './config'

/** Works in the page and in the worker. */
export async function detectCaps(): Promise<DeviceCaps> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu
    if (!gpu) return { webgpu: false, f16: false }
    const adapter = await gpu.requestAdapter()
    if (!adapter) return { webgpu: false, f16: false }
    return { webgpu: true, f16: adapter.features.has('shader-f16') }
  } catch {
    return { webgpu: false, f16: false }
  }
}
