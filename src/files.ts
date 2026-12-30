import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fail } from './orca-cli'
import { say } from './text'

const MAX_ATTACHMENT = 10 * 1024 * 1024
const MAX_WALK = 5000
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'venv', '__pycache__'])

function gitFiles(root: string) {
  return new Promise<string[] | null>(resolve => {
    // 不让仓库自己的配置借这次查询运行程序。
    execFile('git', ['-c', 'core.fsmonitor=false', '-C', root, 'ls-files', '-co', '--exclude-standard', '-z'], { timeout: 10_000, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout) => resolve(error ? null : stdout.split('\0').filter(Boolean)))
  })
}

// 不是 Git 仓库时自己走一遍目录。
async function walk(root: string) {
  const found: string[] = []
  const pending = ['']
  while (pending.length && found.length < MAX_WALK) {
    const folder = pending.shift()!
    for (const entry of await readdir(join(root, folder), { withFileTypes: true }).catch(() => [])) {
      if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue
      const path = folder ? `${folder}/${entry.name}` : entry.name
      if (entry.isDirectory()) pending.push(path)
      else if (entry.isFile()) found.push(path)
    }
  }
  return found
}

let cache: { root: string; at: number; paths: Promise<string[]> } | null = null

/** 工作区里名字匹配的文件和文件夹（以 / 结尾），相对路径。 */
export async function searchFiles(root: string, query: string): Promise<string[]> {
  // 每敲一个字都会来查，短时间内用同一份清单。
  if (cache?.root !== root || Date.now() - cache.at > 20_000) {
    const paths = gitFiles(root).then(files => files ?? walk(root)).then(files => {
      const folders = new Set(files.flatMap(file => file.split('/').slice(0, -1).map((_, i, parts) => `${parts.slice(0, i + 1).join('/')}/`)))
      return [...folders, ...files]
    })
    cache = { root, at: Date.now(), paths }
  }
  const wanted = query.toLowerCase()
  const rank = (path: string) => {
    const name = path.replace(/\/$/, '').split('/').at(-1)!.toLowerCase()
    return name.startsWith(wanted) ? 0 : name.includes(wanted) ? 1 : path.toLowerCase().includes(wanted) ? 2 : 3
  }
  return (await cache.paths).map(path => ({ path, rank: rank(path) })).filter(x => x.rank < 3)
    .sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || (a.path < b.path ? -1 : 1)).slice(0, 12).map(x => x.path)
}

// shortcut: 附件不自动清理，定时任务以后还要读；占用变大时再按「没有任务引用」来删。
// shortcut: 没有接口告诉 worker 自己的键，从安装位置 plugins/<键>/<内容哈希>/ 里认；从文件夹加载的一律是 local。Orca 提供接口后改用它。
export const pluginKey = (url: string) => /\/plugins\/([^/]+\.workspace-workbench)\/[0-9a-f]{64}\//.exec(url)?.[1] ?? 'local.workspace-workbench'

/** 只打开普通文件，不跟随符号链接。Windows 没有 O_NOFOLLOW，所以先看一眼再打开。 */
export async function openPlain(path: string, flags: number) {
  if (!(await lstat(path)).isFile()) throw fail('invalid_params', say('不是普通文件。'))
  const file = await open(path, flags | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  if ((await file.stat()).isFile()) return file
  await file.close()
  throw fail('invalid_params', say('不是普通文件。'))
}

/** 附件的总目录。中间任何一级被换成符号链接，就不再往里写，也不从里面删。 */
async function attachmentRoot() {
  const data = process.env.ORCA_USER_DATA_PATH
  if (!data) throw fail('unavailable', say('找不到插件的数据目录，附件没有保存。'))
  let folder = data
  for (const part of ['plugins-data', pluginKey(import.meta.url), 'attachments']) {
    folder = join(folder, part)
    await mkdir(folder).catch(() => {})
    if (!(await lstat(folder)).isDirectory()) throw fail('unavailable', say('附件目录被指到了别处，没有动它。'))
  }
  return folder
}

async function attachmentFolder(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw fail('invalid_params', say('附件编号不对。'))
  return join(await attachmentRoot(), id)
}

/** 能在各个系统上用的文件名：去掉路径符号、开头的点、结尾的点和空格，避开 Windows 的设备名。 */
export function safeName(name: string) {
  const plain = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').slice(-80).replace(/^\.+|[. ]+$/g, '') || 'file'
  return /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³]) *(\.|$)/i.test(plain) ? `_${plain}` : plain
}

/** 面板单条消息最多 64 KiB，附件分块送来：第一块不带 id，之后带着返回的 id 接着写同一个文件。 */
export async function putAttachment({ id, name, data }: { id?: string; name: string; data: string }) {
  const folder = await attachmentFolder(id ?? crypto.randomUUID())
  const path = join(folder, safeName(name))
  const bytes = Buffer.from(data, 'base64')
  if (!id) await mkdir(folder)
  else if (!(await lstat(folder)).isDirectory()) throw fail('invalid_params', say('附件编号不对。'))
  const append = constants.O_WRONLY | constants.O_APPEND
  // 编号只认第一块建的那个文件：第一块必须新建，之后的必须已经在。
  const file = id ? await openPlain(path, append) : await open(path, append | constants.O_CREAT | constants.O_EXCL)
  let tooLarge = false
  try {
    tooLarge = (await file.stat()).size + bytes.length > MAX_ATTACHMENT
    if (!tooLarge) await file.appendFile(bytes)
  } finally {
    await file.close()
  }
  if (tooLarge) {
    await removeAttachment(folder.slice(-36))
    throw fail('too_large', say('附件超过 10 MB。'))
  }
  return { id: folder.slice(-36), path }
}

export async function removeAttachment(id: string) {
  const folder = await attachmentFolder(id)
  const found = await lstat(folder).catch(() => null)
  if (found && !found.isDirectory()) throw fail('invalid_params', say('附件编号不对。'))
  await rm(folder, { recursive: true, force: true })
}
