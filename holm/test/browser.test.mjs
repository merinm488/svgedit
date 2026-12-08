import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'
import app from '../api/main.js'
import { createEnvironment } from './fixture.mjs'

const web = new URL('../web/', import.meta.url)
const stockWeb = new URL('../../dist/editor/', import.meta.url)
const contentTypes = { css: 'text/css', html: 'text/html', js: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png' }
const sample = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="100"><rect x="3" y="4" width="20" height="12" fill="#123456"/></svg>'
const updatedSample = sample.replace('#123456', '#654321')
const avatar = page => page.locator('#holm-avatar')
const drawingButton = (page, name) => page.locator('#holm-library').getByRole('button', { name, exact: true })

test('Holm wrapper opens private drawings without replacing the stock file actions', async () => {
  const environment = createEnvironment()
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://' + req.headers.host)
      if (url.pathname === '/auth/avatar') return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(sample)
      if (url.pathname === '/auth/logout' && req.method === 'POST') {
        return res.writeHead(200, { 'Set-Cookie': 'member=; Path=/; Max-Age=0' }).end()
      }
      if (url.pathname.startsWith('/api/')) {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const request = new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined })
        const member = req.headers.cookie?.match(/(?:^|; )member=(alice|bob)(?:;|$)/)?.[1]
        const response = await app.fetch(request, environment(member, url.origin))
        res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()))
        return
      }
      const stock = url.pathname.startsWith('/stock/')
      const relative = url.pathname.slice(stock ? '/stock/'.length : 1)
      const path = relative || 'index.html'
      if (!/^[\w./-]+$/.test(path) || path.split('/').some(part => part === '..' || part === '.')) return res.writeHead(404).end()
      const body = await readFile(new URL(path, stock ? stockWeb : web))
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
    const guest = await browser.newPage({ viewport: { width: 390, height: 720 } })
    const failures = []
    guest.on('response', response => { if (response.status() >= 400) failures.push(response.url()) })
    await guest.goto(url)
    const moduleURL = await guest.locator('link[rel="modulepreload"]').getAttribute('href')
    assert.match(moduleURL, /^\.\/assets\/[a-f0-9]{20}\/Editor\.js$/)
    const assetRoot = new URL('.', new URL(moduleURL, url)).href
    const stock = await browser.newPage()
    await stock.goto(url + '/stock/?storagePrompt=false')
    for (const page of [stock, guest]) await page.waitForFunction(() => window.svgEditor?.extensionsAdded)
    await expect(guest).toHaveTitle(await stock.title())
    await expect(guest.locator('link[rel="icon"]')).toHaveAttribute('href', await stock.locator('link[rel="icon"]').getAttribute('href'))
    const palette = locator => locator.evaluate(node => {
      const style = getComputedStyle(node)
      return [style.backgroundColor, style.color, style.fontFamily.split(',').slice(0, 3).join(','), style.fontSize]
    })
    assert.deepEqual(await palette(guest.locator('#holm-library')), await palette(stock.locator('#main_button [part="menu"]')))
    const toolIds = (page, bar) => page.locator(bar + ' > *').evaluateAll(nodes => nodes.map(node => node.id || node.localName))
    for (const bar of ['#main_button', '#tools_left', '#editor_panel', '#tools_top', '#tools_bottom']) {
      // Stock extension insertion is timing-dependent; compare membership, then pin the layout separately.
      assert.deepEqual((await toolIds(guest, bar)).sort(), (await toolIds(stock, bar)).sort(), bar)
    }
    assert.deepEqual((await toolIds(guest, '#tools_left')).slice(-5), ['tool_shapelib', 'tool_image', 'tools_polygon', 'tool_eyedropper', 'tool_connect'])
    assert.deepEqual((await toolIds(guest, '#editor_panel')).slice(-2), ['view_grid', 'tool_layerView'])
    const shapeLibrary = guest.locator('#tool_shapelib')
    await expect(shapeLibrary).toHaveAttribute('lib', assetRoot + 'extensions/ext-shapes/shapelib/')
    const iconURL = await guest.locator('#tool_image img').getAttribute('src')
    assert.ok(new URL(iconURL, url).href.startsWith(assetRoot + 'images/'))
    assert.deepEqual(failures, [])
    for (const width of [1280, 390]) {
      for (const page of [stock, guest]) await page.setViewportSize({ width, height: 720 })
      for (const selector of ['#tools_top', '#editor_panel', '#history_panel', '#tools_left', '#workarea', '#sidepanels', '#tools_bottom']) {
        assert.deepEqual(await guest.locator(selector).boundingBox(), await stock.locator(selector).boundingBox(), `${selector} at ${width}px`)
      }
      await expect.poll(async () => guest.evaluate(() => {
        const avatar = document.getElementById('holm-avatar').getBoundingClientRect()
        return [...document.querySelectorAll('#tools_top > *')].some(node => {
          const tool = node.getBoundingClientRect()
          return tool.width && tool.height && tool.left < avatar.right && tool.right > avatar.left && tool.top < avatar.bottom && tool.bottom > avatar.top
        })
      })).toBe(false)
    }
    await stock.close()
    await expect(guest.getByRole('link', { name: 'Sign in' })).toBeHidden()
    for (const id of ['tool_open', 'tool_save', 'tool_save_as', 'tool_import']) await expect(guest.locator('#' + id)).toBeAttached()
    const editorBounds = await guest.locator('#container').boundingBox()
    const avatarBounds = await avatar(guest).boundingBox()
    assert.equal(editorBounds.y, 0, 'the editor starts at the top with no extra ribbon')
    assert.equal(editorBounds.height, 720)
    assert.equal(avatarBounds.x + avatarBounds.width, 382)
    await avatar(guest).press('Enter')
    await expect(guest.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/login')
    await expect(guest.getByRole('link', { name: 'Sign in' })).toBeVisible()
    await expect(guest.locator('#holm-library')).toHaveText('Sign in', { useInnerText: true })
    await expect(drawingButton(guest, 'Save')).toBeHidden()
    await guest.getByRole('link', { name: 'Sign in' }).press('Escape')
    await expect(avatar(guest)).toBeFocused()
    await expect(guest.getByRole('link', { name: 'Sign in' })).toBeHidden()
    await avatar(guest).click()
    await guest.locator('#workarea').click({ position: { x: 5, y: 300 } })
    await expect(guest.getByRole('link', { name: 'Sign in' })).toBeHidden()

    const alice = await browser.newContext()
    await alice.addCookies([{ name: 'member', value: 'alice', url }])
    const first = await alice.newPage()
    await first.goto(url)
    await expect(avatar(first)).toHaveAttribute('aria-label', 'Account menu: alice')
    await expect(avatar(first).locator('img')).toBeVisible()
    await expect(drawingButton(first, 'Save')).toBeHidden()
    await avatar(first).click()
    await expect(first.getByRole('link', { name: 'Account' })).toHaveAttribute('href', '/auth/account')
    await expect(first.getByRole('button', { name: 'Sign out' })).toBeVisible()
    const buttonStyle = locator => locator.evaluate(node => {
      const style = getComputedStyle(node)
      return ['height', 'padding', 'border', 'borderRadius', 'backgroundColor', 'color', 'font', 'textDecorationLine'].map(prop => style[prop])
    })
    assert.deepEqual(await buttonStyle(first.locator('#holm-account')), await buttonStyle(first.locator('#holm-logout')))
    await expect(first.locator('#holm-library')).not.toContainText(/Holm/i)
    await expect(first.getByRole('link', { name: 'Sign in' })).toBeHidden()
    await expect(first.getByRole('heading', { name: 'Private drawings' })).toBeVisible()
    await expect(first.locator('#holm-member')).toHaveText('alice')
    await first.evaluate(svg => window.svgEditor.loadSvgString(svg), sample)
    await first.getByRole('textbox', { name: 'Drawing name', exact: true }).fill('First drawing')
    await drawingButton(first, 'Save').click()
    await expect(first.getByText('Saved First drawing.')).toBeVisible()

    const otherSession = await browser.newContext()
    await otherSession.addCookies([{ name: 'member', value: 'alice', url }])
    const second = await otherSession.newPage()
    await second.goto(url)
    await avatar(second).click()
    await second.getByLabel('Saved drawings').selectOption({ label: 'First drawing' })
    await second.setViewportSize({ width: 390, height: 720 })
    const libraryBounds = await second.locator('#holm-library').boundingBox()
    assert.ok(libraryBounds.x >= 0 && libraryBounds.x + libraryBounds.width <= 390)
    assert.ok(libraryBounds.y + libraryBounds.height <= 720)
    const firstId = await second.getByLabel('Saved drawings').inputValue()
    await drawingButton(second, 'Open').click()
    await expect(second.locator('#holm-name')).toHaveValue('First drawing')
    await expect(second.locator('#holm-status')).toBeEmpty()
    assert.match(await second.evaluate(() => window.svgEditor.svgCanvas.getSvgString()), /#123456/i)
    await second.evaluate(svg => window.svgEditor.loadSvgString(svg), updatedSample)
    await second.getByRole('textbox', { name: 'Drawing name', exact: true }).fill('Updated drawing')
    await drawingButton(second, 'Save').click()
    await expect(second.getByText('Saved Updated drawing.')).toBeVisible()
    await drawingButton(first, 'Save').click()
    await expect(first.getByText('This drawing changed elsewhere.', { exact: false })).toBeVisible()
    await first.getByRole('textbox', { name: 'Drawing name', exact: true }).fill('Independent copy')
    await drawingButton(first, 'Save a copy').click()
    await expect(first.getByText('Saved Independent copy.')).toBeVisible()
    const copyId = await first.getByLabel('Saved drawings').inputValue()
    assert.notEqual(copyId, firstId)
    const persisted = async id => (await first.request.get(url + '/api/drawings/' + id)).json()
    assert.match((await persisted(firstId)).svg, /#654321/i)
    assert.match((await persisted(copyId)).svg, /#123456/i)
    await expect(first.locator('#holm-status')).toBeEmpty({ timeout: 5000 })

    // A successful open clears previous feedback without adding an “Opened…” message.
    await drawingButton(second, 'Open').click()
    await expect(second.locator('#holm-status')).toBeEmpty()
    await expect(drawingButton(second, 'Open')).toBeEnabled()

    const drawingPath = '**/api/drawings/*'
    await second.route(drawingPath, route => route.fulfill({ status: 503 }), { times: 1 })
    await drawingButton(second, 'Open').click()
    await expect(second.getByText('Unable to open this drawing.')).toBeVisible()
    await second.route(drawingPath, route => route.fulfill({ json: { svg: '<svg' } }))
    await drawingButton(second, 'Open').click()
    await expect(second.getByText('The saved drawing is not valid SVG.')).toBeVisible()
    assert.match(await second.evaluate(() => window.svgEditor.svgCanvas.getSvgString()), /#654321/i)

    await second.evaluate(() => window.svgEditor.svgCanvas.clear())
    await expect(second.getByRole('textbox', { name: 'Drawing name', exact: true })).toHaveValue('')
    await expect(drawingButton(second, 'Save a copy')).toBeDisabled()

    const bob = await browser.newPage()
    await bob.context().addCookies([{ name: 'member', value: 'bob', url }])
    await bob.goto(url)
    await avatar(bob).click()
    await expect(bob.locator('#holm-member')).toHaveText('bob')
    await expect(bob.getByLabel('Saved drawings').locator('option')).toHaveText('No saved drawings')
    await expect(bob.getByLabel('Saved drawings')).toBeDisabled()
    assert.equal((await bob.request.get(url + '/api/drawings/' + firstId)).status(), 404)
    const logout = bob.waitForResponse(response => response.url() === url + '/auth/logout' && response.request().method() === 'POST')
    await bob.getByRole('button', { name: 'Sign out' }).click()
    assert.equal((await logout).status(), 200)
    await expect(avatar(bob)).toHaveAttribute('aria-label', 'Account menu')
    await avatar(bob).click()
    await expect(bob.getByRole('link', { name: 'Sign in' })).toBeVisible()
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
  }
})
