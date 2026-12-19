import { RULE_VERSION, assertPhysical, compare, evaluate, isJoker, recommend } from './cards.ts'
import type { Card, Substitutions } from './cards.ts'

export const defaultLimits = { drawing: 15_000, choosing: 10_000 }
export interface Seat {
  seat: number
  groups: number
}

export interface Hand {
  seat: number
  handIndex: number
  cards: Card[]
  action: 'waiting' | 'natural' | 'double' | 'draw' | 'skip'
  substitutions?: Substitutions
  autoSkipped?: boolean
  autoChosen?: boolean
}

export interface Round {
  rules: string
  dealer: number
  deck: Card[]
  cursor: number
  hands: Hand[]
  order: number[]
  turn: number
}

export function deal(seats: Seat[], dealer: number, deck: readonly Card[]): Round {
  if (deck.length !== 54) throw new Error('需要完整的 54 张牌')
  assertPhysical(deck)
  const sorted = [...seats].sort((a, b) => a.seat - b.seat)
  const start = sorted.findIndex(s => s.seat === dealer)
  if (start < 0 || seats.length < 2 || seats.length > 6 || new Set(seats.map(s => s.seat)).size !== seats.length) {
    throw new Error('参与名单或庄家无效')
  }
  const hands: Hand[] = []
  let cursor = 0
  for (const { seat, groups } of sorted) {
    if (!Number.isInteger(seat) || seat < 0 || seat > 5 || !Number.isInteger(groups)
        || groups < 1 || groups > 3 || (seat === dealer && groups !== 1)) {
      throw new Error('座位或组数无效')
    }
    for (let handIndex = 0; handIndex < groups; handIndex++) {
      const cards = deck.slice(cursor, cursor + 2)
      cursor += 2
      let action: Hand['action'] = 'waiting'
      if (cards.every(isJoker)) action = 'double'
      else if (!cards.some(isJoker) && evaluate(cards).kind === '天牌') action = 'natural'
      hands.push({ seat, handIndex, cards, action })
    }
  }
  const order: number[] = []
  for (let offset = 1; offset <= sorted.length; offset++) {
    const { seat } = sorted[(start - offset + sorted.length) % sorted.length]
    hands.forEach((hand, i) => {
      if (hand.seat === seat && hand.action === 'waiting') order.push(i)
    })
  }
  return { rules: RULE_VERSION, dealer, deck: [...deck], cursor, hands, order, turn: 0 }
}

export function currentHand(round: Round): Hand | undefined {
  return round.hands[round.order[round.turn]]
}

export function needsChoice(hand: Hand) {
  return (hand.action === 'draw' || hand.action === 'skip') && hand.cards.some(isJoker) && !hand.substitutions
}

export function phase(round: Round) {
  if (currentHand(round)) return 'drawing'
  if (round.hands.some(needsChoice)) return 'choosing'
  return 'settling'
}

export type Move =
  | { type: 'draw' | 'skip', handIndex: number, turn: number }
  | { type: 'confirm', handIndex: number, substitutions: Substitutions }

export function play(round: Round, seat: number, move: Move): Round {
  const hand = round.hands.find(h => h.seat === seat && h.handIndex === move.handIndex)
  if (!hand) throw new Error('无效的手牌组')
  let updated: Hand
  let { turn, cursor } = round
  if (move.type === 'confirm') {
    if (!needsChoice(hand)) throw new Error('该组无需选牌')
    evaluate(hand.cards, move.substitutions)
    updated = { ...hand, substitutions: { ...move.substitutions } }
  } else {
    if (move.type !== 'draw' && move.type !== 'skip') throw new Error('无效操作')
    if (turn !== move.turn || currentHand(round) !== hand) throw new Error('当前行动组已经改变')
    updated = { ...hand, action: move.type }
    if (move.type === 'draw') {
      if (cursor >= round.deck.length) throw new Error('牌堆不足')
      updated.cards = [...hand.cards, round.deck[cursor++]]
    }
    turn++
  }
  return { ...round, cursor, turn, hands: round.hands.map(h => h === hand ? updated : h) }
}

export function expire(round: Round): Round {
  const hand = currentHand(round)
  if (hand) {
    const next = play(round, hand.seat, { type: 'skip', handIndex: hand.handIndex, turn: round.turn })
    next.hands[round.order[round.turn]].autoSkipped = true
    return next
  }
  const hands = round.hands.map(h => needsChoice(h)
    ? { ...h, substitutions: recommend(h.cards), autoChosen: true } : h)
  return { ...round, hands }
}

export function settle(round: Round) {
  if (round.rules !== RULE_VERSION || phase(round) !== 'settling' || round.hands.some(h => h.action === 'waiting')) {
    throw new Error('牌局尚未就绪或规则版本不符')
  }
  const dealt = round.hands.flatMap(h => h.cards)
  assertPhysical(dealt)
  if (dealt.length !== round.cursor || round.deck.slice(0, round.cursor).some(c => !dealt.includes(c))) {
    throw new Error('牌堆与手牌不一致')
  }
  const dealer = round.hands.find(hand => hand.seat === round.dealer)!
  const dealerValue = evaluate(dealer.cards, dealer.substitutions)
  const scores: Record<number, number> = { [round.dealer]: 0 }
  const results = round.hands.filter(hand => hand !== dealer).map(hand => {
    const value = evaluate(hand.cards, hand.substitutions)
    const { delta, reason } = compare(value, dealerValue)
    scores[hand.seat] = (scores[hand.seat] ?? 0) + delta
    scores[round.dealer] -= delta
    return { seat: hand.seat, handIndex: hand.handIndex, value, delta, reason }
  })
  return { results, scores, dealerValue }
}

export type Settlement = ReturnType<typeof settle>
