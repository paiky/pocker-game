import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { compare, deck, evaluate, faces, recommend, shuffle } from '../src/index.ts'
import type { Card, Face, Substitutions } from '../src/index.ts'

const rules = readFileSync(new URL('../../../docs/游戏规则.md', import.meta.url), 'utf8')
const rows = rules.split(/\r?\n/).filter(line => /^\| C\d\d /.test(line))
assert.equal(rows.length, 20)

function parse(input: string) {
  const subs: Substitutions = {}
  const cards = input.split(' ').map((word, i) => {
    const [main, sub] = word.split('→')
    if (sub) subs[i] = sub as Face
    return main as Card
  })
  return evaluate(cards, subs)
}

for (const row of rows) {
  const [, id, player, dealer, reason, score] = row.split('|').map(s => s.trim())
  test(id + ' ' + reason, () => {
    const [gain, loss] = score.split('/').map(Number)
    const p = parse(player)
    const d = parse(dealer)
    assert.equal(compare(p, d).delta, gain)
    assert.equal(compare(d, p).delta, loss)
  })
}

test('枚举 23,426 组无鬼牌，覆盖旧前端 54 处对子差异和旧云端 64 处跨 A 差异', () => {
  const counts: Record<string, number> = {}
  let total = 0
  function check(cards: Face[]) {
    const { points, multiplier, kind } = evaluate(cards)
    const ranks = cards.map(c => faces.indexOf(c) % 13 + 1)
    assert.equal(points, ranks.reduce((sum, r) => sum + (r >= 10 ? 0 : r), 0) % 10)
    total++
    if (cards.length === 2 && ranks[0] === ranks[1] && ranks[0] <= 9) {
      assert.equal(multiplier, 2)
      assert.equal(kind, points === 8 ? '天牌' : '对子')
    } else if (cards.length === 3 && [1, 2, 13].every(value => ranks.includes(value))) {
      const flush = new Set(cards.map(c => c[0])).size === 1
      assert.equal(multiplier, flush ? 8 : 4)
      assert.equal(kind, flush ? '同花顺' : '顺子')
    } else return
    counts[kind] = (counts[kind] || 0) + 1
  }
  for (let i = 0; i < faces.length; i++) {
    for (let j = i + 1; j < faces.length; j++) {
      check([faces[i], faces[j]])
      for (let k = j + 1; k < faces.length; k++) check([faces[i], faces[j], faces[k]])
    }
  }
  assert.equal(total, 23426)
  assert.deepEqual(counts, { 对子: 42, 天牌: 12, 顺子: 60, 同花顺: 4 })
})

test('鬼牌优先级、稳定顺序、联合推荐与非法替代', () => {
  assert.deepEqual(recommend(['♣K', '♣A', '鬼甲']), { 2: '♣2' })
  assert.deepEqual(recommend(['♥4', '鬼乙']), { 1: '♥5' })
  assert.deepEqual(recommend(['鬼甲', '鬼乙']), {})
  const both: Card[] = ['鬼乙', '♠7', '鬼甲']
  assert.deepEqual(recommend(both), { 0: '♠5', 2: '♠6' })
  assert.throws(() => evaluate(both, { 0: '♠2' }))
  assert.throws(() => evaluate(['鬼乙', '♠7'], { 1: '♠2' }))
  assert.throws(() => evaluate(['鬼乙', '♠7'], { 0: 'A' as Face }))
  assert.throws(() => evaluate(['鬼乙', '鬼甲'], { 0: '♠2' }))
  assert.throws(() => evaluate(['♠7', '♠7']))
  assert.equal(compare(parse('♠Q ♥Q ♦Q'), parse('鬼甲 鬼乙')).delta, 10)
})

test('洗牌保持实体牌唯一', () => {
  const shuffled = shuffle(() => 0)
  assert.equal(new Set(shuffled).size, 54)
  assert.notDeepEqual(shuffled, deck)
  assert.deepEqual([...shuffled].sort(), [...deck].sort())
  assert.throws(() => shuffle(limit => limit))
})
