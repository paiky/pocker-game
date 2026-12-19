export const RULE_VERSION = '1.0'
export const suits = ['♠', '♥', '♦', '♣'] as const
export const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const
export type Face = `${typeof suits[number]}${typeof ranks[number]}`
export type Card = Face | '鬼甲' | '鬼乙'
export type Substitutions = Record<number, Face>

export const faces = suits.flatMap(suit => ranks.map(rank => `${suit}${rank}` as Face))
export const deck: readonly Card[] = [...faces, '鬼甲', '鬼乙']
const values = new Map(faces.map((face, i) => [face, i % 13 + 1]))

export function isJoker(card: Card): card is '鬼甲' | '鬼乙' {
  return card === '鬼甲' || card === '鬼乙'
}

export function assertPhysical(cards: readonly Card[]) {
  if (new Set(cards).size !== cards.length || cards.some(card => !deck.includes(card))) {
    throw new Error('存在重复实体牌或未知牌面')
  }
}

export function shuffle(randomIndex: (limit: number) => number) {
  const shuffled = [...deck]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1)
    if (!Number.isInteger(j) || j < 0 || j > i) throw new Error('洗牌索引越界')
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  return shuffled
}

export type Kind = '双鬼' | '天牌' | '对子' | '同花两张' | '同花顺' | '五雷' | '顺子' | '同花三张' | '普通'
export interface Evaluation {
  kind: Kind
  points: number
  multiplier: number
}

function classify(cards: Face[]): Evaluation {
  const numbers = cards.map(card => values.get(card)!)
  const points = numbers.reduce((sum, rank) => sum + Math.min(rank, 10), 0) % 10
  const flush = cards.every(card => card[0] === cards[0][0])
  const result = (kind: Kind, multiplier: number): Evaluation => ({ kind, multiplier, points })
  if (cards.length === 2) {
    const pair = numbers[0] === numbers[1] && numbers[0] < 10
    if (points >= 8) return result('天牌', pair || flush ? 2 : 1)
    if (pair) return result('对子', 2)
    if (flush) return result('同花两张', 2)
    return result('普通', 1)
  }

  const [a, b, c] = numbers.sort((x, y) => x - y)
  const straight = (b === a + 1 && c === b + 1)
    || (a === 1 && c === 13 && (b === 2 || b === 12))
  if (straight && flush) return result('同花顺', 8)
  if (a === c) return result('五雷', 5)
  if (straight) return result('顺子', 4)
  if (flush) return result('同花三张', 3)
  return result('普通', 1)
}

export function evaluate(cards: readonly Card[], substitutions: Substitutions = {}): Evaluation {
  if (cards.length !== 2 && cards.length !== 3) throw new Error('每组需要两张或三张牌')
  assertPhysical(cards)
  const positions = cards.flatMap((card, i) => isJoker(card) ? [i] : [])
  if (cards.length === 2 && positions.length === 2) {
    if (Object.keys(substitutions).length) throw new Error('起手双鬼直接锁定')
    return { kind: '双鬼', multiplier: 10, points: 0 }
  }
  if (Object.keys(substitutions).length !== positions.length ||
      positions.some(i => !Object.hasOwn(substitutions, i) || !values.has(substitutions[i]))) {
    throw new Error('请为每张鬼牌选择合法牌面')
  }
  return classify(cards.map((card, i) => isJoker(card) ? substitutions[i] : card))
}

function preference({ kind, multiplier, points }: Evaluation) {
  if (kind === '天牌') return 2000 + points * 10 + multiplier
  if (multiplier >= 4) return 1000 + multiplier
  return points * 10 + multiplier
}

export function recommend(cards: readonly Card[]): Substitutions {
  const positions = cards.flatMap((card, i) => isJoker(card) ? [i] : [])
  if (!positions.length || positions.length === cards.length) {
    evaluate(cards)
    return {}
  }
  let best: Substitutions = {}
  let bestScore = -1
  const candidate: Substitutions = {}
  // 按牌位、花色、牌面遍历。同分保留第一个组合，双鬼联合选择。
  function visit(index: number) {
    if (index === positions.length) {
      const score = preference(evaluate(cards, candidate))
      if (score > bestScore) {
        bestScore = score
        best = { ...candidate }
      }
      return
    }
    for (const face of faces) {
      candidate[positions[index]] = face
      visit(index + 1)
    }
  }
  visit(0)
  return best
}

export function compare(player: Evaluation, dealer: Evaluation) {
  if (player.kind === '双鬼' || dealer.kind === '双鬼') {
    const playerHasJokers = player.kind === '双鬼'
    const zero = (playerHasJokers ? dealer : player).points === 0
    return { delta: playerHasJokers !== zero ? 10 : -10, reason: zero ? '零点克双鬼' : '双鬼胜' }
  }

  let difference: number
  let reason: string
  if (player.kind === '天牌' || dealer.kind === '天牌') {
    const naturalPoints = (hand: Evaluation) => hand.kind === '天牌' ? hand.points : 0
    difference = naturalPoints(player) - naturalPoints(dealer)
    reason = player.kind === dealer.kind ? '天牌比点数' : '天牌胜'
  } else if (Math.max(player.multiplier, dealer.multiplier) >= 4) {
    difference = player.multiplier - dealer.multiplier
    reason = '比倍率'
  } else {
    difference = player.points - dealer.points
    reason = '比点数'
  }
  const delta = difference > 0 ? player.multiplier : difference < 0 ? -dealer.multiplier : 0
  return { delta, reason }
}
