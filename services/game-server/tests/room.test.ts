import assert from 'node:assert/strict'
import { test } from 'node:test'
import { action, create, join, presence, tick, viewFor } from '../src/room.ts'
import type { Room } from '../src/room.ts'
import { currentHand, deal, deck, needsChoice, recommend } from '@fish/game-rules'
import type { Card } from '@fish/game-rules'

function prepare(count: number) {
  const room = create('p0', '房主', 0)
  for (let i = 1; i < count; i++) join(room, 'p' + i, '好友' + i, 0)
  for (const p of room.players) {
    presence(room, p.actor, true, 0)
    if (p.seat !== room.dealer) action(room, p.actor, 0, { type: 'setGroups', groups: 3 }, 0)
  }
  readyAll(room)
  return room
}

function readyAll(room: Room) {
  for (const p of room.players) {
    if (p.seat !== room.owner) {
      action(room, p.actor, room.roundId, { type: 'setReady', ready: true, readyVersion: p.readyVersion ?? 0 }, 0)
    }
  }
}

function playRound(room: Room) {
  const oldScores = room.players.map(p => p.score)
  const id = room.roundId
  action(room, 'p0', id, { type: 'start' }, 100)
  assert.throws(() => action(room, 'p0', id, { type: 'start' }, 100))
  tick(room, room.deadlineAt!)
  let remaining = 20
  while (room.stage !== 'settled') {
    assert.ok(remaining-- > 0)
    const round = room.round!
    const hand = currentHand(round)
    if (!hand) {
      const pending = round.hands.find(needsChoice)!
      action(room, 'p' + pending.seat, id + 1,
        { type: 'confirm', handIndex: pending.handIndex, substitutions: recommend(pending.cards) }, 3000)
      continue
    }
    const move = { type: 'draw', turn: round.turn, handIndex: hand.handIndex } as const
    const actor = 'p' + hand.seat
    const other = 'p' + ((hand.seat + 1) % room.players.length)
    assert.throws(() => action(room, other, id + 1, move, 3000))
    action(room, actor, id + 1, move, 3000)
    assert.throws(() => action(room, actor, id + 1, move, 3000))
  }
  assert.equal(room.result!.results.length, (room.players.length - 1) * 3)
  assert.equal(room.players.reduce((sum, p) => sum + p.score, 0), 0)
  for (const p of room.players) {
    assert.equal(p.score, oldScores[p.seat] + room.result!.scores[p.seat])
  }
}

for (const count of [2, 3, 4, 5, 6]) {
  const times = count === 6 ? 23 : 3
  test(count + ' 人房连续 ' + times + ' 局，轮换庄家并核对积分', () => {
    const room = prepare(count)
    for (let i = 0; i < times; i++) {
      action(room, 'p0', i, { type: 'setDealer', seat: i % count }, 0)
      const previous = room.players.find(p => p.seat !== room.dealer && p.groups === 1)
      if (previous) action(room, previous.actor, i, { type: 'setGroups', groups: 3 }, 0)
      readyAll(room)
      playRound(room)
    }
    action(room, 'p0', times, { type: 'close' }, 0)
    assert.throws(() => action(room, 'p0', times, { type: 'start' }, 0))
  })
}

test('超时、服务恢复、选鬼牌与展示范围', () => {
  let room = prepare(2)
  action(room, 'p0', 0, { type: 'start' }, 0)
  const opening: Card[] = ['♥3', '♦4', '♠3', '鬼甲', '♣K', '♣A', '♠4', '♣4']
  room.round = deal(room.players, 0, [...opening, ...deck.filter(c => !opening.includes(c))])
  tick(room, room.deadlineAt!)
  action(room, 'p1', 1, { type: 'skip', turn: 0, handIndex: 0 }, 3000)
  const deadline = room.deadlineAt!
  action(room, 'p1', 1, { type: 'confirm', handIndex: 0, substitutions: { 1: '♥6' } }, 5000)
  assert.equal(room.deadlineAt, deadline)
  const publicView = JSON.stringify(viewFor('id', room, 'p0'))
  for (const hidden of ['♠3', '鬼甲', '♥6', 'deck', 'actor', '♣K', '♣A']) assert(!publicView.includes(hidden))
  assert(publicView.includes('♠4'))
  assert.equal(viewFor('id', room, 'stranger'), undefined)
  assert.throws(() => join(room, 'p2', '新玩家', 4000))
  room = JSON.parse(JSON.stringify(room))
  assert.equal(tick(room, deadline - 1), false)
  assert.equal(tick(room, deadline), true)
  assert.equal(tick(room, deadline), false)
  tick(room, room.deadlineAt!)
  assert.equal(room.stage, 'settled')
  join(room, 'p2', '新玩家', deadline + 1)
  assert.equal(viewFor('id', room, 'p2')?.round, undefined)
})

test('房主移交、离席后保留积分与满座限制', () => {
  const room = prepare(6)
  assert.throws(() => join(room, 'p6', '超员', 0))
  playRound(room)
  const score = room.players[0].score
  presence(room, 'p0', false, 1000)
  tick(room, 60999)
  assert.equal(room.owner, 0)
  tick(room, 61000)
  assert.equal(room.owner, 1)
  assert.equal(room.dealer, 0)
  action(room, 'p1', 1, { type: 'release', seat: 0 }, 61001)
  join(room, 'p0', '房主', 61002)
  assert.equal(room.players[0].score, score)
  assert.equal(room.owner, 1)
})

