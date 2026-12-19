<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { evaluate } from '@fish/game-rules'
import type { Substitutions } from '@fish/game-rules'
import type { Action, VisibleHand } from '@fish/protocol'
import { fixture } from './demo.ts'
import { practiceTable } from './practice.ts'
import Home from './Home.vue'
import { onlineTable } from './online.ts'
import RoundButton from './RoundButton.vue'
import Lobby from './Lobby.vue'
import { ranked, signed } from './presentation.ts'
import { resultCue, useTableAudio } from './audio.ts'
import RoomPanel from './RoomPanel.vue'
import Table from './Table.vue'
import Card from './Card.vue'
import Icon from './Icon.vue'
import JokerPicker from './JokerPicker.vue'

const online = onlineTable()
const debug = import.meta.env.DEV && location.pathname === '/demo'
const practice = debug || /^\/practice\/?$/.test(location.pathname)
const home = !practice && !online.id
const local = practiceTable(debug ? fixture : undefined, practice && !debug ? location.search : '')
const options = ref({ ...local.settings.value })
const view = computed(() => online.view.value ?? local.view.value)
const busy = computed(() => !practice && online.busy.value)
const inRoom = computed(() => !!online.view.value && ['lobby', 'settled', 'closed'].includes(view.value.stage))
const modal = ref<'menu' | 'rules' | 'inspect' | 'picker' | 'result' | 'history' | null>(null)
const reveal = ref(false)
const inLobby = ref(false)
// 上一局的名单和庄家随结算保存，局间操作始终使用实时房间快照。
const displayed = computed(() => {
  const v = view.value
  if (!v.round?.settlement || !v.settledPlayers) return v
  return { ...v, dealer: v.round.dealer, players: v.settledPlayers }
})
const reviewing = computed(() => view.value.stage === 'settled' && !!view.value.round?.settlement && !inLobby.value)
const showEntry = computed(() => !!online.id && (!online.view.value || (inRoom.value && !reviewing.value)))
const reports = online.reports
const alert = online.status
const connection = online.connected
const inspectSeat = ref(0)
const chosenIndex = ref(0)
const drafts = ref<Record<number, Substitutions>>({})
const selected = computed(() => view.value.round?.hands.find(h => h.seat === view.value.me && h.handIndex === chosenIndex.value && h.pending))
const focus = computed(() => displayed.value.players.find(p => p.seat === inspectSeat.value))
const inspected = computed(() => displayed.value.round?.hands.filter(h => h.seat === inspectSeat.value) || [])
const result = computed(() => displayed.value.round?.settlement)
const standings = computed(() => ranked(view.value.standings ?? view.value.players))
const muted = ref(localStorage.getItem('muted') === 'true')
const savedMotion = localStorage.getItem('reduced')
const reduced = ref(savedMotion === null
  ? matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.hardwareConcurrency <= 2
  : savedMotion === 'true')
const now = ref(Date.now())
const serverNow = computed(() => now.value + online.offset.value)
const seconds = computed(() => {
  const end = view.value.deadlineAt
  return end === null ? null : Math.max(0, Math.ceil((end - serverNow.value) / 1000))
})
const sound = useTableAudio(muted)
watch(reduced, value => localStorage.setItem('reduced', String(value)))
watch(seconds, value => { if (value === 5) sound('tick') })

