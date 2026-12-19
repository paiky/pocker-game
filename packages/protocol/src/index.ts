import { currentHand, needsChoice } from '@fish/game-rules'
import type { Card, Hand, Move, Round, Settlement, Substitutions } from '@fish/game-rules'

export interface Player {
  seat: number
  name: string
  score: number
  groups: number
  online: boolean
  ready?: boolean
  readyVersion?: number
  releasableAt?: number
}

export interface VisibleHand {
  seat: number
  handIndex: number
  count: number
  action: 'waiting' | 'done' | 'natural' | 'skip' | 'draw' | 'double'
  cards?: Card[]
  substitutions?: Substitutions
  pending?: boolean
  autoSkipped?: boolean
  autoChosen?: boolean
}

function projectHand(hand: Hand, seat: number, settled: boolean): VisibleHand {
  const { handIndex, cards, action } = hand
  const base = { seat: hand.seat, handIndex, count: cards.length }
  if (hand.seat === seat || settled || action === 'natural') {
    return { ...base, cards, action, substitutions: hand.substitutions, pending: needsChoice(hand),
      autoSkipped: hand.autoSkipped, autoChosen: hand.autoChosen }
  }
  return { ...base, action: action === 'double' ? 'done' : action }
}

export function projectRound(round: Round, seat: number, settlement?: Settlement) {
  const current = currentHand(round)
  return {
    dealer: round.dealer,
    remaining: round.deck.length - round.cursor,
    turn: round.turn,
    current: current && { seat: current.seat, handIndex: current.handIndex },
    hands: round.hands.map(hand => projectHand(hand, seat, !!settlement)),
    settlement,
  }
}

export type Stage = 'lobby' | 'dealing' | 'drawing' | 'choosing' | 'settling' | 'settled' | 'closed'

export interface TableView {
  roomId: string
  version: number
  me: number
  owner: number
  dealer: number
  players: Player[]
  settledPlayers?: Player[]
  roundId: number
  stage: Stage
  deadlineAt: number | null
  serverTime: number
  standings?: { name: string, score: number }[]
  round?: ReturnType<typeof projectRound>
}

export type Action = Move | { type: 'start' | 'close' | 'leave' }
  | { type: 'setReady', ready: boolean, readyVersion: number }
  | { type: 'setDealer', seat: number }
  | { type: 'release', seat: number }
  | { type: 'setGroups', groups: number }

export interface Command {
  commandId: string
  roundId: number
  action: Action
}

export type Message =
  | { type: 'snapshot', view: TableView, heartbeat?: boolean }
  | { type: 'receipt', commandId: string, error?: string }
  | { type: 'version', version: number }
