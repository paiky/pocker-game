<script setup lang="ts">
import { computed, ref } from 'vue'
import { evaluate, isJoker, ranks, recommend, suits } from '@fish/game-rules'
import type { Card, Face, Substitutions } from '@fish/game-rules'
import PlayingCard from './Card.vue'
import Icon from './Icon.vue'

const props = defineProps<{ cards: Card[], seconds: number | null, draft?: Substitutions }>()
const emit = defineEmits<{ confirm: [value: Substitutions], draft: [value: Substitutions] }>()
const positions = props.cards.flatMap((card, i) => isJoker(card) ? [i] : [])
const selected = ref(positions[0])
const recommended = recommend(props.cards)
const choice = computed(() => props.draft || recommended)
const preview = computed(() => evaluate(props.cards, choice.value))
const active = computed(() => choice.value[selected.value])
function pick(suit: string, rank: string) {
  emit('draft', { ...choice.value, [selected.value]: (suit + rank) as Face })
}
</script>

<template>
  <div class="picker">
    <div class="preview">
      <button v-for="(card, i) in cards" :key="i" :disabled="!isJoker(card)"
              :class="{ selected: selected === i }" @click="selected = i">
        <PlayingCard :card="card" :sub="choice[i]" />
      </button>
      <div>
        <b>{{ preview.kind }} ×{{ preview.multiplier }}</b>
        <p>{{ preview.points }} 点</p>
        <span v-if="seconds !== null">{{ seconds }} 秒后自动选择</span>
      </div>
    </div>
    <button class="recommend" @click="emit('draft', { ...recommended })">
      推荐 {{ Object.values(recommended).join('、') }} · {{ evaluate(cards, recommended).kind }}
    </button>
    <div class="grid suits">
      <button v-for="s in suits" :key="s" :class="{ chosen: active[0] === s, red: '♥♦'.includes(s) }"
              @click="pick(s, active.slice(1))">{{ s }}</button>
    </div>
    <div class="grid ranks">
      <button v-for="rank in ranks" :key="rank" :class="{ chosen: active.slice(1) === rank }"
              @click="pick(active[0], rank)">{{ rank }}</button>
    </div>
    <button class="btn primary" @click="emit('confirm', choice)">
      <Icon name="check" />确认选牌
    </button>
  </div>
</template>
