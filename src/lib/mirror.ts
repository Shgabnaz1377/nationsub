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
