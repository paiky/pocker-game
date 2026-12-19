import { randomInt } from 'node:crypto'
import { deal, defaultLimits, expire, phase, play, settle, shuffle } from '@fish/game-rules'
import type { Round, Settlement } from '@fish/game-rules'
import { projectRound } from '@fish/protocol'
import type { Action, Command, Player, Stage, TableView } from '@fish/protocol'

interface Member extends Player {
  actor: string
  firstRound: number
  offlineSince: number | null
}

export interface Room {
  version: number
  players: Member[]
  former: Member[]
  owner: number
  dealer: number
  stage: Stage
  roundId: number
  round?: Round
  result?: Settlement
  settledPlayers?: Player[]
  limits?: typeof defaultLimits
  deadlineAt: number | null
  handoverAt: number | null
}

const grace = 60_000
export function idle(room: Room) {
  return room.stage === 'lobby' || room.stage === 'settled'
}

export function create(actor: string, name: string, now: number): Room {
  const room: Room = {
    players: [], former: [], owner: 0, dealer: 0, version: 1, roundId: 0, stage: 'lobby',
    deadlineAt: null, handoverAt: null,
  }
  join(room, actor, name, now)
  return room
}

export function join(room: Room, actor: string, name: string, now: number) {
  if (room.players.some(p => p.actor === actor)) return
  if (!idle(room)) throw new Error('本局进行中，请等待下一局')
  if (room.players.length >= 6) throw new Error('房间已满')
  const former = room.former.find(p => p.actor === actor)
  let nickname = former?.name ?? name
  let number = 2
  while ([...room.players, ...room.former].some(p => p.actor !== actor && p.name === nickname)) {
    nickname = name.slice(0, 9) + '·' + number++
  }
  let seat = 0
  while (room.players.some(p => p.seat === seat)) seat++
  room.players.push({
    actor, seat, name: nickname, score: former?.score ?? 0,
    online: false, groups: 1, offlineSince: now, firstRound: room.roundId + 1,
    ready: room.roundId === 0, readyVersion: room.version,
  })
  room.former = room.former.filter(p => p.actor !== actor)
  room.players.sort((a, b) => a.seat - b.seat)
  if (room.owner < 0) room.owner = seat
  if (room.dealer < 0) room.dealer = seat
  if (seat === room.owner) room.handoverAt = now + grace
}

function prepared(room: Room, player: Member) {
  return player.ready ?? (room.roundId === 0)
}

function resetReady(player: Member) {
  player.ready = false
  // 只让受改组或换庄影响的旧确认失效，允许其他座位同时准备。
  player.readyVersion = (player.readyVersion ?? 0) + 1
}

function setDealer(room: Room, seat: number) {
  if (room.dealer === seat) return
  room.dealer = seat
  room.players.forEach(resetReady)
}

function transfer(room: Room) {
  const next = room.players.find(p => p.online)
  if (next && room.owner !== next.seat) {
    const previous = room.players.find(p => p.seat === room.owner)
    if (previous) resetReady(previous)
    room.owner = next.seat
  }
  room.handoverAt = null
}

export function presence(room: Room, actor: string, online: boolean, now: number) {
  const member = room.players.find(p => p.actor === actor)
  if (!member || room.stage === 'closed' || member.online === online) return false
  member.online = online
  member.offlineSince = online ? null : now
  if (member.seat === room.owner) room.handoverAt = online ? null : now + grace
  const owner = room.players.find(p => p.seat === room.owner)
  if (!owner?.online && !room.handoverAt) transfer(room)
  if (room.dealer < 0 && room.owner >= 0) room.dealer = room.owner
  return true
}

function leave(room: Room, member: Member) {
  room.former.push(member)
  room.players = room.players.filter(p => p !== member)
  if (room.owner === member.seat) {
    room.owner = -1
    transfer(room)
  }
  if (room.dealer === member.seat) setDealer(room, room.owner)
  if (!room.players.length) {
    room.stage = 'closed'
    room.handoverAt = null
  }
}

function advance(room: Room, now: number) {
  const round = room.round!
  const next = phase(round)
  room.stage = next
  if (next === 'settling') {
    room.result = settle(round)
    for (const player of room.players) player.score += room.result.scores[player.seat]
    room.settledPlayers = room.players.map(({ name, seat, score, groups, online }) => ({
      name, seat, score, online, groups: seat === room.dealer ? 1 : groups,
    }))
    room.stage = 'settled'
    room.deadlineAt = null
  } else {
    room.deadlineAt = now + (room.limits ?? defaultLimits)[next]
  }
}

export function tick(room: Room, now: number) {
  let changed = false
  if (room.handoverAt !== null && room.handoverAt <= now) {
    transfer(room)
    changed = true
  }
  if (room.deadlineAt !== null && now >= room.deadlineAt) {
    if (room.stage !== 'dealing') room.round = expire(room.round!)
    advance(room, now)
    changed = true
  }
  return changed
}

