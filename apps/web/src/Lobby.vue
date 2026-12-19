<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import type { Action, TableView } from '@fish/protocol'
import RoundButton from './RoundButton.vue'
import { avatar, canStart, roundHint, signed } from './presentation.ts'
import Icon from './Icon.vue'
import Card from './Card.vue'

const props = defineProps<{ view: TableView, busy: boolean, link: string, now: number }>()
const emit = defineEmits<{ action: [action: Action], history: [], review: [] }>()
const mine = computed(() => props.view.players.find(p => p.seat === props.view.me)!)
const owner = computed(() => props.view.me === props.view.owner)
const dealer = computed(() => props.view.me === props.view.dealer)
const seats = computed(() => {
  const { players, me } = props.view
  const others = players.filter(p => p.seat !== me).sort((a, b) => (a.seat - me + 6) % 6 - (b.seat - me + 6) % 6)
  // 先坐正对面，再沿两侧排开。四人和六人桌与开局后的位置一致。
  const slots = [[], [2], [1, 3], [0, 2, 4], [0, 1, 3, 4], [0, 1, 2, 3, 4]]
  return Array.from({ length: 5 }, (_, i) => others[slots[others.length].indexOf(i)])
})
const hint = computed(() => roundHint(props.view))
function releaseWait(deadline?: number) {
  return deadline ? Math.max(0, Math.ceil((deadline - props.now) / 1000)) : 0
}
const copied = ref('')
let timer: ReturnType<typeof setTimeout>
const inWechat = /MicroMessenger/i.test(navigator.userAgent)
async function invite() {
  if (navigator.share) {
    try {
      await navigator.share({ title: '赛博木虱鱼 · 好友房', url: props.link })
      return
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
    }
  }
  await copy()
}
async function copy() {
  clearTimeout(timer)
  try {
    await navigator.clipboard.writeText(props.link)
    copied.value = inWechat ? '链接已复制，也可点右上角「…」转发' : '已复制邀请链接'
    timer = setTimeout(() => { copied.value = '' }, inWechat ? 4500 : 2200)
  } catch {
    copied.value = props.link
  }
}
onBeforeUnmount(() => clearTimeout(timer))

function leave(type: 'close' | 'leave') {
  const message = type === 'close' ? '结束房间并关闭邀请？' : '离开座位？本房间积分将保留。'
  if (confirm(message)) emit('action', { type })
}
</script>

<template>
  <main class="lobby">
    <section class="seating" aria-label="好友座位">
      <div class="table-center">
        <div class="pack" aria-hidden="true"><Card/><Card/><Card/></div>
        <strong>{{ view.players.length }} / 6 人</strong>
        <small>{{ view.roundId ? '第 ' + (view.roundId + 1) + ' 局' : '等待开局' }}</small>
      </div>
      <div v-for="(player, i) in seats" :key="i" class="spot" :class="'spot-' + i">
        <div v-if="player" :key="player.name" class="seated">
          <span class="portrait" :class="{ offline: !player.online }">
            <img :src="avatar(player.seat)" alt="">
            <b v-if="player.seat === view.dealer" class="dealer">庄</b>
          </span>
          <b class="seat-name" :title="player.name">{{ player.name }}</b>
          <small :class="{ absent: !player.online }">{{ player.groups }} 组 · {{ !player.online ? '离线' : player.seat === view.owner ? '房主' : player.ready ? '已准备' : '未准备' }}</small>
          <span class="score">{{ signed(player.score) }}</span>
          <button v-if="owner && !player.online" class="assign"
                  :disabled="busy || releaseWait(player.releasableAt) > 0"
                  @click="emit('action',{ type: 'release', seat: player.seat })">
            {{ releaseWait(player.releasableAt) ? releaseWait(player.releasableAt) + ' 秒' : '释放' }}
          </button>
          <button v-else-if="owner && player.seat !== view.dealer" class="assign" :disabled="busy"
                  @click="emit('action',{ type: 'setDealer', seat: player.seat })">设庄</button>
        </div>
        <button v-else class="empty-seat" @click="invite">
          <span>+</span>邀请好友
        </button>
      </div>
    </section>
    <section class="lobby-controls">
      <div class="my-seat">
        <span class="portrait"><img :src="avatar(view.me)" alt=""><b v-if="dealer" class="dealer">庄</b></span>
        <div class="my-info">
          <b class="seat-name">{{ mine.name }}</b>
          <small>{{ owner ? '房主 · ' : '' }}{{ dealer ? '庄家' : '闲家' }} · {{ signed(mine.score) }} 分</small>
        </div>
        <div v-if="!dealer" class="sizes grid" role="group" aria-label="我的牌组">
          <button v-for="n in [1,2,3]" :key="n" :aria-pressed="mine.groups === n"
                  :class="{ chosen: mine.groups === n }" :disabled="busy"
                  @click="emit('action', { type: 'setGroups', groups: n })">{{ n }} 组</button>
        </div>
        <div v-else class="fixed-group">庄家 1 组<br>闲家 1～3 组</div>
      </div>
      <p class="start-hint" :class="{ copy: copied === link }" role="status"><template v-if="copied === link && inWechat">点右上角「…」转发，或长按复制<br></template>{{ copied || hint }}</p>
      <div class="actions">
        <button v-if="view.players.length < 6" class="btn" :class="{ primary: owner && !canStart(view) }" @click="copy">
          <Icon name="share"/>复制邀请
        </button>
        <RoundButton :view="view" :busy="busy" @action="emit('action', $event)"/>
      </div>
      <div class="room-links">
        <button v-if="owner && !dealer" :disabled="busy" @click="emit('action', { type: 'setDealer', seat: view.me })">我来坐庄</button>
        <button v-if="view.round?.settlement" @click="emit('review')">回看牌桌</button>
        <button v-if="view.roundId" @click="emit('history')">战报</button>
        <button :disabled="busy" @click="leave('leave')">离席</button>
        <button v-if="owner" :disabled="busy" @click="leave('close')">结束房间</button>
      </div>
    </section>
  </main>
