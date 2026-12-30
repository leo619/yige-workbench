import type { HostResult } from 'orca/host'
import type { Cleanup, InstalledAgent, ModelList, Snapshot, Task, View } from './protocol'

export const capabilities = ['workspace:read', 'agent:read', 'storage:own', 'agent:launch', 'automation:read', 'automation:write', 'workspace:write']
export const listing: HostResult<'workspace.list'> = {
  truncated: false,
  workspaces: [
    { id: 'workspace:one', name: '示例开发', kind: 'folder', path: '/fixture/one', branch: null, hostId: 'local', project: '示例项目', projectId: 'project:one',
      status: { state: 'permission', unread: true, terminalCount: 2, lastActivityAt: 120 } },
    { id: 'workspace:idle', name: '闲置夹具', kind: 'worktree', path: '/fixture/idle', branch: 'idle', hostId: 'local',
      status: { state: 'inactive', unread: false, terminalCount: 0, lastActivityAt: null } }
  ]
}
export const context = { workspaceId: 'workspace:one', displayName: '示例开发', branch: '', terminals: [{ id: 'term:1' }, { id: 'term:2' }] }
export const agents: HostResult<'agents.list'> = { agents: [
  { terminalId: 'term:1', title: '需要同意', agent: 'codex', state: 'blocked', stateStartedAt: 120 },
  { terminalId: 'term:2', title: '需要反馈', agent: 'codex', state: 'waiting', stateStartedAt: 121 }
] }
export const populated: Snapshot = { ...listing, currentId: context.workspaceId, described: true, details: [
  { id: context.workspaceId, agents: agents.agents }, { id: 'workspace:idle', agents: [] }
] }
export const empty: Snapshot = { workspaces: [], truncated: false, currentId: null, details: [], described: true }
export const tasks: HostResult<'automation.list'> = { truncated: false, automations: [{
  id: 'fixture:task', name: '夹具巡检', agent: 'codex', prompt: '使用夹具', promptTruncated: false,
  projectId: 'project:one', hostId: 'local', workspaceId: context.workspaceId, workspaceMode: 'existing',
  schedule: '0 9 * * *', timezone: 'Asia/Shanghai', enabled: true, nextRunAt: null, lastRunAt: null, createdByThisPlugin: false
}] }
export const installed: InstalledAgent[] = [
  { id: 'codex', name: 'Codex', default: false }, { id: 'claude', name: 'Claude', default: true },
  { id: 'cursor', name: 'Cursor', default: false }, { id: 'zcode', name: 'ZCode', default: false }
]
const efforts = [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }]
export const modelLists: Record<string, ModelList> = {
  claude: { supported: true, schedule: 'effort', models: [{ id: 'opus', label: 'Opus', efforts }, { id: 'plain', label: 'Plain', efforts: [] }] },
  codex: { supported: true, schedule: 'effort', models: [{ id: 'gpt', label: 'GPT', efforts }] },
  cursor: { supported: true, schedule: 'model', models: [{ id: 'grok', label: 'Grok', efforts }] },
  zcode: { supported: false, schedule: 'none', models: [] }
}
export const bot: HostResult<'workspace.list'>['workspaces'][number] = {
  id: 'folder:bot', name: '夹具 Bot', kind: 'folder', path: '/fixture/.orca/bots/bot-1', branch: null, hostId: null, project: null,
  status: { state: 'inactive', unread: false, terminalCount: 0, lastActivityAt: null }
}
export const cleanup: Cleanup = {
  rows: [
    { name: 'master', project: '示例项目', path: '/fixture/main', action: 'keep', cause: 'not-removable' },
    { name: '已合并的', project: '示例项目', path: '/fixture/a', action: 'delete', reason: 'merged' },
    { name: '没提交的', project: '示例项目', path: '/fixture/b', action: 'keep', cause: 'uncommitted-changes', reason: 'unchanged' }
  ],
  off: ['inactive']
}
export const group = { ...bot, id: 'folder:group', name: '夹具群', path: '/fixture/.orca/bots/group-1' }

const chatOf = (name: string, n: number) => ({ bot: name, id: `bot-group-member-${n}`, title: group.name })
const task = (id: string, title: string, state: Task['state'], at: number, chat?: Task['chat'], since?: number): Task => ({ id, title, state, at, ...(chat ? { chat } : {}), ...(since ? { since } : {}) })
export const groupView: View = {
  scene: { id: group.id, kind: 'group', name: group.name, tree: group.id, failed: ['丙'], talks: [
    { chat: chatOf('闲着的', 3), state: 'idle', at: 1 }, { chat: chatOf('乙', 2), state: 'done', at: 50, said: '改好了' }, { chat: chatOf('甲', 1), state: 'working', at: 60 }
  ], tasks: [
    task('t-planned', '以后做', 'planned', 9, chatOf('乙', 2)), task('t-wait', '等别人', 'waiting', 8, chatOf('甲', 1)), task('t-work', '正在做', 'working', 7, chatOf('甲', 1), 100),
    task('t-nobody', '没人接着做', 'working', 6, chatOf('乙', 2)), task('t-halted', '执行者没了', 'halted', 6, chatOf('乙', 2)), task('t-needs', '要拍板', 'needs', 5, chatOf('甲', 1))
  ] },
  rest: { done: 2, failed: ['丙'], tasks: [task('t-old', '旧任务', 'done', 1, chatOf('甲', 1)), task('t-new', '新做完的', 'done', 2, chatOf('甲', 1))] }
}
export const botView: View = {
  scene: { id: bot.id, kind: 'bot', name: bot.name, tree: bot.id, failed: [], talks: [
    { chat: { bot: bot.name, id: 'home', title: '主聊天' }, state: 'done', at: 70, said: '好了' }, { chat: chatOf(bot.name, 9), state: 'working', at: 60 }
  ], tasks: [task('b-1', '修并发', 'working', 9, chatOf(bot.name, 9)), task('b-2', '补日志', 'working', 8, { bot: bot.name, id: 'home', title: '主聊天' }), task('b-4', '跑到一半', 'halted', 7, chatOf(bot.name, 9))] },
  rest: { done: 1, failed: [], tasks: [task('b-3', '早先的', 'done', 1, chatOf(bot.name, 9))] }
}
export const projectView: View = {
  scene: { id: context.workspaceId, kind: 'workspace', name: '示例开发', tree: 'repo::/fixture/one', talks: [], tasks: [], failed: [] },
  rest: { done: 1, failed: [], tasks: [task('w-1', '同步', 'working', 0, chatOf('甲', 1), 100), task('w-2', '回归', 'failed', -1), task('w-3', '做完的', 'done', -2, chatOf('甲', 1))] }
}
