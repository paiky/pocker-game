import { readFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'

const dist = new URL('../../../apps/web/dist/', import.meta.url)
const mime = new Map([
  ['html', 'text/html; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'],
  ['js', 'text/javascript; charset=utf-8'],
  ['webp', 'image/webp'],
])

// 隧道只发布游戏页面和构建产物。牌局接口、WebSocket 由同一进程处理。
export async function servePage(pathname: string, res: ServerResponse) {
  const page = /^\/(?:practice\/?|r\/[\w-]{32}\/?|index\.html)?$/.test(pathname)
  const asset = /^\/(?:assets\/[\w-]+\.(?:js|css)|art\/[\w-]+\.webp)$/.test(pathname)
  if (!page && !asset) return false
  const file = page ? 'index.html' : pathname.slice(1)
  try {
    const data = await readFile(new URL(file, dist))
    res.setHeader('content-type', mime.get(file.split('.').at(-1)!)!)
    res.setHeader('referrer-policy', 'no-referrer')
    res.end(data)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}
