<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import type { TableView } from '@fish/protocol'
import { isJoker } from '@fish/game-rules'
import { revealCue, resultCue, type Cue } from './audio.ts'
import { avatar, signed } from './presentation.ts'
import Icon from './Icon.vue'
import Card from './Card.vue'

const props = defineProps<{ view: TableView }>()
const emit = defineEmits<{ sound: [cue: Cue], finish: [], tally: [] }>()
// 使用已提交的快照。比牌期间换庄、入座或离席不改变本局明细。
const { players, me } = props.view
const round = props.view.round!
const settlement = round.settlement!
const banker = round.hands.find(h => h.seat === round.dealer)!
const dealer = players.find(p => p.seat === round.dealer)!
const opponents = players.filter(p => p.seat !== round.dealer)
  .sort((a, b) => Number(a.seat === me) - Number(b.seat === me))
const index = ref(-1)
const player = computed(() => opponents[index.value])
const groups = computed(() => settlement.results.filter(r => r.seat === player.value?.seat).map(r => ({
  ...r, hand: round.hands.find(h => h.seat === r.seat && h.handIndex === r.handIndex)!,
})))
const special = computed(() => {
  const values = player.value ? groups.value.map(g => g.value) : [settlement.dealerValue]
  return values.find(v => v.multiplier >= 4 || v.kind === '天牌')?.kind
})
const paused = ref(false)
const collecting = computed(() => index.value === opponents.length)
let timer: ReturnType<typeof setTimeout>
let remaining = 0
let started = 0
function schedule() {
  started = performance.now()
  timer = setTimeout(step, remaining)
}
function togglePause() {
  paused.value = !paused.value
  if (paused.value) {
    clearTimeout(timer)
    remaining = Math.max(0, remaining - (performance.now() - started))
  } else schedule()
}
function step() {
  clearTimeout(timer)
  index.value++
  if (collecting.value) {
    emit('tally')
    timer = setTimeout(() => emit('finish'), 1500)
    return
  }
  present()
}
function present() {
  const shown = player.value ? groups.value : [{ hand: banker, value: settlement.dealerValue }]
  const joker = shown.some(g => g.hand.cards?.some(isJoker))
  emit('sound', revealCue(shown.map(g => g.value), joker))
  remaining = player.value ? 2000 + (groups.value.length - 1) * 500 + (special.value ? 500 : 0) : 1500
  if (!paused.value) schedule()
}
function skip() {
  emit('sound', resultCue(settlement.scores[me]))
  emit('finish')
}
function skipOnHide() {
  if (document.hidden) emit('finish')
}
onMounted(() => {
  if (document.hidden) return emit('finish')
  present()
  document.addEventListener('visibilitychange', skipOnHide)
})
onBeforeUnmount(() => {
  clearTimeout(timer)
  document.removeEventListener('visibilitychange', skipOnHide)
})
</script>

<template>
  <div class="showdown" :class="{ collecting }" :inert="collecting">
    <div class="comparison">
      <div class="bank" :class="{ bonus: settlement.dealerValue.multiplier >= 4 || settlement.dealerValue.kind === '天牌' }">
        <div class="nameplate">
          <img :src="avatar(dealer.seat)" alt=""><span>庄家</span>
          <b>{{ dealer.name }}</b><span v-if="dealer.seat === me && dealer.name !== '我'">我</span>
        </div>
        <div class="spread">
          <Card v-for="(card, i) in banker.cards" :key="i" :card="card" :sub="banker.substitutions?.[i]"/>
        </div>
        <strong>{{ settlement.dealerValue.kind }} ×{{ settlement.dealerValue.multiplier }} · {{ settlement.dealerValue.points }} 点</strong>
      </div>
      <div v-if="player" :key="player.seat" class="compared">
        <div class="nameplate">
          <img :src="avatar(player.seat)" alt=""><b>{{ player.name }}</b><span v-if="player.seat === me && player.name !== '我'">我</span>
          <strong :class="{ loss: settlement.scores[player.seat] < 0 }">{{ signed(settlement.scores[player.seat]) }} 分</strong>
        </div>
        <div class="comparisons">
          <div v-for="g in groups" :key="g.handIndex" class="compare-group"
               :class="{ bonus: g.value.multiplier >= 4 || g.value.kind === '天牌' }"
               :data-kind="g.value.kind" :style="{ animationDelay: g.handIndex * 64 + 'ms' }">
            <div class="spread">
              <Card v-for="(card, i) in g.hand.cards" :key="i" :card="card" :sub="g.hand.substitutions?.[i]"/>
            </div>
            <b>{{ g.value.kind }} ×{{ g.value.multiplier }}</b>
            <small>{{ g.value.points }} 点 · {{ g.reason }}</small>
            <div class="group-score">
              <small v-if="groups.length > 1">第 {{ g.handIndex + 1 }} 组</small>
              <strong :class="{ loss: g.delta < 0 }">{{ g.delta ? signed(g.delta) : '平' }}</strong>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="controls">
      <small aria-live="polite">{{ player ? `比牌 ${index + 1} / ${opponents.length}` : '庄家亮牌' }}</small>
      <button class="btn" @click="togglePause">{{ paused ? '继续' : '暂停' }}</button>
      <button class="btn" @click="step">{{ index === opponents.length - 1 ? '汇总' : '下一位' }}</button>
      <button class="btn" @click="skip">跳过比牌 <Icon name="skip"/></button>
    </div>
  </div>
