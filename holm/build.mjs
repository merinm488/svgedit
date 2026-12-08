import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const folder = fileURLToPath(new URL('.', import.meta.url))
const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist', 'editor')
const web = join(folder, 'web')
const frontend = join(folder, 'frontend')
const assets = join(web, 'assets')
const staging = join(assets, 'build')

if (!process.argv.includes('--reuse-build')) {
  execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' })
}
await stat(join(dist, 'Editor.js'))
await rm(web, { recursive: true, force: true })
const unused = new Set(['tests', 'iife-index.html', 'iife-Editor.js', 'xdomain-index.html'])
await cp(dist, staging, {
  recursive: true,
  filter: file => file !== join(dist, 'index.html') && !file.endsWith('.map') && !unused.has(basename(file))
})
await cp(frontend, staging, { recursive: true, filter: file => basename(file) !== 'index.html' })

// Version the whole asset tree so relative imports keep working and any change
// invalidates the cached bundle as a unit.
const hash = createHash('sha256')
for (const path of (await readdir(staging, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name).slice(staging.length + 1).split(sep).join('/')).sort()) {
  const bytes = await readFile(join(staging, path))
  hash.update(JSON.stringify([path, bytes.length])).update(bytes)
}
const version = hash.digest('hex').slice(0, 20)
await rename(staging, join(assets, version))
const entry = await readFile(join(frontend, 'index.html'), 'utf8')
await writeFile(join(web, 'index.html'), entry.replaceAll('__HOLM_ASSET_VERSION__', version))

// The stock editor still refers to these by document-relative URLs. Do not use
// an HTML <base> tag, which would also affect SVG fragment references.
for (const path of ['images/logo.svg', 'images/eye.svg', 'images/cursors', 'components', 'browser-not-supported.html']) {
  const dest = join(web, path)
  await mkdir(dirname(dest), { recursive: true })
  await cp(join(dist, path), dest, { recursive: true })
}
await cp(join(root, 'LICENSE-MIT.txt'), join(web, 'LICENSE-MIT.txt'))
console.log('Built holm/web with versioned editor assets (' + version + ').')
