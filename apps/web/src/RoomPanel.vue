<script setup lang="ts">
import { computed } from 'vue'
import type { TableView } from '@fish/protocol'
import type { onlineTable } from './online.ts'
import { ranked, signed } from './presentation.ts'

const props = defineProps<{ online: ReturnType<typeof onlineTable>, view?: TableView }>()
const emit = defineEmits<{ history: [] }>()
const { summary, name, joining, sit } = props.online
const waiting = computed(() => {
  if (props.online.status.value === '邀请已失效') return '邀请已失效，请好友重新分享'
  if (!summary.value || summary.value.member) return '正在进入房间…'
  if (summary.value.closed) return '房间已结束'
  if (summary.value.size >= 6) return '已坐满 6 人'
  if (!summary.value.idle) return '本局进行中，结束后可入座'
  return ''
})
</script>

<template>
  <div class="room-panel">
    <template v-if="!view">
      <img class="crest" src="/art/fish.webp" alt="">
      <h2>{{ summary?.owner || '好友' }}的牌桌</h2>
      <p v-if="summary">已入座 {{ summary.size }} / 6 人</p>
      <p v-if="waiting">{{ waiting }}</p>
      <form v-else @submit.prevent="sit()">
        <label>昵称<input v-model="name" maxlength="12" placeholder="输入昵称" /></label>
        <button class="btn primary" :disabled="joining || !name.trim()">{{ joining ? '正在入座' : '入座' }}</button>
      </form>
      <button v-if="summary?.former" class="text-btn" @click="emit('history')">查看我的战报</button>
      <a href="/">返回首页</a>
    </template>
    <template v-else-if="view.stage === 'closed'">
      <h2>房间已结束</h2>
      <p>累计积分 · 共 {{ view.roundId }} 局</p>
      <div class="standings">
        <div v-for="(player, i) in ranked(view.standings ?? [])" :key="player.name">{{ i + 1 }}　{{ player.name }}<b>{{ signed(player.score) }} 分</b></div>
      </div>
      <button class="btn primary" @click="emit('history')">查看战报</button>
      <a href="/">返回首页</a>
    </template>
  </div>
</template>
