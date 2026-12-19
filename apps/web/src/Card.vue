<script setup lang="ts">
import { computed } from 'vue'
import { isJoker } from '@fish/game-rules'
import type { Card, Face } from '@fish/game-rules'

const props = defineProps<{ card?: Card, sub?: Face }>()
const face = computed(() => props.sub || props.card)
const rank = computed(() => face.value?.slice(1) ?? '')
const suit = computed(() => face.value?.[0])
const joker = computed(() => !!face.value && isJoker(face.value))
const patterns: Record<string, number[]> = {
  '2': [1, 13], '3': [1, 7, 13], '4': [0, 2, 12, 14], '5': [0, 2, 7, 12, 14],
  '6': [0, 2, 6, 8, 12, 14], '7': [0, 2, 4, 6, 8, 12, 14],
  '8': [0, 2, 4, 6, 8, 10, 12, 14], '9': [0, 2, 3, 5, 7, 9, 11, 12, 14],
  '10': [0, 2, 3, 5, 6, 8, 9, 11, 12, 14],
}
</script>

<template>
  <div class="card" :class="{ back: !face, red: suit === '♥' || suit === '♦', joker }"
       :aria-label="face ? (sub ? card + '替代为' + sub : face) : '牌背'">
    <template v-if="face">
      <div v-for="i in 2" :key="i" class="corner">
        <b>{{ joker ? '鬼' : rank }}</b><span>{{ joker ? rank : suit }}</span>
      </div>
      <img v-if="joker" class="joker-art" src="/art/fish.webp" alt="">
      <strong v-else-if="rank === 'A'" class="ace">{{ suit }}</strong>
      <img v-else-if="['J','Q','K'].includes(rank)" class="royal" :src="'/art/' + rank + '.webp'" alt="">
      <div v-else class="pips">
        <span v-for="pip in patterns[rank]" :key="pip" :style="{
          gridRow: Math.floor(pip / 3) + 1, gridColumn: pip % 3 + 1,
          transform: pip > 7 ? 'rotate(180deg)' : '',
        }">{{ suit }}</span>
      </div>
      <small v-if="sub" class="wild-mark">鬼</small>
    </template>
  </div>
</template>
