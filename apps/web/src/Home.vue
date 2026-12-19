<script setup lang="ts">
import type { onlineTable } from './online.ts'
import Card from './Card.vue'
import Icon from './Icon.vue'

const props = defineProps<{ online: ReturnType<typeof onlineTable> }>()
const { name, joining, sit, recent } = props.online
</script>

<template>
  <main class="home">
    <div class="welcome">
      <div class="emblem">
        <div class="crest-ring" aria-hidden="true">
          <img src="/art/fish.webp" alt=""><img src="/art/fish.webp" alt="">
        </div>
        <div class="fan" aria-hidden="true">
          <Card />
          <Card card="♥Q" />
          <Card card="♦K" />
          <Card />
          <Card card="♠A" />
        </div>
        <h1>木虱鱼</h1>
        <div class="origin">潮汕扑克牌</div>
      </div>
      <form class="modes" @submit.prevent="sit()">
        <label class="nickname">
          <img src="/art/avatar1.webp" alt="">
          <input v-model="name" aria-label="昵称" maxlength="12" placeholder="输入昵称" @focus="($event.target as HTMLInputElement).select()">
          <Icon name="edit" />
        </label>
        <button class="btn primary" :disabled="joining || !name.trim()" aria-label="创建好友房">
          <Icon name="people" />{{ joining ? '正在建房' : '创建好友房' }}<small>2～6 人</small>
        </button>
        <a class="btn" href="/practice" aria-label="单人练习">
          <Icon name="draw" />单人练习<small>电脑陪玩</small>
        </a>
        <a v-if="recent" class="return-link" :href="recent"><Icon name="replay"/>回到上次的房间</a>
      </form>
    </div>
  </main>
</template>

<style scoped>
.home {
  height: 100%;
  overflow: auto;
  display: grid;
  padding: 68px 24px max(36px,var(--safe));
}
.welcome {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin: auto;
  gap: clamp(24px,6dvh,60px);
  width: 100%;
}
.emblem {
  --card: min(26vw,15dvh,158px);
  position: relative;
  text-align: center;
  color: #ffe8ad;
  filter: drop-shadow(0 6px 6px #002f2b88);
}
.crest-ring {
  position: absolute;
  left: 50%;
  top: 36%;
  width: calc(var(--card)*3.1);
  aspect-ratio: 1;
  translate: -50% -50%;
  border: 1px solid #ffdc8755;
  border-radius: 50%;
  background: radial-gradient(circle,#68c18c77 15%,#22937933 62%,#d1e8931f 65%,transparent 66%);
  box-shadow: 0 0 0 6px #dec4810b, inset 0 0 26px #e6d88722;
  mask-image: linear-gradient(black 55%,transparent 92%);
  pointer-events: none;
}
.crest-ring img { position: absolute; width: 19%; left: 9%; top: 13%; rotate: -28deg; opacity: .72; }
.crest-ring img + img { left: auto; right: 9%; scale: -1 1; rotate: 28deg; }
.return-link {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: center;
  color: #ffe4a0;
  text-decoration: none;
  min-height: 36px;
}
.welcome:has(.return-link) { gap: clamp(14px,3.8dvh,42px); }
.welcome:has(.return-link) .emblem { --card: min(24vw,13dvh,142px); }
.fan {
  position: relative;
  height: calc(var(--card)*1.73);
  display: flex;
  justify-content: center;
}
.fan .card {
  position: absolute;
  transform-origin: 50% 125%;
  animation: spread .6s cubic-bezier(.15,.8,.2,1) both;
}
.fan .card:nth-child(1) { rotate: -32deg; }
.fan .card:nth-child(2) { rotate: -16deg; z-index: 1; }
.fan .card:nth-child(3) { rotate: 16deg; z-index: 1; }
.fan .card:nth-child(3) :deep(.corner:first-child) { left: auto; right: 2%; }
.fan .card:nth-child(3) :deep(.corner:nth-child(2)) { left: 2%; right: auto; }
.fan .card:nth-child(4) { rotate: 32deg; }
.fan .card:last-child { z-index: 2; }
@keyframes spread { from { rotate: 0deg; translate: 0 12px; } }
h1 {
  position: relative;
  z-index: 3;
  margin: -.14em 0 .12em;
  font: 900 clamp(54px,min(18vw,10dvh),104px)/1.16 'STKaiti','KaiTi','Songti SC',serif;
  letter-spacing: .07em;
  padding-left: .07em;
  text-shadow: 0 2px #c0853b,0 4px #764313,0 6px 6px #02251a;
}
.origin, .nickname { display: flex; align-items: center; justify-content: center; gap: 12px; }
.origin { white-space: nowrap; letter-spacing: .32em; font-weight: 600; font-size: clamp(14px,2dvh,19px); }
.origin::before,.origin::after {
  content: '';
  width: 3em;
  height: 1px;
  background: linear-gradient(90deg, transparent, #ffdc8a);
}
.origin::after { rotate: 180deg; margin-left: -.32em; }
.modes { display: grid; width: min(100%,348px); gap: clamp(14px,2.4dvh,24px); }
.nickname {
  width: fit-content;
  max-width: 100%;
  margin: auto;
  border-radius: 30px;
  padding: 4px 16px 4px 4px;
  background: #012b2899;
  box-shadow: inset 0 0 0 1px #e4ce8d55;
  cursor: text;
}
.nickname img { width: 38px; border-radius: 50%; }
.nickname svg { width: 17px; color: var(--gold); }
.nickname input {
  text-align: center;
  border: none;
  background: transparent;
  font-size: 16px;
  min-width: 0;
  width: 8em;
  user-select: text;
}
.nickname:focus-within { box-shadow: 0 0 0 2px var(--gold); }
.nickname input:focus { outline: none; }
.modes .btn {
  text-decoration: none;
  height: clamp(54px,8dvh,72px);
  font-size: clamp(18px,2.6dvh,23px);
  padding: 0 1.25em;
}
.modes small {
  margin-left: auto;
  min-width: 5.3em;
  border-left: 1px solid currentColor;
  padding-left: 1em;
  font-size: .71em;
  font-weight: 600;
  opacity: .8;
}
@media (min-aspect-ratio: 5/4) and (max-height: 640px) {
  .home { padding: 48px 6vw 20px; }
  .welcome { flex-direction: row; justify-content: center; gap: 8vw; }
  .emblem,.welcome:has(.return-link) .emblem { --card: min(12vw,28dvh); }
  .origin::before,.origin::after { width: 1.8em; }
  h1 { font-size: min(8vw,16dvh); }
  .modes { width: min(46vw,320px); }
  .modes .btn { height: 48px; padding: 0 1em; }
}
</style>
