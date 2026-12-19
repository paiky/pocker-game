import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { pool, migrate } from '@fish/db'
import type { Command, Message } from '@fish/protocol'
import { create, idle, join, presence, viewFor } from './room.ts'
import type { Room } from './room.ts'
import { servePage } from './web.ts'
import { due, load, update } from './store.ts'

const port = Number(process.env.PORT ?? 8787)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须为有效端口')
const friends = process.argv.includes('--friends')
  ? await (await import('./friends.ts')).prepareFriends()
  : undefined
let gameHost = friends ? 'pending.invalid' : process.env.GAME_HOST
const bind = !friends && process.env.BIND_LOCALHOST === '1' ? 'localhost' : '127.0.0.1'
const clients = new Map<WebSocket, { id: string, actor: string, alive: boolean }>()
const token = () => randomBytes(24).toString('base64url')
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const valid = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{32,64}$/.test(value)
function session(req: IncomingMessage) {
  return req.headers.cookie?.match(/(?:^|;\s*)fish=([\w-]{32})(?:;|$)/)?.[1]
}
function originAllowed(req: IncomingMessage) {
  if (gameHost && req.headers.host !== gameHost && req.headers.host !== `${bind}:${port}`) return false
  if (!req.headers.origin) return req.method === 'GET'
  const { host, protocol } = new URL(req.headers.origin)
  return host === req.headers.host && ['http:', 'https:'].includes(protocol)
}
function send(ws: WebSocket, message: Message) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message))
}
function snapshot(ws: WebSocket, id: string, actor: string, room: Room) {
  const view = viewFor(id, room, actor)
  if (view) send(ws, { type: 'snapshot', view })
  else ws.close(4001, 'seat released')
}
function broadcast(id: string, room: Room) {
  for (const [ws, client] of clients) {
    if (client.id === id) snapshot(ws, id, client.actor, room)
  }
}
function online(id: string, actor: string) {
  return Array.from(clients.values()).some(c => c.id === id && c.actor === actor)
}
async function refreshPresence(id: string, actor: string) {
  const { room, changed } = await update(id, (state, now) => presence(state, actor, online(id, actor), now))
  if (changed) broadcast(id, room)
  return room
}

const server = createServer(async (req, res) => {
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  function reply(body: object, status = 200) {
    res.statusCode = status
    res.end(JSON.stringify(body))
  }
  try {
    if (!originAllowed(req)) return reply({ error: '来源无效' }, 403)
    const { pathname } = new URL(req.url!, 'http://localhost')
    if (gameHost && !pathname.startsWith('/api/')) {
      if ((req.method === 'GET' || req.method === 'HEAD') && await servePage(pathname, res)) return
      return reply({ error: '无效链接' }, 404)
    }
    if (pathname === '/api/health' && req.method === 'GET') {
      try {
        await pool.query('SELECT 1 FROM rooms LIMIT 1')
        return reply({ ready: true })
      } catch {
        return reply({ ready: false }, 503)
      }
    }
    const key = session(req)
    if (pathname === '/api/session' && req.method === 'GET') {
      const flags = friends || process.env.NODE_ENV === 'production' ? '; Secure' : ''
      if (!key) res.setHeader('Set-Cookie', 'fish=' + token() + '; Path=/api; HttpOnly; SameSite=Lax; Max-Age=2592000' + flags)
      return reply({ ready: true })
    }
    if (!key) return reply({ error: '会话已过期，刷新后重试' }, 401)
    const actor = digest(key)
    const parts = pathname.match(/^\/api\/rooms(?:\/([\w-]{32})(?:\/(join|reports))?)?$/)
    if (!parts) return reply({ error: '无效链接' }, 404)
    const [, id, endpoint] = parts
    if (req.method === 'GET' && id) {
      const room = await load(id)
      if (!room) return reply({ error: '邀请已失效' }, 404)
      const member = room.players.some(p => p.actor === actor)
      if (endpoint === 'reports') {
        if (!member && !room.former.some(p => p.actor === actor)) return reply({ error: '仅参与者可查看' }, 403)
        const records = await pool.query('SELECT r.number,r.report FROM rounds r JOIN score_logs s USING(room,number) WHERE r.room=$1 AND s.player=$2 ORDER BY r.number DESC', [id, actor])
        return reply({ records: records.rows })
      }
      return reply({
        owner: room.players.find(p => p.seat === room.owner)?.name,
        size: room.players.length, member, former: room.former.some(p => p.actor === actor),
        closed: room.stage === 'closed', idle: idle(room),
      })
    }
    if (req.method !== 'POST' || (id && endpoint !== 'join')) return reply({ error: '操作无效' }, 405)
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 2048) return reply({ error: '昵称过长' }, 400)
      chunks.push(chunk)
    }
    const input = JSON.parse(Buffer.concat(chunks).toString())
    const name = typeof input.name === 'string' ? input.name.trim().slice(0, 12) : ''
    if (!name || !valid(input.requestId)) return reply({ error: '请检查昵称和请求' }, 400)
    if (!id) {
      const roomId = digest(actor + input.requestId).slice(0, 32)
      const room = create(actor, name, Date.now())
      await pool.query('INSERT INTO rooms(id,state,due_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [roomId, room, due(room)])
      return reply({ id: roomId })
    }
    try {
      const { room } = await update(id, (state, now) => {
        if (state.stage === 'closed') throw new Error('邀请已失效')
        if (state.players.some(p => p.actor === actor)) return false
        join(state, actor, name, now)
        return true
      })
      broadcast(id, room)
      reply({ id })
    } catch (e) {
      const message = (e as Error).message
      reply({ error: ['本局进行中，请等待下一局', '房间已满', '邀请已失效'].includes(message) ? message : '入座失败，请重试' }, 409)
    }
  } catch {
    reply({ error: '请求失败，请稍后重试' }, 500)
  }
})

