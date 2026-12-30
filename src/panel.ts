import type { OrcaFrameApi } from 'orca/frame'
import type { HostResult } from 'orca/host'
import { agentName, buddy, type Pose } from './buddies'
import { attached, composer, expand, prepare, upload, type Choice } from './composer'
import { button, clip, field, h, icon, input, note, select, type Child, type icons } from './dom'
import {
  HOME_CHAT, isBot, isGroup, isGroupChat, taskOrder, type Agent, type Chat, type Cleanup, type Draft, type Face, type InstalledAgent, type Jump, type ModelList, type Ref, type Snapshot,
  type Talk, type Task, type View, type Workspace
} from './protocol'
import { hear, langOf, t, tagOf, useLang, type Key } from './text'

const CATALOG = 'https://github.com/stablyai/orca-plugins'
const DAILY_ENABLED = 'daily-check-enabled'
const DAILY_LAST = 'daily-check-last'
const LAST_TAB = 'last-tab'
const LAST_PROJECT = 'last-project'
/** 正文和引用存在一个键里，一次写完。下面两个是旧版分开存的，存过新的就删掉。 */
const NOTES_SAVED = 'personal-notes-v2'
const NOTES = 'personal-notes'
const NOTES_REFS = 'personal-notes-refs'
// 中文标题同时是内部标识，草稿也按它存，所以不随界面语言变。显示时才翻译。
const NOTES_TITLE = '我记得的'
const draftKey = (title: string) => `draft:${title}`
const MAX_ATTACHMENTS = 8
// 面板单条消息的上限是 64 KiB，留一点给外层的包装。
const MAX_REQUEST = 60_000

const tabs = { team: '队伍', bench: '能做什么' } satisfies Record<string, Key>
type TabId = keyof typeof tabs

const stateLabels = { attention: '等你', working: '运行中', failed: '失败', stopped: '已中止', done: '已完成', idle: '空闲', unknown: '状态未知' } satisfies Record<string, Key>
type State = keyof typeof stateLabels
// 「当前工作区」里的小人：动作和说法。
const moods: Partial<Record<State, [Pose, Key]>> = {
  attention: ['waiting', '排队等你'], working: ['working', '工作中'], failed: ['failed', '出错了'], stopped: ['sleeping', '已中止'], done: ['sleeping', '打盹中']
}

// 状态的说法，和它用哪种颜色（样式里的 .state）。
const taskLabels: Record<Task['state'], [Key, string]> = {
  needs: ['等你', 'attention'], failed: ['失败', 'failed'], halted: ['执行者已停', 'failed'], stopped: ['已停止', 'stopped'],
  working: ['进行中', 'working'], waiting: ['等待', 'waiting'], planned: ['计划中', 'planned'], done: ['已完成', 'done']
}
const talkLabels: Record<Talk['state'], [Key, State]> = {
  working: ['在干活', 'working'], running: ['执行者在跑', 'working'], failed: ['出错了', 'failed'], stopped: ['已中止', 'stopped'], done: ['说完了', 'done'], idle: ['空闲', 'idle']
}
// 头像的动作，见 panel.css 的 .face。
type Mood = 'busy' | 'asking' | 'broken' | 'done' | 'still' | 'faint'
const talkMoods: Record<Talk['state'], Mood> = { working: 'busy', running: 'busy', failed: 'broken', stopped: 'broken', done: 'done', idle: 'faint' }
const talkOrder = Object.keys(talkLabels)

const workflows: Record<string, Key> = {
  做一个插件: '请先确认插件目标、使用场景、权限和验收条件，然后实现最小可用版本，运行开发验证并汇报结果。',
  拆需求: '请把下面的需求拆成可独立验证的任务，说明边界、依赖和验收条件。\n\n需求：',
  审阅任务: '请审阅下面的任务及其变更，优先找出行为回归、遗漏和验证缺口，按影响列出证据。\n\n任务：',
  建定时任务: '请检查本工作区最近的变化，列出需要人工处理的问题，并给出下一步建议。'
}

type Entry = [title: Key, description: Key, icon: keyof typeof icons, tint: string]
const groups: { title: Key; rows: Entry[] }[] = [
  { title: '派活和跟进', rows: [
    ['拆需求', '拆成能同时做的任务，写清验收', 'branch', 'blue'],
    ['问进度', '做完了哪些、哪些在跑、哪些等你', 'activity', 'green'],
    ['审阅任务', '让 Agent 审变更，列出问题和证据', 'eye', 'purple'],
    ['我记得的', '你的习惯和项目约定，随时能改', 'book', 'amber']
  ] },
  { title: '定时和巡检', rows: [
    ['建定时任务', '每天、每周自动让 Agent 做一件事', 'clock', 'sky'],
    ['马上巡检', '看看有什么可以清理，不花 token', 'search', 'green']
  ] },
  { title: '整理清理', rows: [
    ['腾磁盘空间', '没动静的工作区，哪些能清掉', 'sparkles', 'sand'],
    ['归档做完的任务', '做完的工作区，哪些能收起来', 'checks', 'green']
  ] },
  { title: '插件', rows: [
    ['做一个插件', '说说想要什么，看过提示词再启动', 'code', 'purple'],
    ['找插件', '打开官方插件目录', 'zap', 'orange']
  ] }
]
// 清理规则的用语和 Orca「设置 → 工作区清理」一致。
const doneReasons: Record<string, Key> = {
  merged: '已合并', 'bot-workspace': 'Bot 已用完', 'automation-run': '定时任务已跑完', 'orchestration-worker': '编排任务已结束'
}
const idleReasons: Record<string, Key> = { unchanged: '没有改动', inactive: '很久没用' }
const causes: Record<string, Key> = {
  pinned: '已置顶', 'locked-by-git': '被 Git 锁定', 'recently-active': '一小时内用过', 'active-workspace': '正打开着',
  'agent-running': 'Agent 在运行', 'terminal-running': '终端在运行', 'terminal-unknown': '终端状态未知',
  'unsaved-editor-changes': '有未保存的更改', 'uncommitted-changes': '有未提交的更改', 'unpushed-commits': '有未推送的提交',
  'ignored-files': '有被忽略的文件', 'git-unknown': '读不到 Git 状态', 'open-pr': '拉取请求还没关',
  'bot-work-active': 'Bot 还在用', 'bot-workspace-shared': 'Bot 还要用', 'bot-storage-unverified': '无法确认 Bot 状态',
  'archive-unavailable': '无法归档', 'archive-script': '有归档脚本', removing: '正在移除', 'folder-workspace-sibling': '同工作区还有仓库在用'
}
const effortLabels: Record<string, Key> = {
  minimal: '最小', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最大', ultra: '极致', persistent: '持续'
}
const cleanupViews: Record<string, Record<string, Key>> = { 马上巡检: { ...doneReasons, ...idleReasons }, 腾磁盘空间: idleReasons, 归档做完的任务: doneReasons }
const shortcuts: Key[] = ['做一个插件', '腾磁盘空间', '问进度', '建定时任务', '找插件']

const needsAttention = (a: Agent) => a.state === 'waiting' || a.state === 'blocked'
const agentState = (a: Agent): State => needsAttention(a) ? 'attention' : a.state !== 'done' ? 'working' : a.stopped === 'failed' ? 'failed' : a.stopped ? 'stopped' : 'done'
// 优先用标签页上的名字，方便对照着找。
const agentTitle = (a: Agent) => a.title ?? a.task?.title ?? agentName(a.agent)
const agentsOf = (data: Snapshot, id: string | null) => data.details.find(d => d.id === id)?.agents
const isPartial = (data: Snapshot) => !!(data.truncated || data.statusTruncated || data.details.some(d => d.agents === null) || !data.described)
type Load<T> = { key: string; value?: T; error?: string }
const message = (error: unknown) => hear(error instanceof Error ? error.message : String(error))
/** 主聊天是 Orca 的叫法，跟着界面语言。其他对话名原样显示。 */
const chatName = (title: string) => title === HOME_CHAT ? t('主聊天') : title

const labelOf = (w: Workspace) => {
  const project = projectOf(w)
  return project && project !== w.name ? `${project} / ${w.name}` : w.name
}
const projectOf = (w: Workspace) => w.project ?? (isGroup(w) ? t('群聊') : isBot(w) ? t('Bot') : null)

// 同一个工作区里可以既有 Agent 在等、又有 Agent 在跑，所以可能同时有两种状态。
function workspaceStates(w: Workspace, agents: Agent[] | null | undefined): State[] {
  const has = (state: State) => !!agents?.some(a => agentState(a) === state)
  const active: State[] = []
  if (w.status?.state === 'permission' || has('attention')) active.push('attention')
  if (w.status?.state === 'working' || has('working')) active.push('working')
  if (active.length) return active
  // 都停下了就看最近的一个。
  const latest = [...agents ?? []].sort((a, b) => b.stateStartedAt - a.stateStartedAt)[0]
  if (latest) return [agentState(latest)]
  return [w.status?.state === 'done' ? 'done' : agents && w.status ? 'idle' : 'unknown']
}

