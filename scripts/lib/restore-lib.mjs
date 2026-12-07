// Put the files of the GitHub Releases archive back into the layout a static web host needs:
//   <out>/<model id>/resolve/<pinned revision>/<file path>
// which is exactly where transformers.js looks when MODEL_HOST points at that host.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

async function sha256(path) {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path)) h.update(chunk)
  return h.digest('hex')
}

/** Find `asset` directly in `dir` or in a sub-folder named after a release (e.g. downloads/models-whisper-base/). */
async function findAsset(dir, tag, asset) {
  for (const p of [join(dir, tag, asset), join(dir, asset)]) {
    try {
      await stat(p)
      return p
    } catch {
      /* try the next place */
    }
  }
  return null
}

/**
 * @returns {{ copied: number, problems: string[] }} problems is empty when every file was found and its sha256 matched.
 */
export async function restoreLayout(manifest, srcDir, outDir, { only } = {}) {
  const problems = []
  let copied = 0
  for (const model of manifest.models) {
    if (only && !only.includes(model.tag)) continue
    for (const f of model.files) {
      const src = await findAsset(srcDir, model.tag, f.asset)
      if (!src) {
        problems.push(`${model.tag}: ${f.asset} not found`)
        continue
      }
      const size = (await stat(src)).size
      if (size !== f.size) {
        problems.push(`${model.tag}: ${f.asset} is ${size} bytes, expected ${f.size}`)
        continue
      }
      const got = await sha256(src)
      if (got !== f.sha256) {
        problems.push(`${model.tag}: ${f.asset} sha256 mismatch`)
        continue
      }
      const dest = join(outDir, model.id, 'resolve', model.revision, f.path)
      await mkdir(dirname(dest), { recursive: true })
      await copyFile(src, dest)
      copied++
    }
  }
  // headers for hosts that read a _headers file (Cloudflare Pages, Netlify): pages from another site must be allowed to fetch the models
  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, '_headers'), '/*\n  Access-Control-Allow-Origin: *\n  Cross-Origin-Resource-Policy: cross-origin\n')
  return { copied, problems }
}

export async function listDir(dir) {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}
