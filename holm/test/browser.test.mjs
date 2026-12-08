import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'
import app from '../api/main.js'
import { createEnvironment } from './fixture.mjs'

const web = new URL('../web/', import.meta.url)
const contentTypes = { css: 'text/css', html: 'text/html', js: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png' }
const sample = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="100"><rect x="3" y="4" width="20" height="12" fill="#123456"/></svg>'

test('Holm wrapper opens private drawings without replacing the stock file actions', async () => {
  const environment = createEnvironment()
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://' + req.headers.host)
      if (url.pathname.startsWith('/api/')) {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const request = new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined })
        const member = req.headers.cookie?.match(/(?:^|; )member=(alice|bob)(?:;|$)/)?.[1]
        const response = await app.fetch(request, environment(member))
        res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()))
        return
      }
      const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
      if (!/^[\w./-]+$/.test(path) || path.split('/').some(part => part === '..' || part === '.')) return res.writeHead(404).end()
      const body = await readFile(new URL(path, web))
      res.writeHead(200, { 'Content-Type': contentTypes[path.split('.').at(-1)] || 'application/octet-stream' }).end(body)
    } catch (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500).end()
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port
  let browser
  try {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
    const guest = await browser.newPage()
    await guest.goto(url)
    await expect(guest.getByRole('link', { name: 'Sign in' })).toBeVisible()
    for (const id of ['tool_open', 'tool_save', 'tool_save_as', 'tool_import']) await expect(guest.locator('#' + id)).toBeAttached()
    await expect(guest.getByRole('button', { name: 'Save to Holm' })).toBeHidden()

    const alice = await browser.newContext()
    await alice.addCookies([{ name: 'member', value: 'alice', url }])
    const first = await alice.newPage()
    await first.goto(url)
    await expect(first.getByRole('status').filter({ hasText: 'Your private drawings' })).toBeVisible()
    await first.evaluate(svg => window.svgEditor.loadSvgString(svg), sample)
    await first.getByRole('textbox', { name: 'Name' }).fill('First drawing')
    await first.getByRole('button', { name: 'Save to Holm' }).click()
    await expect(first.getByText('Saved First drawing to Holm.')).toBeVisible()

    const otherSession = await browser.newContext()
    await otherSession.addCookies([{ name: 'member', value: 'alice', url }])
    const second = await otherSession.newPage()
    await second.goto(url)
    await second.getByLabel('Saved drawings').selectOption({ label: 'First drawing' })
    await second.getByRole('button', { name: 'Open from Holm' }).click()
    await expect(second.getByText('Opened First drawing from Holm.')).toBeVisible()
    assert.match(await second.evaluate(() => window.svgEditor.svgCanvas.getSvgString()), /#123456/i)
    await second.getByRole('textbox', { name: 'Name' }).fill('Updated drawing')
    await second.getByRole('button', { name: 'Save to Holm' }).click()
    await expect(second.getByText('Saved Updated drawing to Holm.')).toBeVisible()
    await first.getByRole('button', { name: 'Save to Holm' }).click()
    await expect(first.getByText('This drawing changed elsewhere.', { exact: false })).toBeVisible()
    await first.getByRole('textbox', { name: 'Name' }).fill('Independent copy')
    await first.getByRole('button', { name: 'Save a copy' }).click()
    await expect(first.getByText('Saved Independent copy to Holm.')).toBeVisible()

    await second.route('**/api/drawings/*', route => route.fulfill({ json: { svg: '<svg' } }))
    await second.getByRole('button', { name: 'Open from Holm' }).click()
    await expect(second.getByText('The saved drawing is not valid SVG.')).toBeVisible()
    assert.match(await second.evaluate(() => window.svgEditor.svgCanvas.getSvgString()), /#123456/i)

    await second.evaluate(() => window.svgEditor.svgCanvas.clear())
    await expect(second.getByRole('textbox', { name: 'Name' })).toHaveValue('')
    await expect(second.getByRole('button', { name: 'Save a copy' })).toBeDisabled()

    const bob = await browser.newPage()
    await bob.context().addCookies([{ name: 'member', value: 'bob', url }])
    await bob.goto(url)
    await expect(bob.getByRole('status').filter({ hasText: 'Your private drawings' })).toBeVisible()
    await expect(bob.getByLabel('Saved drawings').locator('option')).toHaveCount(1)
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
  }
})