</template>

<style scoped>
.lobby {
  display: flex;
  flex-direction: column;
  align-items: center;
  height: calc(100% - var(--head));
  padding-bottom: var(--safe);
  overflow: auto;
  --avatar: clamp(42px, 7.5dvh, 80px);
}
.seating {
  position: relative;
  flex: 1 0 310px;
  width: min(96%,960px);
  margin: 0 auto;
}
.table-center,.spot {
  position: absolute;
  text-align: center;
  translate: -50% -50%;
}
.table-center {
  left: 50%;
  top: 66%;
  color: #ffebba;
  font-size: clamp(16px,2.4dvh,26px);
  text-shadow: 0 2px 3px #012d28;
}
.table-center small { display: block; color: #d3eee2; margin-top: 3px; }
.pack {
  display: grid;
  place-items: center;
  margin-bottom: 12px;
  --card: clamp(38px,7dvh,78px);
}
.pack .card { grid-area: 1/1; rotate: -19deg; translate: -28% 5%; }
.pack .card:nth-child(2) { rotate: 19deg; translate: 28% 5%; }
.pack .card:last-child { rotate: 0deg; translate: 0; }
.spot { width: 29%; }
.spot-2 { left: 50%; top: 26%; }
.spot-1,.spot-3 { top: 31%; }
.spot-0,.spot-4 { top: 77%; }
.spot-1,.spot-0 { left: 17%; }
.spot-3,.spot-4 { left: 83%; }
.empty-seat,.seated { display: grid; justify-items: center; gap: 4px; font-size: clamp(13px,1.8dvh,18px); }
.empty-seat { margin: auto; color: #d4eee2; gap: 8px; }
.empty-seat span {
  width: var(--avatar);
  height: var(--avatar);
  display: grid;
  place-items: center;
  border-radius: 50%;
  font-size: calc(var(--avatar)*.64);
  font-weight: 300;
  border: 1.5px dashed #bbead497;
  background: #01332c66;
  box-shadow: inset 0 5px 12px #00272355;
}
.empty-seat:hover span { color: var(--gold); border-color: var(--gold); }
.seated {
  grid-template-columns: minmax(0,1fr);
  animation: sit .38s ease-out;
  text-shadow: 0 1px 3px #00251c;
}
.seated .portrait { grid-area: auto; margin-bottom: 2px; }
.seated .absent { color: #ffb59b; }
@keyframes sit { from { opacity: 0; transform: scale(.8) translateY(-12px); } }
.seated small,.my-info small { color: #c4ead8; }
.seat-name { max-width: 100%; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.offline { filter: grayscale(1); }
.assign {
  white-space: nowrap;
  border-radius: 32px;
  padding: 5px 13px;
  background: #002f2fe0;
  box-shadow: inset 0 0 0 1px #d5c48788;
  color: var(--gold);
}
.lobby-controls { width: min(91%,560px); text-align: center; }
.my-seat { display: flex; gap: 12px; align-items: center; text-align: left; }
.my-info { display: grid; flex: 1; min-width: 0; }
.my-info small { font-size: clamp(11px,3vw,15px); }
.fixed-group { font-size: 14px; color: #d8ebde; text-align: right; }
.grid { width: min(50%,220px); margin: 0; }
.grid button { font-size: clamp(13px,3.8vw,17px); }
.start-hint { color: var(--gold); margin: clamp(10px,2dvh,24px) auto; font-size: clamp(14px,1.8dvh,19px); }
.copy { overflow-wrap: anywhere; user-select: all; }
.actions { margin: auto; width: 100%; }
.actions .btn { flex: 1; min-width: 0; padding: 0 5px; }
.assign:disabled { opacity: .7; }
.room-links { margin-top: 8px; display: flex; justify-content: center; flex-wrap: wrap; }
.room-links button { padding: 10px 8px; min-height: 42px; }
@media (max-height: 700px) {
  .lobby { --avatar: 42px; }
  .seated { gap: 2px; }
  .seated .portrait { margin: 0; }
  .seated .score { font-size: 12px; }
  .assign { padding: 4px 13px; }
  .start-hint { margin: 8px 0; }
  .spot-1,.spot-3 { top: 28%; }
  .spot-0,.spot-4 { top: 75%; }
  .table-center { top: 68%; }
}
@media (max-height: 500px) and (orientation: landscape) {
  .lobby { flex-direction: row; padding: 0 3vw; --avatar: 34px; }
  .seating { flex-basis: 52%; height: 100%; }
  .lobby-controls { width: 46%; }
  .seated { font-size: 12px; gap: 1px; }
  .my-seat { gap: 6px; }
  .my-info small { font-size: 11px; }
  .grid button { font-size: 12px; }
  .spot-1,.spot-3 { top: 25%; }
  .spot-0,.spot-4 { top: 74%; }
  .table-center { top: 71%; }
  .actions .btn { font-size: 14px; }
}
</style>
