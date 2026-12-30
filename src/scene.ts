import { askBots, fail, flag, isSnoozed, itemChat, localBots, type Item, type Run } from './orca-cli'
import { HOME_CHAT, isBot, isGroupChat, type Rest, type Scene, type Talk, type Task } from './protocol'
import { say } from './text'

/** --full 的翻页位置放在 page 里。 */
type Page = { nextCursor?: string; page?: { nextCursor?: string } }
type BotChat = {
  id: string; title: string | null; closed?: boolean; home?: boolean
  lastActivityAt: number; lastSaid?: string | null; lastTurn?: { state: string; at: number; outcome?: string } | null
}
type Worker = {
  dispatchId: string; taskId: string; runId: string; workerState: string
  resource: { priorOwnerDispatchIds?: string[] } | null
  projection: { workspace?: { id: string } | null; liveness?: { verdict: string } }
}

const MAX_DONE = 50
const dead = new Set(['failed', 'stopped', 'abandoned'])

async function pages<T extends Page>(run: Run, args: string[]) {
  const all: T[] = []
  let cursor: string | undefined
  do {
    const page = await run([...args, flag('limit', '100'), ...(cursor ? [flag('cursor', cursor)] : [])], 15_000) as T
    all.push(page)
    cursor = page.nextCursor ?? page.page?.nextCursor
  } while (cursor)
  return all
}

const items = async (run: Run, bot: string, ...filter: string[]) =>
  (await pages<Page & { items: Item[] }>(run, ['bot', 'item', 'list', flag('bot', bot), ...filter])).flatMap(page => page.items)

function toTalk(bot: string, { id, title, home, lastActivityAt, lastSaid, lastTurn }: BotChat): Talk {
  const name = home ? HOME_CHAT : title
  // 去掉加粗和代码的标记，只留一行。
  const said = lastSaid?.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim().slice(0, 120)
  return {
    chat: { bot, id, ...(name ? { title: name } : {}) }, at: lastTurn?.at ?? lastActivityAt, ...(said ? { said } : {}),
    state: !lastTurn ? 'idle' : lastTurn.state === 'open' ? 'working' : lastTurn.outcome === 'success' ? 'done' : lastTurn.outcome === 'failure' ? 'failed' : 'stopped'
  }
}

export function toTask(item: Item): Task {
  const startOf = (link: Item['links'][number]) => link.startedAt ?? link.settledAt ?? 0
  // 一件事可以先后派给几个执行者，只看最新的。missing 是记录已经清掉的。
  const runs = item.links.filter(link => link.kind === 'dispatch' && link.state !== 'missing').sort((a, b) => startOf(b) - startOf(a))
  // 同时派了几个时，只要还有一个在跑就不算停。
  const running = runs.find(link => link.state === 'working')
  const state = item.status === 'done' ? 'done' : item.status === 'planned' ? 'planned'
    : item.status === 'needs_you' ? isSnoozed(item) ? 'waiting' : 'needs'
      : item.status !== 'in_progress' ? 'waiting' : !running && dead.has(runs[0]?.state ?? '') ? 'halted' : 'working'
  return {
    id: item.uid, title: item.title, state, at: item.updatedAt, chat: itemChat(item),
    ...(state !== 'done' && running?.startedAt ? { since: running.startedAt } : {})
  }
}

// 会话编号会换，群聊的事项只能按群名认。
const tasksIn = (found: Item[], { kind, name }: Pick<Scene, 'kind' | 'name'>) =>
  [...new Map(found.map(item => [item.uid, item])).values()]
    .filter(({ status, chat }) => status !== 'canceled' && (kind === 'bot' || (chat?.kind !== 'home' && chat?.title === name))).map(toTask)

/** 主窗口是什么，以及马上能读到的部分：各个对话的状态和没做完的任务。 */
export async function readScene(run: Run, { id, name, path }: { id: string; name: string; path?: string }): Promise<Scene> {
  const { worktrees } = await run(['worktree', 'ps', flag('limit', '1000')], 10_000) as {
    worktrees: { worktreeId: string; path: string; displayName: string; workspaceKind: string; bot?: string; botHome?: boolean }[]
  }
  const row = worktrees.find(w => path ? w.path === path : w.worktreeId === id)
  const place = { id, name, tree: row?.worktreeId ?? null }
  const bot = row?.botHome && row.bot
  const group = !bot && row?.workspaceKind === 'folder-workspace' && isBot(row)
  if (!bot && !group) return { ...place, kind: 'workspace', talks: [], tasks: [], failed: [] }
  const scene = bot ? { ...place, kind: 'bot' as const, name: bot } : { ...place, kind: 'group' as const }
  const { answers, failed } = await askBots(bot ? [bot] : await localBots(run), async name => {
    const [{ chats }, open] = await Promise.all([run(['bot', 'chats', flag('bot', name)], 10_000) as Promise<{ chats: BotChat[] }>, items(run, name)])
    const talks = chats.filter(chat => !chat.closed && (bot || (isGroupChat(chat.id) && chat.title === scene.name))).map(chat => toTalk(name, chat))
    // 换过会话的 Bot 在同一个群里只算一个成员，看最近的那个。
    return { talks: bot ? talks : talks.sort((a, b) => b.at - a.at).slice(0, 1), open }
  })
  const tasks = tasksIn(answers.flatMap(a => a.open), scene)
  // 会话编号会换，用 Bot 名和对话名认。
  const isRunning = ({ chat, state }: Talk) => state !== 'working' && tasks.some(task => task.since && task.chat?.bot === chat.bot && task.chat.title === chat.title)
  return { ...scene, failed, tasks, talks: answers.flatMap(a => a.talks).map(talk => isRunning(talk) ? { ...talk, state: 'running' } : talk) }
}

