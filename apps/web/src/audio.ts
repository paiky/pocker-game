import { onBeforeUnmount, watch } from 'vue'
import type { Ref } from 'vue'
import type { Evaluation } from '@fish/game-rules'

// 02 男声合辑各句的起点和时长（秒），句间留白防止串音。
const lines = {
  natural: [0.100, 0.614],
  joker: [0.829, 0.609],
  four: [1.554, 0.493],
  thunder: [2.161, 0.560],
  straightFlush: [2.836, 1.318],
  doubleJoker: [4.269, 1.204],
  win: [5.589, 0.495],
  tie: [6.198, 0.588],
  lose: [6.901, 0.840],
  two: [7.856, 0.508],
  three: [8.480, 0.530],
  naturalPair: [9.125, 1.171],
}
type Line = keyof typeof lines
const multiplierLines: Partial<Record<number, Line>> = {
  2: 'two', 3: 'three', 4: 'four', 5: 'thunder', 8: 'straightFlush', 10: 'doubleJoker',
}

const tunes = {
  tap: [440], turn: [523, 784], skip: [330, 247], joker: [880, 622, 1175],
  natural: [784, 1175, 1568],
  win: [523, 659, 784, 1047, 1319, 1568],
  lose: [392, 330, 294, 196], tie: [523, 392, 523], tick: [740],
}
const spokenCues: Partial<Record<keyof typeof tunes, Line>> = {
  win: 'win', lose: 'lose', tie: 'tie', joker: 'joker', natural: 'natural',
}
const bonuses: Record<number, number[]> = {
  2: [523, 784],
  3: [523, 659, 988],
  4: [587, 784, 988, 1175],
  5: [392, 523, 784, 1047, 1319],
  8: [523, 784, 1047, 1319, 1568, 2093],
  10: [587, 440, 880, 1175, 1760, 2349],
}
export type Cue = keyof typeof tunes | 'deal' | 'flip' | 'shuffle' | { notes: number[], line: Line }

export function revealCue(values: Evaluation[], joker: boolean): Cue {
  const highest = Math.max(...values.map(v => v.multiplier))
  const natural = values.some(v => v.kind === '天牌')
  const notes = bonuses[highest] ?? []
  // 同屏只奏一次最高倍率，鬼牌和天牌用短前奏标识。
  if (!joker && !natural && !notes.length) return 'flip'
  let line = multiplierLines[highest] ?? 'joker'
  if (natural && highest === 1) line = 'natural'
  if (highest === 2 && values.some(v => v.kind === '天牌' && v.multiplier === 2)) line = 'naturalPair'
  return { line, notes: [...(joker ? tunes.joker : []), ...(natural ? tunes.natural : []), ...notes] }
}

export function resultCue(score: number): Cue {
  return score > 0 ? 'win' : score < 0 ? 'lose' : 'tie'
}

