import { applyCommand, create, due, idle, join, presence, settlementReport, tick, viewFor } from '../game-server/src/room.ts'
import type { Room } from '../game-server/src/room.ts'
import type { Command, Message } from '../../packages/protocol/src/index.ts'

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function send(socket: WebSocket, message: Message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}

interface Connection {
  actor: string
  id: string
  connectedAt: number
}

export class GameRoom implements DurableObject {
  private readonly ctx: DurableObjectState
  private readonly sql: SqlStorage

  constructor(ctx: DurableObjectState) {
    this.ctx = ctx
    this.sql = ctx.storage.sql
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  private load(): Room | undefined {
    if (!this.sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='room'").toArray().length) return
    return JSON.parse(this.sql.exec<{ state: string }>('SELECT state FROM room').one().state)
  }

  private initialize(id: string, actor: string, name: string) {
    const room = create(actor, name, Date.now())
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(`
        CREATE TABLE room (id TEXT PRIMARY KEY, state TEXT NOT NULL);
        CREATE TABLE commands (actor TEXT, id TEXT, request TEXT, error TEXT, PRIMARY KEY(actor, id));
        CREATE TABLE rounds (number INTEGER PRIMARY KEY, report TEXT NOT NULL);
        CREATE TABLE scores (actor TEXT, number INTEGER, delta INTEGER, total INTEGER, PRIMARY KEY(actor, number));
      `)
      this.sql.exec('INSERT INTO room VALUES (?, ?)', id, JSON.stringify(room))
    })
    this.schedule(room)
  }

  private report(id: string, room: Room) {
    const { report, deltas } = settlementReport(id, room)
    this.sql.exec('INSERT INTO rounds VALUES (?, ?)', room.roundId, JSON.stringify(report))
    for (const player of room.players) {
      this.sql.exec('INSERT INTO scores VALUES (?, ?, ?, ?)', player.actor, room.roundId, deltas[player.seat], player.score)
    }
  }

  private command(room: Room, actor: string, command: Command, now: number) {
    const request = JSON.stringify(command)
    const [existing] = this.sql.exec<{ request: string, error: string | null }>(
      'SELECT request, error FROM commands WHERE actor=? AND id=?', actor, command.commandId).toArray()
    if (existing) {
      const error = existing.request === request ? existing.error ?? undefined : '指令编号冲突'
      return { changed: false, error }
    }
    if (room.stage === 'closed') return { changed: false, error: '房间已结束' }
    const error = applyCommand(room, actor, command, now)
    this.sql.exec('INSERT INTO commands VALUES (?, ?, ?, ?)', actor, command.commandId, request, error ?? null)
    return { changed: !error, error }
  }

  private schedule(room: Room) {
    const deadline = due(room)
    const storage = this.ctx.storage
    // 活跃桌定期清理失联连接，空桌仅保留牌局截止时间和房主交接计时。
    const online = room.stage !== 'closed' && room.players.some(player => player.online)
    const next = online ? Math.min(deadline ?? Infinity, Date.now() + 45_000) : deadline
    this.ctx.waitUntil(next === null ? storage.deleteAlarm() : storage.setAlarm(next))
  }

  private snapshot(socket: WebSocket, room: Room) {
    const { id, actor }: Connection = socket.deserializeAttachment()
    const view = viewFor(id, room, actor)
    if (view) send(socket, { type: 'snapshot', view, heartbeat: room.stage !== 'closed' })
    else socket.close(4001, 'seat released')
  }

