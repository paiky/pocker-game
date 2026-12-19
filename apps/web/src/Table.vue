<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { evaluate, isJoker } from '@fish/game-rules'
import type { Action, TableView, VisibleHand } from '@fish/protocol'
import Card from './Card.vue'
import Icon from './Icon.vue'
import Showdown from './Showdown.vue'
import RoundButton from './RoundButton.vue'
import { avatar, roundHint, signed } from './presentation.ts'
import { resultCue, revealCue, type Cue } from './audio.ts'

const props = defineProps<{
  view: TableView, room: TableView, reduced: boolean, busy: boolean, seconds: number | null,
  practice: boolean, revealing: boolean
}>()
const emit = defineEmits<{
  action: [action: Action], pick: [hand: VisibleHand], inspect: [seat: number],
  result: [], finish: [], sound: [cue: Cue]
}>()
const table = ref<HTMLElement>()
const round = computed(() => props.view.round)
const playing = computed(() => props.view.stage === 'drawing')
const mine = computed(() => props.view.players.find(p => p.seat === props.view.me)!)
const turn = computed(() => playing.value ? round.value?.current : undefined)
const myTurn = computed(() => turn.value?.seat === props.view.me && !(props.practice && props.view.me === 0))
const active = computed(() => props.view.players.find(p => p.seat === turn.value?.seat))
const positions = [
  [], [], ['north'], ['nw', 'ne'], ['west', 'north', 'east'],
  ['sw', 'nw', 'ne', 'se'], ['sw', 'nw', 'north', 'ne', 'se'],
]
function hands(seat: number) {
  return round.value?.hands.filter(h => h.seat === seat) ?? []
}
const others = computed(() => {
  const { players, me, dealer } = props.view
  const sorted = players.filter(p => p.seat !== me).sort((a, b) => (a.seat - me + 6) % 6 - (b.seat - me + 6) % 6)
  // 练习局的庄家放在正对面。
  if (props.practice && me !== dealer && [4, 6].includes(players.length)) {
    const index = sorted.findIndex(p => p.seat === dealer)
    sorted.splice(Math.floor(sorted.length / 2), 0, ...sorted.splice(index, 1))
  }
  return sorted.map((p, i) => ({ ...p, pos: positions[players.length][i], hands: hands(p.seat) }))
})
const myHands = computed(() => hands(props.view.me))
const pending = computed(() => myHands.value.find(h => h.pending))
const tallyProgress = ref(0)
let tallyFrame = 0
function score(seat: number, total: number) {
  const change = round.value?.settlement?.scores[seat] ?? 0
  return signed(props.revealing ? total - Math.round(change * (1 - tallyProgress.value)) : total)
}
function tally() {
  const change = round.value!.settlement!.scores[props.view.me]
  emit('sound', resultCue(change))
  if (!table.value?.animate) return
  const origin = table.value.querySelector('.summary')!.getBoundingClientRect()
  for (const delta of table.value!.querySelectorAll<HTMLElement>('.change')) {
    const target = delta.closest('.opponent, .self')!.querySelector('.score')!.getBoundingClientRect()
    const base = delta.getBoundingClientRect()
    const offset = (rect: DOMRect) => 'translate(' + (rect.left + rect.width / 2 - base.left - base.width / 2) +
      'px,' + (rect.top + rect.height / 2 - base.top - base.height / 2) + 'px)'
    animate(delta, [
      { transform: offset(origin), opacity: 0 },
      { opacity: 1, offset: .35 },
      { transform: offset(target) + ' scale(.65)', opacity: 0 },
    ], { delay: 120, duration: 480, fill: 'backwards', easing: 'ease-out' })
  }
  const start = performance.now()
  function update(now: number) {
    tallyProgress.value = Math.min(1, Math.max(0, (now - start - 240) / 490))
    if (tallyProgress.value < 1) tallyFrame = requestAnimationFrame(update)
  }
  tallyFrame = requestAnimationFrame(update)
}
const drawDuration = 310
const finalDraw = ref(false)
let landingTimer: ReturnType<typeof setTimeout>
const finished = computed(() => !!round.value?.settlement && !finalDraw.value)
const label = computed(() => {
  if (props.view.stage === 'dealing') return '正在发牌'
  if (finished.value) return props.practice ? '本局已结束' : roundHint(props.room)
  if (myTurn.value) return '轮到你了'
  if (active.value) return active.value.name.slice(0, 6) + '正在行动'
  if (pending.value) return '请确认鬼牌'
  if (props.view.stage === 'choosing') return '等待选牌'
  return '正在比牌'
})

