export function createEnvironment () {
  const members = new Map()
  let next = 0
  return (member) => {
    if (member && !members.has(member)) members.set(member, new Map())
    const rows = members.get(member)
    const ds = {
      insert (_collection, value) {
        const id = String(++next)
        rows.set(id, { ...value, id, _updatedAt: Date.now() })
        return id
      },
      findOne (_collection, id) { return rows.get(id) ?? null },
      find (_collection, _query, { cursor, limit }) {
        const offset = Number(cursor || 0)
        const page = [...rows.values()].reverse().slice(offset, offset + limit)
        return { rows: page, cursor: offset + limit < rows.size ? String(offset + limit) : '' }
      },
      update (_collection, { id }, { $set, $inc }) {
        const before = rows.get(id)
        rows.set(id, { ...before, ...$set, revision: before.revision + $inc.revision })
      },
      transaction (fn) { return fn(ds) }
    }
    return {
      holm: {
        auth: {
          getMember: () => member ? { name: member } : null,
          getLoginURL: () => '/auth/login',
          getAccountURL: () => '/auth/account',
          getLogoutURL: () => '/auth/logout'
        },
        app: { get member () { if (!member) throw new Error('Signed out'); return { ds } } },
        web: { fetch: () => new Response('static fallback') }
      }
    }
  }
}
