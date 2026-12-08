import Editor from './Editor.js'

const element = name => document.getElementById('holm-' + name)
const list = element('drawings')
const nameField = element('name')
const status = message => { element('status').textContent = message }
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

async function request (path, options) {
  const response = await fetch(path, { cache: 'no-store', ...options })
  const data = await response.json().catch(() => null)
  if (response.ok && data) return data
  if (response.status === 401) throw new Error('Your session ended. Export your drawing locally before signing in again.')
  if (response.status === 413) throw new Error('This drawing is too large to save to Holm. You can still save it locally.')
  throw new Error(data?.error || 'The Holm library is unavailable. Local editing and saving still work.')
}

function updateButtons () {
  element('open').disabled = busy || !list.value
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
  const page = await request(library + query)
  if (!more) list.replaceChildren(new Option('Choose a drawing', ''))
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
  const drawing = await request(library + '/' + encodeURIComponent(list.value))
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
  status('Opened ' + drawing.name + ' from Holm.')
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
  if (new TextEncoder().encode(svg).length > 256 * 1024) throw new Error('Drawings on Holm are limited to 256 KiB. You can still save locally.')
  const currentDocument = documentGeneration
  const currentEdit = editGeneration
  const saved = await request(target ? library + '/' + encodeURIComponent(target.id) : library, {
    method: target ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, svg, revision: target?.revision })
  })
  addDrawing(saved, !target)
  if (documentGeneration !== currentDocument) {
    status('Saved ' + saved.name + ' to Holm. The current canvas was not changed.')
    return
  }
  active = saved
  list.value = saved.id
  if (nameField.value.trim() === name) nameField.value = saved.name
  const editedSinceSave = editGeneration !== currentEdit || sourceIsOpen()
  if (!editedSinceSave) editor.showSaveWarning = false
  status('Saved ' + saved.name + ' to Holm.' + (editedSinceSave ? ' Newer edits have not been saved.' : ''))
}

editor.setConfig({
  noDefaultExtensions: true,
  // Keep local file actions, but do not restore or persist account drawings in browser-local storage.
  extensions: editor.configObj.defaultExtensions.filter(name => name !== 'ext-storage'),
  noStorageOnLoad: true,
  preventAllURLConfig: true,
  preventURLContentLoading: true,
  userExtensions: [{
    pathName: new URL('./library-events.js', import.meta.url).href,
    config: {
      afterClear: detachDrawing,
      onOpenedDocument: detachDrawing,
      elementChanged () { editGeneration++ }
    }
  }]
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
    account = await request('/api/me')
    if (!account.member) {
      element('login').href = account.loginURL
      element('login').hidden = false
      element('login').addEventListener('click', event => {
        if ((editor.showSaveWarning || sourceIsOpen()) && !window.confirm('Sign in and discard unsaved changes? Save a local copy first to keep them.')) event.preventDefault()
      })
      status('Sign in to use the private library. Local editing does not require an account.')
      return
    }
    element('account').href = account.accountURL
    element('account').hidden = false
    element('logout').hidden = false
    element('controls').hidden = false
    await loadPage()
    status('Your private drawings on Holm.')
  })
} catch (err) {
  console.error(err)
  status('Unable to start the editor.')
}