function status(hand: VisibleHand) {
  if (hand.pending) return '选鬼牌'
  if (hand.autoChosen) return '已自动选牌'
  if (hand.autoSkipped) return '已超时跳过'
  if (hand.action === 'waiting') return ''
  if (hand.cards && hand.action !== 'skip' && hand.action !== 'draw') {
    const value = evaluate(hand.cards, hand.substitutions)
    return value.kind + ' ×' + value.multiplier
  }
  return hand.action === 'skip' ? '已跳过' : '已摸牌'
}
function move(type: 'draw' | 'skip') {
  if (!turn.value || !myTurn.value || props.busy) return
  emit('action', { type, handIndex: turn.value.handIndex, turn: round.value!.turn })
}
const animations = new Set<Animation>()
const tones = new Set<ReturnType<typeof setTimeout>>()
function animate(target: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions) {
  const animation = target.animate(frames, timing)
  animations.add(animation)
  animation.onfinish = () => animations.delete(animation)
  return animation
}
function cancel() {
  clearTimeout(landingTimer)
  finalDraw.value = false
  for (const animation of animations) animation.cancel()
  animations.clear()
  for (const timer of tones) clearTimeout(timer)
  tones.clear()
}
async function fly(draw?: VisibleHand) {
  await nextTick()
  if (!table.value || document.hidden) return
  emit('sound', draw ? 'deal' : 'shuffle')
  if (props.reduced || !table.value.animate) return
  const initial = !draw
  const origin = table.value.querySelector('.stock .card')?.getBoundingClientRect()
  if (!origin) return
  const selector = draw ? '[data-group="' + draw.seat + '-' + draw.handIndex + '"] .last-card' : '[data-order]'
  const targets = Array.from(table.value.querySelectorAll<HTMLElement>(selector))
    .sort((a, b) => Number(a.dataset.order) - Number(b.dataset.order))
  for (const [index, target] of targets.entries()) {
    const box = target.getBoundingClientRect()
    const dx = origin.left - box.left + (origin.width - box.width) / 2
    const dy = origin.top - box.top + (origin.height - box.height) / 2
    const delay = initial ? index * 40 : 0
    const duration = initial ? 265 : drawDuration
    const anim = animate(target, [
      { opacity: 0, transform: 'translate(' + dx + 'px,' + dy + 'px) rotate(-18deg) scale(.6)' },
      { opacity: 1, offset: .14 },
      { transform: 'translate(0,-3px) rotate(0) scale(.99)', offset: .73 },
      { transform: 'translate(0,0) rotate(0) scale(1)' },
    ], { duration, delay, easing: 'ease-out', fill: 'backwards' })
    const face = target.querySelector<HTMLElement>('.card:not(.back)')
    if (face) {
      animate(face, [
        { transform: 'perspective(360px) rotateY(180deg)' },
        { transform: 'perspective(360px) rotateY(0)' },
      ], { duration: 145, delay: delay + duration - 145, fill: 'backwards' })
    }
    if (initial && index % 3 === 0) {
      const timer = setTimeout(() => {
        tones.delete(timer)
        if (animations.has(anim)) emit('sound', 'deal')
      }, delay)
      tones.add(timer)
    }
  }
}
watch(() => props.view.stage, (stage, before) => {
  if (stage === 'dealing') {
    cancel()
    fly()
  } else if (before === 'dealing') {
    cancel()
    const naturals = round.value?.hands.filter(h => h.action === 'natural' && h.cards) ?? []
    const joker = myHands.value.some(h => h.cards?.some(isJoker))
    if (joker || naturals.length) {
      emit('sound', revealCue(naturals.map(h => evaluate(h.cards!)), joker))
    }
  }
})
watch(myTurn, value => { if (value) emit('sound', 'turn') })
watch(() => props.revealing, value => {
  cancelAnimationFrame(tallyFrame)
  tallyProgress.value = 0
  if (!value) cancel()
})
watch(round, (next, old) => {
  if (next && old && next.turn === old.turn + 1 && old.current) {
    const previous = next.hands.find(h => h.seat === old.current!.seat && h.handIndex === old.current!.handIndex)
    if (previous?.action === 'skip') emit('sound', 'skip')
  }
  if (!next || !old || props.view.stage === 'dealing' || next.remaining !== old.remaining - 1) return
  const target = next.hands.find((h, i) => h.count === 3 && old.hands[i]?.count === 2)
  if (!target) return
  // 最后一张牌和结算会在同一份快照中到达，等牌落位再亮庄。
  if (props.revealing && !document.hidden && table.value?.animate) {
    finalDraw.value = true
    landingTimer = setTimeout(() => { finalDraw.value = false }, drawDuration)
  }
  if (target.seat === props.view.me && target.cards && isJoker(target.cards[2])) {
    emit('sound', 'joker')
  }
  fly(target)
})
watch(() => props.reduced, reduced => {
  cancel()
  if (reduced && props.revealing) emit('finish')
})
onMounted(() => {
  window.addEventListener('resize', cancel)
  if (props.view.stage === 'dealing') fly()
})
onBeforeUnmount(() => {
  cancelAnimationFrame(tallyFrame)
  cancel()
  window.removeEventListener('resize', cancel)
})
</script>