export function action(room: Room, actor: string, roundId: number, move: Action, now: number) {
  const player = room.players.find(p => p.actor === actor)
  if (!player || room.stage === 'closed') throw new Error('房间已结束或席位已释放')
  if (room.roundId !== roundId) throw new Error('本局已更新')
  if (room.stage === 'drawing' || room.stage === 'choosing') {
    if (!player.online) throw new Error('重新连接后才能行动')
    if (move.type !== 'draw' && move.type !== 'skip' && move.type !== 'confirm') throw new Error('请等待本局结束')
    room.round = play(room.round!, player.seat, move)
    // 其他组确认鬼牌不能重置正在行动的玩家的计时。
    if (move.type !== 'confirm' || phase(room.round) === 'settling') advance(room, now)
    return
  }
  if (!idle(room)) throw new Error('当前暂时无法操作')
  const owner = player.seat === room.owner
  switch (move.type) {
    case 'start': {
      if (!owner) throw new Error('只有房主可以开局')
      if (room.players.length < 2 || room.players.some(p => !p.online)) throw new Error('至少两人入座，且所有玩家需在线')
      if (room.players.some(p => p.seat !== room.owner && !prepared(room, p))) throw new Error('请等待其他玩家准备')
      const seats = room.players.map(p => ({ seat: p.seat, groups: p.seat === room.dealer ? 1 : p.groups }))
      room.round = deal(seats, room.dealer, shuffle(limit => randomInt(limit)))
      room.limits = { ...defaultLimits }
      room.roundId++
      room.result = undefined
      room.settledPlayers = undefined
      room.players.forEach(resetReady)
      room.stage = 'dealing'
      room.deadlineAt = now + room.round.cursor * 40 + 300
      break
    }
    case 'setReady':
      if (!player.online || owner || typeof move.ready !== 'boolean') throw new Error('当前无法准备')
      if (move.readyVersion !== (player.readyVersion ?? 0)) throw new Error('牌桌设置已更新，请重新确认')
      player.ready = move.ready
      break
    case 'setGroups':
      if (room.dealer === player.seat || ![1, 2, 3].includes(move.groups)) throw new Error('组数无效')
      if (player.groups !== move.groups) {
        player.groups = move.groups
        resetReady(player)
      }
      break
    case 'setDealer':
      if (!owner || !room.players.some(p => p.seat === move.seat)) throw new Error('无法指定该玩家')
      setDealer(room, move.seat)
      break
    case 'close':
      if (!owner) throw new Error('只有房主可以结束房间')
      room.stage = 'closed'
      room.handoverAt = null
      break
    case 'leave':
      leave(room, player)
      break
    case 'release': {
      const target = room.players.find(p => p.seat === move.seat)
      if (!owner || !target || target.offlineSince === null || now < target.offlineSince + grace) {
        throw new Error('仅房主可释放离线满 60 秒的座位')
      }
      leave(room, target)
      break
    }
    default:
      throw new Error('行动已结束')
  }
}

export function standings(room: Room) {
  return [...room.players, ...room.former].map(({ name, score }) => ({ name, score }))
}

export function viewFor(id: string, room: Room, actor: string): TableView | undefined {
  const member = room.players.find(p => p.actor === actor)
  if (!member) return
  const { owner, dealer, version, stage, roundId, deadlineAt } = room
  const participated = (member.firstRound ?? 1) <= roundId
  return {
    roomId: id, version, me: member.seat, owner, dealer, stage, roundId, deadlineAt, serverTime: Date.now(),
    settledPlayers: participated ? room.settledPlayers : undefined,
    players: room.players.map(p => ({
      name: p.name, score: p.score, seat: p.seat, groups: p.seat === dealer ? 1 : p.groups, online: p.online,
      ready: prepared(room, p), readyVersion: p.readyVersion ?? 0,
      releasableAt: p.offlineSince != null && member.seat === owner && idle(room) ? p.offlineSince + grace : undefined,
    })),
    standings: standings(room),
    round: room.round && participated ? projectRound(room.round, member.seat, room.result) : undefined,
  }
}

export function due(room: Room) {
  const times = [room.deadlineAt, room.handoverAt].filter(n => n !== null)
  return times.length ? Math.min(...times) : null
}

export function settlementReport(id: string, room: Room) {
  const deltas = room.result!.scores
  if (Object.values(deltas).reduce((a, b) => a + b) !== 0) throw new Error('结算校验失败')
  const snapshot = viewFor(id, room, room.players[0].actor)!
  const report = { rules: room.round!.rules, players: snapshot.players, round: snapshot.round }
  return { deltas, report }
}

export function applyCommand(room: Room, actor: string, command: Command, now: number) {
  const candidate = structuredClone(room)
  try {
    action(candidate, actor, command.roundId, command.action, now)
    Object.assign(room, candidate)
  } catch (reason) {
    return reason instanceof Error ? reason.message : '操作无效'
  }
}
