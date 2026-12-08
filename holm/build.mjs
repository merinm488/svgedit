import { execFileSync } from 'node:child_process'
import { cp, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const folder = fileURLToPath(new URL('.', import.meta.url))
const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist', 'editor')
const web = join(folder, 'web')

if (!process.argv.includes('--reuse-build')) {
  execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' })
}
await stat(join(dist, 'Editor.js'))
await rm(web, { recursive: true, force: true })
const unused = new Set(['tests', 'iife-index.html', 'iife-Editor.js', 'xdomain-index.html'])
await cp(dist, web, {
  recursive: true,
  filter: file => !file.endsWith('.map') && !unused.has(basename(file))
})
await cp(join(folder, 'frontend'), web, { recursive: true })
await cp(join(root, 'LICENSE-MIT.txt'), join(web, 'LICENSE-MIT.txt'))
console.log('Built holm/web from the stock SVG-Edit distribution and the Holm wrapper.')