  private update(id: string, room: Room, request?: { socket: WebSocket, command: Command }, joining?: { actor: string, name: string }) {
    const now = Date.now()
    const sockets = this.ctx.getWebSockets().filter(socket => socket.readyState === WebSocket.OPEN)
    const online = new Set<string>()
    for (const socket of sockets) {
      const { actor, connectedAt }: Connection = socket.deserializeAttachment()
      const last = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? connectedAt
      if (now - last > 45_000) socket.close(4000, 'timeout')
      else online.add(actor)
    }
    let error: string | undefined
    let changed = false
    this.ctx.storage.transactionSync(() => {
      for (const player of room.players) {
        if (presence(room, player.actor, online.has(player.actor), now)) changed = true
      }
      const wasSettled = !!room.result
      if (tick(room, now)) changed = true
      if (!wasSettled && room.result) this.report(id, room)
      if (joining && !room.players.some(p => p.actor === joining.actor)) {
        try {
          join(room, joining.actor, joining.name, now)
          changed = true
        } catch (reason) {
          if (reason instanceof Error && ['本局进行中，请等待下一局', '房间已满'].includes(reason.message)) {
            error = reason.message
          } else throw reason
        }
      }
      if (request) {
        const { actor }: Connection = request.socket.deserializeAttachment()
        const settled = !!room.result
        const result = this.command(room, actor, request.command, now)
        error = result.error
        if (result.changed) changed = true
        if (!settled && room.result) this.report(id, room)
      }
      if (changed) {
        room.version++
        this.sql.exec('UPDATE room SET state=?', JSON.stringify(room))
      }
    })
    if (changed || (!request && !joining)) this.schedule(room)
    if (request) send(request.socket, { type: 'receipt', commandId: request.command.commandId, error })
    if (changed) {
      for (const socket of sockets) this.snapshot(socket, room)
    } else if (request) this.snapshot(request.socket, room)
    return { changed, error }
  }

  async fetch(request: Request) {
    const id = request.headers.get('X-Room')!
    const actor = request.headers.get('X-Actor')!
    const path = new URL(request.url).pathname
    const input = request.method === 'POST' ? await request.json<{ name: string }>() : undefined
    const room = this.load()
    if (input && path === '/api/rooms') {
      if (!room) this.initialize(id, actor, input.name)
      return reply({ id })
    }
    if (!room) return reply({ error: '邀请已失效' }, 404)
    if (input) {
      if (room.stage === 'closed') return reply({ error: '邀请已失效' }, 409)
      const { error } = this.update(id, room, undefined, { actor, name: input.name })
      return error ? reply({ error }, 409) : reply({ id })
    }
    const member = room.players.some(p => p.actor === actor)
    const former = room.former.some(p => p.actor === actor)
    if (path.endsWith('/reports')) {
      if (!member && !former) return reply({ error: '仅参与者可查看' }, 403)
      const rows = this.sql.exec<{ number: number, report: string }>(
        'SELECT number, report FROM rounds JOIN scores USING(number) WHERE actor=? ORDER BY number DESC', actor)
      return reply({ records: rows.toArray().map(row => ({ number: row.number, report: JSON.parse(row.report) })) })
    }
    if (request.headers.get('Upgrade') === 'websocket') {
      if (!member) return reply({ error: '请先入座' }, 403)
      const [client, server] = Object.values(new WebSocketPair())
      this.ctx.acceptWebSocket(server)
      server.serializeAttachment({ id, actor, connectedAt: Date.now() })
      if (!this.update(id, room).changed) this.snapshot(server, room)
      return new Response(null, { status: 101, webSocket: client })
    }
    return reply({ owner: room.players.find(p => p.seat === room.owner)?.name, size: room.players.length,
      member, former, closed: room.stage === 'closed', idle: idle(room) })
  }

  webSocketMessage(socket: WebSocket, data: string | ArrayBuffer) {
    if (typeof data !== 'string' || data.length > 4096 || new TextEncoder().encode(data).length > 4096) return socket.close(1009, 'invalid size')
    let command: Command
    try { command = JSON.parse(data) } catch { return socket.close(1008, 'invalid command') }
    if (typeof command?.commandId !== 'string' || !/^[\w-]{32,64}$/.test(command.commandId) ||
        !Number.isInteger(command.roundId) || typeof command.action?.type !== 'string') {
      return socket.close(1008, 'invalid command')
    }
    const { id }: Connection = socket.deserializeAttachment()
    this.update(id, this.load()!, { socket, command })
  }

  webSocketClose(socket: WebSocket) {
    const { id }: Connection = socket.deserializeAttachment()
    this.update(id, this.load()!)
  }

  webSocketError(socket: WebSocket) {
    socket.close(1011, 'socket error')
    this.webSocketClose(socket)
  }

  alarm() {
    const room = this.load()
    if (!room) return
    const { id } = this.sql.exec<{ id: string }>('SELECT id FROM room').one()
    this.update(id, room)
  }
}

export default { fetch: () => new Response(null, { status: 404 }) }
