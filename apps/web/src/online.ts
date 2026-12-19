import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import type { Action, Command, Message, TableView } from '@fish/protocol'

interface Summary {
  owner: string
  size: number
  member: boolean
  former: boolean
  closed: boolean
  idle: boolean
}
interface Report {
  number: number
  report: { players: TableView['players'], round: NonNullable<TableView['round']> }
}

function requestId() {
  const values = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(values, n => n.toString(16).padStart(2, '0')).join('')
}
async function request<T>(path: string, body?: object): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch('/api/' + path, {
      method: body ? 'POST' : 'GET',
      body: body && JSON.stringify(body),
      headers: body && { 'Content-Type': 'application/json' },
      signal: controller.signal,
    })
    if (response.status >= 500) throw new Error('暂时无法连接牌局服务')
    const value = await response.json()
    if (!response.ok) throw new Error(value.error || '请求失败')
    return value
  } finally { clearTimeout(timeout) }
}

export function onlineTable() {
  const id = location.pathname.match(/^\/r\/([\w-]+)\/?$/)?.[1]
  const link = id ? location.origin + '/r/' + id : ''
  const view = shallowRef<TableView>()
  const summary = ref<Summary>()
  const name = ref(localStorage.getItem('nickname') || '牌友' + Math.floor(Math.random() * 9000 + 1000))
  const status = ref('')
  const joining = ref(false)
  const connected = ref(false)
  const pending = shallowRef<Command>()
  const busy = computed(() => !connected.value || !!pending.value)
  const reports = shallowRef<Report[]>([])
  const recent = ref('')
  function forgetRoom() {
    if (localStorage.getItem('lastRoom') === id) localStorage.removeItem('lastRoom')
  }
  async function checkRecent() {
    const saved = localStorage.getItem('lastRoom')
    recent.value = ''
    if (!saved || !/^[\w-]{32}$/.test(saved)) return
    try {
      const info = await request<Summary>('rooms/' + saved)
      if (info.member && !info.closed) recent.value = '/r/' + saved
    } catch { /* 练习桌可离线使用 */ }
  }
  const offset = ref(0)
  let creation = requestId()
  let attempt = 0
  let socket: WebSocket | undefined
  let timer: ReturnType<typeof setTimeout>
  let watchdog: ReturnType<typeof setTimeout>
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let retries = 0
  let disposed = false
  let session: Promise<unknown> | undefined
  function ready() {
    session ??= request('session').catch(error => {
      session = undefined
      throw error
    })
    return session
  }
  function reconnect() {
    connected.value = false
    status.value = '正在重连…'
    clearTimeout(watchdog)
    clearTimeout(timer)
    if (!disposed) timer = setTimeout(enter, Math.min(3000, 400 * 2 ** retries++))
  }
  async function enter() {
    if (!id || disposed || joining.value) return
    const current = ++attempt
    clearTimeout(timer)
    try {
      await ready()
      const info = await request<Summary>('rooms/' + id)
      if (current !== attempt || joining.value || connected.value || disposed) return
      summary.value = info
      if (!info.member) {
        forgetRoom()
        view.value = undefined
        pending.value = undefined
        status.value = ''
        if (!info.closed) timer = setTimeout(enter, 2500)
        return
      }
      connect()
    } catch (error) {
      if (current !== attempt || disposed) return
      if ((error as Error).message === '邀请已失效' || id.length !== 32) status.value = '邀请已失效'
      else reconnect()
    }
  }
  function connect() {
    if (disposed || !id || socket && socket.readyState <= 1) return
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(protocol + '//' + location.host + '/api/live/' + id)
    socket = ws
    watchdog = setTimeout(() => ws.close(), 8000)
    let lastSeen = Date.now()
    ws.onmessage = event => {
      if (socket !== ws) return
      lastSeen = Date.now()
      if (event.data === 'pong') return
      const msg: Message = JSON.parse(event.data)
      if (msg.type === 'receipt' && msg.commandId === pending.value?.commandId) {
        clearTimeout(watchdog)
        pending.value = undefined
        status.value = msg.error || ''
      }
      if (msg.type === 'version' && msg.version > (view.value?.version ?? 0)) resume()
      if (msg.type !== 'snapshot') return
      if (!connected.value) {
        if (msg.heartbeat) {
          heartbeat = setInterval(() => {
            if (socket !== ws || ws.readyState !== WebSocket.OPEN) return
            if (Date.now() - lastSeen > 30_000) return resume()
            ws.send('ping')
          }, 12_000)
        }
        connected.value = true
        retries = 0
        status.value = ''
        clearTimeout(watchdog)
        if (pending.value) send(pending.value)
      }
      if (msg.view.version < (view.value?.version ?? 0)) return
      if (msg.view.stage === 'closed') {
        clearInterval(heartbeat)
        forgetRoom()
      } else if (!view.value) localStorage.setItem('lastRoom', msg.view.roomId)
      offset.value = msg.view.serverTime - Date.now()
      view.value = msg.view
    }
    ws.onclose = event => {
      if (socket !== ws || disposed) return
      clearInterval(heartbeat)
      if (event.code === 4001) {
        forgetRoom()
        location.replace('/')
        return
      }
      reconnect()
    }
  }
  function send(command: Command) {
    pending.value = command
    socket!.send(JSON.stringify(command))
    watchdog = setTimeout(() => socket?.close(), 5000)
  }
  function submit(action: Action) {
    if (!view.value || busy.value || socket?.readyState !== WebSocket.OPEN) return
    status.value = ''
    send({ commandId: requestId(), roundId: view.value.roundId, action })
  }
  async function sit() {
    if (joining.value || !name.value.trim()) return
    attempt++
    status.value = ''
    clearTimeout(timer)
    joining.value = true
    try {
      await ready()
      const route = id ? 'rooms/' + id + '/join' : 'rooms'
      const created = await request<{ id: string }>(route, {
        name: name.value, requestId: creation,
      })
      localStorage.setItem('nickname', name.value.trim())
      if (!id) {
        location.assign('/r/' + created.id)
        return
      }
      if (summary.value) summary.value.member = true
      connect()
    } catch (error) {
      status.value = error instanceof TypeError || error instanceof DOMException
        ? '连接超时，请检查网络后重试' : (error as Error).message
      if (id) timer = setTimeout(enter, 2500)
    }
    joining.value = false
  }
  async function history() {
    try {
      const data = await request<{ records: Report[] }>('rooms/' + id + '/reports')
      reports.value = data.records
    } catch { status.value = '战报读取失败' }
  }
  function offline() {
    clearInterval(heartbeat)
    attempt++
    clearTimeout(timer)
    clearTimeout(watchdog)
    connected.value = false
    status.value = '网络已断开，恢复后自动回桌'
    socket?.close()
    socket = undefined
  }
  function resume() {
    if (document.hidden || !id || disposed || !navigator.onLine) return
    clearInterval(heartbeat)
    socket?.close()
    socket = undefined
    connected.value = false
    clearTimeout(watchdog)
    void enter()
  }
  function restore(event: PageTransitionEvent) {
    if (!event.persisted) return
    if (id) resume()
    else if (location.pathname === '/') {
      joining.value = false
      creation = requestId()
      session = undefined
      void checkRecent()
    }
  }
  window.addEventListener('pageshow', restore)
  if (id) {
    void enter()
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    window.addEventListener('offline', offline)
  } else if (location.pathname === '/') {
    if (new URLSearchParams(location.hash.slice(1)).has('host')) window.history.replaceState(null, '', '/')
    void checkRecent()
  }
  onBeforeUnmount(() => {
    disposed = true
    clearInterval(heartbeat)
    socket?.close()
    clearTimeout(timer)
    clearTimeout(watchdog)
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('online', resume)
    window.removeEventListener('offline', offline)
    window.removeEventListener('pageshow', restore)
  })
  return {
    id, view, link, recent, name, summary, connected, joining, busy, status, reports, offset,
    sit, submit, history,
  }
}
