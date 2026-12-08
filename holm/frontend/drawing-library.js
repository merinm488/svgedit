import Editor from './Editor.js'
import { alignWithStockEditor } from './editor-layout.js'

const element = name => document.getElementById('holm-' + name)
const menu = element('menu')
const avatar = element('avatar')
const list = element('drawings')
const nameField = element('name')
const statusRegion = element('status')
const confirmationMs = 3000
let statusTimer

function status (message, duration = 0) {
  clearTimeout(statusTimer)
  statusRegion.textContent = message
  if (duration) statusTimer = setTimeout(() => { statusRegion.textContent = '' }, duration)
}
const editor = new Editor(document.getElementById('container'))
const library = '/api/drawings'
let account
let active = null
let documentGeneration = 0
let editGeneration = 0
let cursor = ''
let busy = false

function detachDrawing () {
  active = null
  documentGeneration++
  nameField.value = ''
  list.value = ''
  updateButtons()
}

async function request (path, failure, options) {
  const response = await fetch(path, { cache: 'no-store', ...options }).catch(() => { throw new Error(failure) })
  const data = await response.json().catch(() => null)
  if (response.ok && data) return data
  if (response.status === 401) throw new Error('Your session ended. Export your drawing locally before signing in again.')
  if (response.status === 413) throw new Error('Drawings are limited to 256 KiB. You can still save a local copy.')
  throw new Error(response.status < 500 && typeof data?.error === 'string' ? data.error : failure)
}

function updateButtons () {
  list.disabled = busy || list.options.length < 2
  element('open').disabled = list.disabled || !list.value
  element('more').disabled = busy
  element('save').disabled = busy
  element('copy').disabled = busy || !active
  element('logout').disabled = busy
}

async function run (action) {
  if (busy) return
  busy = true
  updateButtons()
  try {
    await action()
  } catch (err) {
    status(err.message)
  } finally {
    busy = false
    updateButtons()
  }
}

function addDrawing (drawing, first = false) {
  const existing = Array.from(list.options).find(option => option.value === drawing.id)
  if (existing) existing.textContent = drawing.name
  else {
    const option = new Option(drawing.name, drawing.id)
    if (first) list.add(option, 1)
    else list.add(option)
  }
}

async function loadPage (more = false) {
  const query = more && cursor ? '?' + new URLSearchParams({ cursor }) : ''
  let page
  try {
    page = await request(library + query, 'Unable to load saved drawings.')
  } catch (err) {
    if (!more) list.replaceChildren(new Option('Drawings unavailable', ''))
    throw err
  }
  if (!more) list.replaceChildren(new Option(page.drawings.length ? 'Choose a drawing' : 'No saved drawings', ''))
  page.drawings.forEach(drawing => addDrawing(drawing))
  cursor = page.cursor
  element('more').hidden = !cursor
}

const sourceIsOpen = () => document.getElementById('se-svg-editor-dialog')?.getAttribute('dialog') === 'open'

function requireCanvas () {
  if (sourceIsOpen()) throw new Error('Apply or close the SVG source editor first.')
}

async function openDrawing () {
  requireCanvas()
  const drawing = await request(library + '/' + encodeURIComponent(list.value), 'Unable to open this drawing.')
  requireCanvas()
  // Parse without mounting. The stock editor still sanitizes when loading it.
  const parsed = new DOMParser().parseFromString(drawing.svg, 'image/svg+xml')
  if (parsed.documentElement.localName !== 'svg' || parsed.documentElement.namespaceURI !== 'http://www.w3.org/2000/svg' || parsed.querySelector('parsererror')) {
    throw new Error('The saved drawing is not valid SVG.')
  }
  if (editor.showSaveWarning && !window.confirm('Replace the current drawing? Unsaved changes will be lost.')) return
  editor.loadSvgString(drawing.svg, { noAlert: true })
  editor.svgCanvas.undoMgr.resetUndoStack()
  editor.layersPanel.populateLayers()
  editor.topPanel.updateContextPanel()
  editor.topPanel.updateTitle(drawing.name)
  editor.showSaveWarning = false
  documentGeneration++
  active = drawing
  nameField.value = drawing.name
  status('')
}

