/**
 * Model hosts, tried in order, with every file checked against its sha256 in mirror/models.json.
 *
 * Hugging Face is slow or blocked in some countries (Iran). With a mirror (see README, "Model mirror"), the app tries
 * the hosts in order: a network error, a CORS refusal (both are a TypeError in fetch) or an HTTP error moves on to the
 * next host, and a host that failed is not tried again in this worker. Whatever host a file comes from, its bytes are
 * hashed while they stream in; a file that does not match the manifest is an error, never used.
 */
import { MIRROR_MODELS, type MirrorModel } from './mirror'
import { Sha256 } from './sha256'

export interface HostEvent {
  /** the host a model file is being downloaded from */
  host: string
  /** hosts that failed before it in this worker, with the reason */
  failed: Array<{ host: string; reason: string }>
}

/** Find the manifest entry for a model URL (`<host><id>/resolve/<revision>/<path>`) on any of the hosts. */
export function manifestFile(url: string, hosts: string[], models: Pick<MirrorModel, 'id' | 'revision' | 'files'>[] = MIRROR_MODELS) {
  const host = hosts.find((h) => url.startsWith(h))
  if (!host) return null
  const m = url.slice(host.length).match(/^([^/]+\/[^/]+)\/resolve\/([^/]+)\/([^?#]+)/)
  if (!m) return null
  const model = models.find((x) => x.id === m[1] && x.revision === m[2])
  const file = model?.files.find((f) => f.path === decodeURIComponent(m[3]!))
  return file ? { host, rest: url.slice(host.length), sha256: file.sha256, size: file.size } : null
}

/** A response whose body is hashed while it is read; the stream errors at the end if the hash is wrong. */
export function verifiedResponse(res: Response, sha256: string, label: string): Response {
  if (!res.body) return res
  const hash = new Sha256()
  const check = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) {
      hash.update(chunk)
      ctl.enqueue(chunk)
    },
    flush(ctl) {
      const got = hash.hex()
      if (got !== sha256) ctl.error(new Error(`${label}: the downloaded file does not match its checksum (sha256 ${got.slice(0, 12)}…, expected ${sha256.slice(0, 12)}…); it was not used`))
    },
  })
  return new Response(res.body.pipeThrough(check), { status: res.status, statusText: res.statusText, headers: res.headers })
}

/**
 * fetch for the model workers: model files are tried on `hosts` in order and verified; anything else passes through.
 * `hosts[0]` must be what transformers.js builds its URLs with (`env.remoteHost`).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function hostedFetch<F extends (input: any, init?: any) => Promise<Response>>(inner: F, hosts: string[], onHost?: (e: HostEvent) => void): F {
  const dead = new Map<string, string>()
  let lastHost = ''
  return (async (input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : null
    const file = url ? manifestFile(url, hosts) : null
    if (!url || !file) return inner(input, init)
    let lastError: unknown = null
    for (const host of hosts) {
      if (dead.has(host)) continue
      try {
        const res = await inner(host + file.rest, init)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        if (host !== lastHost) {
          lastHost = host
          onHost?.({ host, failed: [...dead].map(([h, reason]) => ({ host: h, reason })) })
        }
        // the 1-byte size probe (Range: bytes=0-0, answered 206) is not the file: nothing to check
        return res.status === 200 ? verifiedResponse(res, file.sha256, file.rest.split('/').pop()!) : res
      } catch (e) {
        lastError = e
        const reason = e instanceof Error ? e.message : String(e)
        // one missing file (404) is not a dead host; a network/CORS error or a server error is
        if (!/^HTTP 404$/.test(reason)) dead.set(host, reason)
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError))
  }) as F
}
