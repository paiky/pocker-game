import assert from 'node:assert/strict'
import { test } from 'node:test'
import { currentHand, deal, deck, expire, phase, play, recommend, settle } from '../src/index.ts'
import type { Card, Round } from '../src/index.ts'
import { projectRound } from '../../protocol/src/index.ts'

const seats = [{ seat: 0, groups: 1 }, { seat: 1, groups: 3 }]
function ordered(...prefix: Card[]) {
  return [...prefix, ...deck.filter(c => !prefix.includes(c))]
}
const fixture = deal(seats, 0, ordered('♥3', '♦4', '♠3', '♦3', '♣K', '♣A', '♠4', '♣4', '鬼甲'))

function act(round: Round, type: 'skip' | 'draw') {
  const hand = currentHand(round)!
  return play(round, hand.seat, { type, turn: round.turn, handIndex: hand.handIndex })
}

test('第二组摸牌、私牌隔离、提前确认、庄家最后、整局可复算', () => {
  const after = act(act(fixture, 'skip'), 'draw')
  const view = projectRound(after, 0)
  assert.deepEqual(view.hands.slice(1).map(h => h.count), [2, 3, 2])
  assert.equal(view.remaining, 45)
  assert.deepEqual(view.hands[3].cards, ['♠4', '♣4'])
  assert.equal(view.hands[2].cards, undefined)
  assert.equal(view.hands[2].pending, undefined)
  assert.equal(view.current?.seat, 0)
  assert.throws(() => settle(after))
  assert.throws(() => play(after, 0, { type: 'confirm', handIndex: 1, substitutions: { 2: '♣Q' } }))
  const confirm = { type: 'confirm', handIndex: 1, substitutions: { 2: '♣Q' } } as const
  const chosen = play(after, 1, confirm)
  assert.throws(() => play(chosen, 1, confirm))
  const final = act(chosen, 'skip')
  const result = settle(final)
  assert.deepEqual(result.results.map(r => r.delta), [-1, 8, 2])
  assert.deepEqual(result.scores, { 0: -9, 1: 9 })
  assert.deepEqual(settle(JSON.parse(JSON.stringify(final))), result)
  assert.equal(fixture.cursor, 8)
  const pending = expire(after)
  assert.equal(phase(pending), 'choosing')
  assert.throws(() => settle(pending))
  const timedOut = expire(pending)
  assert.deepEqual(timedOut.hands[2].substitutions, { 2: '♣2' })
  assert.deepEqual(settle(timedOut).scores, result.scores)
})

test('全员锁牌直接结算，双鬼免选且结算前盖牌', () => {
  const round = deal([{ seat: 0, groups: 1 }, { seat: 1, groups: 1 }], 0,
    ordered('鬼甲', '鬼乙', '♠4', '♦5'))
  assert.equal(phase(round), 'settling')
  assert.equal(projectRound(round, 1).hands[0].cards, undefined)
  assert.equal(settle(round).scores[0], 10)
})

test('非连续座位、非法开局、越权与过期指令', () => {
  const round = deal([...seats, { seat: 5, groups: 1 }, { seat: 3, groups: 1 }], 3,
    ordered('♠3', '♥3', '♠5', '♥5', '♥7', '♠7', '♠8', '♥8', '♠K', '♦K', '♥2', '♠2'))
  assert.deepEqual(round.order.map(i => round.hands[i].seat), [1, 1, 1, 0, 5, 3])
  assert.throws(() => deal(seats, 1, deck))
  assert.throws(() => deal(seats, 0, deck.slice(1)))
  assert.throws(() => deal(seats, 0, [...deck.slice(1), deck[1]]))
  assert.throws(() => play(round, 0, { type: 'draw', turn: 0, handIndex: 0 }))
  assert.throws(() => play(expire(round), 1, { type: 'draw', turn: 0, handIndex: 1 }))
  assert.throws(() => act({ ...round, cursor: 54 }, 'draw'))
})

test('六人 16 组全部摸牌，剩 6 张，换序后总分相同', () => {
  const cards = [...deck].sort((a, b) => a.slice(1).localeCompare(b.slice(1)))
  // 先按牌面配对，排除会自动锁定的 4 和 9。
  const prefix = cards.filter(c => !['4', '9'].includes(c.slice(1)) && !c.startsWith('鬼')).slice(0, 32)
  const players = Array.from({ length: 6 }, (_, seat) => ({ seat, groups: seat ? 3 : 1 }))
  let round = deal(players, 0, ordered(...prefix))
  assert.equal(round.order.length, 16)
  while (currentHand(round)) round = act(round, 'draw')
  round = expire(round)
  assert.equal(round.cursor, 48)
  const result = settle(round)
  assert.equal(result.results.length, 15)
  assert.equal(Object.values(result.scores).reduce((a, b) => a + b), 0)
  assert.deepEqual(settle({ ...round, hands: [...round.hands].reverse() }).scores, result.scores)
})

test('并行选鬼牌与公共时限', () => {
  const round = deal(seats, 0, ordered('♥3', '♦4', '♠3', '鬼甲', '♣K', '鬼乙', '♠4', '♣4'))
  const pending = expire(expire(expire(round)))
  assert.equal(phase(pending), 'choosing')
  const final = expire(pending)
  for (const i of [1, 2]) {
    assert.deepEqual(final.hands[i].substitutions, recommend(final.hands[i].cards))
    assert.equal(final.hands[i].autoChosen, true)
  }
  assert.equal(phase(final), 'settling')
})
