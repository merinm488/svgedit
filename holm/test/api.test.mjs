import assert from 'node:assert/strict'
import test from 'node:test'
import app from '../api/main.js'
import { createEnvironment } from './fixture.mjs'

const library = '/api/drawings'
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="12"/></svg>'
const call = (env, path, method = 'GET', data, headers = {}) => app.fetch(new Request('https://example.test' + path, {
  method,
  headers: { 'Content-Type': 'application/json', ...headers },
  body: data === undefined ? undefined : JSON.stringify(data)
}), env)

test('returns only the display profile and auth links for the avatar', async () => {
  const environment = createEnvironment()
  const guest = await call(environment(), '/api/me')
  assert.equal(guest.headers.get('Cache-Control'), 'no-store')
  assert.deepEqual(await guest.json(), { member: null, loginURL: '/auth/login' })
  const signedIn = await call(environment('alice'), '/api/me')
  assert.equal(signedIn.headers.get('Cache-Control'), 'no-store')
  assert.deepEqual(await signedIn.json(), {
    member: { name: 'alice', picture: 'https://example.test/auth/avatar?seed=alice' },
    accountURL: '/auth/account',
    logoutURL: '/auth/logout'
  })
})

test('protects drawing operations and scopes records to one member', async () => {
  const environment = createEnvironment()
  const owner = environment('first member')
  const stranger = environment('second member')
  assert.equal((await call(environment(), library)).status, 401)
  assert.equal((await call(environment(), library, 'POST', { name: 'A', svg })).status, 401)
  const created = await call(owner, library, 'POST', { name: '  Drawing A  ', svg })
  assert.equal(created.status, 201)
  const { id } = await created.json()
  const opened = await call(owner, library + '/' + id)
  assert.equal(opened.headers.get('Cache-Control'), 'no-store')
  assert.equal((await opened.json()).svg, svg)
  const { drawings } = await (await call(owner, library)).json()
  assert.equal(drawings[0].name, 'Drawing A')
  assert.equal(drawings[0].svg, undefined)
  assert.deepEqual((await (await call(stranger, library)).json()).drawings, [])
  assert.equal((await call(stranger, library + '/' + id)).status, 404)
  assert.equal((await call(stranger, library + '/' + id, 'PUT', { name: 'B', svg, revision: 1 })).status, 404)
})

test('updates once per revision and rejects cross-origin writes and oversized inputs', async () => {
  const env = createEnvironment()('first member')
  const create = await call(env, library, 'POST', { name: 'A', svg })
  const { id } = await create.json()
  const path = library + '/' + id
  assert.equal((await call(env, path, 'PUT', { name: 'B', svg, revision: 1 }, { Origin: 'https://elsewhere.test' })).status, 403)
  const updated = await call(env, path, 'PUT', { name: 'B', svg, revision: 1 })
  assert.equal((await updated.json()).revision, 2)
  assert.equal((await call(env, path, 'PUT', { name: 'C', svg, revision: 1 })).status, 409)
  assert.equal((await (await call(env, path)).json()).name, 'B')
  assert.equal((await call(env, library, 'POST', { name: 'Big', svg: 'é'.repeat(132000) })).status, 413)
})

test('lists metadata in bounded pages', async () => {
  const env = createEnvironment()('first member')
  for (let i = 0; i < 21; i++) await call(env, library, 'POST', { name: 'Drawing ' + i, svg })
  const first = await (await call(env, library)).json()
  const next = await (await call(env, library + '?cursor=' + first.cursor)).json()
  assert.equal(first.drawings.length, 20)
  assert.equal(first.drawings[0].name, 'Drawing 20')
  assert.equal(first.drawings.at(-1).name, 'Drawing 1')
  assert.equal(next.drawings.length, 1)
  assert.equal(next.drawings[0].name, 'Drawing 0')
  assert.equal(next.cursor, '')
  assert.equal((await call(env, library + '?cursor=-1')).status, 400)
  assert.equal((await call(env, library + '?cursor=9007199254740992')).status, 400)
})
