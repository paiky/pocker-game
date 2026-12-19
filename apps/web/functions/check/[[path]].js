export async function onRequest({ request }) {
  const url = new URL(request.url)
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex',
  })

  if (request.method !== 'GET') {
    return new Response(null, { status: 405, headers })
  }

  if (url.pathname === '/check/start') {
    headers.set('Set-Cookie', 'probe=1; Path=/check; HttpOnly; Secure; SameSite=Strict; Max-Age=600')
    return new Response(null, { status: 204, headers })
  }

  if (!request.headers.get('Cookie')?.split('; ').includes('probe=1')) {
    return new Response(null, { status: 403, headers })
  }

  if (url.pathname === '/check/session') {
    return new Response(null, { status: 204, headers })
  }

  if (url.pathname !== '/check/live'
      || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket'
      || request.headers.get('Origin') !== url.origin) {
    return new Response(null, { status: 400, headers })
  }

  const [client, server] = Object.values(new WebSocketPair())
  server.accept()
  let remaining = 5
  const timer = setTimeout(() => server.close(1000), 15000)

  server.addEventListener('close', () => clearTimeout(timer))
  server.addEventListener('message', event => {
    if (event.data !== 'ping') {
      server.close(1008)
      return
    }

    server.send('pong')
    remaining -= 1
    if (remaining === 0) server.close(1000)
  })

  return new Response(null, { status: 101, webSocket: client, headers })
}