function summary(tasks: Task[], failed: string[]): Rest {
  const done = tasks.filter(task => task.state === 'done').sort((a, b) => b.at - a.at)
  return { done: done.length, failed, tasks: [...tasks.filter(task => task.state !== 'done'), ...done.slice(0, MAX_DONE)] }
}

export async function readRest(run: Run, place: Pick<Scene, 'kind' | 'name' | 'tree'>): Promise<Rest> {
  if (place.kind === 'workspace') return workspaceTasks(run, place.tree)
  const { answers, failed } = await askBots(place.kind === 'bot' ? [place.name] : await localBots(run), name => items(run, name, flag('status', 'done')))
  return summary(tasksIn(answers.flat(), place), failed)
}

const isAlive = ({ workerState, projection }: Worker) => workerState !== 'succeeded' && !dead.has(workerState) && projection.liveness?.verdict !== 'exited'

async function workspaceTasks(run: Run, tree: string | null): Promise<Rest> {
  if (!tree) throw fail('not_found', say('认不出这个工作区，读不到派给它的任务。'))
  // 从新到旧。
  const workers = (await pages<Page & { workers: Worker[] }>(run, ['orchestration', 'worker-list', '--full'])).flatMap(page => page.workers)
    .filter(worker => worker.projection.workspace?.id === tree)
  if (!workers.length) return { tasks: [], done: 0, failed: [] }
  const titles = new Map<string, string>()
  const [{ answers, failed }] = await Promise.all([
    localBots(run).then(names => askBots(names, name => items(run, name, '--all'))),
    // 标题读不到时用事项里记的，再没有就只计数。
    askBots([...new Set(workers.map(worker => worker.runId))], async id => {
      const { tasks } = await run(['orchestration', 'task-list', flag('run', id)], 15_000) as { tasks: { id: string; title?: string }[] }
      for (const task of tasks) if (task.title) titles.set(task.id, task.title)
    }).catch(() => {})
  ])
  // latest 是这个执行者最近接的派单。好几件事都指着它时，它只是同一个 Agent 接的别的活，不算续派。
  const claims = new Map<string, Set<string>>()
  for (const { ref, latest } of answers.flat().flatMap(item => item.links)) if (latest) claims.set(latest, (claims.get(latest) ?? new Set()).add(ref))
  // 结束了的事项，latest 却还在跑：执行者接了新活，也不算续派。
  const alive = new Set(workers.filter(isAlive).map(worker => worker.dispatchId))
  const moved = ({ status }: Item, latest: string) => (status === 'done' || status === 'canceled') && alive.has(latest)
  const links = answers.flat().sort((a, b) => b.updatedAt - a.updatedAt).flatMap(item => item.links.filter(link => link.kind === 'dispatch')
    .map(link => ({ item, link, ids: link.latest && claims.get(link.latest)?.size === 1 && !moved(item, link.latest) ? [link.ref, link.latest] : [link.ref] })))
  // 续派、重试算同一件事：同一个任务、Orca 记着是接手前一次的，或者事项把它们连在一起。
  // 只是同一个 Agent 先后接的不同任务，不合并。
  let jobs: { ids: Set<string>; latest: Worker }[] = []
  for (const worker of workers) {
    const own = [worker.dispatchId, worker.taskId, ...worker.resource?.priorOwnerDispatchIds ?? []]
    const ids = new Set([...own, ...links.filter(link => link.ids.some(id => own.includes(id))).flatMap(link => link.ids)])
    const same = jobs.filter(job => [...ids].some(id => job.ids.has(id)))
    const merged = { ids: new Set([...same.flatMap(job => [...job.ids]), ...ids]), latest: same[0]?.latest ?? worker }
    jobs = same.length ? jobs.filter(job => job === same[0] || !same.includes(job)).map(job => job === same[0] ? merged : job) : [...jobs, merged]
  }
  // 一条事项可能派过好几次活，等主人的只有一件，算在最近那次头上。
  const asked = new Set<string>()
  return summary(jobs.flatMap(({ ids, latest }, i): Task[] => {
    const { workerState } = latest
    const own = isAlive(latest) ? 'working' : workerState === 'succeeded' ? 'done' : workerState === 'failed' ? 'failed' : dead.has(workerState) ? 'stopped' : 'halted'
    const linked = links.filter(({ link }) => ids.has(link.ref) || (link.latest && ids.has(link.latest)))
    // 对到事项的以事项的结局为准。对到好几条时，只要有一条没结束就不算结束。
    // 还在跑的除外：执行者可能已经接了新活，latest 却还挂在做完的事项上。
    const unfinished = linked.filter(({ item }) => item.status !== 'done' && item.status !== 'canceled')
    if (own !== 'working' && linked.length && linked.every(({ item }) => item.status === 'canceled')) return []
    const matches = unfinished.length ? unfinished : linked.filter(({ item }) => item.status === 'done')
    const asking = own === 'working' ? undefined : unfinished.find(({ item }) => item.status === 'needs_you' && !isSnoozed(item) && !asked.has(item.uid))
    if (asking) asked.add(asking.item.uid)
    const { item, link } = asking ?? matches.find(({ link }) => link.ref === latest.dispatchId || link.latest === latest.dispatchId) ?? matches[0] ?? {}
    // 事项在等主人拍板的，和群聊、单个 Bot 里一样是「等你」。
    const state = asking ? 'needs' : own !== 'working' && item?.status === 'done' ? 'done' : own
    return [{
      // 派单没有时间，用先后顺序代替。
      id: latest.dispatchId, title: titles.get(latest.taskId) ?? link?.title ?? null, state, at: jobs.length - i,
      ...(state === 'working' && link?.startedAt ? { since: link.startedAt } : {}), ...(item ? { chat: itemChat(item) } : {})
    }]
  }), failed)
}
