import manifest from '../../mirror/models.json'

/**
 * mirror/models.json (written by `npm run mirror:manifest`) pins every model to an exact Hugging Face commit
 * and lists the exact files the app requests, with sha256. The app loads those exact revisions, so what a user
 * downloads never changes under their feet and always matches the GitHub Releases archive.
 */
export interface MirrorFile {
  path: string
  size: number
  sha256: string
  asset: string
  usedBy: string[]
}
export interface MirrorModel {
  id: string
  tag: string
  revision: string
  name: string
  by: string
  upstream: { repo: string; hubLicense: string | null; source: string }
  notice: string
  files: MirrorFile[]
  totalBytes: number
}

export const MIRROR_MODELS = manifest.models as MirrorModel[]

/** The pinned commit SHA for a model id (undefined for an id that is not in the manifest). */
export const revisionOf = (id: string): string | undefined => MIRROR_MODELS.find((m) => m.id === id)?.revision

/**
 * transformers.js 4.3 asks for some files at `resolve/main/` even when a revision is given: `pipeline()` reads
 * `config.json` and the file sizes (for the progress bar) without passing the revision on. The weights do come from
 * the pinned commit, but a mirror that holds only the pinned revisions (`npm run mirror:restore`) has no `main`, and
 * on Hugging Face `main` can change. This wraps `fetch` so that `<id>/resolve/main/` becomes `<id>/resolve/<pinned>/`
 * for every model in the manifest. Other URLs pass through untouched.
 */
export function pinRevisionUrl(url: string, models: Pick<MirrorModel, 'id' | 'revision'>[] = MIRROR_MODELS): string {
  const m = url.match(/^(.*?\/)([^/]+\/[^/]+)\/resolve\/main\/(.*)$/)
  if (!m) return url
  const rev = models.find((x) => x.id === m[2])?.revision
  return rev ? `${m[1]}${m[2]}/resolve/${rev}/${m[3]}` : url
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function pinnedFetch<F extends (input: any, init?: any) => any>(inner: F): F {
  return ((input: unknown, init?: unknown) => inner(typeof input === 'string' ? pinRevisionUrl(input) : input instanceof URL ? pinRevisionUrl(input.href) : input, init)) as F
}
