<script setup lang="ts">
defineProps<{ name: string }>()
const icons: Record<string, string> = {
  settings: 'M3 7h3m5 0h10M3 17h10m5 0h3 M6 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0 M13 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  edit: 'M15 5l4 4M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15z',
  menu: 'M4 5h16M4 12h16M4 19h16',
  close: 'M5 5l14 14M19 5L5 19',
  sound: 'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8 M19 5q7 7 0 14',
  muted: 'M3 9h4l5-4v14l-5-4H3z M16 9l6 6m0-6-6 6',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  draw: 'M8 3h12v17H8z M5 6l-3 1 3 14 M11 11.5h6m-3-3v6',
  skip: 'M4 5l10 7-10 7z M18 5v14',
  replay: 'M4 10a8 8 0 1 1 1 7 M4 4v6h6',
  people: 'M14 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M4.5 7.5a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0 M15 5a3 3 0 0 1 0 6 M16 14a5 5 0 0 1 5 5v1',
  up: 'M4 15l8-8 8 8',
  check: 'M4 12l5 5L20 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2',
  share: 'M9 10l7-4M9 14l7 4M3 12a3 3 0 1 1 6 0 3 3 0 1 1-6 0 M16 5a3 3 0 1 1 6 0 3 3 0 1 1-6 0 M16 19a3 3 0 1 1 6 0 3 3 0 1 1-6 0',
}
</script>

<template>
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="icons[name]" />
  </svg>
</template>
