import type { HostParams, HostResult } from 'orca/host'

export type Workspace = HostResult<'workspace.list'>['workspaces'][number]
/** stopped：没有正常做完就停下，接口本身只报 done。orcaId：`orca agent read` 用的会话编号。bot：它是哪个 Bot 的对话。 */
export type Agent = HostResult<'agents.list'>['agents'][number] & { stopped?: 'failed' | 'interrupted' | 'unconfirmed'; orcaId?: string; bot?: string }
export type Snapshot = HostResult<'workspace.list'> & {
  currentId: string | null
  details: { id: string; agents: Agent[] | null }[]
  /** 会话标题和出错信息有没有读到。 */
  described: boolean
}
// shortcut: 接口不区分 Bot、群聊和普通文件夹，按 Orca 存放它们的目录识别；目录改了要同步。
export const isBot = (w: Pick<Workspace, 'path'>) => /[\\/]\.orca[\\/]bots[\\/]/.test(w.path)
export const isGroup = (w: Workspace) => /[\\/]\.orca[\\/]bots[\\/]group-/.test(w.path)
/** Bot 的一个对话。事项没有关联对话时没有 id。 */
export type Chat = { bot: string; id?: string; title?: string }
/** 主聊天的名字。只用来认，显示时再翻译。 */
export const HOME_CHAT = '主聊天'
export const isGroupChat = (id?: string) => !!id?.startsWith('bot-group-member-')
/** 任务的状态，按显示的先后排。halted：事项还写着「进行中」，最新的执行者却已失败或停止。 */
export const taskOrder = ['needs', 'failed', 'halted', 'stopped', 'working', 'waiting', 'planned', 'done'] as const
/** since：执行者从什么时候开始跑。title 是空的说明 Orca 没给标题。 */
export type Task = { id: string; title: string | null; state: typeof taskOrder[number]; at: number; since?: number; chat?: Chat }
/** 一个 Bot 对话的状态。running：Bot 这一轮说完了，它派出去的执行者还在跑。 */
export type Talk = { chat: Chat; state: 'working' | 'running' | 'failed' | 'stopped' | 'done' | 'idle'; at: number; said?: string }
/** 主窗口现在是什么。tree 是 Orca 编排记录里用的工作区编号，和插件接口的编号写法不同。failed 是没读到的 Bot。 */
export type Scene = { id: string; kind: 'group' | 'bot' | 'workspace'; name: string; tree: string | null; talks: Talk[]; tasks: Task[]; failed: string[] }
/** 比较慢、随后补上的部分：群和 Bot 是已完成的任务，工作区是全部任务。tasks 里已完成的只带最近一些，done 是总数。 */
export type Rest = { tasks: Task[]; done: number; failed: string[] }
/** Bot 的头像。没有 src 就显示 text：emoji 或名字的第一个字。 */
export type Face = { text: string; src?: string; color?: string }
export type View = { scene: Scene; rest?: Rest }
/** 点击后去哪里。终端定位不到就打开对话或工作区。home：这个对话的事项在等主人，去 Orca 右栏的「主页」。 */
export type Jump = { terminalId?: string | null; /** 聊天的标签名，切不过去时告诉主人去哪里找。 */ tab?: string } & ({ chat: Chat } | { home: Chat } | { workspaceId: string })
export type InstalledAgent = { id: string; name: string; default: boolean }
export type ModelList = {
  /** false：Orca 不能给这个 Agent 列出或指定模型。 */
  supported: boolean
  /** 定时任务能给这个 Agent 指定什么。 */
  schedule: 'none' | 'model' | 'effort'
  models: { id: string; label: string; efforts: { value: string; label: string }[] }[]
}
/** 没有 model 就是跟随 Orca 默认。 */
export type AgentChoice = { agent: string; model?: string; effort?: string }
type Choice = Omit<AgentChoice, 'agent'>
export type LaunchResult = { surface: 'chat' | 'terminal'; confirmed: boolean }
export type Cleanup = {
  /** Orca 清理规则对每个工作区的结论。有 reason 表示符合某条规则，cause 是它仍被保留的原因。 */
  rows: { name: string; project: string; path: string; action: 'keep' | 'delete' | 'archive'; cause?: string; reason?: string }[]
  /** 没有开启的规则，用 reason 的写法。这些情况 Orca 不会检查。 */
  off: string[]
}
/** 随提示词一起给 Agent 的东西。附件的 value 是本机路径，会话的 value 是会话编号。 */
export type Ref = {
  kind: 'image' | 'file' | 'path' | 'workspace' | 'session' | 'notes'
  label: string
  value: string
  id?: string
  thumb?: string
}
export type Draft = { text: string; refs: Ref[]; at?: number }
/** 送达后由 worker 清掉这份草稿，面板中途关掉也不会留下。at 对不上说明之后又改过，就不清。 */
type Sent = { draft: { key: string; at: number } }

declare module 'orca' {
  interface PluginRequests {
    'team.snapshot': { output: Snapshot }
    /** 主窗口没有工作区时是 null。 */
    'team.scene': { output: Scene | null }
    'team.rest': { input: Pick<Scene, 'id' | 'kind' | 'name' | 'tree'>; output: Rest }
    'bot.face': { input: { bot: string }; output: Face }
    /** 上次读到的。面板被 Orca 关掉重开时先用它，不闪空。 */
    'team.last': { output: { snapshot: Snapshot | null; view: View | null } }
    /** 返回要告诉主人的话，顺利打开就是空的。 */
    'jump': { input: Jump; output: string }
    'agents.installed': { input: { workspaceId: string }; output: InstalledAgent[] }
    'agents.models': { input: { workspaceId: string; agent: string }; output: ModelList }
    'cleanup.preview': { output: Cleanup }
    'files.search': { input: { workspaceId: string; query: string }; output: { root: string; paths: string[] } }
    'attachment.put': { input: { id?: string; name: string; data: string }; output: { id: string; path: string } }
    'attachment.remove': { input: { id: string }; output: null }
    'workflow.launch': { input: { workspaceId: string; prompt: string } & AgentChoice & Sent; output: LaunchResult }
    'schedule.list': { output: HostResult<'automation.list'> }
    'schedule.create': {
      input: Required<Pick<HostParams<'automation.create'>, 'workspaceId' | 'agent' | 'prompt' | 'name' | 'schedule'>> & Choice & Sent
      output: { existed: boolean }
    }
  }
}
