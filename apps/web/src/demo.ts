import { deal, deck } from '@fish/game-rules'
import type { Card } from '@fish/game-rules'

export function fixture(size: number) {
  const opening: Card[] = ['♥3', '♦4', '♠3', '♦3', '♣K', '♣A', '♠4', '♣4']
  const extra: Card[] = ['♦2', '♠5', '♣3', '♥4', '♦6', '♥A', '♣8', '♥5']
  const groups = size === 6 ? 3 : 1
  const rest = deck.filter(c => !opening.includes(c) && !extra.includes(c) && !c.startsWith('鬼'))
  const prefix: Card[] = [...opening, ...[...extra, ...rest].slice(0, (size - 2) * groups * 2), '鬼甲']
  const seats = Array.from({ length: size }, (_, seat) => ({
    seat, groups: seat === 0 ? 1 : seat === 1 ? 3 : groups,
  }))
  return deal(seats, 0, [...prefix, ...deck.filter(c => !prefix.includes(c))])
}
