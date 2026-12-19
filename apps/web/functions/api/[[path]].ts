interface Env {
  ROOMS: DurableObjectNamespace
}

const encoder = new TextEncoder()
async function digest(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(text))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

function reply(body: object, status = 200, cookie?: string) {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (cookie) headers.set('Set-Cookie', cookie + '; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000')
  return Response.json(body, { status, headers })
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url)
  const origin = request.headers.get('Origin')
  const upgrade = request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
  const post = request.method === 'POST'
  if ((post || upgrade || origin) && origin !== url.origin) return reply({ error: '来源无效' }, 403)
  if (!post && request.method !== 'GET') return reply({ error: '操作无效' }, 405)
  const cookies = request.headers.get('Cookie') ?? ''
  const key = cookies.match(/(?:^|;\s*)fish=([\w-]{32})(?:;|$)/)?.[1]
  if (url.pathname === '/api/session' && !post && !upgrade) {
    return reply({ ready: true, canCreate: true }, 200, key ? undefined : 'fish=' + crypto.randomUUID().replaceAll('-', ''))
  }
  if (!key) return reply({ error: '会话已过期，刷新后重试' }, 401)
  const actor = await digest(key)
  const live = url.pathname.match(/^\/api\/live\/([\w-]{32})$/)
  const room = url.pathname.match(/^\/api\/rooms\/([\w-]{32})(?:\/(join|reports))?$/)
  const create = url.pathname === '/api/rooms' && post
  if (upgrade !== !!live || (!live && !create && (!room || post !== (room[2] === 'join')))) {
    return reply({ error: '无效链接' }, 404)
  }
  let id = live?.[1] ?? room?.[1]
  let name = ''
  if (post) {
    if (upgrade || !request.headers.get('content-type')?.startsWith('application/json') ||
        Number(request.headers.get('content-length') ?? Infinity) > 2048) return reply({ error: '请求无效' }, 400)
    const input = await request.json<{ name?: string, requestId?: string }>().catch(() => null)
    name = typeof input?.name === 'string' ? input.name.trim().slice(0, 12) : ''
    if (!name || typeof input?.requestId !== 'string' || !/^[\w-]{32,64}$/.test(input.requestId)) {
      return reply({ error: '请检查昵称和请求' }, 400)
    }
    if (create) id = (await digest(actor + input.requestId)).slice(0, 32)
  }
  if (!id) return reply({ error: '无效链接' }, 404)
  const target = env.ROOMS.getByName(id, { locationHint: 'apac' })
  const headers = new Headers({ 'X-Actor': actor, 'X-Room': id })
  if (upgrade) headers.set('Upgrade', 'websocket')
  return target.fetch(url.toString(), {
    method: request.method, headers, body: post ? JSON.stringify({ name }) : undefined,
  })
}