</template>

<style scoped>
.showdown {
  position: absolute;
  inset: 0;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  justify-items: center;
  background: radial-gradient(ellipse at 50% 40%,#106254,#033732 58%,#011e1d);
  z-index: 3;
  text-align: center;
  font-size: clamp(14px,2.1dvh,22px);
  padding: 0 env(safe-area-inset-right) var(--safe) env(safe-area-inset-left);
}
.comparison {
  display: grid;
  grid-template-rows: auto minmax(34dvh,auto);
  align-content: safe center;
  gap: clamp(12px,2.5dvh,32px);
  width: min(96%,940px);
  overflow: auto;
  padding: 8px 0;
  text-shadow: 0 2px 6px #002720;
}
.bank,.compared,.compare-group { display: grid; min-width: 0; justify-items: center; gap: 1dvh; align-content: start; }
.bank { --card: min(19vw,12dvh,132px); }
.nameplate {
  display: flex;
  align-items: center;
  gap: .5em;
  font-size: 1.15em;
  height: clamp(36px,5dvh,44px);
  margin-bottom: clamp(10px,1.4dvh,12px);
  max-width: 95%;
  white-space: nowrap;
}
.nameplate img { height: 100%; border: 1px solid var(--gold); border-radius: 50%; }
.nameplate b { overflow: hidden; text-overflow: ellipsis; }
.nameplate span { font-size: .79em; color: var(--gold); }
.bank strong,.nameplate strong,.compare-group strong { color: var(--gold); }
.comparisons { display: flex; justify-content: center; gap: min(2vw,24px); }
.compared::before { content: ''; width: 90%; height: 1px; background: linear-gradient(90deg,transparent,#f5d992,transparent); }
.compare-group {
  --card: min(16vw,10dvh,118px);
  min-width: min(29vw,220px);
  animation: rise .2s backwards;
}
.compare-group:only-child { --card: min(21vw,11dvh,120px); }
.compare-group small { color: #daeee5; font-size: .84em; }
.group-score { display: flex; align-items: center; gap: .4em; }
.compare-group strong { font: bold 1.65em/1.1 Arial,sans-serif; }
.spread { display: flex; position: relative; animation: turn .22s ease-out both; }
.spread .card + .card { margin-left: calc(var(--card)*-.62); }
.bonus .spread { filter: drop-shadow(0 0 9px #f6bd47b5); }
.bonus b { color: #ffda7e; }
[data-kind="顺子"] .card,[data-kind="同花顺"] .card { animation: lift .35s ease-out; }
[data-kind="顺子"] .card:nth-child(2),[data-kind="同花顺"] .card:nth-child(2) { animation-delay: .08s; }
[data-kind="顺子"] .card:nth-child(3),[data-kind="同花顺"] .card:nth-child(3) { animation-delay: .16s; }
[data-kind="五雷"] .card { animation: settle-card .32s ease-out; }
@keyframes settle-card { from { opacity: 0; scale: 1.12; } }
@keyframes lift { 50% { translate: 0 -7%; } }
.bonus .spread::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(110deg, transparent 38%, #fff8bda8 49%, transparent 60%) 100% 0/300% 100%;
  animation: shine .55s linear forwards;
}
@keyframes shine { to { background-position: 0 0; } }
@keyframes turn { from { transform: perspective(420px) rotateY(86deg); } }
.controls {
  display: flex;
  width: min(94%,510px);
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}
.controls small { color: var(--gold); min-width: 5em; white-space: nowrap; }
.controls .btn { flex: 1; min-width: 0; font-size: clamp(13px,3.8vw,16px); height: 44px; padding: 0; }
.controls .btn:last-child { flex: 1.5; gap: 2px; }
.collecting { opacity: 0; transition: opacity .16s; pointer-events: none; }
@media (max-height: 620px) {
  .comparison { gap: 10px; }
  .nameplate { height: 30px; margin-bottom: 5px; }
  .compare-group { gap: 3px; }
}
@media (max-height: 500px) and (orientation: landscape) {
  .comparison { grid-template-columns: 35% 65%; grid-template-rows: auto; align-items: center; gap: 0; }
  .compare-group,.compare-group:only-child { --card: 14dvh; min-width: 17vw; font-size: 12px; }
  .bank { --card: 17dvh; font-size: 12px; }
  .nameplate { height: 26px; font-size: 14px; }
  .compared::before { display: none; }
  .controls .btn { height: 38px; }
}
</style>
