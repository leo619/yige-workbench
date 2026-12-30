import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { join } from 'node:path'
import { HOME_CHAT, type AgentChoice, type Chat, type Cleanup, type InstalledAgent, type LaunchResult, type ModelList, type Snapshot } from './protocol'
import { say } from './text'

export type Run = (args: string[], timeoutMs: number) => Promise<unknown>
export type Target = { id: string; hostId: string | null }

export function findCli(env: Record<string, string | undefined>, usable: (path: string) => boolean): string {
  const paths = [env.ORCA_CLI_COMMAND, env.ORCA_APP_RESOURCES_PATH && join(env.ORCA_APP_RESOURCES_PATH, 'bin', 'orca')]
  // 都没有时交给 PATH，仍找不到会得到 ENOENT。
  return paths.find(path => path && usable(path)) ?? 'orca'
}

const usable = (path: string) => {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function fail(code: string, message: string) {
  return Object.assign(new Error(message), { code })
}

/** 没指明主机的都在本机执行，不受继承来的 ORCA_ENVIRONMENT 影响。 */
export const pinned = (args: string[]) => args.some(arg => arg.startsWith('--environment=')) ? args : [...args, '--environment=local']

export const runOrca: Run = (args, timeoutMs) => new Promise((resolve, reject) => {
  execFile(findCli(process.env, usable), [...pinned(args), '--json'], { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
    if (error?.code === 'ENOENT') return reject(fail('unavailable', say('找不到 orca 命令行，读不到 Agent 和模型。')))
    if (error?.killed) return reject(fail('timeout', say('Orca 命令行 {0} 秒没有返回。', Math.round(timeoutMs / 1000))))
    try {
      // 失败时退出码非 0，但标准输出仍是带错误码的 JSON。
      const answer = JSON.parse(stdout) as { ok: boolean; result?: unknown; error?: { code: string; message: string } }
      if (answer.ok) return resolve(answer.result)
      reject(fail(answer.error?.code ?? 'action_failed', answer.error?.message ?? say('Orca 命令行失败。')))
    } catch {
      reject(fail('action_failed', error?.message ?? say('Orca 命令行返回了看不懂的内容。')))
    }
  })
})

// 用 --name=value，值以 -- 开头也不会被当成选项。
export const flag = (name: string, value: string) => `--${name}=${value}`

const selector = (id: string) => /^(identity|folder):/.test(id) ? id : `id:${id}`
const environment = (hostId: string | null) => hostId?.startsWith('runtime:') ? [flag('environment', hostId.slice('runtime:'.length))] : []

export function targetArgs({ id, hostId }: Target): string[] {
  return [flag('worktree', selector(id)), ...environment(hostId)]
}

// 定时任务的额外参数由 Orca 按 Agent 校验，强度的写法各不相同；cursor 和 omp 只收模型。
const scheduleEffort: Record<string, ((effort: string) => string) | null> = {
  antigravity: effort => `--effort '${effort}'`,
  claude: effort => `--effort '${effort}'`,
  codebuddy: effort => `--effort '${effort}'`,
  codex: effort => `-c 'model_reasoning_effort=${effort}'`,
  copilot: effort => `--reasoning-effort '${effort}'`,
  cursor: null,
  grok: effort => `--effort '${effort}'`,
  omp: null,
  pi: effort => `--thinking '${effort}'`
}

export function scheduleArgs({ agent, model, effort }: AgentChoice): string {
  if (!Object.hasOwn(scheduleEffort, agent)) throw fail('invalid_params', say('这个 Agent 的定时任务不能指定模型。'))
  const effortArgs = scheduleEffort[agent]
  if (effort && !effortArgs) throw fail('invalid_params', say('这个 Agent 的定时任务不能指定推理强度。'))
  if (/['\p{Cc}]/u.test(`${model}${effort ?? ''}`)) throw fail('invalid_params', say('模型名含有不能用于定时任务的字符。'))
  return [`--model '${model}'`, effort && effortArgs?.(effort)].filter(Boolean).join(' ')
}

export async function installedAgents(run: Run, target: Target, timeoutMs = 25_000): Promise<InstalledAgent[]> {
  const { agents } = await run(['agent', 'installed', ...targetArgs(target)], timeoutMs) as { agents: InstalledAgent[] }
  return agents.map(({ id, name, default: isDefault }) => ({ id, name, default: isDefault }))
}

export async function agentModels(run: Run, target: Target, agent: string, timeoutMs = 90_000): Promise<ModelList> {
  const schedule = !Object.hasOwn(scheduleEffort, agent) ? 'none' : scheduleEffort[agent] ? 'effort' : 'model'
  try {
    const { models } = await run(['agent', 'models', flag('agent', agent), ...targetArgs(target)], timeoutMs) as {
      models: { id: string; label?: string; efforts?: { value: string; label?: string }[] }[]
    }
    return { supported: true, schedule, models: models.map(({ id, label, efforts }) => ({
      id, label: label ?? id, efforts: (efforts ?? []).map(e => ({ value: e.value, label: e.label ?? e.value }))
    })) }
  } catch (error) {
    if ((error as { code?: string }).code === 'capability_unsupported') return { supported: false, schedule, models: [] }
    throw error
  }
}

// 面板等 120 秒就放弃，两次校验加上启动（60 秒）必须在那之前结束，否则会报了超时又照样启动。
export async function checkChoice(run: Run, target: Target, { agent, model, effort }: AgentChoice) {
  if (!(await installedAgents(run, target, 10_000)).some(a => a.id === agent)) throw fail('invalid_params', say('所选 Agent 没有安装在这个工作区的主机上。'))
  if (!model) {
    if (effort) throw fail('invalid_params', say('指定推理强度前要先选模型。'))
    return
  }
  const found = (await agentModels(run, target, agent, 40_000)).models.find(m => m.id === model)
  if (!found) throw fail('invalid_params', say('所选模型不在这个 Agent 的模型列表里。'))
  if (effort && !found.efforts.some(e => e.value === effort)) throw fail('invalid_params', say('所选模型不支持这个推理强度。'))
}

// 不带 --surface：和 Orca 的新标签一样，按用户的「聊天界面」设置决定开聊天还是终端。
export async function launch(run: Run, target: Target, prompt: string, { agent, model, effort }: AgentChoice): Promise<LaunchResult> {
  const { outcome, prompt: sent } = await run([
    'agent', 'launch', flag('agent', agent), ...targetArgs(target), flag('prompt', prompt),
    ...(model ? [flag('model', model)] : []), ...(effort ? [flag('effort', effort)] : [])
  ], 60_000).catch((error: Error & { code?: string }) => {
    if (error.code !== 'timeout') throw error
    throw fail('timeout', say('启动请求没有及时返回，Agent 可能已经启动。请先在 Orca 里看一眼，再决定要不要重试。'))
  }) as { outcome: { kind: string }; prompt?: { outcome?: string } }
  if (sent?.outcome === 'not-delivered') throw fail('action_failed', say('Agent 启动了，但提示词没有送到。草稿还在，请到 Orca 里看一眼再决定要不要重发。'))
  return { surface: outcome.kind === 'structured' ? 'chat' : 'terminal', confirmed: sent?.outcome !== 'unconfirmed' }
}

// 额外参数必须在创建时带上：之后再补，聊天方式的任务会存下参数却不生效。带了参数的任务由 Orca 在终端里运行。
export async function createWithModel(
  run: Run, target: Target, task: { name: string; schedule: string; prompt: string }, choice: AgentChoice
) {
  const args = scheduleArgs(choice)
  const { automation } = await run([
    'automations', 'create', flag('name', task.name), flag('trigger', task.schedule), flag('prompt', task.prompt),
    flag('provider', choice.agent), flag('workspace', selector(target.id)), ...environment(target.hostId), flag('extra-agent-args', args)
  ], 30_000) as { automation: { id: string; extraAgentArgs?: string; launchSetup?: { surface?: string } } }
  if (automation.extraAgentArgs !== args || automation.launchSetup?.surface === 'chat') {
    const removed = await run(['automations', 'remove', flag('id', automation.id), ...environment(target.hostId)], 30_000).then(() => true, () => false)
    throw fail('action_failed', removed ? say('Orca 没有采用所选的模型，任务已撤销。')
      : say('Orca 没有采用所选的模型，请马上到 Orca 的自动化页删掉「{0}」（{1}），它可能会按默认模型运行。', task.name, automation.id))
  }
  return automation.id
}

const rules: Record<string, string> = {
  merged: 'merged', unchanged: 'unchanged', inactive: 'inactive', botWorkspaces: 'bot-workspace',
  automationRuns: 'automation-run', orchestrationWorkers: 'orchestration-worker'
}

export async function cleanupPreview(run: Run): Promise<Cleanup> {
  const [{ rows }, settings] = await Promise.all([run(['workspace', 'cleanup', 'preview'], 60_000), run(['workspace', 'cleanup', 'rules'], 20_000)]) as [
    { rows: { displayName: string; repoName: string; path: string; evaluation: Pick<Cleanup['rows'][number], 'action' | 'cause' | 'reason'> }[] },
    Record<string, { enabled?: boolean } | undefined>
  ]
  return {
    // 原样展开：Orca 不收值为 undefined 的字段。
    rows: rows.map(({ displayName, repoName, path, evaluation }) => ({ name: displayName, project: repoName, path, ...evaluation })),
    off: Object.keys(rules).filter(rule => !settings[rule]?.enabled).map(rule => rules[rule])
  }
}

export type Item = {
  uid: string
  title: string
  status: string
  owner: { name: string }
  chat: { id: string; kind: string; title: string | null } | null
  updatedAt: number
  snoozedUntil: number | null
  /** 只有 kind 是 dispatch 的才有后面几项。ref 是最初那次派单，latest 是同一个执行者最近接的那次。 */
  links: { kind: string; ref: string; latest?: string | null; title?: string | null; state?: string; startedAt?: number | null; settledAt?: number | null }[]
}

export const isSnoozed = ({ snoozedUntil }: Item) => !!snoozedUntil && snoozedUntil > Date.now()

export const itemChat = ({ owner, chat }: Item): Chat =>
  ({ bot: owner.name, ...(chat ? { id: chat.id } : {}), ...(chat?.kind === 'home' ? { title: HOME_CHAT } : chat?.title ? { title: chat.title } : {}) })

/** 本机的 Bot。配对服务器连上时，它的 Bot 也会列出来，但在这里查不到它们的事项。 */
export async function localBots(run: Run) {
  const { bots } = await run(['bot', 'list'], 8_000) as { bots: { name: string; server?: unknown }[] }
  return bots.filter(bot => !bot.server).map(bot => bot.name)
}

/** 逐个问 Bot，同时最多 4 个。有的读不到就记下名字，全都读不到才报错。 */
export async function askBots<T>(names: string[], ask: (name: string) => Promise<T>) {
  const replies: ({ answer: T } | null)[] = []
  let reason: unknown
  for (let start = 0; start < names.length; start += 4) {
    replies.push(...await Promise.all(names.slice(start, start + 4).map(name => ask(name).then(answer => ({ answer }), error => {
      reason = error
      return null
    }))))
  }
  const answers = replies.flatMap(reply => reply ? [reply.answer] : [])
  if (names.length && !answers.length) throw reason
  return { answers, failed: names.filter((_, i) => !replies[i]) }
}

export async function chatTitle(run: Run, bot: string, id?: string) {
  const { chats } = await run(['bot', 'chats', flag('bot', bot)], 10_000) as { chats: { id: string; title: string | null }[] }
  return chats.find(chat => chat.id === id)?.title
}

export const showChat = (run: Run, bot: string, id: string) => run(['bot', 'chats', 'open', flag('chat', id), flag('bot', bot), '--focus'], 20_000)

// 插件接口不给聊天会话的标题，出错停下的也只报 done。用命令行的工作区汇总补上。
export async function describeAgents(run: Run, { workspaces, details }: Pick<Snapshot, 'workspaces' | 'details'>) {
  const { worktrees } = await run(['worktree', 'ps', flag('limit', '1000')], 10_000) as { worktrees: { path: string; bot?: string; botHome?: boolean; agents?: {
    agentType: string; stateStartedAt: number; orcaSessionId?: string; taskTitle: string | null; conversationName: string | null; activity?: { status?: string }
  }[] }[] }
  for (const { id, agents } of details) {
    const path = workspaces.find(w => w.id === id)?.path
    // Bot 建的普通工作区也标着 bot，里面跑的却不是 Bot。只有 botHome 才是 Bot 自己的对话。
    const rows = worktrees.filter(w => w.path === path).flatMap(({ agents, bot, botHome }) => (agents ?? []).map(row => ({ ...row, bot: botHome && bot })))
    for (const agent of agents ?? []) {
      const row = rows.find(r => r.agentType === agent.agent && r.stateStartedAt === agent.stateStartedAt)
      // 优先用标签页上的名字，方便对照着找。
      agent.title ??= row?.conversationName ?? row?.taskTitle ?? null
      if (row?.orcaSessionId) agent.orcaId = row.orcaSessionId
      if (row?.bot) agent.bot = row.bot
      const status = row?.activity?.status
      if (agent.state === 'done' && (status === 'failed' || status === 'interrupted' || status === 'unconfirmed')) agent.stopped = status
    }
  }
}
