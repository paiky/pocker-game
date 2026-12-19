<script setup lang="ts">
import { computed } from 'vue'
import type { Action, TableView } from '@fish/protocol'
import { canStart } from './presentation.ts'

const props = defineProps<{ view: TableView, busy: boolean, practice?: boolean }>()
const emit = defineEmits<{ action: [action: Action] }>()
const mine = computed(() => props.view.players.find(p => p.seat === props.view.me)!)
function toggleReady() {
  emit('action', { type: 'setReady', ready: !mine.value.ready, readyVersion: mine.value.readyVersion ?? 0 })
}
</script>

<template>
  <button v-if="practice || view.me === view.owner" class="btn primary" :disabled="busy || (!practice && !canStart(view))"
          @click="emit('action', { type: 'start' })">{{ view.roundId ? '下一局' : '开始游戏' }}</button>
  <button v-else class="btn" :class="{ primary: !mine.ready }" :disabled="busy" @click="toggleReady">
    {{ mine.ready ? '取消准备' : view.roundId ? '准备下一局' : '准备' }}
  </button>
</template>
