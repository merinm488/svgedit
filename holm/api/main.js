const collection = 'drawings'
const maxSvgBytes = 256 * 1024
const pageSize = 20
const noStore = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

const json = (body, status = 200) => Response.json(body, { status, headers: noStore })
const error = (status, message) => json({ error: message }, status)
const metadata = ({ id, name, revision, _updatedAt }) => ({ id, name, revision, updatedAt: _updatedAt })

async function readDrawing (request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return error(415, 'Send a JSON drawing.')
  }
  let input
  try {
    input = await request.json()
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
    return error(400, 'Invalid JSON.')
  }
  const name = typeof input?.name === 'string' ? input.name.trim() : ''
  const svg = input?.svg
  const hasControl = Array.from(name).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  if (!name || name.length > 120 || hasControl) return error(400, 'Enter a drawing name of up to 120 characters.')
  if (typeof svg !== 'string' || !svg.trim()) return error(400, 'Drawing content is required.')
  if (new TextEncoder().encode(svg).length > maxSvgBytes) return error(413, 'Drawings on Holm are limited to 256 KiB.')
  // Store SVG as opaque text. It is only returned in JSON and never served inline.
  return { name, svg, revision: input.revision }
}

export default {
  async fetch (request, env) {
    const url = new URL(request.url)
    const { pathname } = url
    const { method } = request
    const { auth, app, web } = env.holm
    const member = auth.getMember()

    if (pathname === '/api/me' && method === 'GET') {
      return json(member
        ? { member: { name: member.name, picture: member.picture }, accountURL: auth.getAccountURL('/'), logoutURL: auth.getLogoutURL() }
        : { member: null, loginURL: auth.getLoginURL('/') })
    }

    const isCollection = pathname === '/api/drawings'
    const id = /^\/api\/drawings\/([a-zA-Z0-9_-]{1,100})$/.exec(pathname)?.[1]
    if (!isCollection && !id) return web.fetch(request)
    if (!member) return error(401, 'Sign in to access your drawings.')
    if (method !== 'GET') {
      const origin = request.headers.get('Origin')
      if (origin && origin !== url.origin) return error(403, 'Cross-origin writes are not allowed.')
    }
    const { ds } = app.member
    if (isCollection && method === 'GET') {
      const cursor = url.searchParams.get('cursor') || '0'
      const offset = Number(cursor)
      if (!/^\d+$/.test(cursor) || !Number.isSafeInteger(offset) || offset > Number.MAX_SAFE_INTEGER - pageSize) {
        return error(400, 'Invalid drawing list page.')
      }
      // Member DS returns an array, even if requested with page:true. Read one extra
      // record to tell whether another page is available.
      const rows = ds.find(collection, {}, { limit: pageSize + 1, offset, order: 'desc' })
      return json({
        drawings: rows.slice(0, pageSize).map(metadata),
        cursor: rows.length > pageSize ? String(offset + pageSize) : ''
      })
    }
    if (id && method === 'GET') {
      const drawing = ds.findOne(collection, id)
      return drawing ? json({ ...metadata(drawing), svg: drawing.svg }) : error(404, 'Drawing not found.')
    }
    if (isCollection && method === 'POST') {
      const input = await readDrawing(request)
      if (input instanceof Response) return input
      const { name, svg } = input
      // Read the creation receipt from the write itself, without a second store call.
      const id = ds.insert(collection, { name, svg, revision: 1 })
      return json({ id, name, revision: 1 }, 201)
    }
    if (id && method === 'PUT') {
      const input = await readDrawing(request)
      if (input instanceof Response) return input
      const { name, svg, revision } = input
      if (!Number.isSafeInteger(revision) || revision < 1) return error(400, 'A valid revision is required.')
      const result = ds.transaction(tx => {
        const existing = tx.findOne(collection, id)
        if (!existing) return 'missing'
        if (existing.revision !== revision) return 'conflict'
        tx.update(collection, { id }, { $set: { name, svg }, $inc: { revision: 1 } })
        return 'saved'
      })
      if (result === 'missing') return error(404, 'Drawing not found.')
      if (result === 'conflict') return error(409, 'This drawing changed elsewhere. Save a copy to keep your edits.')
      return json({ id, name, revision: revision + 1 })
    }
    return new Response(null, { status: 405, headers: { ...noStore, Allow: isCollection ? 'GET, POST' : 'GET, PUT' } })
  }
}
