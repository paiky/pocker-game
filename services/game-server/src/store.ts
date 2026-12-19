import { pool, transaction } from '@fish/db'
import type { Transaction } from '@fish/db'
import type { Command } from '@fish/protocol'
import { applyCommand, due, settlementReport, tick } from './room.ts'
import type { Room } from './room.ts'

export { due }

export async function load(id: string) {
  const result = await pool.query('SELECT state FROM rooms WHERE id = $1', [id])
  return result.rows[0]?.state as Room | undefined
}

async function writeReport(client: Transaction, id: string, room: Room) {
  const { deltas, report } = settlementReport(id, room)
  await client.query('INSERT INTO rounds(room, number, report) VALUES ($1, $2, $3)', [id, room.roundId, report])
  for (const player of room.players) {
    await client.query('INSERT INTO score_logs(room, number, player, delta, total) VALUES ($1, $2, $3, $4, $5)',
      [id, room.roundId, player.actor, deltas[player.seat], player.score])
  }
}

type Change = (room: Room, now: number) => boolean
export async function update(id: string, change?: Change, request?: { actor: string, command: Command }) {
  return transaction(async client => {
    const row = await client.query('SELECT state FROM rooms WHERE id=$1 FOR UPDATE', [id])
    const room: Room | undefined = row.rows[0]?.state
    if (!room) throw new Error('邀请已失效')
    // 旧房间只有战报保存了当局名单，首次恢复时补齐复盘快照。
    if (room.stage === 'settled' && !room.settledPlayers) {
      const report = await client.query("SELECT report->'players' AS players FROM rounds WHERE room=$1 AND number=$2", [id, room.roundId])
      room.settledPlayers = report.rows[0]?.players
    }
    const originalStage = room.stage
    const now = Date.now()
    let changed = tick(room, now)
    if (originalStage !== 'settled' && room.stage === 'settled') await writeReport(client, id, room)
    const settled = !!room.result
    let error: string | undefined
    if (request) {
      const { actor, command } = request
      const key = [id, actor, command.commandId, command]
      const existing = await client.query('SELECT error, request = $4::jsonb AS same FROM commands WHERE room=$1 AND actor=$2 AND id=$3', key)
      if (existing.rowCount) {
        error = existing.rows[0].same ? existing.rows[0].error : '指令编号冲突'
      } else if (originalStage === 'closed') {
        error = '房间已结束'
      } else {
        error = applyCommand(room, actor, command, now)
        if (!error) changed = true
        await client.query('INSERT INTO commands(room, actor, id, request, error, version) VALUES ($1,$2,$3,$4,$5,$6)',
          [...key, error, room.version + Number(changed)])
      }
    }
    if (change && change(room, now)) changed = true
    if (changed) {
      room.version++
      if (!settled && room.result) await writeReport(client, id, room)
      await client.query('UPDATE rooms SET state=$2, due_at=$3, updated_at=now() WHERE id=$1', [id, room, due(room)])
    }
    return { room, changed, error }
  })
}