function returnToRoom() {
  modal.value = null
  inLobby.value = true
}
function openMenu() {
  options.value = { ...local.settings.value }
  modal.value = 'menu'
}
function start() {
  if (home) {
    const { size, groups, dealer, timed } = options.value
    const query = new URLSearchParams({
      size: String(size), groups: String(groups), dealer: dealer ? '1' : '0', timed: timed ? '1' : '0',
    })
    location.assign('/practice?' + query)
    return
  }
  reveal.value = false
  modal.value = null
  drafts.value = {}
  local.start(reduced.value, options.value)
}
function inspect(seat: number) {
  inspectSeat.value = seat
  modal.value = 'inspect'
}
function pick(hand: VisibleHand) {
  chosenIndex.value = hand.handIndex
  modal.value = 'picker'
}
function submit(action: Action) {
  if (busy.value) return
  if (action.type === 'confirm') sound('tap')
  if (action.type === 'start') sound('tap')
  modal.value = null
  if (!practice) {
    online.submit(action)
    return
  }
  if (action.type === 'start') local.start(reduced.value)
  if (action.type === 'draw' || action.type === 'skip' || action.type === 'confirm') local.submit(action)
}
function confirm(substitutions: Substitutions) {
  submit({ type: 'confirm', handIndex: chosenIndex.value, substitutions })
}
watch(view, (v, old) => {
  now.value = Date.now()
  if (!practice && !online.view.value) {
    reveal.value = false
    inLobby.value = false
    modal.value = null
    drafts.value = {}
    return
  }
  if (v.roundId !== old.roundId || (v.stage !== old.stage && (v.stage === 'closed' || v.stage === 'dealing'))) {
    inLobby.value = false
    reveal.value = false
    drafts.value = {}
    modal.value = null
  }
  if (modal.value === 'picker' && !selected.value) modal.value = null
  if (practice && (modal.value === 'menu' || modal.value === 'rules')) return
  if (v.stage === 'settled' && old.stage !== 'settled' && v.round?.settlement &&
      old.roomId === v.roomId && old.roundId === v.roundId) {
    modal.value = null
    reveal.value = !reduced.value && !document.hidden
    if (reduced.value) sound(resultCue(v.round.settlement.scores[v.me]))
  }
  if (v.stage === 'drawing' && v.round?.current?.seat === v.me) {
    if (v.round.turn !== old.round?.turn || old.stage !== 'drawing') modal.value = null
    return
  }
  const pending = v.round?.hands.find(h => h.seat === v.me && h.pending)
  if (pending && (v.stage === 'choosing' || !modal.value)) pick(pending)
})
function changeView() {
  local.me.value = view.value.me === 1 ? 0 : 1
  modal.value = null
}
function history() {
  modal.value = 'history'
  void online.history()
}
function rowsFor(v: Pick<typeof view.value, 'round' | 'players'>) {
  const settlement = v.round?.settlement
  if (!settlement) return []
  return v.round!.hands.map(hand => {
    const match = settlement.results.find(r => r.seat === hand.seat && r.handIndex === hand.handIndex)
    return {
      ...hand, name: v.players.find(p => p.seat === hand.seat)?.name,
      delta: match?.delta ?? settlement.scores[hand.seat],
      value: match?.value ?? settlement.dealerValue, reason: match?.reason,
    }
  })
}
const resultRows = computed(() => rowsFor(displayed.value).sort((a, b) => {
  const priority = (seat: number) => seat === displayed.value.round?.dealer ? -2 : seat === displayed.value.me ? -1 : seat
  return priority(a.seat) - priority(b.seat)
}))
const historyRows = computed(() => reports.value.map(({ number, report }) => ({
  number,
  dealer: report.round.dealer,
  rows: rowsFor(report),
  players: report.players.map(player => ({
    ...player, delta: report.round.settlement!.scores[player.seat],
  })),
})))
function esc(e: KeyboardEvent) {
  if (e.key === 'Escape') modal.value = null
}
const ticker = setInterval(() => { now.value = Date.now() }, 200)
onMounted(() => {
  if (practice) start()
  window.addEventListener('keydown', esc)
})
onBeforeUnmount(() => {
  clearInterval(ticker)
  local.stop()
  window.removeEventListener('keydown', esc)
})
</script>

