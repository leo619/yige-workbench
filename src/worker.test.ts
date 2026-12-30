import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { assetsDir, paintMascot, parseAvatar, readFace } from './faces'
import { pluginKey, safeName, searchFiles } from './files'
import { agents, bot, capabilities, context, group, listing, tasks } from './fixtures'
import { askBots, findCli, launch, localBots, pinned, scheduleArgs, targetArgs, type Run } from './orca-cli'
import type { Jump } from './protocol'
import { hear } from './text'
import * as main from './worker'

/** Orca 只收纯 JSON：值为 undefined 的字段会让整个返回值被拒。 */
function plain<T>(value: T): T {
  assert.deepEqual(JSON.parse(JSON.stringify(value)), value)
  return value
}

test('reads the SDK envelopes, preserves per-workspace failures, and adds chat titles and how agents stopped', async () => {
  const states = ['failed', 'interrupted', 'unconfirmed', 'done'] as const
  const host = mockHost({ capabilities, results: {
    'workspace.list': listing,
    'workspace.readContext': context,
    'agents.list': ({ workspaceId }: { workspaceId: string }) => {
      if (workspaceId === 'workspace:idle') throw hostError('not_found')
      return { agents: states.map((_, i) => ({ ...agents.agents[0], title: i ? null : '已有标题', state: 'done', stateStartedAt: 100 + i })) }
    }
  } })
  const rows = states.map((status, i) => ({ agentType: 'codex', stateStartedAt: 100 + i, orcaSessionId: `chat-${i}`, taskTitle: '任务名', conversationName: `会话 ${i}`, activity: { status } }))
  // Bot 建的普通工作区也标着 bot，里面的 Agent 不是 Bot。
  let answer = (): object => ({ worktrees: [{ path: '/fixture/one', bot: '小助手', agents: rows }, { path: '/other', agents: rows.map(r => ({ ...r, conversationName: '别处' })) }] })
  const worker = await mountWorker({ default: orca => main.register(orca, async () => answer()) }, { host })
  const snapshot = plain(await worker.request('team.snapshot'))
  assert.equal(snapshot.currentId, context.workspaceId)
  assert.deepEqual(host.callsOf('workspace.list')[0], { includeStatus: true })
  assert.equal(snapshot.details[1].agents, null)
  assert.equal(snapshot.described, true)
  assert.deepEqual(snapshot.details[0].agents?.map(a => [a.title, a.stopped ?? null, a.orcaId]), [
    ['已有标题', 'failed', 'chat-0'], ['会话 1', 'interrupted', 'chat-1'], ['会话 2', 'unconfirmed', 'chat-2'], ['会话 3', null, 'chat-3']
  ])
  assert.ok(snapshot.details[0].agents?.every(a => !('bot' in a)))
  const home = answer
  answer = () => ({ worktrees: (home() as { worktrees: object[] }).worktrees.map(w => ({ ...w, botHome: true })) })
  assert.equal(plain(await worker.request('team.snapshot')).details[0].agents?.[0].bot, '小助手')
  answer = () => { throw hostError('timeout') }
  const partial = await worker.request('team.snapshot')
  assert.equal(partial.described, false, '读不到出错信息要说出来，不能悄悄当成已完成')
  assert.deepEqual(partial.details[0].agents?.map(a => a.title), ['已有标题', null, null, null])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('asks local bots a few at a time, names the ones that fail, and fails only when all do', async () => {
  const names = await localBots(async () => ({ bots: [...'甲乙丙丁戊'].map((name): object => ({ name })).concat({ name: '远处的', server: { name: 'grokbot' } }) }))
  assert.deepEqual(names, [...'甲乙丙丁戊'], '不问配对服务器上的 Bot')
  let running = 0
  let most = 0
  const ask = async (name: string) => {
    most = Math.max(most, ++running)
    await new Promise(resolve => { setTimeout(resolve, 2) })
    running--
    if (name === '丙') throw hostError('timeout', '夹具超时')
    return name
  }
  assert.deepEqual(await askBots(names, ask), { answers: ['甲', '乙', '丁', '戊'], failed: ['丙'] })
  assert.ok(most > 1 && most <= 4, `同时最多四个，实际 ${most}`)
  await assert.rejects(() => askBots(['丙'], ask), /夹具超时/)
  assert.deepEqual(await askBots([], ask), { answers: [], failed: [] })
})

test('opens the bot home for work that waits for the owner, but never leaves a place that already shows it', async () => {
  const other = { ...bot, id: 'folder:other', name: '别的 Bot', path: '/fixture/.orca/bots/bot-2' }
  const host = mockHost({ capabilities, results: { 'workspace.list': { ...listing, workspaces: [...listing.workspaces, bot, other, group] }, 'workspace.open': { opened: true }, 'workspace.readContext': () => context } })
  const worker = await mountWorker({ default: orca => main.register(orca, async () => { throw hostError('action_failed', '不该用命令行') }) }, { host })
  const home = { bot: bot.name, id: 'bot-group-member-1', title: group.name }
  const from = async (workspaceId: string, chat: { bot: string; id?: string; title?: string } = home) => {
    host.respond('workspace.readContext', { ...context, workspaceId })
    const before = host.callsOf('workspace.open').length
    const said = hear(await worker.request('jump', { home: chat }))
    return [host.callsOf('workspace.open').slice(before).map(call => (call as { workspaceId: string }).workspaceId), said]
  }
  const stay = '这件事在 Orca 的「主页」里等你，点右栏最上面的「主页」就能看到。'
  const go = '已打开「夹具 Bot」。这件事在右栏的「主页」里等你，如果还停在这个面板，点最上面的「主页」。'
  assert.deepEqual(await from(group.id), [[], stay])
  assert.deepEqual(await from(bot.id), [[], stay])
  assert.deepEqual(await from(context.workspaceId), [[bot.id], go])
  assert.deepEqual(await from(other.id), [[bot.id], go], '别的 Bot 主页里没有这条')
  assert.deepEqual(await from(group.id, { ...home, title: '别的群' }), [[bot.id], go])
  assert.deepEqual(await from(group.id, { bot: bot.name, id: 'home', title: '主聊天' }), [[bot.id], go])
  await assert.rejects(() => from(context.workspaceId, { bot: '不在了' }), /找不到 Bot「\{0\}」.*不在了/)
  await worker.deactivate()
})

test('jumps to the terminal, and falls back to the chat, its group or the workspace', async () => {
  let focus: () => { focused: boolean } = () => ({ focused: true })
  let opens = true
  const opened: string[] = []
  // 普通文件夹和群聊同名时，不能开错。
  const workspaces = [...listing.workspaces, bot, group, { ...bot, id: 'folder:same', path: '/fixture/same' }, { ...group, id: 'folder:plain', path: '/fixture/plain' }]
  const host = mockHost({ capabilities, results: { 'workspace.list': { ...listing, workspaces }, 'workspace.open': { opened: true }, 'terminal.focus': () => focus() } })
  const worker = await mountWorker({ default: orca => main.register(orca, async args => {
    if (args[2] !== 'open') return { chats: [{ id: 'bot-group-member-2', title: group.name }] }
    opened.push(args.join(' '))
    if (!opens) throw hostError('invalid_argument', 'has no chat')
    return {}
  }) }, { host })
  const jump = async (input: Jump) => {
    const before = host.callsOf('workspace.open').length
    said = hear(await worker.request('jump', input))
    return host.callsOf('workspace.open').slice(before).map(call => (call as { workspaceId: string }).workspaceId)
  }
  let said = ''
  const { workspaceId } = context
  assert.deepEqual(await jump({ terminalId: 'term:1', workspaceId }), [])
  assert.deepEqual(host.callsOf('terminal.focus'), [{ terminalId: 'term:1' }])
  focus = () => ({ focused: false })
  assert.deepEqual(await jump({ terminalId: 'term:1', workspaceId }), [workspaceId])
  focus = () => { throw hostError('not_found') }
  assert.deepEqual(await jump({ terminalId: 'term:gone', workspaceId }), [workspaceId])
  assert.match(said, /没能定位到这个终端/)
  assert.deepEqual(await jump({ terminalId: null, workspaceId }), [workspaceId])
  assert.match(said, /不能直接切到某个聊天/, '工作区可能本来就开着，不说就像没反应')
  assert.deepEqual(await jump({ terminalId: null, workspaceId, tab: '修登录' }), [workspaceId])
  assert.equal(said, '它的聊天在标签「修登录」里，请点那个标签。')
  assert.equal(host.callsOf('terminal.focus').length, 3, '聊天没有终端可以定位')
  assert.deepEqual(await jump({ workspaceId }), [workspaceId])
  assert.equal(said, '')
  assert.equal(host.callsOf('terminal.focus').length, 3)

  assert.deepEqual(await jump({ chat: { bot: bot.name, id: 'chat-1' } }), [])
  assert.deepEqual(opened, [`bot chats open --chat=chat-1 --bot=${bot.name} --focus`])
  opens = false
  assert.equal(said, '')
  assert.deepEqual(await jump({ chat: { bot: bot.name, id: 'chat-1' } }), [bot.id])
  assert.equal(said, '这个对话没能打开，已转到「夹具 Bot」的主页。')
  assert.deepEqual(await jump({ chat: { bot: bot.name } }), [bot.id])
  assert.equal(said, '', '本来就没有对话的事项，去主页就是对的')
  assert.deepEqual(await jump({ chat: { bot: bot.name, id: 'bot-group-member-1', title: group.name } }), [group.id])
  assert.deepEqual(await jump({ chat: { bot: bot.name, id: 'bot-group-member-2' } }), [group.id], '不知道群名就查一下')
  host.respond('workspace.readContext', { ...context, workspaceId: group.id })
  await jump({ chat: { bot: bot.name, id: 'bot-group-member-1', title: group.name } })
  assert.equal(said, '主窗口已经是「夹具群」这个群。', '不说就像没反应')
  await assert.rejects(() => worker.request('jump', { chat: { bot: bot.name, id: 'bot-group-member-3', title: '已解散' } }), /找不到群聊「\{0\}」.*已解散/)
  assert.equal(opened.length, 2)
  await worker.deactivate()
})

type Reply = Record<string, unknown>
const listItem = (uid: string, status: string, updatedAt: number, extra: Reply = {}) =>
  ({ uid, status, updatedAt, title: `事项 ${uid}`, owner: { name: '甲' }, chat: { id: 'bot-group-member-old', kind: 'chat', title: group.name }, question: null, snoozedUntil: null, links: [], ...extra })
const dispatch = (ref: string, state: string, startedAt: number | null, extra: Reply = {}) => ({ kind: 'dispatch', ref, latest: null, title: null, state, startedAt, settledAt: null, ...extra })

/** 一个小号的 Orca：两个 Bot，一个群，一个项目工作区。 */
async function mountTeam({ items = {}, chats = {}, workers = [], titles = {} }: {
  items?: Record<string, () => Reply[]>; chats?: Record<string, Reply[]>; workers?: Reply[][]; titles?: Record<string, string>
}) {
  const calls: string[] = []
  let current: string | undefined = group.id
  const plainBots = { ...bot, id: 'folder:plain', name: '普通文件夹', path: '/fixture/plain' }
  const host = mockHost({ capabilities, results: {
    'workspace.list': { ...listing, workspaces: [...listing.workspaces, bot, group, plainBots] },
    'workspace.readContext': () => current ? { ...context, workspaceId: current } : null
  } })
  const worker = await mountWorker({ default: orca => main.register(orca, async args => {
    const flags = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=')] }))
    calls.push(args.join(' '))
    if (args[0] === 'worktree') return { worktrees: [
      { worktreeId: 'repo::/fixture/one', path: '/fixture/one', displayName: '示例开发', workspaceKind: 'git', bot: '甲' },
      { worktreeId: bot.id, path: bot.path, displayName: bot.name, workspaceKind: 'folder-workspace', bot: '甲', botHome: true },
      { worktreeId: group.id, path: group.path, displayName: group.name, workspaceKind: 'folder-workspace' },
      { worktreeId: 'folder:plain', path: '/fixture/plain', displayName: '普通文件夹', workspaceKind: 'folder-workspace' }
    ] }
    if (args[1] === 'list') return { bots: Object.keys({ ...items, ...chats }).map(name => ({ name })) }
    if (args[1] === 'chats') return { chats: chats[flags.bot] ?? [] }
    if (args[1] === 'worker-list') { const n = Number(flags.cursor ?? 0); return { workers: workers[n] ?? [], page: n + 1 < workers.length ? { nextCursor: String(n + 1) } : {} } }
    if (args[1] === 'task-list') return { tasks: Object.entries(titles).map(([id, title]) => ({ id, title })) }
    // 每页两条，验证翻页。
    const wanted = (items[flags.bot]?.() ?? []).filter(({ status }) => 'all' in flags || (flags.status ? status === flags.status : status !== 'done' && status !== 'canceled'))
    const start = Number(flags.cursor ?? 0)
    return { items: wanted.slice(start, start + 2), ...(start + 2 < wanted.length ? { nextCursor: String(start + 2) } : {}) }
  }) }, { host })
  const read = async () => {
    const scene = plain(await worker.request('team.scene'))
    if (!scene) return null
    const { id, kind, name, tree } = scene
    return { scene, rest: plain(await worker.request('team.rest', { id, kind, name, tree })) }
  }
  return { worker, calls, read, go: (id?: string) => { current = id } }
}

test('tells a group, a bot and a project apart, and says nothing when no workspace is open', async () => {
  const { worker, read, go } = await mountTeam({ items: { 甲: () => [] } })
  const seen = async (id?: string) => { go(id); const view = await read(); return view && [view.scene.kind, view.scene.name, view.scene.tree] }
  assert.deepEqual(await seen(group.id), ['group', group.name, group.id])
  assert.deepEqual(await seen(bot.id), ['bot', '甲', bot.id])
  assert.deepEqual(await seen(context.workspaceId), ['workspace', '示例开发', 'repo::/fixture/one'], 'Bot 建的项目工作区也标着 bot，但不是 Bot')
  assert.deepEqual(await seen('folder:plain'), ['workspace', '普通文件夹', 'folder:plain'])
  assert.equal(await seen(undefined), null)
  assert.equal((await worker.request('team.last')).view?.scene.name, '普通文件夹', '没有工作区时给上一个')
  await assert.rejects(() => worker.request('team.rest', { id: 'x', kind: 'workspace', name: 'x', tree: null }), /认不出这个工作区/)
  go(bot.id)
  const { view } = await worker.request('team.last')
  assert.equal(view?.scene.name, '甲')
  assert.equal(view?.rest?.done, 0, '面板重开时连任务数一起带回来')
  await worker.deactivate()
})

test('collects group members and tasks by group name, and names the bot it could not read', async () => {
  const member = (n: number, extra: Reply = {}) => ({ id: `bot-group-member-${n}`, title: group.name, closed: false, home: false, lastActivityAt: n, lastSaid: null, ...extra })
  const turn = (state: string, outcome?: string) => ({ lastTurn: { state, at: 40, ...(outcome ? { outcome } : {}) } })
  const { worker, read } = await mountTeam({
    chats: {
      甲: [member(1, { ...turn('settled', 'success'), lastSaid: '**好了**\n用 `x`' }), member(2, { title: '别的群' }), { ...member(3), id: 'chat', title: group.name }],
      乙: [member(4, { closed: true, ...turn('open') }), member(5, turn('open'))], 丙: [member(6)], 丁: [member(7, turn('settled', 'failure'))], 己: [member(8, { closed: true })]
    },
    items: {
      甲: () => [
        listItem('换过会话', 'in_progress', 9, { links: [dispatch('ctx_a', 'failed', 10), dispatch('ctx_b', 'working', 20), dispatch('ctx_c', 'missing', null)] }),
        listItem('执行者停了', 'in_progress', 8, { links: [dispatch('ctx_a', 'completed', 10), dispatch('ctx_b', 'failed', 20)] }),
        listItem('没派过', 'in_progress', 7), listItem('推迟着', 'needs_you', 6, { snoozedUntil: Date.now() + 60_000 }),
        listItem('别的群', 'in_progress', 5, { chat: { id: 'x', kind: 'chat', title: '别的群' } }), listItem('同名主聊天', 'planned', 5, { chat: { id: 'x', kind: 'home', title: group.name } }),
        listItem('完一', 'done', 4), listItem('完二', 'done', 3), listItem('完三', 'done', 2), listItem('取消', 'canceled', 1)
      ],
      乙: () => [listItem('换过会话', 'in_progress', 9, { links: [dispatch('ctx_b', 'working', 20)] })],
      己: () => [], 戊: () => { throw hostError('timeout') }
    }
  })
  const { scene, rest } = (await read())!
  assert.deepEqual(scene.talks.map(t => [t.chat.bot, t.chat.id, t.state, t.said ?? '']), [
    ['乙', 'bot-group-member-5', 'working', ''], ['丁', 'bot-group-member-7', 'failed', ''], ['丙', 'bot-group-member-6', 'idle', ''], ['甲', 'bot-group-member-1', 'running', '好了 用 x']
  ].sort((a, b) => ['甲', '乙', '丙', '丁'].indexOf(a[0]) - ['甲', '乙', '丙', '丁'].indexOf(b[0])))
  assert.deepEqual(scene.tasks.map(t => [t.id, t.state, t.since ?? 0]), [['换过会话', 'working', 20], ['执行者停了', 'halted', 0], ['没派过', 'working', 0], ['推迟着', 'waiting', 0]])
  assert.deepEqual([rest.done, rest.tasks.map(t => t.id)], [3, ['完一', '完二', '完三']], '取消的不计入')
  assert.deepEqual([scene.failed, rest.failed], [['戊'], ['戊']])
  await worker.deactivate()
})

test('says a bot has an executor running when its own turn is over but its worker is not', async () => {
  const talk = (id: string, title: string, state: string) => ({ id, title, closed: false, lastActivityAt: 1, lastSaid: '派出去了', lastTurn: { state, at: 40, outcome: 'success' } })
  const running = (uid: string, title: string, state = 'working') => listItem(uid, 'in_progress', 9, { chat: { id: 'old', kind: 'chat', title }, links: [dispatch('ctx', state, 20)] })
  const seen = async (items: Reply[], turn = 'settled') => {
    const { worker, read } = await mountTeam({ chats: { 甲: [talk('bot-group-member-1', group.name, turn)] }, items: { 甲: () => items } })
    const state = (await read())!.scene.talks[0].state
    await worker.deactivate()
    return state
  }
  assert.equal(await seen([running('a', group.name)]), 'running')
  assert.equal(await seen([running('a', group.name)], 'open'), 'working')
  assert.equal(await seen([running('a', '别的群')]), 'done', '别的群里的执行者不算')
  assert.equal(await seen([running('a', group.name, 'completed')]), 'done')
  assert.equal(await seen([{ ...running('a', group.name), links: [dispatch('x', 'working', 10), dispatch('y', 'failed', 20)] }]), 'running', '并行派了几个，还有一个在跑')
})

test('reads bot portraits from this Orca, and falls back to the first letter', async () => {
  assert.deepEqual([parseAvatar('mascot:M1'), parseAvatar('upload:3'), parseAvatar('🦊')], [{ mascot: 'M1' }, { upload: true }, { emoji: '🦊' }])
  for (const bad of ['mascot:../x', 'mascot:', 'upload:', '', null, 7]) assert.equal(parseAvatar(bad), null)
  assert.equal(assetsDir({ ORCA_APP_RESOURCES_PATH: '/App' }), '/App/app.asar.unpacked/out/renderer/assets')
  assert.equal(assetsDir({ ORCA_CLI_COMMAND: '/X/Resources/bin/orca' }), '/X/Resources/app.asar.unpacked/out/renderer/assets')
  assert.equal(assetsDir({}), null)
  const svg = '<svg><rect style="fill:var(--avatar-bg,#b3dbf4)"/><g style="opacity:var(--avatar-rim,0)"/></svg>'
  assert.equal(paintMascot(svg, '#f8cfa8'), '<svg><rect style="fill:#f8cfa8"/><g style="opacity:0"/></svg>')
  assert.match(paintMascot(svg, '#1f2126'), /opacity:1/)
  const root = await scratch()
  await writeFile(join(root, 'M1-new_Hash.svg'), svg)
  const path = join(root, '.orca/bots/bot-1')
  await mkdir(path, { recursive: true })
  const face = async (fields: object, id = 'bot-1', assets: string | null = root) => {
    await writeFile(join(path, 'bot.json'), JSON.stringify({ id: 'bot-1', ...fields }))
    return plain(await readFace('小助手', { id, path }, assets))
  }
  const encode = (text: string) => Buffer.from(text).toString('base64')
  assert.deepEqual(await face({ avatar: 'mascot:M1', avatarColor: '#f8cfa8' }), { text: '小', src: `data:image/svg+xml;base64,${encode(paintMascot(svg, '#f8cfa8'))}` })
  assert.deepEqual(await face({ avatar: '🦊', avatarColor: 'red;x' }), { text: '🦊', color: '#b3dbf4' })
  assert.deepEqual(await face({ avatar: 'upload:1' }), { text: '小' }, '图不在就用首字')
  const png = Buffer.from('\x89PNG\r\n\x1a\n\0\0\0\rIHDR其余', 'latin1')
  const picture = join(path, 'avatar.png')
  await writeFile(picture, png)
  assert.deepEqual(await face({ avatar: 'upload:1' }), { text: '小', src: `data:image/png;base64,${png.toString('base64')}` })
  // 不是 PNG、太大、是链接，都不读出来。
  await writeFile(picture, '其实是一段私密文字，不是图片')
  assert.deepEqual(await face({ avatar: 'upload:1' }), { text: '小' })
  await writeFile(picture, Buffer.from(png.toString('latin1') + 'x'.repeat(700 * 1024), 'latin1'))
  assert.deepEqual(await face({ avatar: 'upload:1' }), { text: '小' })
  await writeFile(join(root, '别处.png'), png)
  await rm(picture, { recursive: true, force: true })
  await symlink(join(root, '别处.png'), picture)
  assert.deepEqual(await face({ avatar: 'upload:1' }), { text: '小' })
  assert.deepEqual(await face({ avatar: '🦊', 说明: 'x'.repeat(256 * 1024) }), { text: '小' }, 'bot.json 也有上限')
  await face({ avatar: '🦊' })
  const [linked, outside] = [join(root, '.orca/bots/linked'), join(root, '别处的目录')]
  await mkdir(outside)
  await writeFile(join(outside, 'bot.json'), JSON.stringify({ id: 'bot-1', avatar: '🦊' }))
  await symlink(outside, linked)
  await mkdir(join(root, '.orca/bots/bot-2'))
  await symlink(join(outside, 'bot.json'), join(root, '.orca/bots/bot-2/bot.json'))
  for (const bad of [linked, outside, join(root, '.orca/bots/bot-2')]) assert.deepEqual(await readFace('小助手', { id: 'bot-1', path: bad }, root), { text: '小' }, bad)
  for (const nothing of [await face({ avatar: 'mascot:Z9' }), await face({ avatar: 'mascot:M1' }, 'other'), await face({ avatar: 'mascot:M1' }, 'bot-1', null), await readFace('小助手', undefined, root)]) {
    assert.deepEqual(nothing, { text: '小' })
  }
})

test('counts a continued or retried task once, by its latest run, only in this workspace', async () => {
  const run = (n: number, workerState: string, extra: Reply = {}) => ({
    dispatchId: `ctx_${n}`, taskId: `task_${n}`, runId: 'run_1', workerState, resource: null,
    projection: { workspace: { id: 'repo::/fixture/one' }, liveness: { verdict: 'live' } }, ...extra
  })
  const { worker, read, go } = await mountTeam({
    titles: { task_9: '接着做', task_7: '重试成功', task_5: '断了的', task_3: '停掉的', task_2: '跑丢了' },
    workers: [
      // 从新到旧。9 接手 8，8 和 1 在事项里连着；7 重试了 6。
      [run(9, 'ready', { resource: { priorOwnerDispatchIds: ['ctx_8'] } }), run(8, 'failed'), run(7, 'succeeded'), run(6, 'failed', { taskId: 'task_7' })],
      [run(5, 'failed'), run(4, 'succeeded', { projection: { workspace: { id: 'repo::/other' } } }), run(3, 'stopped'), run(2, 'ready', { projection: { workspace: { id: 'repo::/fixture/one' }, liveness: { verdict: 'exited' } } }),
        run(1, 'succeeded'), run(0, 'stopped'), run(11, 'succeeded'), run(12, 'succeeded')]
    ],
    items: { 甲: () => [
      listItem('主', 'in_progress', 9, { links: [dispatch('ctx_1', 'working', 30, { latest: 'ctx_8' })] }),
      // 两件事都指着 5：同一个 Agent 先后接的，各算各的。
      listItem('先一件', 'done', 7, { links: [dispatch('ctx_11', 'failed', 2, { latest: 'ctx_5' })] }), listItem('又一件', 'done', 6, { links: [dispatch('ctx_12', 'failed', 2, { latest: 'ctx_5' })] }), listItem('取消了', 'canceled', 8, { links: [dispatch('ctx_0', 'stopped', 1)] })
    ] }
  })
  go(context.workspaceId)
  const { rest } = (await read())!
  assert.deepEqual(rest.tasks.map(t => [t.id, t.title, t.state, t.chat?.bot ?? '']), [
    ['ctx_9', '接着做', 'working', '甲'], ['ctx_3', '停掉的', 'stopped', ''], ['ctx_2', '跑丢了', 'halted', ''], ['ctx_7', '重试成功', 'done', ''], ['ctx_5', '断了的', 'done', '甲'], ['ctx_11', null, 'done', '甲'], ['ctx_12', null, 'done', '甲']
  ])
  assert.equal(rest.done, 4)
  await worker.deactivate()
})

test('takes the outcome of a workspace task from its item, once every item it belongs to is closed', async () => {
  // 派单 ctx_1 的结果，和它对到的各条事项的状态。
  const outcome = async (workerState: string, ...statuses: string[]) => {
    const { worker, read, go } = await mountTeam({
      titles: { task_1: '派单' },
      workers: [[{ dispatchId: 'ctx_1', taskId: 'task_1', runId: 'run_1', workerState, resource: null, projection: { workspace: { id: 'repo::/fixture/one' }, liveness: { verdict: workerState === 'ready' ? 'live' : 'exited' } } }]],
      items: { 甲: () => statuses.map((status, i) => listItem(`i${i}`, status === 'snoozed' ? 'needs_you' : status, 9 - i, { ...(status === 'snoozed' ? { snoozedUntil: Date.now() + 60_000 } : {}), owner: { name: `Bot${i}` }, links: [i % 2 ? dispatch('ctx_gone', 'failed', 1, { latest: 'ctx_1' }) : dispatch('ctx_1', 'failed', 1)] })) }
    })
    go(context.workspaceId)
    const { rest } = (await read())!
    await worker.deactivate()
    return rest.tasks.map(t => `${t.state} ${t.chat?.bot ?? '-'} ${rest.done}`).join()
  }
  assert.equal(await outcome('failed', 'done'), 'done Bot0 1')
  assert.equal(await outcome('stopped', 'canceled', 'done'), 'done Bot1 1')
  assert.equal(await outcome('failed', 'canceled'), '')
  assert.equal(await outcome('succeeded', 'canceled'), '', '取消的不计入，派单做完了也一样')
  assert.equal(await outcome('failed', 'in_progress'), 'failed Bot0 0')
  assert.equal(await outcome('failed', 'done', 'waiting', 'canceled'), 'failed Bot1 0', '还有一条没结束，归到那一条')
  assert.equal(await outcome('succeeded', 'in_progress'), 'done Bot0 1')
  assert.equal(await outcome('succeeded', 'needs_you'), 'needs Bot0 0', '在等主人拍板的不算完成')
  assert.equal(await outcome('ready', 'needs_you'), 'working Bot0 0')
  assert.equal(await outcome('failed', 'in_progress', 'needs_you'), 'needs Bot1 0', '对到几条没结束的，先看在等主人的那条')
  assert.equal(await outcome('failed', 'snoozed'), 'failed Bot0 0', '主人推迟了的不算在等')
  assert.equal(await outcome('failed'), 'failed - 0')
  assert.equal(await outcome('ready', 'done'), 'working Bot0 0', '还在跑的不算完成')
  assert.match(await outcome('ready', 'canceled'), /^working/)
})

test('shows one waiting row for an item, however many times it was dispatched', async () => {
  const run = (n: number) => ({ dispatchId: `ctx_${n}`, taskId: `task_${n}`, runId: 'run_1', workerState: 'succeeded', resource: null, projection: { workspace: { id: 'repo::/fixture/one' }, liveness: { verdict: 'exited' } } })
  const { worker, read, go } = await mountTeam({
    workers: [[run(3), run(2), run(1)]],
    items: { 甲: () => [listItem('要拍板', 'needs_you', 9, { links: [1, 2, 3].map(n => dispatch(`ctx_${n}`, 'completed', n)) })] }
  })
  go(context.workspaceId)
  const { rest } = (await read())!
  assert.deepEqual(rest.tasks.map(t => `${t.id} ${t.state}`), ['ctx_3 needs', 'ctx_2 done', 'ctx_1 done'])
  await worker.deactivate()
})

test('keeps finished work counted while its agent runs something new', async () => {
  const run = (n: number, workerState: string, verdict: string) => ({ dispatchId: `ctx_${n}`, taskId: `task_${n}`, runId: 'run_1', workerState, resource: null, projection: { workspace: { id: 'repo::/fixture/one' }, liveness: { verdict } } })
  const seen = async (status: string) => {
    const { worker, read, go } = await mountTeam({
      workers: [[run(2, 'ready', 'live'), run(1, 'succeeded', 'exited')]],
      items: { 甲: () => [listItem('旧事项', status, 9, { links: [dispatch('ctx_1', 'working', 30, { latest: 'ctx_2' })] })] }
    })
    go(context.workspaceId)
    const { rest } = (await read())!
    await worker.deactivate()
    return rest.tasks.map(t => `${t.id} ${t.state}`)
  }
  assert.deepEqual(await seen('done'), ['ctx_2 working', 'ctx_1 done'])
  assert.deepEqual(await seen('canceled'), ['ctx_2 working'], '取消的那件不计入，新活照常显示')
  assert.deepEqual(await seen('in_progress'), ['ctx_2 working'], '事项没结束就是续派，只算一件')
})

const claude = { id: 'opus-5[1m]', label: 'Opus', efforts: [{ value: 'high', label: 'High' }], chatEfforts: [{ value: 'ultracode' }] }

function fakeCli({ delivered = 'journaled', created = (args: string[]): object => ({ extraAgentArgs: args.at(-1)?.replace('--extra-agent-args=', ''), launchSetup: {} }) } = {}) {
  const calls: string[][] = []
  const run: Run = async args => {
    calls.push(args)
    const command = args.slice(0, 2).join(' ')
    if (command === 'agent installed') return { agents: [{ id: 'claude', name: 'Claude', default: true }, { id: 'zcode', name: 'ZCode', default: false }] }
    if (command === 'agent models') {
      if (args[2] === '--agent=zcode') throw hostError('capability_unsupported')
      return { models: [claude] }
    }
    if (command === 'agent launch') return { outcome: { kind: 'structured', handle: 'chat' }, prompt: { outcome: delivered } }
    if (command === 'automations create') return { automation: { id: 'task:cli', ...created(args) } }
    return {}
  }
  return { calls, run, of: (command: string) => calls.filter(args => args.slice(0, 2).join(' ') === command) }
}

async function mountWith(cli: ReturnType<typeof fakeCli>, storage = {}) {
  const host = mockHost({ capabilities, storage, results: {
    'workspace.list': listing, 'automation.list': tasks,
    // 和真实的 Orca 一样，两个目标只能给一个。
    'automation.create': (params: { projectId?: string; workspaceId?: string }) => {
      if (!params.projectId === !params.workspaceId) throw hostError('invalid_params')
      return { automationId: 'task:fixture' }
    }
  } })
  return { host, worker: await mountWorker({ default: orca => main.register(orca, cli.run) }, { host }) }
}

const draft = { key: 'draft:拆需求', at: 5 }
const target = { workspaceId: context.workspaceId, agent: 'claude', prompt: 'Fixture prompt', draft }
const task = { workspaceId: context.workspaceId, agent: 'claude', prompt: 'Fixture prompt', name: 'Fixture', schedule: '0 9 * * *' }
const schedule = { ...task, draft }
const choice = { model: claude.id, effort: 'high' }

test('creates a schedule once, through the SDK when no model is chosen', async () => {
  const cli = fakeCli()
  const { host, worker } = await mountWith(cli)
  assert.deepEqual(await worker.request('schedule.create', schedule), { existed: false })
  assert.deepEqual(host.callsOf('automation.create'), [task])
  assert.deepEqual(await worker.request('schedule.list'), tasks)
  const same = { ...schedule, prompt: 'x'.repeat(5000) }
  host.respond('automation.list', { truncated: false, automations: [{ ...tasks.automations[0], ...task, prompt: same.prompt.slice(0, 4096) }] })
  assert.deepEqual(await worker.request('schedule.create', same), { existed: true })
  assert.deepEqual(await worker.request('schedule.create', { ...same, ...choice }), { existed: true })
  assert.deepEqual(await worker.request('schedule.create', { ...same, schedule: '0 8 * * *' }), { existed: false })
  assert.equal(host.callsOf('automation.create').length, 2)
  assert.equal(cli.of('automations create').length, 0)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('lists agents and models for the chosen workspace, without chat efforts', async () => {
  const cli = fakeCli()
  const { worker } = await mountWith(cli)
  const { workspaceId } = target
  assert.equal((await worker.request('agents.installed', { workspaceId }))[0].name, 'Claude')
  assert.deepEqual(await worker.request('agents.models', { workspaceId, agent: 'claude' }), {
    supported: true, schedule: 'effort', models: [{ id: claude.id, label: 'Opus', efforts: claude.efforts }]
  })
  assert.deepEqual(await worker.request('agents.models', { workspaceId, agent: 'zcode' }), { supported: false, schedule: 'none', models: [] })
  assert.ok(cli.calls.every(args => args.includes('--worktree=id:workspace:one')))
  await worker.deactivate()
})

test('launches through the CLI, follows the chat setting and keeps the prompt a value', async () => {
  const cli = fakeCli()
  const { worker } = await mountWith(cli)
  const prompt = `--focus "双引号" '单引号' $(id)\n第二行`
  assert.deepEqual(plain(await worker.request('workflow.launch', { ...target, prompt, ...choice })), { surface: 'chat', confirmed: true })
  await worker.request('workflow.launch', target)
  assert.deepEqual(cli.of('agent launch'), [
    ['agent', 'launch', '--agent=claude', '--worktree=id:workspace:one', `--prompt=${prompt}`, `--model=${claude.id}`, '--effort=high'],
    ['agent', 'launch', '--agent=claude', '--worktree=id:workspace:one', '--prompt=Fixture prompt']
  ])
  await worker.deactivate()
})

test('clears the sent draft only when the prompt arrived and nothing changed since', async () => {
  const run = async (delivered: string, at: number, name: 'workflow.launch' | 'schedule.create' = 'workflow.launch') => {
    const { host, worker } = await mountWith(fakeCli({ delivered }), { 'draft:拆需求': { text: '写好的', refs: [], at }, other: 1 })
    const error = await worker.request(name, schedule).then(() => null, (e: Error) => e.message)
    await worker.deactivate()
    return [Object.keys(host.data().storage).includes('draft:拆需求'), error]
  }
  assert.deepEqual(await run('journaled', 5), [false, null])
  assert.deepEqual(await run('handed-to-terminal', 5), [false, null])
  assert.deepEqual(await run('journaled', 6), [true, null], '启动途中又改过的草稿要留着')
  assert.deepEqual(await run('unconfirmed', 5), [true, null])
  assert.deepEqual(await run('journaled', 5, 'schedule.create'), [false, null])
  const [kept, message] = await run('not-delivered', 5)
  assert.equal(kept, true)
  assert.match(String(message), /提示词没有送到/)
})

test('maps the cleanup verdicts, names the rules that are off, and never changes anything', async () => {
  const calls: string[][] = []
  const worker = await mountWorker({ default: orca => main.register(orca, async args => {
    calls.push(args)
    return args[2] === 'rules' ? { merged: { enabled: true }, unchanged: { enabled: true, afterDays: 1 }, inactive: { enabled: false }, keepWhen: 'any-local-files' } : { rows: [
      { worktreeId: 'x', displayName: '名称', repoName: '项目', path: '/p', evaluation: { action: 'keep', cause: 'uncommitted-changes', reason: 'unchanged' } },
      { worktreeId: 'y', displayName: '主仓库', repoName: '项目', path: '/m', evaluation: { action: 'keep', cause: 'not-removable' } }
    ] }
  }) }, { host: mockHost({ capabilities }) })
  assert.deepEqual(plain(await worker.request('cleanup.preview')), {
    rows: [
      { name: '名称', project: '项目', path: '/p', action: 'keep', cause: 'uncommitted-changes', reason: 'unchanged' },
      { name: '主仓库', project: '项目', path: '/m', action: 'keep', cause: 'not-removable' }
    ],
    off: ['inactive', 'bot-workspace', 'automation-run', 'orchestration-worker']
  })
  assert.deepEqual(calls, [['workspace', 'cleanup', 'preview'], ['workspace', 'cleanup', 'rules']])
  await worker.deactivate()
})

test('refuses an agent, model, effort or workspace that is not listed', async () => {
  const cli = fakeCli()
  const { host, worker } = await mountWith(cli)
  for (const bad of [{ agent: 'nope' }, { model: 'nope' }, { model: claude.id, effort: 'ultracode' }, { effort: 'high' }, { workspaceId: 'nope' }, { agent: 'zcode', model: 'x' }]) {
    for (const name of ['workflow.launch', 'schedule.create'] as const) {
      const error = await worker.request(name, { ...schedule, ...bad }).then(() => null, (e: { code: string }) => e)
      assert.equal(error?.code, 'invalid_params', JSON.stringify(bad))
    }
  }
  assert.equal(cli.of('agent launch').length + cli.of('automations create').length + host.callsOf('automation.create').length, 0)
  await worker.deactivate()
})

test('creates a schedule with its model in one step', async () => {
  const cli = fakeCli()
  const { host, worker } = await mountWith(cli)
  assert.deepEqual(await worker.request('schedule.create', { ...schedule, ...choice }), { existed: false })
  assert.deepEqual(cli.of('automations create'), [[
    'automations', 'create', '--name=Fixture', '--trigger=0 9 * * *', '--prompt=Fixture prompt', '--provider=claude',
    '--workspace=id:workspace:one', `--extra-agent-args=--model '${claude.id}' --effort 'high'`
  ]])
  assert.equal(host.callsOf('automation.create').length, 0)
  await worker.deactivate()
})

test('withdraws a schedule whose model Orca would ignore', async () => {
  for (const created of [
    (args: string[]) => ({ extraAgentArgs: args.at(-1)?.replace('--extra-agent-args=', ''), launchSetup: { surface: 'chat' } }),
    () => ({})
  ]) {
    const cli = fakeCli({ created })
    const { worker } = await mountWith(cli)
    const error = await worker.request('schedule.create', { ...schedule, ...choice }).then(() => null, (e: Error) => e)
    assert.match(error?.message ?? '', /没有采用所选的模型，任务已撤销/)
    assert.deepEqual(cli.of('automations remove'), [['automations', 'remove', '--id=task:cli']])
    await worker.deactivate()
  }
})

test('builds CLI targets, schedule arguments and the CLI path', async () => {
  assert.deepEqual(targetArgs({ id: 'folder:a', hostId: null }), ['--worktree=folder:a'])
  assert.deepEqual(targetArgs({ id: 'identity:a', hostId: 'ssh:b' }), ['--worktree=identity:a'])
  assert.deepEqual(targetArgs({ id: 'repo::/a b', hostId: 'runtime:env' }), ['--worktree=id:repo::/a b', '--environment=env'])
  assert.equal(scheduleArgs({ agent: 'codex', model: 'gpt', effort: 'high' }), `--model 'gpt' -c 'model_reasoning_effort=high'`)
  assert.equal(scheduleArgs({ agent: 'cursor', model: 'grok' }), `--model 'grok'`)
  for (const bad of [{ agent: 'cursor', model: 'grok', effort: 'high' }, { agent: 'zcode', model: 'x' }, { agent: 'claude', model: `a' --add-dir /` }]) {
    assert.throws(() => scheduleArgs(bad))
  }
  assert.equal(findCli({ ORCA_APP_RESOURCES_PATH: '/App/Resources' }, () => true), '/App/Resources/bin/orca')
  assert.equal(findCli({ ORCA_CLI_COMMAND: '/gone', ORCA_APP_RESOURCES_PATH: '/App' }, path => path !== '/gone'), '/App/bin/orca')
  assert.equal(findCli({}, () => true), 'orca')
  const timedOut = await launch(async () => { throw hostError('timeout') }, { id: 'folder:a', hostId: null }, 'x', { agent: 'claude', model: 'opus' }).then(() => null, (e: Error) => e)
  assert.match(timedOut?.message ?? '', /可能已经启动/)
})

const scratch = async () => mkdtemp(join(tmpdir(), 'workbench-'))

test('finds files and folders by name, with and without Git', async () => {
  const root = await scratch()
  await mkdir(join(root, 'src/panel'), { recursive: true })
  await mkdir(join(root, 'node_modules/x'), { recursive: true })
  for (const file of ['src/panel/index.ts', 'src/panel.ts', 'README.md', 'node_modules/x/panel.js', '.env']) await writeFile(join(root, file), '')
  assert.deepEqual(await searchFiles(root, 'panel'), ['src/panel/', 'src/panel.ts', 'src/panel/index.ts'])
  assert.ok(!(await searchFiles(root, '')).some(path => /node_modules|\.env/.test(path)))
  const repo = await scratch()
  await writeFile(join(repo, '.gitignore'), 'secret.txt\n')
  for (const file of ['中文 名.md', 'secret.txt']) await writeFile(join(repo, file), '')
  execFileSync('git', ['init', '-q', repo])
  // 仓库配置里写了要运行的程序，也不能被带起来。
  const ran = join(repo, 'secret.txt.ran')
  const hook = join(root, 'hook.sh')
  await writeFile(hook, `#!/bin/sh\ntouch '${ran}'\n`)
  execFileSync('chmod', ['+x', hook])
  execFileSync('git', ['-C', repo, 'config', 'core.fsmonitor', hook])
  assert.deepEqual(await searchFiles(repo, ''), ['中文 名.md', '.gitignore'])
  assert.ok(!(await readdir(repo)).includes('secret.txt.ran'))
})

test('lists files only for workspaces on this computer', async () => {
  const cli = fakeCli()
  const { host, worker } = await mountWith(cli)
  host.respond('workspace.list', { ...listing, workspaces: [{ ...listing.workspaces[0], hostId: 'ssh:far' }] })
  const error = await worker.request('files.search', { workspaceId: context.workspaceId, query: '' }).then(() => null, (e: { code: string }) => e.code)
  assert.equal(error, 'unavailable')
  await worker.deactivate()
})

test('gives attachments names that work on every system', () => {
  const names = { 'CON': '_CON', 'con.txt': '_con.txt', 'Lpt1 .log': '_Lpt1 .log', 'nul...': '_nul', 'COM¹': '_COM¹', 'console.log': 'console.log', '报告. . ': '报告', '...': 'file', 'a/b\n': 'a_b_', '.env': 'env' }
  assert.deepEqual(Object.fromEntries(Object.keys(names).map(name => [name, safeName(name)])), names)
})

test('runs on this computer unless a workspace says otherwise', () => {
  assert.deepEqual(pinned(['bot', 'list']), ['bot', 'list', '--environment=local'])
  assert.deepEqual(pinned(['agent', 'launch', ...targetArgs({ id: 'a', hostId: 'runtime:env' })]), ['agent', 'launch', '--worktree=id:a', '--environment=env'])
  assert.deepEqual(pinned(targetArgs({ id: 'a', hostId: 'ssh:b' })), ['--worktree=id:a', '--environment=local'], 'SSH 工作区归本机的 Orca 管')
})

test('creates schedules one after another, so a repeated request finds the first', async () => {
  const { host, worker } = await mountWith(fakeCli())
  const made: object[] = []
  host.respond('automation.list', () => ({ truncated: false, automations: [...made] }) as never)
  host.respond('automation.create', (async () => {
    await new Promise(resolve => { setTimeout(resolve, 5) })
    made.push({ ...tasks.automations[0], ...task })
    return { automationId: 'task:fixture' }
  }) as never)
  assert.deepEqual(await Promise.all([worker.request('schedule.create', schedule), worker.request('schedule.create', schedule)]), [{ existed: false }, { existed: true }])
  assert.equal(made.length, 1)
  await worker.deactivate()
})

test('keeps attachments in the folder of the plugin that is installed, whoever published it', () => {
  const hash = 'a'.repeat(64)
  assert.equal(pluginKey(`file:///Users/x/Library/Application%20Support/orca/plugins/someone.workspace-workbench/${hash}/src/files.ts`), 'someone.workspace-workbench')
  assert.equal(pluginKey(`file:///C:/Users/x/AppData/Roaming/orca/plugins/someone.workspace-workbench/${hash}/src/files.ts`), 'someone.workspace-workbench')
  assert.equal(pluginKey('file:///home/x/plugins/workbench/src/files.ts'), 'local.workspace-workbench')
})

test('works on a computer without bots, groups or dispatched work', async () => {
  const { worker, read, go } = await mountTeam({})
  go(context.workspaceId)
  assert.deepEqual(await read(), {
    scene: { id: context.workspaceId, name: '示例开发', tree: 'repo::/fixture/one', kind: 'workspace', talks: [], tasks: [], failed: [] }, rest: { tasks: [], done: 0, failed: [] }
  })
  assert.deepEqual(await worker.request('bot.face', { bot: '没有这个' }), { text: '没' })
  await worker.deactivate()
})

test('saves attachments piece by piece inside its own folder', async () => {
  const data = await scratch()
  const before = process.env.ORCA_USER_DATA_PATH
  process.env.ORCA_USER_DATA_PATH = data
  const { worker } = await mountWith(fakeCli())
  const put = (part: { id?: string; name: string; data: string }) => worker.request('attachment.put', part)
  const encode = (text: string) => Buffer.from(text).toString('base64')
  const { id, path } = plain(await put({ name: '../../逃逸.png', data: encode('第一块') }))
  assert.equal((await put({ id, name: '../../逃逸.png', data: encode('第二块') })).path, path)
  assert.equal(await readFile(path, 'utf8'), '第一块第二块')
  const folder = join(data, 'plugins-data/local.workspace-workbench/attachments')
  assert.equal(path, join(folder, id, '_.._逃逸.png'))
  for (const bad of ['../../../etc', 'x']) assert.equal(await put({ id: bad, name: 'a', data: '' }).then(() => null, (e: { code: string }) => e.code), 'invalid_params')
  assert.equal(await put({ id: crypto.randomUUID(), name: 'a', data: '' }).then(() => 'ok', () => 'refused'), 'refused', '没有开头的附件不能续写')
  assert.equal(plain(await worker.request('attachment.remove', { id })), null)
  assert.deepEqual(await readdir(folder), [])
  const big = await put({ name: 'big', data: encode('x'.repeat(6 * 1024 * 1024)) })
  assert.equal(await put({ id: big.id, name: 'big', data: encode('x'.repeat(6 * 1024 * 1024)) }).then(() => null, (e: { code: string }) => e.code), 'too_large')
  assert.deepEqual(await readdir(folder), [], '超限的不留半截文件')

  const refused = (part: { id?: string; name: string; data: string }) => put(part).then(() => 'ok', (e: { code?: string }) => e.code ?? 'refused')
  const one = await put({ name: 'a.txt', data: encode('一') })
  assert.notEqual(await refused({ id: one.id, name: 'b.txt', data: encode('二') }), 'ok', '同一个编号不能换名字再写一个')
  assert.deepEqual(await readdir(join(folder, one.id)), ['a.txt'])
  const secret = join(data, '别处.txt')
  await writeFile(secret, '原样')
  await rm(one.path, { recursive: true, force: true })
  await symlink(secret, one.path)
  assert.equal(await refused({ id: one.id, name: 'a.txt', data: encode('改') }), 'invalid_params', '文件被换成链接')
  const away = join(data, '别处的目录')
  await mkdir(join(away, one.id), { recursive: true })
  await writeFile(join(away, one.id, 'a.txt'), '原样')
  await rm(join(folder, one.id), { recursive: true, force: true })
  await symlink(join(away, one.id), join(folder, one.id))
  const remove = (id: string) => worker.request('attachment.remove', { id }).then(() => 'ok', (e: { code?: string }) => e.code)
  assert.equal(await refused({ id: one.id, name: 'a.txt', data: encode('改') }), 'invalid_params', '编号目录被换成链接')
  assert.equal(await remove(one.id), 'invalid_params')
  await rm(folder, { recursive: true, force: true })
  await symlink(away, folder)
  assert.equal(await refused({ name: 'a.txt', data: encode('改') }), 'unavailable', '总目录被换成链接')
  assert.equal(await refused({ id: one.id, name: 'a.txt', data: encode('改') }), 'unavailable')
  assert.equal(await remove(one.id), 'unavailable')
  assert.deepEqual([await readFile(secret, 'utf8'), await readFile(join(away, one.id, 'a.txt'), 'utf8'), await readdir(away)], ['原样', '原样', [one.id]], '别处的文件没有动')
  if (before === undefined) delete process.env.ORCA_USER_DATA_PATH
  else process.env.ORCA_USER_DATA_PATH = before
  await worker.deactivate()
})