const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 })
server.on('upgrade', async (req, socket, head) => {
  try {
    const id = req.url?.match(/^\/api\/live\/([\w-]{32})$/)?.[1]
    const key = session(req)
    if (!id || !key || !req.headers.origin || !originAllowed(req)) return socket.destroy()
    const actor = digest(key)
    const room = await load(id)
    if (!room?.players.some(p => p.actor === actor)) return socket.destroy()
    sockets.handleUpgrade(req, socket, head, ws => {
      const client = { actor, id, alive: true }
      clients.set(ws, client)
      ws.on('error', () => ws.terminate())
      ws.on('pong', () => { client.alive = true })
      ws.on('close', () => {
        clients.delete(ws)
        refreshPresence(id, actor).catch(() => console.error('离线状态写入失败'))
      })
      ws.on('message', async data => {
        try {
          const command: Command = JSON.parse(data.toString())
          if (!valid(command?.commandId) || !Number.isInteger(command.roundId) || typeof command.action?.type !== 'string') {
            return ws.close(1008, 'invalid command')
          }
          const { room, changed, error } = await update(id, undefined, { command, actor })
          send(ws, { type: 'receipt', commandId: command.commandId, error })
          if (changed) broadcast(id, room)
          else snapshot(ws, id, actor, room)
        } catch { ws.terminate() }
      })
      refreshPresence(id, actor).then(room => snapshot(ws, id, actor, room)).catch(() => ws.terminate())
    })
  } catch { socket.destroy() }
})

let sweeping = false
async function deadlines() {
  if (sweeping) return
  sweeping = true
  try {
    const rows = await pool.query('SELECT id FROM rooms WHERE due_at <= $1 LIMIT 100', [Date.now()])
    for (const { id } of rows.rows) {
      try {
        const { room, changed } = await update(id)
        if (changed) broadcast(id, room)
      } catch {
        console.error('房间计时处理失败，将单独重试', digest(id).slice(0, 12))
      }
    }
  } catch { console.error('牌局计时恢复失败，将自动重试') }
  finally { sweeping = false }
}

pool.on('error', () => console.error('数据库空闲连接已断开'))
// 房间在线状态和计时器由单个进程维护，第二次开服应在恢复房间前退出。
const instance = await pool.connect()
const lock = await instance.query("SELECT pg_try_advisory_lock(hashtext('mushiyu.game-server')) AS acquired")
if (!lock.rows[0].acquired) throw new Error('此数据库已有牌局服务运行，请先停止原服务。')
instance.on('error', () => {
  console.error('牌局服务已失去数据库连接，请重新启动。')
  process.exit(1)
})
await migrate()
const open = await pool.query("SELECT id FROM rooms WHERE state->>'stage' <> 'closed'")
for (const { id } of open.rows) {
  await update(id, (room, now) => {
    for (const player of room.players) presence(room, player.actor, false, now)
    return true
  })
}
setInterval(deadlines, 200)
setInterval(async () => {
  const ids = [...new Set(Array.from(clients.values(), c => c.id))]
  if (!ids.length) return
  const result = await pool.query("SELECT id, state->>'version' AS version FROM rooms WHERE id = ANY($1)", [ids])
    .catch(() => undefined)
  const versions = new Map(result?.rows.map(row => [row.id, Number(row.version)]))
  for (const [ws, client] of clients) {
    if (!client.alive) {
      ws.terminate()
      continue
    }
    client.alive = false
    ws.ping()
    const version = versions.get(client.id)
    if (version) send(ws, { type: 'version', version })
  }
}, 10_000)
server.listen(port, bind, () => {
  console.log(`牌局服务已启动 ${bind}:${port}`)
  friends?.(port, host => { gameHost = host })
})
