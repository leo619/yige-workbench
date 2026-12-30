import { constants } from 'node:fs'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { openPlain } from './files'
import { flag, type Run } from './orca-cli'
import { isBot, type Face } from './protocol'

const PLAIN = '#b3dbf4'
// shortcut: Orca 一次回复最多 1 MiB，编码后还会大三分之一；更大的上传头像显示首字，要支持得先缩小。
const MAX_PICTURE = 700 * 1024
const MAX_PROFILE = 256 * 1024

/** 名字的第一个字，读不到图时用。 */
export const initial = (name: string) => Array.from(name.trim())[0]?.toUpperCase() ?? '?'

/** bot.json 里的 avatar：自带的吉祥物、上传的图片，或者就是一个 emoji。规则和 Orca 的 bot-avatar.js 一致。 */
export function parseAvatar(value: unknown): { mascot: string } | { upload: true } | { emoji: string } | null {
  if (typeof value !== 'string' || !value) return null
  if (value.startsWith('mascot:')) return /^[A-Z]\d$/.test(value.slice(7)) ? { mascot: value.slice(7) } : null
  if (value.startsWith('upload:')) return value.length > 7 ? { upload: true } : null
  return { emoji: Array.from(value).slice(0, 8).join('') }
}

/** Orca 自带的图放在哪里。不写死应用路径，找不到就用首字。 */
export function assetsDir(env: Record<string, string | undefined>) {
  const resources = env.ORCA_APP_RESOURCES_PATH ?? /^(.*)[\\/]bin[\\/][^\\/]+$/.exec(env.ORCA_CLI_COMMAND ?? '')?.[1]
  return resources ? join(resources, 'app.asar.unpacked', 'out', 'renderer', 'assets') : null
}

const isDark = (color: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.18
}

/** 和 Orca 一样，替换吉祥物里留好的两个变量：底色，深底色时的描边。 */
export const paintMascot = (svg: string, color: string) =>
  svg.replace(`var(--avatar-bg,${PLAIN})`, color).replace('var(--avatar-rim,0)', isDark(color) ? '1' : '0')

const mascots = new Map<string, Promise<string>>()
async function mascot(dir: string, id: string) {
  // 文件名带哈希，每个版本都不同。
  const name = (await readdir(dir)).find(file => file.startsWith(`${id}-`) && file.endsWith('.svg'))
  if (!name) throw new Error(`没有 ${id}`)
  return readFile(join(dir, name), 'utf8')
}

/** 在同一个打开的文件上读，最多读 limit 字节，读的时候变大了也一样。 */
async function readSmall(path: string, limit: number) {
  const file = await openPlain(path, constants.O_RDONLY)
  try {
    const bytes = Buffer.alloc(limit + 1)
    let length = 0
    for (let read = -1; read && length <= limit; length += read) read = (await file.read(bytes, length, bytes.length - length)).bytesRead
    if (length > limit) throw new Error('文件太大')
    return bytes.subarray(0, length)
  } finally {
    await file.close()
  }
}

const isPng = (bytes: Bytes) => /^\x89PNG\r\n\x1a\n[^]{4}IHDR/.test(bytes.subarray(0, 16).toString('latin1'))

/** 只读 bot.json 里的头像字段和头像图片。任何一步读不到都退回首字。 */
export async function readFace(name: string, home: { path: string; id: string } | undefined, assets: string | null): Promise<Face> {
  const plain = { text: initial(name) }
  try {
    if (!home || !isBot(home) || !(await lstat(home.path)).isDirectory()) return plain
    const { id, avatar, avatarColor } = JSON.parse((await readSmall(join(home.path, 'bot.json'), MAX_PROFILE)).toString('utf8')) as Record<string, unknown>
    if (id !== home.id) return plain
    const color = typeof avatarColor === 'string' && /^#[0-9a-f]{6}$/.test(avatarColor) ? avatarColor : PLAIN
    const parsed = parseAvatar(avatar)
    if (!parsed) return plain
    if ('emoji' in parsed) return { text: parsed.emoji, color }
    if ('upload' in parsed) {
      const picture = await readSmall(join(home.path, 'avatar.png'), MAX_PICTURE)
      return isPng(picture) ? { ...plain, src: `data:image/png;base64,${picture.toString('base64')}` } : plain
    }
    if (!assets) return plain
    const key = join(assets, parsed.mascot)
    const svg = mascots.get(key) ?? mascot(assets, parsed.mascot)
    mascots.set(key, svg)
    // 读失败的不留着，下次再试。
    svg.catch(() => mascots.delete(key))
    return { ...plain, src: `data:image/svg+xml;base64,${Buffer.from(paintMascot(await svg, color)).toString('base64')}` }
  } catch {
    return plain
  }
}

/** 每个 Bot 的主页目录。按编号对应，不按目录名。 */
export async function botHomes(run: Run) {
  const [{ bots }, { worktrees }] = await Promise.all([run(['bot', 'list'], 8_000), run(['worktree', 'ps', flag('limit', '1000')], 10_000)]) as [
    { bots: { id: string; name: string }[] }, { worktrees: { path: string; bot?: string; botHome?: boolean }[] }
  ]
  return new Map(bots.flatMap(({ id, name }) => {
    const path = worktrees.find(w => w.botHome && w.bot === name)?.path
    return path ? [[name, { id, path }] as const] : []
  }))
}