<template>
  <div class="game" :class="{ reduced, landing: home }">
    <div class="felt"></div>
    <header :inert="!!modal || reveal">
      <div v-if="!home" class="brand"><img src="/art/fish.webp" alt=""><b>木虱鱼</b></div>
      <div v-if="!home" class="round-info">{{ debug ? '调试 · ' : practice ? '练习 · ' : '' }}{{ showEntry ? '好友房' : '第 ' + view.roundId + ' 局' }}</div>
      <nav>
        <button class="tool" aria-label="游戏规则" @click="modal = 'rules'"><Icon name="book" /></button>
        <button class="tool" :aria-label="muted ? '开启声音' : '静音'" @click="muted = !muted; sound()">
          <Icon :name="muted ? 'muted' : 'sound'" />
        </button>
        <button class="tool" :aria-label="home ? '练习设置' : '牌桌菜单'" @click="openMenu"><Icon :name="home ? 'settings' : 'menu'" /></button>
      </nav>
    </header>
    <Home v-if="home" :online="online" :inert="!!modal" />
    <Lobby v-else-if="showEntry && online.view.value && view.stage !== 'closed'" :view="view"
           :busy="busy" :link="online.link" :now="serverNow" :inert="!!modal" @action="submit" @history="history" @review="inLobby = false"/>
    <div v-else-if="showEntry" class="entry" :inert="!!modal">
      <section class="panel">
        <RoomPanel :online="online" :view="online.view.value" @history="history"/>
      </section>
    </div>
    <Table v-else-if="view.round" :inert="!!modal" :view="displayed" :room="view" :revealing="reveal" :practice="practice" :busy="busy" :reduced="reduced" :seconds="seconds"
           @action="submit" @pick="pick" @inspect="inspect" @result="modal = 'result'" @finish="reveal = false" @sound="sound"/>
    <div v-if="!practice && reviewing && !reveal" class="practice" :inert="!!modal">
      <button @click="returnToRoom">回房间</button>
    </div>
    <div v-if="practice && !reveal" class="practice" :inert="!!modal">
      <button v-if="debug && view.me === 0" @click="changeView">返回我的座位</button>
      <a v-else href="/">返回首页</a>
    </div>

    <div v-if="modal" class="shade" @click.self="modal = null">
      <section role="dialog" aria-modal="true" class="panel" :class="modal">
        <button class="tool close" aria-label="关闭" @click="modal = null"><Icon name="close"/></button>
        <template v-if="modal === 'history'">
          <h2>房间战报</h2>
          <div v-if="standings.length" class="standings">
            <h3>累计积分</h3>
            <div v-for="(player, i) in standings" :key="player.name">{{ i + 1 }}　{{ player.name }}<b>{{ signed(player.score) }} 分</b></div>
          </div>
          <p v-if="!reports.length">暂无记录</p>
          <details v-for="(record, i) in historyRows" :key="record.number" :open="i === 0" class="record">
            <summary>第 {{ record.number }} 局</summary>
            <div v-for="h in record.rows" :key="h.seat + '-' + h.handIndex">
              <b>{{ h.name }} {{ h.seat === record.dealer ? '庄' : '第' + (h.handIndex + 1) + '组' }}</b>
              <span>{{ h.cards!.map((c, i) => h.substitutions?.[i] ? c + '→' + h.substitutions[i] : c).join(' ') }}</span>
              <span>{{ h.value.kind }} ×{{ h.value.multiplier }} · {{ h.value.points }} 点 {{ h.reason }}</span>
              <b>{{ h.delta }} 分</b>
              <small v-if="h.autoSkipped || h.autoChosen">{{ h.autoSkipped ? '超时跳过' : '' }} {{ h.autoChosen ? '超时自动选牌' : '' }}</small>
            </div>
            <h3>本局合计</h3>
            <div v-for="player in record.players" :key="player.seat">
              <b>{{ player.name }}</b><span>本局 {{ player.delta }}</span><span>累计 {{ player.score }}</span>
            </div>
          </details>
        </template>
        <template v-else-if="modal === 'menu'">
          <h2>{{ home ? '练习设置' : '牌桌菜单' }}</h2>
          <div v-if="practice || home" class="menu-list">
            <h3>{{ debug ? '固定牌例' : '练习人数' }}（含自己）</h3>
            <div class="grid sizes">
              <button v-for="n in [2, 4, 6]" :key="n" :aria-pressed="options.size === n"
                      :class="{ chosen: options.size === n }" @click="options.size = n">{{ n }} 人</button>
            </div>
            <button v-if="debug" @click="changeView">{{ view.me === 1 ? '查看庄家视角' : '返回我的座位' }}</button>
            <template v-else>
              <button @click="options.dealer = !options.dealer">我来坐庄 <b>{{ options.dealer ? '开 · 固定 1 组' : '关' }}</b></button>
              <template v-if="!options.dealer">
                <h3>我的牌组</h3>
                <div class="grid sizes">
                  <button v-for="n in [1, 2, 3]" :key="n" :aria-pressed="options.groups === n"
                          :class="{ chosen: options.groups === n }" @click="options.groups = n">{{ n }} 组</button>
                </div>
              </template>
            </template>
            <button @click="options.timed = !options.timed">限时练习 <b>{{ options.timed ? '开' : '关' }}</b></button>
            <button class="btn primary apply" @click="start()"><Icon name="replay"/>{{ home ? '开始练习' : '应用并重新发牌' }}</button>
          </div>
          <div class="menu-list">
            <button v-if="online.view.value" @click="history">查看战报</button>
            <button @click="reduced = !reduced">减少动效 <b>{{ reduced ? '开' : '关' }}</b></button>
            <button @click="modal = 'rules'">游戏规则 <Icon name="book"/></button>
            <a v-if="!home" href="/">返回首页</a>
          </div>
        </template>
        <template v-else-if="modal === 'rules'">
          <h2>木虱鱼玩法</h2>
          <p>好友房可坐 2～6 人，房主可指定庄家。庄家固定 1 组，闲家开局前可选 1～3 组。</p>
          <p>首局入座自动准备。下一局由其他人准备后，房主开局。改组后本人重新准备，换庄后全桌重新准备。</p>
          <h3>轮到你时</h3>
          <p>每组起手两张。「摸牌」再拿一张，「跳过」保留两张。每组分别和庄家比，庄家最后行动。</p>
          <p>A 算 1，10、J、Q、K 算 10，合计只取个位数。无鬼起手 8 或 9 点是天牌，自动亮出。</p>
          <h3>从上往下判胜负</h3>
          <p>双鬼 ×10，只有 0 点能赢双鬼，按 10 分结算。</p>
          <p>天牌胜下列牌型。天牌之间比点数，同花或 A～9 对子天牌 ×2，其余 ×1。</p>
          <p>同花顺 ×8、五雷（三张同牌面）×5、顺子 ×4，按倍率比。顺子包含 A-2-3、Q-K-A、K-A-2。</p>
          <p>同花三张 ×3、同花两张或 A～9 对子 ×2、普通 ×1，只比点数。平局记 0，胜者按自己的倍率得分。</p>
          <h3>鬼牌</h3>
          <p>起手双鬼直接锁定。其他鬼牌在本组行动后任选牌面，允许重复。限时局每组 15 秒，超时跳过。最后共用 10 秒选鬼牌，到期使用推荐。</p>
        </template>
        <template v-else-if="modal === 'picker' && selected">
          <h2>第 {{ chosenIndex + 1 }} 组 · 选择鬼牌</h2>
          <JokerPicker :key="chosenIndex" :cards="selected.cards!" :draft="drafts[chosenIndex]"
                       :seconds="view.stage === 'choosing' ? seconds : null"
                       @draft="drafts[chosenIndex] = $event" @confirm="confirm" />
        </template>
        <template v-else-if="modal === 'inspect'">
          <h2>{{ focus?.name }}的手牌</h2>
          <p v-if="!practice && focus">{{ !result && focus.seat === view.owner ? '房主 · ' : '' }}{{ focus.seat === displayed.dealer ? '庄家' : '闲家' }} · {{ focus.groups }} 组 · 累计 {{ signed(focus.score) }} 分</p>
          <div v-for="h in inspected" :key="h.handIndex" class="detail">
            <span>第 {{ h.handIndex + 1 }} 组</span>
            <div class="preview">
              <Card v-for="i in h.count" :key="i" :card="h.cards?.[i-1]" :sub="h.substitutions?.[i-1]"/>
            </div>
            <button v-if="h.pending" class="recommend" @click="pick(h)">选鬼牌</button>
            <span v-else-if="h.cards && (h.action !== 'waiting' || !h.cards.some(c => c.startsWith('鬼')))">
              {{ evaluate(h.cards, h.substitutions).kind }}<br>{{ evaluate(h.cards, h.substitutions).points }} 点
            </span>
            <span v-else>{{ h.count }} 张</span>
          </div>
        </template>
        <template v-else-if="modal === 'result' && result">
          <h2>第 {{ view.roundId }} 局 · 结算</h2>
          <div class="total" :class="{ loss: result.scores[view.me] < 0 }">本局积分 <strong>{{ signed(result.scores[view.me]) }}</strong>
            <span>累计 {{ signed(displayed.players.find(p => p.seat === view.me)!.score) }}</span>
          </div>
          <div class="settle-rows">
            <div v-for="(hand, index) in resultRows" :key="index" class="result-row" :class="{ yours: hand.seat === view.me }" :style="{ animationDelay: index * 32 + 'ms' }">
              <b>{{ hand.name }}<br>
                <small>{{ hand.seat === displayed.round!.dealer ? '庄家' : '第 ' + (hand.handIndex + 1) + ' 组' }}</small>
              </b>
              <span class="values">
                <span v-for="(card, i) in hand.cards" :key="i" :class="{ red: '♦♥'.includes((hand.substitutions?.[i] || card)[0]) }">
                  {{ hand.substitutions?.[i] ? '鬼→' + hand.substitutions[i] : card }}
                </span>
              </span>
              <span>
                {{ hand.value.kind }} ×{{ hand.value.multiplier }}
                <br><small>{{ hand.value.points }} 点 {{ hand.reason }}</small>
              </span>
              <b :class="{ loss: hand.delta < 0 }">{{ signed(hand.delta) }}</b>
            </div>
          </div>
          <div class="actions">
            <button class="btn" @click="modal = null">回牌桌</button>
            <RoundButton :view="view" :practice="practice" :busy="busy" @action="submit"/>
          </div>
        </template>
      </section>
    </div>
    <button v-if="alert" class="toast" @click="(home || connection) && (alert = '')">{{ alert }}</button>
  </div>
</template>
