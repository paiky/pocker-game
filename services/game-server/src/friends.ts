import { spawn, spawnSync } from 'node:child_process'
import { access } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import qrcode from 'qrcode-terminal'

export async function prepareFriends() {
  const emails = (process.env.FRIEND_EMAILS ?? '').split(',').map(mail => mail.trim())
  if (!emails.every(mail => /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(mail))) {
    throw new Error('请设置 FRIEND_EMAILS，填写自己和好友的完整邮箱，用英文逗号分隔。')
  }
  await access(new URL('../../../apps/web/dist/index.html', import.meta.url)).catch(() => {
    throw new Error('找不到游戏发布包，请先运行 pnpm build。')
  })
  return (port: number, publish: (host: string) => void) => {
    const tunnel = spawn(process.env.CLOUDFLARED || 'cloudflared', [
      'tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate', '--allowed-mail', emails.join(','),
    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    function stop(code: number, message: string) {
      console.log(message)
      process.exit(code)
    }
    process.on('exit', () => tunnel.kill())
    process.once('SIGINT', () => stop(0, '已停止本次好友桌和隧道。'))
    process.once('SIGTERM', () => stop(0, '已停止本次好友桌和隧道。'))
    tunnel.once('error', () => stop(1, '无法启动 cloudflared，请检查 CLOUDFLARED 路径。'))
    tunnel.once('exit', () => stop(1, '隧道已退出，请检查网络及 cloudflared 对 --allowed-mail 的支持。'))
    const timeout = setTimeout(() => stop(1, '隧道启动超时，请检查网络后重试。'), 45_000)
    const lines = createInterface({ input: tunnel.stderr })
    let host = ''
    let announced = false
    lines.on('line', line => {
      if (announced) return
      host ||= line.match(/https:\/\/([a-z0-9-]+\.trycloudflare\.com)\b/)?.[1] ?? ''
      if (!host || !line.includes('Registered tunnel connection')) return
      announced = true
      clearTimeout(timeout)
      publish(host)
      const url = `https://${host}/`
      console.log(`好友入口 ${url}`)
      qrcode.generate(url, { small: true })
      if (process.platform === 'win32') {
        console.log('输入 C 并回车复制入口，输入 Q 并回车停止。')
        createInterface({ input: process.stdin }).on('line', input => {
          const command = input.trim().toLowerCase()
          if (command === 'q') stop(0, '已停止本次好友桌和隧道。')
          if (command === 'c') {
            const result = spawnSync('clip.exe', { input: url, windowsHide: true })
            console.log(result.status === 0 ? '已复制入口。' : '请手动复制上面的链接。')
          }
        })
      }
      console.log('用名单内邮箱验证后创建房间，再复制房间邀请。按 Ctrl+C 停止本次服务。')
    })
  }
}
