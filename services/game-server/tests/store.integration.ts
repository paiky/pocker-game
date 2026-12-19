import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { migrate, pool } from '@fish/db'
import { deal, deck } from '@fish/game-rules'
import type { Card } from '@fish/game-rules'
import { create, join, presence } from '../src/room.ts'
import { load, update } from '../src/store.ts'

after(() => pool.end())

test('并发请求、结算中断回滚、重试后只生成一份战报', async () => {
  await migrate()
  const id = randomUUID()
  const room = create('owner', '房主', 0)
  join(room, 'guest', '好友', 0)
  for (const p of room.players) presence(room, p.actor, true, 0)
  const prefix: Card[] = ['♠4', '♦4', '♣3', '♠3']
  room.round = deal(room.players, 0, [...prefix, ...deck.filter(c => !prefix.includes(c))])
  room.roundId = 1
  room.stage = 'drawing'
  room.deadlineAt = Date.now() + 60_000
  const request = {
    actor: 'guest',
    command: { commandId: randomUUID(), roundId: 1, action: { type: 'draw', turn: 0, handIndex: 0 } },
  } as const
  await pool.query('INSERT INTO rooms(id,state) VALUES ($1,$2)', [id, room])
  try {
    // 故意占用本局唯一键，让最后一张牌与结算写入同时回滚。
    await pool.query("INSERT INTO rounds(room,number,report) VALUES ($1,1,'{}')", [id])
    await assert.rejects(update(id, undefined, request), { code: '23505' })
    assert.deepEqual(await load(id), room)
    await pool.query('DELETE FROM rounds WHERE room=$1', [id])
    const replies = await Promise.all(Array.from({ length: 5 }, () => update(id, undefined, request)))
    assert.equal(replies.filter(r => r.changed).length, 1)
    const saved = (await load(id))!
    assert.equal(saved.round!.cursor, 5)
    assert.equal(saved.stage, 'settled')
    assert.deepEqual(saved.result!.scores, { 0: 2, 1: -2 })
    const conflict = await update(id, undefined, {
      actor: request.actor, command: { ...request.command, action: { type: 'skip', turn: 0, handIndex: 0 } },
    })
    assert.equal(conflict.error, '指令编号冲突')
    assert.equal((await pool.query('SELECT * FROM rounds WHERE room=$1', [id])).rowCount, 1)
    const logs = await pool.query('SELECT delta FROM score_logs WHERE room=$1', [id])
    assert.equal(logs.rowCount, 2)
    assert.equal(logs.rows[0].delta + logs.rows[1].delta, 0)

    // 模拟升级前的已结算房间，依靠原战报恢复名单。迟到的重试不能覆盖取消准备。
    await pool.query("UPDATE rooms SET state = state - 'settledPlayers' WHERE id=$1", [id])
    const ready = {
      actor: 'guest', command: { commandId: randomUUID(), roundId: 1,
        action: { type: 'setReady', ready: true, readyVersion: saved.players[1].readyVersion! } },
    } as const
    const prepared = await update(id, undefined, ready)
    assert.equal(prepared.room.players[1].ready, true)
    assert.deepEqual(prepared.room.settledPlayers?.map(p => p.score), [2, -2])
    await update(id, undefined, {
      actor: 'guest', command: { ...ready.command, commandId: randomUUID(), action: { ...ready.command.action, ready: false } },
    })
    const retry = await update(id, undefined, ready)
    assert.equal(retry.changed, false)
    assert.equal(retry.room.players[1].ready, false)
  } finally {
    await pool.query('DELETE FROM rooms WHERE id=$1', [id])
  }
})