async function saveDrawing (copy = false) {
  requireCanvas()
  const name = nameField.value.trim()
  if (!name) {
    nameField.focus()
    throw new Error('Enter a name for the drawing.')
  }
  const target = copy ? null : active
  const svg = editor.svgCanvas.getSvgString()
  if (new TextEncoder().encode(svg).length > 256 * 1024) throw new Error('Drawings are limited to 256 KiB. You can still save a local copy.')
  const currentDocument = documentGeneration
  const currentEdit = editGeneration
  const saved = await request(target ? library + '/' + encodeURIComponent(target.id) : library, 'Unable to save this drawing.', {
    method: target ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, svg, revision: target?.revision })
  })
  addDrawing(saved, !target)
  list.options[0].textContent = 'Choose a drawing'
  if (documentGeneration !== currentDocument) {
    status('Saved ' + saved.name + '. The current canvas was not changed.', confirmationMs)
    return
  }
  active = saved
  list.value = saved.id
  if (nameField.value.trim() === name) nameField.value = saved.name
  const editedSinceSave = editGeneration !== currentEdit || sourceIsOpen()
  if (!editedSinceSave) editor.showSaveWarning = false
  const confirmation = 'Saved ' + saved.name + '.'
  if (editedSinceSave) status(confirmation + ' Newer edits have not been saved.')
  else status(confirmation, confirmationMs)
}

editor.setConfig({
  imgPath: new URL('./images', import.meta.url).pathname,
  extPath: new URL('./extensions', import.meta.url).href,
  noDefaultExtensions: true,
  // Keep local file actions, but do not restore or persist account drawings in browser-local storage.
  extensions: editor.configObj.defaultExtensions.filter(name => name !== 'ext-storage'),
  noStorageOnLoad: true,
  preventAllURLConfig: true,
  preventURLContentLoading: true,
  userExtensions: [{
    pathName: new URL('./library-events.js', import.meta.url).href,
    config: {
      callback () { alignWithStockEditor(menu, avatar) },
      afterClear: detachDrawing,
      onOpenedDocument: detachDrawing,
      elementChanged () { editGeneration++ }
    }
  }]
})

// Keep the disclosure out of the way when the user returns to the canvas.
document.addEventListener('pointerdown', event => {
  if (menu.open && !menu.contains(event.target)) menu.open = false
})
menu.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !menu.open) return
  event.preventDefault()
  menu.open = false
  avatar.focus()
})

list.addEventListener('change', updateButtons)
element('open').addEventListener('click', () => run(openDrawing))
element('more').addEventListener('click', () => run(() => loadPage(true)))
element('save').addEventListener('click', () => run(saveDrawing))
element('copy').addEventListener('click', () => run(() => saveDrawing(true)))
element('logout').addEventListener('click', () => run(async () => {
  if ((editor.showSaveWarning || sourceIsOpen()) && !window.confirm('Sign out and discard unsaved changes?')) return
  const response = await fetch(account.logoutURL, { method: 'POST', headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error('Unable to sign out. Try again.')
  editor.showSaveWarning = false
  window.location.replace('/')
}))

try {
  await editor.init()
  await run(async () => {
    account = await request('/api/me', 'Unable to load your account.')
    if (!account.member) {
      element('login').href = account.loginURL
      element('login').hidden = false
      element('login').addEventListener('click', event => {
        if ((editor.showSaveWarning || sourceIsOpen()) && !window.confirm('Sign in and discard unsaved changes? Save a local copy first to keep them.')) event.preventDefault()
      })
      element('auth').hidden = false
      status('')
      return
    }
    const memberName = account.member.name || 'Member'
    element('member').textContent = memberName
    element('library-header').hidden = false
    avatar.setAttribute('aria-label', 'Account menu: ' + memberName)
    if (account.member.picture) {
      const picture = element('picture')
      picture.addEventListener('load', () => { picture.hidden = false }, { once: true })
      picture.src = account.member.picture
    }
    element('account').href = account.accountURL
    element('account').hidden = false
    element('logout').hidden = false
    element('auth').hidden = false
    element('controls').hidden = false
    await loadPage()
    status('')
  })
} catch (err) {
  console.error(err)
  status('Unable to start the editor.')
}
