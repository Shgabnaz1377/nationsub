// Plain ESM (no dependencies): used by the Action scripts and by the unit tests.
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rename, stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const MAX_ASSET_BYTES = 2 * 1024 ** 3 // GitHub Releases: each asset must be under 2 GiB

export const hubUrl = (model, path) => `https://huggingface.co/${model.id}/resolve/${model.revision}/${path}`

/** "onnx/encoder_model.onnx" -> "onnx__encoder_model.onnx" (asset names cannot contain "/") */
export const assetName = (path) => path.replace(/\//g, '__')
export const pathOfAsset = (asset) => asset.replace(/__/g, '/')

/** Which release tags to mirror: "all" or a comma list; unknown tags are an error. */
export function selectTags(manifest, input) {
  const all = manifest.models.map((m) => m.tag)
  const wanted = !input || input.trim() === 'all' ? all : input.split(',').map((s) => s.trim()).filter(Boolean)
  const unknown = wanted.filter((t) => !all.includes(t))
  if (unknown.length) throw new Error(`Unknown model tag(s): ${unknown.join(', ')}. Known: ${all.join(', ')}`)
  return wanted
}

/** Download `url` to `dest`, checking size and sha256 while streaming. Throws on any mismatch. */
export async function downloadVerified(url, dest, { size, sha256 }, fetchImpl = fetch) {
  const res = await fetchImpl(url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`)
  const hash = createHash('sha256')
  let bytes = 0
  const tmp = dest + '.part'
  await pipeline(
    Readable.fromWeb(res.body),
    async function* (src) {
      for await (const chunk of src) {
        hash.update(chunk)
        bytes += chunk.length
        yield chunk
      }
    },
    createWriteStream(tmp),
  )
  const got = hash.digest('hex')
  if (bytes !== size) throw new Error(`${url}: expected ${size} bytes, got ${bytes}`)
  if (got !== sha256) throw new Error(`${url}: sha256 mismatch (expected ${sha256}, got ${got})`)
  await rename(tmp, dest)
  return { bytes, sha256: got }
}

export async function fileSize(path) {
  try {
    return (await stat(path)).size
  } catch {
    return null
  }
}

/** Assets of a release that are already complete (same name and size): they can be skipped. */
export function alreadyMirrored(model, releaseAssets) {
  const have = new Map(releaseAssets.map((a) => [a.name, a.size]))
  return new Set(model.files.filter((f) => have.get(f.asset) === f.size).map((f) => f.asset))
}

export function releaseNotes(model) {
  return [
    `Unmodified copy of the files the NationSub web app downloads for **${model.name}** (${model.by}).`,
    '',
    `- Source: https://huggingface.co/${model.id} at the exact revision \`${model.revision}\``,
    `- Original model: https://huggingface.co/${model.upstream.repo}`,
    `- Licence: ${model.notice}`,
    '- Each file was checked against its sha256 before upload (see NOTICE.txt). Asset names use `__` for `/`.',
    '',
    'GitHub Releases does not send CORS headers, so a web page cannot download these files directly; they are an archive.',
  ].join('\n')
}
