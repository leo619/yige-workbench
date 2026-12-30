import type { PluginRequests } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import { assetsDir, botHomes, readFace } from './faces'
import { putAttachment, removeAttachment, searchFiles } from './files'
import {
  agentModels, chatTitle, checkChoice, cleanupPreview, createWithModel, describeAgents, fail, installedAgents, launch, runOrca, showChat, type Run
} from './orca-cli'
import { isBot, isGroup, isGroupChat, type Chat, type Snapshot, type View } from './protocol'
import { readRest, readScene } from './scene'
import { say } from './text'

export default function activate(orca: OrcaWorkerApi): void {
  register(orca, runOrca)
}

export function register(orca: OrcaWorkerApi, run: Run): void {
  const findTarget = async (workspaceId: string) => {
    const { workspaces } = await orca.host.call('workspace.list')
    const target = workspaces.find(w => w.id === workspaceId)
    if (!target) throw fail('invalid_params', say('找不到所选工作区，请刷新后重选。'))
    return target
  }

  const clearDraft = async ({ key, at }: { key: string; at: number }) => {
    if (!key.startsWith('draft:')) return
    const stored = await orca.storage.get(key) as { at?: unknown } | null
    if (stored?.at === at) await orca.storage.delete(key)
  }

  const openChat = async ({ bot, id, title }: Chat) => {
    // 群聊成员的会话在 Bot 主页里没有自己的标签，要打开的是那个群。
    const group = isGroupChat(id)
    if (id && !group && await showChat(run, bot, id).then(() => true, () => false)) return ''
    // 没有对话，或者对话已经打不开，就去 Bot 的主页。
    const name = group ? title ?? await chatTitle(run, bot, id) : bot
    const { workspaces } = await orca.host.call('workspace.list')
    const found = workspaces.filter(w => isBot(w) && isGroup(w) === group && w.name === name)
    if (found.length !== 1) throw fail('not_found', !name ? say('找不到这个群聊，请在左侧栏打开。') : say(group ? '找不到群聊「{0}」，请在左侧栏打开。' : '找不到 Bot「{0}」，请在左侧栏打开。', name))
    const here = group && (await orca.host.call('workspace.readContext'))?.workspaceId === found[0].id
    await orca.host.call('workspace.open', { workspaceId: found[0].id })
    if (here) return say('主窗口已经是「{0}」这个群。', name)
    return id && !group ? say('这个对话没能打开，已转到「{0}」的主页。', bot) : ''
  }

  // 等主人处理的事项列在 Orca 右栏的「主页」里。没有公开的办法直接切到那个页签：
  // 打开别的 Bot 主页时，Orca 默认显示它；已经在这里的，只能请主人点一下。
  const openHome = async ({ bot, id, title }: Chat) => {
    const [{ workspaces }, context] = await Promise.all([orca.host.call('workspace.list'), orca.host.call('workspace.readContext')])
    const here = workspaces.find(w => w.id === context?.workspaceId)
    if (here && isBot(here) && (isGroup(here) ? isGroupChat(id) && here.name === title : here.name === bot)) return say('这件事在 Orca 的「主页」里等你，点右栏最上面的「主页」就能看到。')
    const found = workspaces.filter(w => isBot(w) && !isGroup(w) && w.name === bot)
    if (found.length !== 1) throw fail('not_found', say('找不到 Bot「{0}」，请在左侧栏打开它，再点右栏的「主页」。', bot))
    await orca.host.call('workspace.open', { workspaceId: found[0].id })
    return say('已打开「{0}」。这件事在右栏的「主页」里等你，如果还停在这个面板，点最上面的「主页」。', bot)
  }

  // 主窗口切到任务页或 Bot 主页时 Orca 会关掉面板，切回来重新打开。上次的内容留在这里。
  let last: Snapshot | null = null
  let lastPlace = ''
  const views = new Map<string, View>()
  orca.panels.handle('team.last', async () => {
    const id = (await orca.host.call('workspace.readContext'))?.workspaceId ?? lastPlace
    return { snapshot: last, view: views.get(id) ?? null }
  })
  orca.panels.handle('team.scene', async () => {
    const context = await orca.host.call('workspace.readContext')
    const id = context?.workspaceId
    if (!context || !id) return null
    const { workspaces } = await orca.host.call('workspace.list')
    const workspace = workspaces.find(w => w.id === id)
    const scene = await readScene(run, { id, name: workspace?.name ?? context.displayName, path: workspace?.path })
    lastPlace = id
    views.set(id, { ...views.get(id), scene })
    return scene
  })
  orca.panels.handle('team.rest', async place => {
    const rest = await readRest(run, place)
    const view = views.get(place.id)
    if (view) view.rest = rest
    return rest
  })

  // 面板会同时要好几个 Bot 的头像，目录只查一次。
  let homes: ReturnType<typeof botHomes> | null = null
  orca.panels.handle('bot.face', async ({ bot }) => {
    homes ??= botHomes(run).finally(() => { homes = null })
    return readFace(bot, (await homes.catch(() => null))?.get(bot), assetsDir(process.env))
  })

  orca.panels.handle('team.snapshot', async () => {
    const [listing, context] = await Promise.all([
      orca.host.call('workspace.list', { includeStatus: true }),
      orca.host.call('workspace.readContext')
    ])
    const details: Snapshot['details'] = []
    for (let start = 0; start < listing.workspaces.length; start += 8) {
      details.push(...await Promise.all(listing.workspaces.slice(start, start + 8).map(async ({ id }) => {
        try {
          const result = await orca.host.call('agents.list', { workspaceId: id })
          return { id, agents: result.agents }
        } catch {
          return { id, agents: null }
        }
      })))
    }
    const currentId = context?.workspaceId ?? null
    if (currentId && !details.some(({ id }) => id === currentId)) {
      try {
        const result = await orca.host.call('agents.list', { workspaceId: currentId })
        details.push({ id: currentId, agents: result.agents })
      } catch {
        details.push({ id: currentId, agents: null })
      }
    }
    const described = await describeAgents(run, { ...listing, details }).then(() => true, () => false)
    return last = { ...listing, currentId, details, described }
  })

  // 只在主人点击时由面板调用。
  orca.panels.handle('jump', async ({ terminalId, tab, ...place }) => {
    if (terminalId && await orca.host.call('terminal.focus', { terminalId }).then(({ focused }) => focused, () => false)) return ''
    if ('chat' in place) return openChat(place.chat)
    if ('home' in place) return openHome(place.home)
    await orca.host.call('workspace.open', place)
    // 只到了工作区，它可能本来就开着，得告诉主人剩下一步。工作区条目不带 terminalId，到这里就对了。
    if (terminalId) return say('没能定位到这个终端，它可能已经退出。只打开了它的工作区。')
    if (terminalId === null && tab) return say('它的聊天在标签「{0}」里，请点那个标签。', tab)
    return terminalId === null ? say('已打开工作区。Orca 不能直接切到某个聊天，请点它的标签。') : ''
  })

  orca.panels.handle('agents.installed', async ({ workspaceId }) => installedAgents(run, await findTarget(workspaceId)))
  orca.panels.handle('agents.models', async ({ workspaceId, agent }) => agentModels(run, await findTarget(workspaceId), agent))

  orca.panels.handle('cleanup.preview', () => cleanupPreview(run))

  orca.panels.handle('files.search', async ({ workspaceId, query }) => {
    const { path, hostId } = await findTarget(workspaceId)
    if (hostId && hostId !== 'local') throw fail('unavailable', say('工作区在别的主机上，这里列不出它的文件。'))
    return { root: path, paths: await searchFiles(path, query) }
  })
  orca.panels.handle('attachment.put', putAttachment)
  orca.panels.handle('attachment.remove', async ({ id }) => {
    await removeAttachment(id)
    return null
  })

  orca.panels.handle('workflow.launch', async ({ workspaceId, prompt, draft, ...choice }) => {
    const target = await findTarget(workspaceId)
    await checkChoice(run, target, choice)
    const result = await launch(run, target, prompt, choice)
    // 已经送达了，草稿清不掉也不算失败。
    if (result.confirmed) await clearDraft(draft).catch(() => {})
    return result
  })

  orca.panels.handle('schedule.list', () => orca.host.call('automation.list'))
  // 排队创建：同样的请求连着来两次时，第二次能看到第一次建好的。
  let creating: Promise<unknown> = Promise.resolve()
  orca.panels.handle('schedule.create', input => {
    const turn = creating.then(() => createSchedule(input))
    creating = turn.catch(() => {})
    return turn
  })
  async function createSchedule({ model, effort, draft, ...task }: PluginRequests['schedule.create']['input']) {
    const choice = { agent: task.agent, model, effort }
    const target = await findTarget(task.workspaceId)
    await checkChoice(run, target, choice)
    // 上次请求可能已经建成却没等到回复，内容完全相同就不再建一个。Orca 的列表只给提示词前 4096 个字符。
    const { automations } = await orca.host.call('automation.list')
    const existed = automations.some(a => a.workspaceId === task.workspaceId && a.agent === task.agent && a.name === task.name &&
      a.schedule === task.schedule && a.prompt === task.prompt.slice(0, 4096))
    if (existed) return { existed }
    if (model) await createWithModel(run, target, task, choice)
    else await orca.host.call('automation.create', task)
    await clearDraft(draft).catch(() => {})
    return { existed }
  }
}