export function useTableAudio(muted: Ref<boolean>) {
  let context: AudioContext | undefined
  let accent: GainNode | undefined
  let noise: AudioBuffer | undefined

  let voiceBuffer: AudioBuffer | undefined
  let voice: AudioBufferSourceNode | undefined
  let loadingVoice = false

  async function loadVoice(ctx: AudioContext) {
    if (voiceBuffer || loadingVoice) return
    loadingVoice = true
    try {
      const response = await fetch(new URL('./kangkang.mp3', import.meta.url))
      if (response.ok) voiceBuffer = await ctx.decodeAudioData(await response.arrayBuffer())
    } catch { /* 网络异常时仍播放原有音效 */ }
    finally { loadingVoice = false }
  }

  function stopVoice() {
    voice?.stop()
    voice = undefined
  }

  function announce(ctx: AudioContext, line: Line) {
    stopVoice()
    if (!voiceBuffer) return
    const [offset, duration] = lines[line]
    voice = ctx.createBufferSource()
    voice.buffer = voiceBuffer
    voice.connect(ctx.destination)
    voice.start(ctx.currentTime + .10, offset, duration)
  }

  let loading = false
  let music: AudioBufferSourceNode | undefined
  let startedAt = 0
  let away = false
  const positionKey = 'teahouse-position'

  async function startMusic(ctx: AudioContext) {
    if (music || loading) return
    loading = true
    try {
      const response = await fetch(new URL('../../../bgm/01-teahouse.mp3', import.meta.url))
      if (!response.ok) return
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer())
      if (ctx.state === 'closed') return
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.loop = true
      const volume = ctx.createGain()
      volume.gain.value = .22
      source.connect(volume).connect(ctx.destination)
      const offset = (Number(sessionStorage.getItem(positionKey)) || 0) % buffer.duration
      startedAt = ctx.currentTime - offset
      source.start(0, offset)
      music = source
    } catch { /* 音乐加载失败时保留牌桌音效，下次操作重试 */ }
    finally { loading = false }
  }

  function unlock() {
    if (muted.value || away || document.hidden || !window.AudioContext) return
    try {
      context ??= new AudioContext()
      if (context.state !== 'running') void context.resume().catch(() => {})
      void loadVoice(context)
      void startMusic(context)
    } catch { /* 受限浏览器由牌面和文字提示 */ }
  }

  function syncPlayback() {
    if (muted.value || away || document.hidden) {
      stopVoice()
      void context?.suspend().catch(() => {})
    } else if (context) unlock()
  }

  function hidePage() {
    away = true
    syncPlayback()
    if (context && music?.buffer) {
      const position = (context.currentTime - startedAt) % music.buffer.duration
      sessionStorage.setItem(positionKey, String(position))
    }
  }

  function showPage() {
    away = false
    syncPlayback()
  }

  function sound(cue: Cue = 'tap') {
    const ctx = context
    if (!ctx || muted.value || document.hidden || ctx.state !== 'running') return
    const now = ctx.currentTime
    if (cue === 'flip' || cue === 'shuffle') {
      stopVoice()
      accent?.disconnect()
    }
    if (cue === 'deal' || cue === 'flip' || cue === 'shuffle') {
      if (!noise) {
        noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .16), ctx.sampleRate)
        const channel = noise.getChannelData(0)
        for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1
      }
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = cue === 'flip' ? 1000 : 2400
      filter.connect(ctx.destination)
      const length = cue === 'flip' ? .14 : .075
      for (let i = 0; i < (cue === 'shuffle' ? 5 : 1); i++) {
        const source = ctx.createBufferSource()
        source.buffer = noise
        const gain = ctx.createGain()
        const t = now + .034 * i
        gain.gain.setValueAtTime(.001, t)
        gain.gain.linearRampToValueAtTime(.115, t + .009)
        gain.gain.exponentialRampToValueAtTime(.001, t + length)
        source.connect(gain).connect(filter)
        source.start(t, 0, length)
      }
      return
    }
    const line = typeof cue === 'object' ? cue.line : spokenCues[cue]
    const featured = !!line
    let output: AudioNode = ctx.destination
    if (line) {
      announce(ctx, line)
      accent?.disconnect()

      accent = ctx.createGain()
      accent.gain.value = voiceBuffer ? .60 : 1
      accent.connect(ctx.destination)
      output = accent
    }
    const notes = typeof cue === 'object' ? cue.notes : tunes[cue]
    notes.forEach((frequency, index) => {
      const oscillator = ctx.createOscillator()
      const gain = ctx.createGain()
      oscillator.type = featured ? 'sine' : 'triangle'
      oscillator.frequency.value = frequency
      const t = now + index * (featured ? .095 : .085)
      const length = featured && index === notes.length - 1 ? .46 : .23
      if (featured) {
        oscillator.frequency.setValueAtTime(frequency * 1.012, t)
        oscillator.frequency.exponentialRampToValueAtTime(frequency, t + .04)
      }
      gain.gain.setValueAtTime(.001, t)
      gain.gain.exponentialRampToValueAtTime(.075, t + .008)
      gain.gain.exponentialRampToValueAtTime(.001, t + length)
      if (featured) {
        // 短促泛音模拟拨弦，低音收尾用于失分。
        const overtone = ctx.createOscillator()
        const attack = ctx.createGain()
        overtone.frequency.value = frequency * (cue === 'lose' ? .5 : 2.01)
        attack.gain.setValueAtTime(.32, t)
        attack.gain.exponentialRampToValueAtTime(.001, t + .12)
        overtone.connect(attack).connect(gain)
        overtone.start(t)
        overtone.stop(t + .13)
      }
      oscillator.connect(gain).connect(output)
      oscillator.start(t)
      oscillator.stop(t + length + .01)
    })
  }
  watch(muted, value => {
    localStorage.setItem('muted', String(value))
    if (value) syncPlayback()
    else unlock()
  })
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
  window.addEventListener('click', unlock)
  document.addEventListener('visibilitychange', syncPlayback)
  window.addEventListener('pagehide', hidePage)
  window.addEventListener('pageshow', showPage)
  onBeforeUnmount(() => {
    window.removeEventListener('pointerdown', unlock)
    window.removeEventListener('keydown', unlock)
    window.removeEventListener('click', unlock)
    document.removeEventListener('visibilitychange', syncPlayback)
    window.removeEventListener('pagehide', hidePage)
    window.removeEventListener('pageshow', showPage)
    void context?.close()
  })
  return sound
}