<template>
  <main ref="table" class="table" :class="['size-' + view.players.length, { finished }]">
    <div class="field" :inert="revealing">
      <button v-for="p in others" :key="p.seat" class="opponent" :class="[p.pos, { active: turn?.seat === p.seat }]"
              :aria-label="'查看' + p.name + '的公开牌'" @click="emit('inspect', p.seat)">
        <span class="portrait">
          <img :src="avatar(p.seat)" alt="">
          <b v-if="p.seat === round?.dealer" class="dealer">庄</b>
          <span v-if="!p.online" class="away">离线</span>
        </span>
        <span class="identity"><b>{{ p.name }}</b><span class="score">{{ score(p.seat, p.score) }}</span></span>
        <span class="other-hands">
          <span v-for="h in p.hands" :key="h.handIndex" class="stack"
                :data-group="p.seat + '-' + h.handIndex"
                :class="{ highlight: turn?.seat === p.seat && turn.handIndex === h.handIndex }">
            <span v-for="i in h.count" :key="i" :class="{ 'last-card': i === 3 }"
                  :data-order="p.seat * 10 + h.handIndex * 3 + i">
              <Card :card="h.cards?.[i-1]" :sub="h.substitutions?.[i-1]" />
            </span>
            <b v-if="!h.cards && h.action === 'skip'" class="count skipped">过</b>
            <b v-else-if="!h.cards && p.hands.length > 1" class="count">{{ h.count }}</b>
          </span>
        </span>
        <b v-if="finished" class="change">{{ signed(round!.settlement!.scores[p.seat]) }}</b>
      </button>
      <div class="stock" :class="{ hidden: finished, shuffle: view.stage === 'dealing' }">
        <Card />
        <span>余 {{ round?.remaining }} 张</span>
      </div>
      <div v-if="finished" class="summary">
        <b>本局积分</b>
        <strong>{{ signed(round!.settlement!.scores[view.me]) }}</strong>
      </div>
    </div>

    <section class="local" :inert="revealing">
      <button class="self" aria-label="查看我的手牌" @click="emit('inspect', view.me)">
        <span class="portrait">
          <img :src="avatar(view.me)" alt="">
          <b v-if="view.me === round?.dealer" class="dealer">庄</b>
        </span>
        <span class="identity"><b>{{ mine.name }}</b><span class="score">{{ score(mine.seat, mine.score) }}</span></span>
        <b v-if="revealing && finished" class="change">{{ signed(round!.settlement!.scores[view.me]) }}</b>
      </button>
      <div class="prompt" aria-live="polite">
        <span v-if="seconds !== null && !finished && view.stage !== 'dealing'" class="counter" :class="{ urgent: seconds <= 5 }">{{ seconds }}</span>
        {{ label }}
        <span v-if="myTurn && myHands.length > 1" class="group-no">第 {{ turn!.handIndex + 1 }} 组</span>
      </div>
      <div class="hand-row" :class="'groups-' + myHands.length">
        <button v-for="h in myHands" :key="h.handIndex" class="hand"
                :data-group="view.me + '-' + h.handIndex"
                :class="{ focus: myTurn && turn?.handIndex === h.handIndex, natural: h.action === 'natural', pending: h.pending }"
                @click="h.pending ? emit('pick', h) : emit('inspect', view.me)">
          <div class="stack">
            <span v-for="(card, i) in h.cards" :key="card" :class="{ 'last-card': i === 2 }"
                  :data-order="view.me * 10 + h.handIndex * 3 + i">
              <Card :key="h.substitutions?.[i] ?? card" :card="card" :sub="h.substitutions?.[i]" />
            </span>
          </div>
          <span class="caption">
            <template v-if="finished">
              {{ evaluate(h.cards!, h.substitutions).kind }}
              {{ signed(round!.settlement!.results.find(r => r.seat === view.me && r.handIndex === h.handIndex)?.delta ?? round!.settlement!.scores[view.me]) }}
            </template>
            <template v-else>{{ status(h) || '第 ' + (h.handIndex + 1) + ' 组' }}</template>
          </span>
        </button>
      </div>
      <div class="actions">
        <template v-if="finished">
          <button class="btn" @click="emit('result')">结算明细</button>
          <RoundButton :view="room" :practice="practice" :busy="busy" @action="emit('action', $event)"/>
        </template>
        <button v-else-if="pending && !myTurn" class="btn primary" @click="emit('pick', pending)">选择鬼牌</button>
        <template v-else>
          <button class="btn" :disabled="!myTurn || busy" @click="move('skip')"><Icon name="skip"/>跳过</button>
          <button class="btn primary" :disabled="!myTurn || busy" @click="move('draw')"><Icon name="draw"/>摸牌</button>
        </template>
      </div>
    </section>
    <Showdown v-if="revealing && finished" :view="view" @sound="emit('sound', $event)" @tally="tally" @finish="emit('finish')"/>
  </main>
</template>
