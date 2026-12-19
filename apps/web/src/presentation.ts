import type { TableView } from '@fish/protocol'

export function canStart(view: TableView) {
  return view.players.length >= 2 && view.players.every(p => p.online && (p.seat === view.owner || p.ready))
}

export function roundHint(view: TableView) {
  if (view.players.length < 2) return '再邀请 1 位好友就能开局'
  if (view.players.some(p => !p.online)) return '等待离线玩家重连'
  const waiting = view.players.filter(p => p.seat !== view.owner && !p.ready)
  if (waiting.some(p => p.seat === view.me)) return '确认准备后，房主才能开局'
  if (waiting.length) return '等待 ' + waiting.length + ' 人准备'
  return view.me === view.owner ? '全员准备就绪' : '已准备，等待房主开局'
}

export function avatar(seat: number) {
  return '/art/avatar' + [1, 0, 2, 3, 4, 5][seat] + '.webp'
}

export function signed(score: number) {
  return score > 0 ? '+' + score : String(score)
}

export function ranked(players: { name: string, score: number }[]) {
  return [...players].sort((a, b) => b.score - a.score)
}
