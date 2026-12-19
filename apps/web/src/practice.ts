import { computed, ref, shallowRef } from 'vue'
import {
  currentHand, deal, defaultLimits, evaluate, expire, faces, isJoker, needsChoice,
  phase, play, recommend, settle, shuffle,
} from '@fish/game-rules'
import type { Card, Hand, Move, Round, Settlement } from '@fish/game-rules'
import { projectRound } from '@fish/protocol'
import type { Stage, TableView } from '@fish/protocol'

function practiceOptions(search: string) {
  const params = new URLSearchParams(search)
  const size = Number(params.get('size'))
  const groups = Number(params.get('groups'))
  return {
    size: [2, 4, 6].includes(size) ? size : 4,
    groups: [1, 2, 3].includes(groups) ? groups : 3,
    dealer: params.get('dealer') === '1',
    timed: params.get('timed') === '1',
  }
}

const human = 1
const names = ['阿旺', '我', '小桃', '团子', '阿橘', '小熊']

function shouldDraw(cards: Card[], seat: number) {
  if (cards.some(isJoker)) return false
  const { points, multiplier } = evaluate(cards)
  if (points <= 3) return true
  if (points >= 7) return false
  // 仅用本组和普通牌面估算补成顺子、五雷的机会，不读取实际余牌。
  const outs = faces.filter(face => !cards.includes(face) && evaluate([...cards, face]).multiplier >= 4)
  const threshold = [5, 5, 4, 6, 5, 4][seat]
  return points < threshold || (outs.length >= 4 && (points <= 5 || multiplier > 1))
}

function computerMove(state: Round, hand: Hand) {
  const { seat, handIndex, cards } = hand
  const draw = shouldDraw(cards, seat)
  const next = play(state, seat, { type: draw ? 'draw' : 'skip', handIndex, turn: state.turn })
  const played = next.hands[state.order[state.turn]]
  if (!needsChoice(played)) return next
  return play(next, seat, { type: 'confirm', handIndex, substitutions: recommend(played.cards) })
}

export function practiceTable(fixture?: (size: number) => Round, search = '') {
  const settings = ref(practiceOptions(search))
  const me = ref(human)
  const stage = ref<Stage>('lobby')
  const round = shallowRef<Round>()
  const result = shallowRef<Settlement>()
  const totals = ref<number[]>([])
  const roundId = ref(0)
  const version = ref(0)
  const deadline = ref<number | null>(null)
  let timer: ReturnType<typeof setTimeout>

  const view = computed<TableView>(() => ({
    roomId: 'practice', roundId: roundId.value, version: version.value,
    owner: 0, dealer: round.value?.dealer ?? 0, me: me.value, stage: stage.value,
    deadlineAt: deadline.value, serverTime: Date.now(),
    players: totals.value.map((score, seat) => ({
      seat, name: names[seat], score, online: true,
      groups: round.value!.hands.filter(hand => hand.seat === seat).length,
    })),
    round: round.value && projectRound(round.value, me.value, result.value),
  }))

  function advance() {
    clearTimeout(timer)
    deadline.value = null
    version.value++
    const state = round.value!
    stage.value = phase(state)
    const hand = currentHand(state)
    if (hand && hand.seat !== human) {
      timer = setTimeout(() => {
        // 等待期间玩家可能刚确认了上一组鬼牌，沿用最新手牌。
        const latest = round.value!
        round.value = fixture
          ? play(latest, hand.seat, { type: 'skip', handIndex: hand.handIndex, turn: latest.turn })
          : computerMove(latest, hand)
        advance()
      }, fixture ? 500 : (hand.seat === state.dealer ? 680 : 350) + Math.random() * 300)
    } else if (stage.value === 'settling') {
      result.value = settle(state)
      for (const [seat, score] of Object.entries(result.value.scores)) totals.value[+seat] += score
      stage.value = 'settled'
    } else if (settings.value.timed) {
      const ms = hand ? defaultLimits.drawing : defaultLimits.choosing
      deadline.value = Date.now() + ms
      timer = setTimeout(() => {
        round.value = expire(round.value!)
        advance()
      }, ms)
    }
  }

  function start(reduced: boolean, options = settings.value) {
    clearTimeout(timer)
    const { size, groups, dealer } = options
    if (totals.value.length !== size || settings.value.dealer !== dealer) {
      totals.value = Array(size).fill(0)
      roundId.value = 0
    }
    if (!roundId.value || result.value) roundId.value++
    settings.value = { ...options }
    me.value = human
    result.value = undefined
    const banker = dealer ? human : 0
    const seats = Array.from({ length: size }, (_, seat) => {
      if (seat === banker) return { seat, groups: 1 }
      if (seat === human) return { seat, groups }
      return { seat, groups: 1 + Math.floor(Math.random() * 3) }
    })
    round.value = fixture ? fixture(size) : deal(seats, banker, shuffle(limit => Math.floor(Math.random() * limit)))
    stage.value = 'dealing'
    version.value++
    deadline.value = null
    timer = setTimeout(advance, reduced ? 50 : 300 + round.value.cursor * 40)
  }

  function submit(move: Move) {
    round.value = play(round.value!, human, move)
    if (move.type === 'confirm' && phase(round.value) !== 'settling') {
      version.value++
      return
    }
    advance()
  }

  return { view, settings, start, submit, me, stop: () => clearTimeout(timer) }
}