const inTime = (at: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(tagOf(), options).format(at)
const clock = (at: number) => inTime(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const formatTime = (at: number) => `${inTime(at, { month: tagOf() === 'en-US' ? 'short' : 'long', day: 'numeric' })} ${inTime(at, { weekday: 'short' })} ${clock(at)}`

// 今天的只写几点几分。
const shortTime = (at: number) => isToday(at) ? clock(at) : formatTime(at)
const agentTime = (a: Agent) => {
  const phrases: Partial<Record<State, Key>> = { attention: '{0} 开始等', working: '{0} 开始', done: '{0} 完成' }
  return t(phrases[agentState(a)] ?? '{0} 停下', shortTime(a.stateStartedAt))
}

/** 存储里读出来的草稿，格式不对就当没有。 */
function asDraft(value: unknown): Draft | null {
  const { text, refs, at } = (value ?? {}) as Partial<Draft>
  if (typeof text !== 'string' || !Array.isArray(refs)) return null
  return { text, refs: refs.filter(ref => typeof ref?.label === 'string' && typeof ref.value === 'string'), ...(typeof at === 'number' ? { at } : {}) }
}

/** 只能在点击时调用。面板拿不到剪贴板接口的权限，用浏览器自带的复制命令。真的写进去了才返回 true。 */
function copy(text: string) {
  let written = false
  const write = (e: ClipboardEvent) => {
    if (!e.clipboardData) return
    e.clipboardData.setData('text/plain', text)
    e.preventDefault()
    written = true
  }
  document.addEventListener('copy', write)
  try {
    return document.execCommand('copy') && written
  } catch {
    return false
  } finally {
    document.removeEventListener('copy', write)
  }
}

const isToday = (at: number) => new Date(at).toDateString() === new Date().toDateString()

export function start(root: HTMLElement, orca: OrcaFrameApi) {
  let lang: ReturnType<typeof langOf>
  /** Orca 的语言要等第一次握手才知道，在那之前是系统语言。返回有没有变。 */
  function followLang() {
    const next = langOf(orca.locale)
    if (next === lang) return false
    useLang(lang = next)
    document.documentElement.setAttribute('lang', tagOf())
    return true
  }
  followLang()
  let tab: TabId = 'team'
  let moved = false
  let mode = ''
  let benchScroll = 0
  let data: Snapshot | null = null
  let loading = false
  let refreshAgain = false
  let refreshError = ''
  // 「队伍」跟着主窗口走。views 记着去过的地方，切回来先显示上次的。
  let everywhere = false
  const views = new Map<string, View>()
  let shown: string | null = null
  // Bot 的事项没有自己的变化事件，只在可能变了的时候重读。
  let sceneDue = true
  let sceneLoading = false
  let sceneError = ''
  let sceneTurn = 0
  const unfolded = new Set<string>()
  let lastProject = ''
  // 头像节点一直留着，刷新时放回新的行里，不重建。
  const faces = new Map<string, Face>()
  const askedFaces = new Set<string>()
  const faceNodes = new Map<string, { el: HTMLElement; bot: string; mood: Mood }>()
  const filters = new Set<State>()
  let form = { workspaceId: '', agent: '', model: '', effort: '', name: '', cycle: '0 9 * * *', cron: '' }
  let installed: Load<InstalledAgent[]> | null = null
  let models: Load<ModelList> | null = null
  // 正在编辑的内容。drafts 里只有和默认内容不同的，写进存储的也是它们。
  let current: Draft = { text: '', refs: [] }
  let notes: Draft | null = null
  let storedError = ''
  const drafts: Record<string, Draft> = {}
  const pendingWrites = new Map<string, ReturnType<typeof setTimeout>>()
  let uploading = 0
  let cleanup: { value?: Cleanup; error?: string; loading: boolean } = { loading: false }
  let schedules: HostResult<'automation.list'> | null = null
  let scheduleLoading = false
  let scheduleError = ''
  let busy = false
  let checking = false
  let daily: { enabled: boolean; last: { at: number; ready: number; blocked: number; off: boolean } | null } | null = null

  // 数据更新只重画登记过的区域，正在编辑的输入框不受影响。
  let updates: (() => void)[] = []
  const paint = () => updates.forEach(update => update())
  function track(update: () => void) {
    updates.push(update)
    update()
  }
  function live(deps: () => unknown, draw: () => Child[], cls = 'stack') {
    const box = h('div', { class: cls })
    let last: string | undefined
    track(() => {
      const next = JSON.stringify(deps())
      if (next === last) return
      last = next
      const active = document.activeElement
      const focused = !!active && box.contains(active)
      const id = focused ? active.id : ''
      box.replaceChildren(...draw().filter((c): c is Node | string => !!c))
      syncFaces()
      // 原来的控件没有了，也别让键盘焦点掉回页面开头。
      if (focused) ((id && document.getElementById(id)) || view).focus()
    })
    return box
  }

  const tabButtons = Object.keys(tabs).map(id => h('button', {
    type: 'button', role: 'tab', id: `tab-${id}`, 'aria-controls': 'view', click: () => go(id as TabId)
  }))
  const tablist = h('div', { class: 'tabs', role: 'tablist', keydown: (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    if (!step) return
    const ids = Object.keys(tabs) as TabId[]
    const next = (ids.indexOf(tab) + step + ids.length) % ids.length
    go(ids[next])
    tabButtons[next].focus()
  } }, ...tabButtons)
  const view = h('main', { id: 'view', role: 'tabpanel', tabindex: -1 })
  const toast = h('div', { class: 'toast', role: 'status', hidden: '' })
  root.replaceChildren(tablist, toast, view)

  function notify(text: string, error = false) {
    toast.setAttribute('class', error ? 'toast error' : 'toast')
    toast.replaceChildren(h('span', { class: 'grow' }, text), button(t('关闭'), clearNotice))
    toast.removeAttribute('hidden')
  }
  function clearNotice() {
    if (toast.contains(document.activeElement)) view.focus()
    toast.setAttribute('hidden', '')
    toast.replaceChildren()
  }

  async function load() {
    loading = true
    paint()
    try {
      data = await orca.plugin.request('team.snapshot')
      refreshError = ''
      const here = data.workspaces.find(w => w.id === data?.currentId)
      if (here && !isBot(here) && here.id !== lastProject) {
        lastProject = here.id
        void orca.storage.set(LAST_PROJECT, lastProject).catch(() => {})
      }
    } catch (error) {
      refreshError = message(error)
    } finally {
      loading = false
      paint()
    }
  }

  /** 主窗口切换时马上重读，还没回来的旧结果作废。其他刷新等这一轮读完，免得总被打断、一直读不完。 */
  async function loadScene(switched = false) {
    if (tab !== 'team' || everywhere || !sceneDue || (sceneLoading && !switched)) return
    const turn = ++sceneTurn
    sceneDue = false
    sceneLoading = true
    paint()
    try {
      const scene = await orca.plugin.request('team.scene', undefined, { timeoutMs: 60_000 })
      if (turn !== sceneTurn) return
      sceneError = ''
      // 主窗口没有工作区时，留着上一个。
      if (scene) {
        const { id, kind, name, tree } = scene
        // 第一次来先显示马上有的。来过的等两部分都到了再一起换，总数才不会忽多忽少。
        if (!views.get(id)?.rest) views.set(id, { scene })
        shown = id
        paint()
        const rest = await orca.plugin.request('team.rest', { id, kind, name, tree }, { timeoutMs: 60_000 })
        if (turn !== sceneTurn) return
        views.set(id, { scene, rest })
      }
    } catch (error) {
      if (turn !== sceneTurn) return
      sceneError = message(error)
    }
    sceneLoading = false
    paint()
    void loadScene()
  }

  async function refresh() {
    void loadScene()
    if (loading) {
      refreshAgain = true
      return
    }
    do {
      refreshAgain = false
      await load()
    } while (refreshAgain)
  }

  function refreshAll() {
    askedFaces.clear()
    for (const { bot } of faceNodes.values()) void loadFace(bot)
    sceneDue = true
    return refresh()
  }

  // Agent 每调一次工具 Orca 都会发事件，攒一下再读，不给 Orca 添负担。
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  function refreshSoon() {
    refreshTimer ??= setTimeout(() => {
      refreshTimer = undefined
      void refresh()
    }, 1500)
  }

  async function loadCleanup() {
    const load: typeof cleanup = { value: cleanup.value, loading: true }
    cleanup = load
    paint()
    try {
      load.value = await orca.plugin.request('cleanup.preview', undefined, { timeoutMs: 70_000 })
    } catch (error) {
      load.error = message(error)
    }
    load.loading = false
    if (cleanup === load) paint()
    return load
  }

  async function check() {
    if (checking) return
    checking = true
    clearNotice()
    paint()
    try {
      const { value, error } = await loadCleanup()
      // 清理页面自己会显示错误，不再弹一遍。
      if (error || !value) return mode in cleanupViews ? undefined : notify(t('检查失败：{0}', error), true)
      const matched = value.rows.filter(row => row.reason)
      const ready = matched.filter(row => row.action !== 'keep').length
      const off = Object.keys(cleanupViews.马上巡检).every(reason => value.off.includes(reason))
      const last = { at: Date.now(), ready, blocked: matched.length - ready, off }
      if (daily) daily.last = last
      await orca.storage.set(DAILY_LAST, last)
    } catch (error) {
      notify(t('检查时间没有保存：{0}', message(error)), true)
    } finally {
      checking = false
      paint()
    }
  }

  const initial = (title: string): Draft => title === NOTES_TITLE ? notes ?? { text: '', refs: [] } : { text: workflows[title] ? t(workflows[title]) : '', refs: [] }

  // 切到别的侧栏标签时页面会被关掉，草稿要边写边存。
  function edit(title: string, change: (draft: Draft) => Draft) {
    const before = title === mode ? current : drafts[title] ?? initial(title)
    const next = { ...change(before), at: Date.now() }
    if (title === mode) current = next
    const base = initial(title)
    // 清空或改回原样就不算草稿，下次打开还是默认内容。笔记例外：清空也是一种修改。
    const untouched = JSON.stringify(next.refs) === JSON.stringify(base.refs) && (next.text === base.text || (title !== NOTES_TITLE && !next.text.trim()))
    if (untouched) delete drafts[title]
    else drafts[title] = next
    clearTimeout(pendingWrites.get(title))
    pendingWrites.set(title, setTimeout(() => void flush(title), 300))
    paint()
  }

  /** 把草稿马上写进存储。每份单独一个键，互不覆盖，也不会一起超过单条消息的上限。 */
  async function flush(title: string) {
    clearTimeout(pendingWrites.get(title))
    pendingWrites.delete(title)
    const draft = drafts[title]
    try {
      await (draft ? orca.storage.set(draftKey(title), draft) : orca.storage.delete(draftKey(title)))
      return true
    } catch (error) {
      notify(t('草稿没有保存：{0}', message(error)), true)
      return false
    }
  }

  async function attach(title: string, files: File[]) {
    const room = MAX_ATTACHMENTS - current.refs.filter(attached).length - uploading
    if (files.length > room) notify(t('一次最多带 {0} 个附件，多出来的没有添加。', MAX_ATTACHMENTS), true)
    const accepted = files.slice(0, Math.max(0, room))
    uploading += accepted.length
    paint()
    for (const file of accepted) {
      try {
        const { blob, name, thumb } = await prepare(file)
        const { id, path } = await upload(blob, name, part => orca.plugin.request('attachment.put', part), id => orca.plugin.request('attachment.remove', { id }))
        edit(title, draft => ({ ...draft, refs: [...draft.refs, { kind: thumb ? 'image' : 'file', label: name, value: path, id, ...(thumb ? { thumb } : {}) }] }))
      } catch (error) {
        notify(t('「{0}」没有添加：{1}', file.name, message(error)), true)
      } finally {
        uploading--
        paint()
      }
    }
  }

  async function search(query: string, forNotes: boolean): Promise<Choice[]> {
    const wanted = query.toLowerCase()
    const hit = (...texts: (string | null | undefined)[]) => texts.some(text => text?.toLowerCase().includes(wanted))
    const all = data?.workspaces ?? []
    const target = form.workspaceId || data?.currentId
    // 文件读不到（比如工作区在别的主机上）时，其他资源照样能选。
    const files = target ? await orca.plugin.request('files.search', { workspaceId: target, query }).catch(() => null) : null
    const sessions = (data?.details ?? []).flatMap(({ id, agents }) => (agents ?? []).map(a => ({ a, w: all.find(w => w.id === id) })))
      .filter(({ a, w }) => a.orcaId && hit(agentTitle(a), agentName(a.agent), w?.name))
      .sort((x, y) => y.a.stateStartedAt - x.a.stateStartedAt)
    return [
      ...(files?.paths ?? []).slice(0, query ? 8 : 4).map((path): Choice => ({ ref: { kind: 'path', label: path, value: `${files!.root}/${path}` }, hint: path.endsWith('/') ? t('文件夹') : t('文件') })),
      ...(!forNotes && hit(t(NOTES_TITLE), t('笔记')) ? [{ ref: { kind: 'notes', label: current.refs.find(ref => ref.kind === 'notes')?.label ?? t(NOTES_TITLE), value: NOTES }, hint: t('笔记') } satisfies Choice] : []),
      ...sessions.slice(0, 4).map(({ a, w }): Choice => ({
        ref: { kind: 'session', label: agentTitle(a).replace(/\s+/g, ' ').slice(0, 30).trim(), value: a.orcaId! },
        // 群聊里的会话都和工作区同名，写时间才分得清。
        hint: t('会话 · {0}', w && w.name !== agentTitle(a) ? w.name : agentTime(a))
      })),
      ...all.filter(w => !isBot(w) && hit(w.name, w.project)).slice(0, 4).map((w): Choice => ({ ref: { kind: 'workspace', label: labelOf(w), value: w.path }, hint: t('工作区') }))
    ]
  }

  const ask = (title: string, label: string) => composer({
    label, live, get: () => current, edit: change => edit(title, change), uploading: () => uploading,
    attach: files => void attach(title, files),
    // 笔记里的附件要等保存才算数，这里先不删文件，重置后还能用。
    dropped: ref => { if (title !== NOTES_TITLE && ref.id) void orca.plugin.request('attachment.remove', { id: ref.id }).catch(() => {}) },
    search: query => search(query, title === NOTES_TITLE)
  })

  async function toggleDaily() {
    if (!daily) return
    const enabled = !daily.enabled
    await act(async () => {
      await orca.storage.set(DAILY_ENABLED, enabled)
      daily!.enabled = enabled
      return enabled ? t('已开启。每天首次打开这个面板时检查一次。') : t('已关闭。需要时点「现在检查」。')
    })
  }

  async function loadStored() {
    const titles = [...Object.keys(workflows), NOTES_TITLE]
    try {
      const [enabled, last, combined, text, refs, old, ...saved] = await Promise.all(
        [DAILY_ENABLED, DAILY_LAST, NOTES_SAVED, NOTES, NOTES_REFS, 'drafts', ...titles.map(draftKey), LAST_PROJECT].map(key => orca.storage.get(key)))
      // 多读的最后一个是上次的项目工作区。这期间已经知道更新的就不用它。
      const project = saved.pop()
      if (!lastProject && typeof project === 'string') lastProject = project
      const checked = last as { at?: unknown; ready?: unknown; blocked?: unknown; off?: unknown } | null
      daily = {
        enabled: enabled === true,
        last: typeof checked?.at === 'number' && typeof checked.ready === 'number' && typeof checked.blocked === 'number'
          ? { at: checked.at, ready: checked.ready, blocked: checked.blocked, off: checked.off === true } : null
      }
      notes = asDraft(combined) ?? asDraft({ text: text ?? '', refs: refs ?? [] }) ?? { text: '', refs: [] }
      titles.forEach((title, i) => {
        // 上一版把草稿放在同一个键里，搬过来。
        const legacy = (old as Record<string, unknown> | null)?.[title]
        const draft = asDraft(saved[i]) ?? (typeof legacy === 'string' ? { text: legacy, refs: [], at: Date.now() } : null)
        if (draft && !drafts[title]) drafts[title] = draft
      })
      if (old) {
        // 有一份没搬成，旧的就留着，下次再搬。
        if ((await Promise.all(titles.map(flush))).every(Boolean)) await orca.storage.delete('drafts')
      }
      storedError = ''
    } catch (error) {
      storedError = message(error)
      notify(t('读取保存的内容失败：{0}', storedError), true)
    }
    // 打开得比存储快时，页面上还是默认内容，换成读回来的。已经动手改了就不换。
    if (!mode || current.at !== undefined) return paint()
    current = drafts[mode] ?? initial(mode)
    draw()
  }

  async function loadSchedules() {
    if (scheduleLoading) return
    scheduleLoading = true
    scheduleError = ''
    paint()
    try {
      schedules = await orca.plugin.request('schedule.list')
    } catch (error) {
      scheduleError = message(error)
    } finally {
      scheduleLoading = false
      paint()
    }
  }

  async function loadModels(agent: string) {
    const { workspaceId } = form
    form = { ...form, agent, model: '', effort: '' }
    const load: Load<ModelList> = { key: `${workspaceId}\n${agent}` }
    models = load
    paint()
    try {
      load.value = await orca.plugin.request('agents.models', { workspaceId, agent }, { timeoutMs: 110_000 })
    } catch (error) {
      load.error = message(error)
    }
    // 期间换了 Agent 或工作区时，这份结果已经没用了。
    if (models === load) paint()
  }

  async function loadAgents() {
    const { workspaceId } = form
    const load: Load<InstalledAgent[]> = { key: workspaceId }
    installed = load
    models = null
    form = { ...form, model: '', effort: '' }
    paint()
    try {
      load.value = await orca.plugin.request('agents.installed', { workspaceId })
    } catch (error) {
      load.error = message(error)
    }
    if (installed !== load) return
    const list = load.value ?? []
    const agent = list.find(a => a.id === form.agent) ?? list.find(a => a.default) ?? list[0]
    if (agent) return loadModels(agent.id)
    form.agent = ''
    paint()
  }

  async function act(run: () => Promise<string>) {
    if (busy) return notify(t('上一个操作还没完成，请稍等。'))
    busy = true
    clearNotice()
    paint()
    try {
      const done = await run()
      if (done) notify(hear(done))
    } catch (error) {
      notify(message(error), true)
    } finally {
      busy = false
      paint()
    }
  }

  /** 去原处处理。只能由点击触发。 */
  const jump = (name: string, to: Jump) => act(async () => {
    try {
      return await orca.plugin.request('jump', to, { timeoutMs: 60_000 })
    } catch (error) {
      throw new Error(t('没能打开「{0}」：{1}', name, message(error)))
    }
  })

  function submit(scheduled: boolean) {
    const title = mode
    return act(async () => {
      const ws = data?.workspaces.find(w => w.id === form.workspaceId)
      const ready = installed?.key === form.workspaceId && installed.value?.some(a => a.id === form.agent)
      if (uploading) throw new Error(t('附件还在保存，请等一下再点。'))
      if (!ws || !ready || !current.text.trim()) throw new Error(t('请选择目标工作区和 Agent，并填写提示词。'))
      const carried = [...current.refs, ...current.refs.some(ref => ref.kind === 'notes') ? notes?.refs ?? [] : []]
      if (ws.hostId && ws.hostId !== 'local' && carried.some(attached)) throw new Error(t('附件（包括笔记里的）存在这台电脑上，「{0}」在别的主机，Agent 读不到。请先移除。', ws.name))
      const name = form.name.trim()
      const schedule = (form.cycle === 'custom' ? form.cron : form.cycle).trim()
      if (scheduled && (!name || schedule.split(/\s+/).length !== 5)) throw new Error(t('请填写任务名和五字段 cron 表达式。'))
      // 从这里到第一个 await 之前，把要送的全部定下来。保存草稿时主人可能切页、接着改，都不影响这一次。
      // 送出去的文件可能已经有 Agent 在用。去掉 id，之后再移除标签就不会删它。
      edit(title, draft => ({ ...draft, refs: draft.refs.map(({ id, ...ref }) => ref) }))
      const draft = drafts[title]
      const target = {
        workspaceId: ws.id, agent: form.agent, prompt: expand(current, notes ?? { text: '', refs: [] }), draft: { key: draftKey(title), at: draft?.at ?? 0 },
        ...(form.model ? { model: form.model } : {}), ...(form.effort ? { effort: form.effort } : {})
      }
      if (new TextEncoder().encode(JSON.stringify(target)).length > MAX_REQUEST) throw new Error(t('提示词太长，一次送不过去。请把长内容剪下来再粘贴，会自动存成附件。'))
      await flush(title)
      // 送出去的收掉；等回复期间又改过的留着。
      const sent = () => {
        if (drafts[title] !== draft) return
        delete drafts[title]
        if (mode !== title) return
        current = initial(title)
        if (form.name.trim() === name) form.name = ''
        draw()
        view.focus()
      }
      if (!scheduled) {
        const { surface, confirmed } = await orca.plugin.request('workflow.launch', target, { timeoutMs: 120_000 })
        if (!confirmed) return t('已在「{0}」启动，但没能确认提示词送到了，请过去看一眼。草稿先留着。', ws.name)
        sent()
        return surface === 'chat' ? t('已在「{0}」新开一个聊天，提示词已发送。', ws.name)
          : t('已在「{0}」打开终端，Agent 就绪后发送提示词。如果终端停在确认提示上，要你先去处理。', ws.name)
      }
      try {
        const { existed } = await orca.plugin.request('schedule.create', { ...target, name, schedule }, { timeoutMs: 120_000 })
        if (existed) return t('已经有同名、同周期、同提示词的定时任务，没有再建。它的模型可能不同，也可能已停用，请看下面的列表。')
        sent()
        return t('定时任务已创建。')
      } finally {
        void loadSchedules()
      }
    })
  }

  function go(next: TabId, nextMode = '') {
    moved = true
    if (next !== tab) void orca.storage.set(LAST_TAB, next).catch(() => {})
    if (tab === 'bench' && !mode) benchScroll = document.documentElement.scrollTop
    tab = next
    mode = nextMode
    clearNotice()
    draw()
    document.documentElement.scrollTop = tab === 'bench' && !mode ? benchScroll : 0
    if (tab === 'team') {
      sceneDue = true
      void loadScene()
    }
  }

  function open(title: string) {
    if (title === '找插件') {
      return act(async () => {
        if (!orca.shell) throw new Error(t('这个环境不能打开外链，请手动访问 {0}', CATALOG))
        const { opened } = await orca.shell.openExternal(CATALOG)
        return opened ? t('已打开插件目录。安装请到 Orca 的 Settings → Plugins。') : t('没有打开插件目录。')
      })
    }
    if (title === '问进度') {
      go('team')
      view.focus()
      return refresh()
    }
    if (workflows[title]) {
      form = { ...form, workspaceId: data?.currentId ?? '', agent: '' }
      installed = null
    }
    current = drafts[title] ?? initial(title)
    go('bench', title)
    view.focus()
    if (title === '建定时任务') return loadSchedules()
    if (title === '马上巡检') return check()
    if (title in cleanupViews) return loadCleanup()
  }

  function back() {
    const title = mode
    go('bench')
    document.getElementById(`card-${title}`)?.focus()
  }

  function refreshButton(label: string, click: () => unknown, active: () => boolean) {
    const el = button(label, click, 'refresh')
    track(() => {
      el.setAttribute('aria-busy', String(active()))
      el.setAttribute('aria-disabled', String(active()))
    })
    return el
  }

  const heading = (title: Child, ...extra: Child[]) => h('div', { class: 'head' }, h('h2', { class: 'grow' }, title), ...extra, refreshButton(t('刷新'), refreshAll, () => loading || sceneLoading))

  const readStatus = () => live(() => [!data && loading, refreshError, data && isPartial(data)], () => [
    !data && loading && h('p', { class: 'muted' }, t('正在读取 Orca 状态…')),
    refreshError && note(t('读取状态失败：{0}{1}', refreshError, data ? t('（下方为上次读取结果）') : ''), 'error'),
    data && isPartial(data) && note(data.described ? t('部分工作区或 Agent 状态读不到，计数只包含已读取的数据。') : t('读不到会话标题和出错信息：出错停下的会话会显示成已完成，同一件事可能列两遍。'), 'warn')
  ])

  // 有 id，重画以后键盘焦点还能回到原来那一行。
  const pressRow = (id: string, click: () => unknown, title: string | undefined, ...content: Child[]) =>
    h('li', {}, h('button', { type: 'button', class: 'card row', id: `open-${id}`, title, click }, ...content))
  const jumpRow = (id: string, name: string, to: Jump, ...content: Child[]) => pressRow(id, () => jump(name, to), undefined, ...content)

  const agentRow = (a: Agent, workspaceId: string, place = '') => {
    const [pose, mood] = moods[agentState(a)]!
    const chat = a.bot && a.orcaId ? { bot: a.bot, id: a.orcaId } : null
    return jumpRow(a.terminalId ?? a.orcaId ?? `${workspaceId}-${a.stateStartedAt}`, agentTitle(a), { terminalId: a.terminalId, ...(chat ? { chat } : { workspaceId, ...(a.title ? { tab: a.title } : {}) }) },
      buddy(a.agent, pose),
      h('span', { class: 'grow' }, clip(agentTitle(a), 'title'), clip(`${agentName(a.agent)} · ${agentTime(a)}`, 'muted'), place && clip(place, 'muted')),
      h('span', { class: `state ${agentState(a)}` }, t(mood)))
  }

  const statusOf = (w: Workspace) => ({ w, agents: agentsOf(data!, w.id), states: workspaceStates(w, agentsOf(data!, w.id)) })
  const statuses = () => (data?.workspaces ?? []).map(statusOf)

  function workspaceRow({ w, agents, states }: ReturnType<typeof statusOf>) {
    const tally = (state: State, text: Key) => {
      const n = agents?.filter(a => agentState(a) === state).length
      return n ? t(text, n) : ''
    }
    const progress = !agents ? t('Agent 状态读不到') : t('{0} 个 Agent{1}{2}', agents.length, tally('working', '，{0} 个在跑'), tally('failed', '，{0} 个失败'))
    // 按筛选找出来的，就显示它符合的那种状态。
    const state = (everywhere && states.find(state => filters.has(state))) || states[0]
    return jumpRow(w.id, w.name, { workspaceId: w.id },
      h('span', { class: 'grow' }, clip(w.name, 'title'), clip([projectOf(w), progress].filter(Boolean).join(' · '), 'muted')),
      h('span', { class: `state ${state}` }, t(stateLabels[state])))
  }

  function scopeSwitch() {
    const pick = (all: boolean, id: string, label: string) => h('button', { type: 'button', id, 'aria-pressed': String(everywhere === all), click: () => {
      everywhere = all
      draw()
      document.getElementById(id)?.focus()
      void refreshAll()
    } }, label)
    return h('div', { class: 'seg', role: 'group', 'aria-label': t('显示范围') }, pick(false, 'scope-here', t('当前')), pick(true, 'scope-all', t('全部')))
  }

  /** 默认收起，只写数量。 */
  function fold(key: string, label: string, rows: () => Child[]) {
    const id = `fold-${key}-${shown}`
    const open = unfolded.has(id)
    return [
      h('button', { type: 'button', class: 'fold', id, 'aria-expanded': String(open), click: () => {
        if (!unfolded.delete(id)) unfolded.add(id)
        paint()
      } }, label),
      open && h('ul', { class: 'stack' }, ...rows())
    ]
  }

  function fillFace(el: HTMLElement, bot: string) {
    const face = faces.get(bot)
    const text = face?.text ?? Array.from(bot.trim())[0]?.toUpperCase() ?? '?'
    el.setAttribute('style', face?.color ? `--face: ${face.color}` : '')
    el.replaceChildren(h('span', { class: 'portrait' }, face?.src ? h('img', { src: face.src, alt: '', draggable: 'false', error: () => { faces.set(bot, { text }); fillFace(el, bot) } }) : text), h('i', {}))
  }

  async function loadFace(bot: string) {
    if (askedFaces.has(bot)) return
    askedFaces.add(bot)
    // 读不到就一直用首字。
    const face = await orca.plugin.request('bot.face', { bot }).catch(() => null)
    if (!face || JSON.stringify(face) === JSON.stringify(faces.get(bot))) return
    faces.set(bot, face)
    for (const node of faceNodes.values()) if (node.bot === bot) fillFace(node.el, bot)
  }

  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

  /** Bot 的头像，用动作表示状态。只是装饰，状态文字在旁边。key 相同就是同一个节点。 */
  function faceOf(key: string, bot: string, mood: Mood, cls = '') {
    let node = faceNodes.get(key)
    if (node?.bot !== bot) {
      node = { el: h('span', { 'aria-hidden': 'true' }), bot, mood }
      faceNodes.set(key, node)
      fillFace(node.el, bot)
    }
    // Bot 刚说完，弹一下（任务做完会收起来，不弹）。脚本动画不会因为换行重播。
    if (node.mood === 'busy' && mood === 'done' && !cls && !document.hidden && !calm()) {
      node.el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(0.95)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' })
    }
    node.mood = mood
    node.el.setAttribute('class', `face ${mood} ${cls}`)
    void loadFace(bot)
    return node.el
  }

  // 节点挪动位置后样式动画会从头播。让它们都从时间线的零点算起，画面就接得上。
  function syncFaces() {
    for (const { el } of faceNodes.values()) {
      for (const animation of el.getAnimations({ subtree: true })) if (animation.effect?.getTiming().iterations === Infinity) animation.startTime = 0
    }
  }

  function taskMood({ state, since, chat }: Task): Mood {
    const scene = shown && views.get(shown)?.scene
    if (state === 'needs') return 'asking'
    if (state === 'done') return 'done'
    if (state === 'failed' || state === 'halted' || state === 'stopped') return 'broken'
    // 写着「进行中」，但眼下没人在跑的，不装作在动。
    const isOwnerBusy = () => scene && scene.talks.some(talk => talk.state === 'working' && talk.chat.bot === chat?.bot && talk.chat.title === chat.title)
    return state === 'working' && scene && (scene.kind === 'workspace' || since || isOwnerBusy()) ? 'busy' : 'still'
  }

  /** 行内的文字、顶部的统计和进度条都用它，和头像的动作说的是同一件事。 */
  const taskLabel = (task: Task): [Key, string] => task.state === 'working' && taskMood(task) === 'still' ? ['没人在跑', 'nobody'] : taskLabels[task.state]

  function taskRow(task: Task, about: string) {
    const [label, tone] = taskLabel(task)
    const title = task.title ?? t('没有标题的任务')
    const content = [
      // 不知道是谁派的，留个空位，标题才对得齐。
      task.chat ? faceOf(`task-${task.id}`, task.chat.bot, taskMood(task), 'small') : h('span', { class: 'face small' }),
      h('span', { class: 'grow' }, clip(title, 'title'),
        h('span', { class: 'muted' }, [about, task.state === 'needs' && t('去 Orca 主页处理'), task.since && t('执行者 {0} 开始', shortTime(task.since))].filter(Boolean).join(' · '))),
      h('span', { class: `state ${tone}` }, t(label))
    ]
    return task.chat ? jumpRow(`task-${task.id}`, title, task.state === 'needs' ? { home: task.chat } : { chat: task.chat }, ...content) : h('li', { class: 'card row' }, ...content)
  }

  /** 插件不能往 Orca 的输入框里写字，只能复制好让主人粘贴。末尾的制表符是 Orca 自己选中成员时用的，名字里有空格也断得开。 */
  function mention(bot: string) {
    // 换行、控制字符和改变文字方向的字符，粘贴后可能多出一行或看错人。去掉再复制会 @ 错人，所以干脆不复制，也不显示这个名字。
    if (/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(bot)) return notify(t('没有复制：这个名字里有不能粘贴的字符。请在输入框里自己输入 @ 选择。'), true)
    const copied = copy(`@${bot}\t`)
    if (copied) notify(t('已复制 @{0}，点一下输入框再按 {1}。', bot, /mac/i.test(navigator.platform) ? '⌘V' : 'Ctrl+V'))
    else notify(t('没能复制。请自己选中并复制：@{0}', bot), true)
  }

  function talkRow({ chat, state, at, said }: Talk, title: string, about: string, member = false) {
    const [label, tone] = talkLabels[state]
    return pressRow(`talk-${chat.id}`, () => member ? mention(chat.bot) : jump(title, { chat }), member ? t('复制 @{0}', chat.bot) : undefined,
      faceOf(`talk-${chat.id}`, chat.bot, talkMoods[state]),
      h('span', { class: 'grow' }, clip(title, 'title'), clip([about, state === 'working' ? t('{0} 开始', shortTime(at)) : said].filter(Boolean).join(' · '), 'muted')),
      h('span', { class: `state ${tone}` }, t(label)))
  }

  const waitingElsewhere = () => (data?.details ?? []).filter(({ id }) => id !== data?.currentId).flatMap(({ id, agents }) => (agents ?? []).filter(needsAttention).map(a => ({ a, id })))

  function overview() {
    const order = Object.keys(stateLabels) as State[]
    const toggle = (state: State) => {
      if (!filters.delete(state)) filters.add(state)
      paint()
    }
    return [
      heading(t('工作区总览'), scopeSwitch()),
      readStatus(),
      live(() => [data && statuses().map(r => r.states), [...filters]], () => {
        if (!data) return []
        const all = statuses()
        const count = (state: State) => all.filter(r => r.states.includes(state)).length
        return [
          h('div', { class: 'head' }, h('span', { class: 'group' }, t('按状态筛选，可多选')),
            h('button', { type: 'button', id: 'filter-all', class: 'button', 'aria-pressed': String(!filters.size), click: () => { filters.clear(); paint() } }, t('全部'))),
          h('div', { class: 'stats', role: 'group', 'aria-label': t('按状态筛选工作区') }, ...order
            .filter(state => !['failed', 'stopped', 'unknown'].includes(state) || count(state) || filters.has(state))
            .map(state => h('button', { type: 'button', id: `filter-${state}`, 'aria-pressed': String(filters.has(state)), click: () => toggle(state) },
              h('span', { class: `state ${state}` }, t(stateLabels[state])), h('b', {}, String(count(state))))))
        ]
      }),
      // 单独一块：别处的数据变化时不重画，小人的动作才连贯。
      live(() => data && [data.currentId, agentsOf(data, data.currentId)], () => {
        if (!data) return []
        const { currentId } = data
        const agents = agentsOf(data, currentId)
        return [
          h('h3', { class: 'group' }, t('当前工作区的 Agent')),
          !currentId ? note(t('没有活动工作区。'))
            : !agents ? note(t('当前工作区的 Agent 状态读不到。'), 'warn')
              : !agents.length ? note(t('当前工作区没有 Agent。'))
                : h('ul', { class: 'stack' }, ...agents.map(a => agentRow(a, currentId)))
        ]
      }),
      // 别处在等的也列出来，点了去它的终端或对话里回答。
      live(() => data && [data.workspaces.map(labelOf), waitingElsewhere()], () => {
        const waiting = waitingElsewhere()
        return waiting.length ? [
          h('h3', { class: 'group' }, t('其他工作区里等你的 Agent（{0}）', waiting.length)),
          h('ul', { class: 'stack' }, ...waiting.map(({ a, id }) => {
            const w = data?.workspaces.find(w => w.id === id)
            return agentRow(a, id, w && labelOf(w))
          }))
        ] : []
      }),
      // 行是按钮，只在看得见的内容变了才重画，免得正按着就被换掉。
      live(() => [statuses().map(({ w, agents, states }) => [w.id, w.name, projectOf(w), states, agents?.map(agentState)]), [...filters]], () => {
        if (!data) return []
        const rows = statuses().filter(r => !filters.size || r.states.some(state => filters.has(state)))
          .sort((a, b) => order.indexOf(a.states[0]) - order.indexOf(b.states[0]))
        return [
          h('h3', { class: 'group' }, filters.size ? t('符合筛选的工作区（{0}）', rows.length) : t('所有工作区')),
          !rows.length ? note(t('没有符合条件的工作区。')) : h('ul', { class: 'stack' }, ...rows.map(workspaceRow))
        ]
      })
    ]
  }

  function sceneView() {
    const current = () => shown ? views.get(shown) : undefined
    const project = () => data?.workspaces.find(w => w.id === shown)
    const tasks = () => {
      const { scene, rest } = current()!
      const open = new Set(scene.tasks.map(task => task.id))
      return [...scene.tasks, ...rest?.tasks.filter(task => !open.has(task.id)) ?? []]
        .sort((a, b) => taskOrder.indexOf(a.state) - taskOrder.indexOf(b.state) || b.at - a.at)
    }
    const unfinished = () => tasks().filter(task => task.state !== 'done')
    const about = ({ chat }: Task) => !chat ? '' : current()!.scene.kind === 'workspace' ? t('{0} 派的', chat.bot) : chat.bot

    const isBusy = (talk: Talk) => talk.state === 'working' || talk.state === 'running'
    const title = live(() => [current()?.scene.name, current()?.scene.kind, current()?.scene.talks.some(isBusy), project()?.project], () => {
      const scene = current()?.scene
      return [scene?.kind === 'bot' && faceOf('title', scene.name, scene.talks.some(isBusy) ? 'busy' : 'still'), clip(scene ? (scene.kind === 'workspace' && project()?.project) || scene.name : t('队伍'))]
    }, 'who')
    return [
      heading(title, scopeSwitch()),
      readStatus(),
      live(() => [current()?.scene, current()?.rest?.failed, sceneError, sceneLoading && !shown], () => {
        const { scene, rest } = current() ?? {}
        const working = scene?.talks.filter(isBusy).length
        const failed = [...new Set([...scene?.failed ?? [], ...rest?.failed ?? []])]
        return [
          scene && h('p', { class: 'muted' }, scene.kind === 'workspace' ? t('工作区 {0}', scene.name)
            : scene.kind === 'group' ? t('群聊，{0} 个 Bot，{1}', scene.talks.length, working ? t('{0} 个在干活', working) : t('都没在干活')) : t('Bot，{0}', working ? t('在 {0} 个对话里干活', working) : t('现在没在干活'))),
          sceneError && note(t('读取失败：{0}{1}', sceneError, scene ? t('（下方为上次读取结果）') : ''), 'error'),
          sceneError && button(t('重试'), refreshAll, 'refresh'),
          failed.length > 0 && note(t('{0}没读到，其余照常显示。', failed.map(name => t('「{0}」', name)).join(t('、'))), 'warn'),
          !scene && !sceneError && (sceneLoading ? h('p', { class: 'muted' }, t('正在读取…')) : note(t('没有活动工作区。')))
        ]
      }),
      // 单独一块：别处的数据变化时不重画，小人的动作才连贯。
      live(() => [current()?.scene.kind, data && shown && agentsOf(data, shown), [...unfolded]], () => {
        if (current()?.scene.kind !== 'workspace' || !data || !shown) return []
        const id = shown
        const agents = agentsOf(data, id)
        if (!agents) return [h('h3', { class: 'group' }, t('Agent')), note(t('这个工作区的 Agent 状态读不到。'), 'warn')]
        const order = Object.keys(stateLabels) as State[]
        const sorted = [...agents].sort((a, b) => order.indexOf(agentState(a)) - order.indexOf(agentState(b)) || b.stateStartedAt - a.stateStartedAt)
        const [active, done] = [sorted.filter(a => agentState(a) !== 'done'), sorted.filter(a => agentState(a) === 'done')]
        return [
          h('h3', { class: 'group' }, t('Agent')),
          !sorted.length && note(t('这个工作区没有 Agent。')),
          h('ul', { class: 'stack' }, ...active.map(a => agentRow(a, id))),
          ...done.length ? fold('agents', t('做完的 Agent {0}', done.length), () => done.map(a => agentRow(a, id))) : []
        ]
      }),
      live(() => [current() && tasks(), current()?.scene.talks.map(({ chat, state }) => [chat.bot, chat.title, state]), current()?.rest?.done, sceneError, [...unfolded]], () => {
        const { scene, rest } = current() ?? {}
        if (!scene) return []
        const open = unfinished()
        const done = rest?.done ?? 0
        const untitled = open.filter(task => !task.title).length
        const titled = open.filter(task => task.title)
        const counts = [...new Set(open.map(task => taskLabel(task)[0]))].map(label => [label, open.filter(task => taskLabel(task)[0] === label)] as const)
        // 单个 Bot 的任务按对话分组，最要紧的那组在前。
        const groups = scene.kind === 'bot' ? [...new Set(titled.map(task => task.chat?.title ?? t('没有关联对话')))] : ['']
        return [
          h('h3', { class: 'group' }, rest ? t('任务完成 {0} / {1}', done, done + open.length) : t('任务')),
          rest && done + open.length > 0 && h('div', { class: 'bar', 'aria-hidden': 'true' },
            done > 0 && h('i', { class: 'state done', style: `flex: ${done}` }), ...counts.map(([, { length, 0: task }]) => h('i', { class: `state ${taskLabel(task)[1]}`, style: `flex: ${length}` }))),
          counts.length > 0 && h('p', { class: 'muted counts' }, ...counts.map(([label, { length, 0: task }], i) =>
            h('span', {}, h('i', { class: `state ${taskLabel(task)[1]}` }), `${length} ${t(label)}${i < counts.length - 1 ? t('，').trimEnd() : ''}`))),
          !rest && !sceneError && h('p', { class: 'muted' }, scene.kind === 'workspace' ? t('正在读取任务…') : t('正在数已完成的…')),
          rest && !done && !open.length && note(scene.kind === 'workspace' ? t('没有派到这个工作区的任务。') : t('还没有任务。')),
          ...groups.flatMap(group => [
            group && h('h4', { class: 'group' }, chatName(group)),
            h('ul', { class: 'stack' }, ...titled.filter(task => !group || (task.chat?.title ?? t('没有关联对话')) === group).map(task => taskRow(task, scene.kind === 'bot' ? '' : about(task))))
          ]),
          untitled > 0 && h('p', { class: 'muted' }, t('另有 {0} 个没做完的任务，Orca 没给标题。', untitled)),
          ...done ? fold('done', t('已完成 {0}', done), () => {
            const rows = tasks().filter(task => task.state === 'done')
            return [...rows.map(task => taskRow(task, scene.kind === 'bot' ? chatName(task.chat?.title ?? '') : about(task))), rows.length < done && h('li', { class: 'muted' }, t('只列最近 {0} 个。', rows.length))]
          }) : []
        ]
      }),
      live(() => [current()?.scene, [...unfolded]], () => {
        const scene = current()?.scene
        if (!scene || scene.kind === 'workspace') return []
        const isGroupScene = scene.kind === 'group'
        const sorted = [...scene.talks].sort((a, b) => talkOrder.indexOf(a.state) - talkOrder.indexOf(b.state) || b.at - a.at)
        const row = (talk: Talk) => {
          const { bot, id, title } = talk.chat
          const left = scene.tasks.filter(task => task.chat?.bot === bot).length
          return isGroupScene ? talkRow(talk, bot, left ? t('{0} 件没做完', left) : '', true) : talkRow(talk, title ? chatName(title) : t('未命名对话'), isGroupChat(id) ? t('群聊') : '')
        }
        const idle = sorted.filter(talk => talk.state === 'idle')
        return [
          h('h3', { class: 'group' }, isGroupScene ? t('群成员') : t('它的对话')),
          h('ul', { class: 'stack' }, ...sorted.filter(talk => talk.state !== 'idle').map(row)),
          ...idle.length ? fold('idle', isGroupScene ? t('还有 {0} 个空闲', idle.length) : t('还有 {0} 个没说过话的对话', idle.length), () => idle.map(row)) : []
        ]
      }),
      live(() => [current()?.scene.kind, siblings().map(({ w, states, agents }) => [w.id, w.name, states, agents?.map(agentState)]), [...unfolded]], () => {
        const rows = siblings()
        // 只有一个就直接列出来，收起来反而把名字写两遍。
        return rows.length ? [h('h3', { class: 'group' }, t('同项目的其他工作区')), ...rows.length > 1 ? fold('siblings', t('{0} 等 {1} 个', rows[0].w.name, rows.length), () => rows.map(workspaceRow)) : [h('ul', { class: 'stack' }, ...rows.map(workspaceRow))]] : []
      })
    ]
    function siblings() {
      const here = project()
      return here?.projectId && current()?.scene.kind === 'workspace' ? statuses().filter(({ w }) => w.projectId === here.projectId && w.id !== here.id) : []
    }
  }

  function dailyCard() {
    const toggle = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-label': t('每日巡检'), click: toggleDaily })
    track(() => {
      toggle.setAttribute('aria-checked', String(!!daily?.enabled))
      toggle.setAttribute('aria-disabled', String(!daily || busy))
    })
    return h('div', { class: 'card daily' },
      h('div', {},
        h('span', { class: 'badge small purple' }, icon('eye')),
        h('div', { class: 'grow' }, h('span', { class: 'title' }, t('工作目录清理')), live(() => [daily?.last], () => {
          const last = daily?.last
          const parts = [last?.ready && t('{0} 个可以清理', last.ready), last?.blocked && t('{0} 个要先处理', last.blocked)].filter(Boolean)
          return [h('span', { class: 'muted' }, !last ? t('点「现在检查」看要不要处理') : last.off ? t('Orca 的清理规则都没开') : parts.length ? t('{0}，见「马上巡检」', parts.join(t('，'))) : t('没有要处理的'))]
        })),
        toggle),
      h('div', {},
        live(() => [daily?.last?.at], () => [h('span', { class: 'muted' }, t('上次检查: {0}', daily?.last ? formatTime(daily.last.at) : t('还没检查')))]),
        refreshButton(t('现在检查'), check, () => checking)))
  }

  function benchView() {
    const entries = groups.flatMap(g => g.rows)
    return [
      h('h2', { class: 'label' }, t('快捷入口')),
      h('div', { class: 'chips' }, ...shortcuts.map(title => {
        const [, , name, tint] = entries.find(row => row[0] === title)!
        return h('button', { type: 'button', class: `chip ${tint}`, click: () => open(title) }, icon(name), t(title))
      })),
      h('h2', { class: 'label' }, t('我能做什么')),
      ...groups.flatMap(group => [
        h('h3', { class: 'group' }, t(group.title)),
        ...group.rows.map(([title, description, name, tint]) =>
          h('button', { type: 'button', class: 'card', id: `card-${title}`, click: () => open(title) },
            h('span', { class: `badge ${tint}` }, icon(name)),
            h('span', { class: 'grow' }, h('span', { class: 'title' }, t(title)), h('span', { class: 'muted' }, t(description))),
            icon('next', 'arrow')))
      ]),
      h('h2', { class: 'label' }, t('每日巡检')),
      dailyCard(),
      h('p', {}, ...[t('开启后，每天首次打开面板时检查一次。'), t('面板没打开时不会检查。'), t('只读，不启动 Agent，不花 token。')]
        .map(line => h('span', { class: 'muted' }, line)))
    ]
  }

  function agentField(): Child[] {
    if (!form.workspaceId) return []
    const agents = installed?.value ?? []
    const problem = installed?.error ? note(t('读取已安装的 Agent 失败：{0}', installed.error), 'error')
      : installed?.value && !agents.length ? note(t('这个工作区的主机上没有找到已安装的 Agent。'), 'warn') : null
    if (problem) return [problem, button(t('重新读取 Agent'), loadAgents, 'refresh')]
    return [field('Agent', select(agents.length ? form.agent : '', agents.length ? agents.map(a => [a.id, a.name]) : [['', t('读取中…')]], loadModels,
      { id: 'pick-agent', disabled: agents.length ? undefined : '' }))]
  }

  function modelFields(scheduled: boolean): Child[] {
    if (!installed?.value?.length) return []
    const list = models?.value
    const name = installed.value.find(a => a.id === form.agent)?.name ?? form.agent
    const canPick = !!list?.supported && !(scheduled && list.schedule === 'none')
    const model = list?.models.find(m => m.id === form.model)
    const efforts = scheduled && list?.schedule !== 'effort' ? [] : model?.efforts ?? []
    const hints = models?.error || !models ? []
      : !list ? [t('正在读取模型列表，可以先用默认模型。')]
        : !list.supported ? [t('{0} 不支持在这里选模型，会用它自己的默认模型。', name)]
          : !canPick ? [t('定时任务不能给 {0} 指定模型，会用它自己的默认模型。', name)]
            : !list.models.length ? [t('{0} 没有列出可选的模型，会用它自己的默认模型。', name)]
              : !model ? [] : [
                  scheduled && list.schedule !== 'effort' ? t('定时任务不能给 {0} 指定推理强度。', name) : !efforts.length && t('这个模型没有可选的推理强度。'),
                  scheduled && t('指定了模型的任务会在终端里运行。如果 Agent 启动时停在确认提示上，要先在终端里处理一次。')
                ]
    return [
      field(t('模型'), select(form.model, [['', t('跟随 Orca 默认')], ...(canPick ? list.models : []).map((m): [string, string] => [m.id, m.label])],
        value => { form = { ...form, model: value, effort: '' }; paint() },
        { id: 'pick-model', title: model?.label, disabled: canPick && list.models.length ? undefined : '' })),
      field(t('推理强度'), select(form.effort, [['', t('默认')], ...efforts.map((e): [string, string] => [e.value, effortLabels[e.value] ? t(effortLabels[e.value]) : e.label])],
        value => { form.effort = value; paint() }, { id: 'pick-effort', disabled: efforts.length ? undefined : '' })),
      h('div', { class: 'hints', role: 'status' }, ...hints.map(hint => hint && h('p', { class: 'muted' }, hint))),
      models?.error && note(t(scheduled ? '读取模型列表失败：{0} 仍可用默认模型创建。' : '读取模型列表失败：{0} 仍可用默认模型启动。', models.error), 'warn'),
      models?.error && button(t('重新读取模型'), () => loadModels(form.agent), 'refresh')
    ]
  }

  /** 点确认时实际会发出去的全文，附件、引用和笔记都已展开。 */
  function fullPrompt() {
    const text = () => expand(current, notes ?? { text: '', refs: [] })
    return h('details', { class: 'full' },
      h('summary', {}, live(() => [current.refs.length, text().length], () => [
        t('查看完整提示词（{0} 字）', text().length),
        current.refs.length > 0 && h('span', { class: 'state attention' }, t(' 含 {0} 个附件或引用，发送时会展开', current.refs.length))
      ], 'grow')),
      live(text, () => [h('pre', { tabindex: 0, 'aria-label': t('完整提示词') }, text())], ''))
  }

  function workflowView() {
    const title = mode
    const scheduled = title === '建定时任务'
    const confirm = button(scheduled ? t('确认创建定时任务') : t('确认启动 Agent'), () => submit(scheduled), undefined, 'primary')
    track(() => confirm.setAttribute('aria-disabled', String(busy)))
    const cron = h('div', { class: 'stack' })
    const drawCron = () => cron.replaceChildren(...form.cycle === 'custom'
      ? [field(t('五字段 cron'), input(form.cron, value => { form.cron = value }, { placeholder: '0 9 * * 1-5' }))] : [])
    drawCron()
    return [
      readStatus(),
      live(() => [form.workspaceId, data?.currentId, lastProject, data?.workspaces.map(w => [w.id, w.project, w.name, w.hostId])], () => {
        // Bot 和群聊的文件夹放着它们自己的设定和记忆，不拿来跑别的任务。
        const options = data?.workspaces.filter(w => !isBot(w)) ?? []
        const exists = (id: string | null | undefined) => options.some(w => w.id === id)
        if (data && !exists(form.workspaceId)) form.workspaceId = [data.currentId, lastProject].find(exists) ?? ''
        // 等这一轮重画结束再读，避免在重画里再次触发重画。
        if (data && form.workspaceId && installed?.key !== form.workspaceId) queueMicrotask(loadAgents)
        const labels = options.map((w): [string, string] => [w.id, [w.project, w.name, w.hostId].filter(Boolean).join(' / ')])
        return [field(t('目标项目 / 工作区'), select(form.workspaceId, [['', t('选择工作区')], ...labels],
          value => { form.workspaceId = value; paint() },
          { id: 'pick-workspace', title: labels.find(([id]) => id === form.workspaceId)?.[1] ?? t('选择工作区') }))]
      }),
      // 分成两块：模型列表回来时，不会把正展开着的 Agent 下拉框换掉。
      live(() => [form.workspaceId, form.agent, installed], agentField),
      live(() => [form.workspaceId, form.agent, form.model, form.effort, installed, models], () => modelFields(scheduled)),
      ...scheduled ? [
        field(t('任务名称'), input(form.name, value => { form.name = value }, { maxlength: 120 })),
        field(t('执行周期'), select(form.cycle, [['0 9 * * *', t('每日 09:00')], ['0 9 * * 1', t('每周一 09:00')], ['custom', t('自定义 cron')]],
          value => { form.cycle = value; drawCron() })),
        cron
      ] : [],
      ask(title, t('提示词编辑')),
      fullPrompt(),
      h('p', { class: 'muted' }, scheduled ? t('按 Orca 默认时区执行。确认后，到点会启动 Agent。') : t('确认后才会启动 Agent，上面的附件和引用会写进提示词。用聊天还是终端，跟随 Orca 的设置。')),
      confirm,
      ...scheduled ? [
        h('div', { class: 'head' }, h('h2', {}, t('现有定时任务')), refreshButton(t('刷新任务'), loadSchedules, () => scheduleLoading)),
        live(() => [schedules, scheduleError], () => [
          scheduleError && note(t('读取定时任务失败：{0}', scheduleError), 'error'),
          schedules?.truncated && note(t('只显示 Orca 返回的前 200 条。'), 'warn'),
          schedules && !schedules.automations.length && note(t('还没有定时任务。')),
          h('ul', { class: 'stack' }, ...(schedules?.automations ?? []).map(task => h('li', { class: 'card row' },
            h('div', { class: 'grow' }, clip(task.name, 'title'), clip([task.agent, task.schedule ?? t('无周期'), task.timezone].join(' · '), 'muted')),
            h('span', { class: 'state' }, task.enabled ? t('已启用') : t('已停用')))))
        ])
      ] : []
    ]
  }

  function notesView(): Child[] {
    if (!notes) return storedError ? [note(t('笔记读不到：{0}', storedError), 'error'), button(t('重试'), loadStored)] : [h('p', { class: 'muted' }, t('正在读取笔记…'))]
    return [
      NOTES_TITLE in drafts && h('p', { class: 'muted' }, t('下面是上次没保存的草稿。')),
      ask(NOTES_TITLE, t('个人习惯与项目约定')),
      h('div', { class: 'chips' },
        button(t('保存笔记'), () => act(async () => {
          if (uploading) throw new Error(t('附件还在保存，请等一下再点。'))
          const { text, refs } = current
          await orca.storage.set(NOTES_SAVED, { text, refs })
          notes = { text, refs }
          // 新的已经写好，旧的删不掉也不影响。
          await Promise.all([NOTES, NOTES_REFS].map(key => orca.storage.delete(key))).catch(() => {})
          // 和刚保存的一样就清掉草稿，保存期间又改过的继续留着。
          edit(NOTES_TITLE, draft => draft)
          return t('笔记已保存。需要时在提示词里用 @ 引用它。')
        })),
        button(t('重置编辑'), () => {
          edit(NOTES_TITLE, () => notes!)
          draw()
          notify(t('已恢复上次保存的笔记。'))
        }))
    ]
  }

  function cleanupView() {
    const reasons = cleanupViews[mode]
    const section = (title: string, rows: Cleanup['rows'], state: (row: Cleanup['rows'][number]) => string) => rows.length ? [
      h('h3', { class: 'group' }, t('{0}（{1}）', title, rows.length)),
      h('ul', { class: 'stack' }, ...rows.map(row => h('li', { class: 'card row' },
        h('div', { class: 'grow' }, clip(row.name, 'title'), clip(row.action === 'keep' ? row.project : `${row.project} · ${t(reasons[row.reason!])}`, 'muted')),
        h('span', { class: 'state' }, state(row)))))
    ] : []
    return [
      live(() => cleanup, () => {
        const { value, error, loading } = cleanup
        const matched = value?.rows.filter(row => row.reason && row.reason in reasons) ?? []
        const off = value?.off.filter(reason => reason in reasons) ?? []
        return [
          error && note(t('检查失败：{0}{1}', error, value ? t('（下方为上次结果）') : ''), 'error'),
          error && button(t('重新检查'), loadCleanup, 'refresh'),
          loading && h('p', { class: 'muted' }, value ? t('正在重新检查，下面是上次的结果…') : t('正在按 Orca 的清理规则检查…')),
          value && !matched.length && note(off.length === Object.keys(reasons).length ? t('相关的清理规则都没开，Orca 没有检查。') : t('没有要处理的。')),
          ...section(t('可以清理'), matched.filter(row => row.action !== 'keep'), row => row.action === 'archive' ? t('可归档') : t('可删除')),
          ...section(t('先处理再清理'), matched.filter(row => row.action === 'keep'), row => t(causes[row.cause ?? ''] ?? '暂时保留')),
          value && h('p', { class: 'muted' }, t('一共检查了 {0} 个项目工作区。主仓库、Bot 和群聊不会列在这里。', value.rows.length)),
          off.length > 0 && h('p', { class: 'muted' }, t('没有开启的规则，这些情况 Orca 不检查：{0}。', off.map(reason => t(reasons[reason])).join(t('、'))))
        ]
      }),
      note(t('结论来自 Orca 自己的清理规则，这里只看，不会删除工作区。要清理或改规则，请到 Orca 的「设置 → 工作区清理」。'))
    ]
  }

  function draw() {
    updates = []
    tablist.setAttribute('aria-label', t('一哥的工作台'))
    Object.entries(tabs).forEach(([id, label], i) => {
      tabButtons[i].replaceChildren(t(label))
      tabButtons[i].setAttribute('aria-selected', String(id === tab))
      tabButtons[i].setAttribute('tabindex', id === tab ? '0' : '-1')
    })
    view.setAttribute('aria-labelledby', `tab-${tab}`)
    const content = tab === 'team' ? everywhere ? overview() : sceneView() : !mode ? benchView() : [
      h('div', { class: 'head' }, h('h2', {}, t(mode as Key)), button(t('返回'), back, 'back')),
      ...workflows[mode] ? workflowView() : mode === NOTES_TITLE ? notesView() : cleanupView()
    ]
    view.replaceChildren(h('div', { class: 'stack' }, ...content))
  }

  draw()
  // 面板看不见时停掉所有动画。
  const pause = () => {
    document.documentElement.classList.toggle('asleep', document.hidden)
    if (!document.hidden) syncFaces()
  }
  document.addEventListener('visibilitychange', pause)
  pause()
  for (const event of ['workspace.created', 'workspace.removed'] as const) orca.on(event, refreshSoon)
  let place = ''
  orca.on('workspace.changed', ({ context }) => {
    // 终端开关、改名也走这个事件。只有换了地方才马上重读；第一次是订阅时送来的现状，启动时已经在读了。
    const id = context?.workspaceId
    const next = JSON.stringify([id, context?.displayName, context?.branch])
    if (!place || next === place) {
      if (place) refreshSoon()
      place = next
      return
    }
    place = next
    sceneDue = true
    // 去过的先显示上次的内容。文件夹类项目的事件不带编号，按名字找，拿不准就等读到再换。
    const visited = id ? views.has(id) ? [id] : [] : [...views.values()].filter(({ scene }) => scene.kind === 'workspace' && scene.name === context?.displayName).map(({ scene }) => scene.id)
    if (visited.length === 1) shown = visited[0]
    else if (context && (tab !== 'team' || everywhere)) shown = null
    // 不在「队伍」时不会马上重读，也要作废正在读的。
    sceneTurn++
    sceneLoading = false
    sceneError = ''
    paint()
    void loadScene(true)
    void refresh()
  })
  const lastStates = new Map<string, string>()
  orca.on('agent.status.changed', ({ paneKey, state }) => {
    // 对话开工或停下时多半动过 Bot 的事项，这时重读。中途每次工具调用也会发事件，不理会。
    if (lastStates.get(paneKey) !== state) sceneDue = true
    lastStates.set(paneKey, state)
    refreshSoon()
  })
  // 颜色随 --orca-* 变量自动更新，这里只同步原生控件（下拉框、滚动条）的明暗。
  orca.on('theme', ({ colorScheme }) => {
    document.documentElement.style.colorScheme = colorScheme
    // 握手和换主题都会到这里，那时语言已经是准的。没动过的预填提示词也换成新的语言。
    if (!followLang()) return
    if (mode && current.at === undefined) current = drafts[mode] ?? initial(mode)
    draw()
  })
  // 面板被 Orca 关掉重开时，回到原来的页签，先显示上次的内容。
  void orca.storage.get(LAST_TAB).then(saved => {
    if (!moved && typeof saved === 'string' && Object.hasOwn(tabs, saved) && saved !== tab) go(saved as TabId)
  }, () => {})
  void orca.plugin.request('team.last').then(({ snapshot, view }) => {
    data ??= snapshot
    if (view && !shown) {
      views.set(view.scene.id, view)
      shown = view.scene.id
    }
    paint()
  }, () => {})
  void refresh()
  void loadStored().then(() => {
    if (daily?.enabled && !(daily.last && isToday(daily.last.at))) return check()
  })
}