test('局中离线保留名单，禁止释放和代操作，全员离线仍完成补选与记分', () => {
  const room = prepare(2)
  action(room, 'p0', 0, { type: 'start' }, 0)
  const prefix: Card[] = ['♥3', '♦4', '♠3', '鬼甲', '♣K', '♣A', '♠4', '♣4']
  room.round = deal(room.players, 0, [...prefix, ...deck.filter(c => !prefix.includes(c))])
  tick(room, room.deadlineAt!)
  presence(room, 'p1', false, 1000)
  assert.throws(() => action(room, 'p1', 1, { type: 'draw', turn: 0, handIndex: 0 }, 1200))
  assert.throws(() => action(room, 'p0', 1, { type: 'release', seat: 1 }, 62000))
  assert.throws(() => action(room, 'p0', 1, { type: 'close' }, 62000))
  presence(room, 'p0', false, 1500)
  for (let i = 0; i < 4; i++) tick(room, room.deadlineAt!)
  assert.equal(room.stage, 'settled')
  assert.equal(room.round!.hands[1].autoChosen, true)
  assert.equal(room.players.length, 2)
  assert.equal(room.players[0].score + room.players[1].score, 0)
  assert.equal(room.result!.results.length, 3)
  presence(room, 'p1', true, 70000)
  assert.deepEqual(viewFor('room', room, 'p1')?.round?.settlement, room.result)
})

test('离线座位仅向房主显示可释放时间，换庄后房主可重新坐庄', () => {
  const room = prepare(3)
  action(room, 'p0', 0, { type: 'setDealer', seat: 1 }, 100)
  presence(room, 'p2', false, 2500)
  const countdown = (actor: string) => viewFor('id', room, actor)?.players[2].releasableAt
  assert.equal(countdown('p0'), 62500)
  assert.equal(countdown('p1'), undefined)
  assert.throws(() => action(room, 'p0', 0, { type: 'release', seat: 2 }, 62499))
  presence(room, 'p2', true, 62499)
  assert.equal(countdown('p0'), undefined)
  action(room, 'p0', 0, { type: 'setDealer', seat: 0 }, 63000)
  assert.equal(room.dealer, 0)
  assert.equal(viewFor('id', room, 'p1')?.players[1].groups, 3)
})

test('首局默认准备，取消和改组只影响本人，换庄后仅房主可开局', () => {
  const room = create('p0', '房主', 0)
  join(room, 'p1', '玩家', 0)
  join(room, 'p2', '好友', 0)
  for (const member of room.players) presence(room, member.actor, true, 0)
  assert.ok(room.players.every(p => p.ready))
  const ready = { type: 'setReady', ready: true, readyVersion: room.players[1].readyVersion! } as const
  action(room, 'p1', 0, { ...ready, ready: false }, 0)
  assert.throws(() => action(room, 'p0', 0, { type: 'start' }, 0), /准备/)
  action(room, 'p1', 0, ready, 0)
  action(room, 'p1', 0, { type: 'setGroups', groups: 2 }, 0)
  assert.equal(room.players[1].ready, false)
  assert.equal(room.players[2].ready, true)
  assert.throws(() => action(room, 'p1', 0, ready, 0), /更新/)
  readyAll(room)
  action(room, 'p1', 0, { type: 'setGroups', groups: 2 }, 0)
  assert.equal(room.players[1].ready, true)
  action(room, 'p0', 0, { type: 'setDealer', seat: 1 }, 0)
  assert.ok(room.players.every(p => !p.ready))
  readyAll(room)
  assert.throws(() => action(room, 'p1', 0, { type: 'start' }, 0), /房主/)
  presence(room, 'p1', false, 10)
  assert.throws(() => action(room, 'p0', 0, { type: 'start' }, 10), /在线/)
  presence(room, 'p1', true, 20)
  action(room, 'p0', 0, { type: 'start' }, 20)
  assert.equal(room.roundId, 1)
})

test('旧房间缺少准备字段，首局可开，后续需确认，换座不改复盘', () => {
  const room = prepare(3)
  for (const p of room.players) delete p.ready
  playRound(room)
  assert.ok(room.players.every(p => !p.ready))
  for (const p of room.players) delete p.ready
  assert.throws(() => action(room, 'p0', 1, { type: 'start' }, 0), /准备/)
  const players = viewFor('id', room, 'p1')!.settledPlayers
  readyAll(room)
  action(room, 'p0', 1, { type: 'leave' }, 0)
  assert.equal(room.owner, 1)
  assert.equal(room.dealer, 1)
  assert.equal(room.players[1].ready, false)
  join(room, 'p3', '新好友', 0)
  presence(room, 'p3', true, 0)
  assert.equal(room.players[0].ready, false)
  assert.deepEqual(viewFor('id', room, 'p1')!.settledPlayers, players)
  assert.equal(viewFor('id', room, 'p3')!.settledPlayers, undefined)
  readyAll(room)
  action(room, 'p1', 1, { type: 'start' }, 0)
  assert.equal(room.settledPlayers, undefined)
})
