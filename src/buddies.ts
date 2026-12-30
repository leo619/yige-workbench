import { h } from './dom'

// 名字取自 Orca。
const names: Record<string, string> = {
  claude: 'Claude', codex: 'Codex', opencode2: 'OpenCode 2', omp: 'OMP', antigravity: 'Antigravity', cursor: 'Cursor',
  grok: 'Grok', zcode: 'ZCode', aider: 'Aider', amp: 'Amp', ante: 'Ante', aug: 'Auggie', autohand: 'Autohand Code',
  'claude-agent-teams': 'Claude Agent Teams', cline: 'Cline', codebuddy: 'CodeBuddy', codebuff: 'Codebuff',
  'command-code': 'Command Code', continue: 'Continue', copilot: 'GitHub Copilot', crush: 'Charm', devin: 'Devin',
  droid: 'Droid', dsh: 'DeepSeek Harness', freebuff: 'Freebuff', gemini: 'Gemini', goose: 'Goose', hermes: 'Hermes',
  jcode: 'Jcode', kilo: 'Kilocode', kimi: 'Kimi', kiro: 'Kiro', 'mimo-code': 'MiMo Code', 'minimax-code': 'MiniMax Code',
  'mistral-vibe': 'Mistral Vibe', muse: 'Muse', openclaude: 'OpenClaude', openclaw: 'OpenClaw', opencode: 'OpenCode', pi: 'Pi',
  'prime-agent': 'Prime Agent', qoder: 'Qoder CLI', 'qoder-cn': 'Qoder CLI China', 'qwen-code': 'Qwen Code',
  reasonix: 'Reasonix', rovo: 'Rovo Dev', trae: 'Trae'
}
// 自己挑的一套颜色，和各家的品牌色无关。深浅主题下和卡片底色的对比都在 3:1 以上。
const tints = ['#c86486', '#469280', '#6a84ce', '#b17a34', '#9775c0', '#458ea3', '#ba7163', '#758d41']

export const agentName = (id: string | null) => id ? names[id] ?? id : 'Agent'
/** 同一个名字总是同一种颜色。 */
const tintOf = (name: string) => tints[Array.from(name).reduce((sum, c) => (sum * 31 + c.codePointAt(0)!) % 9973, 0) % tints.length]

/** working 在敲电脑，waiting 在排队，sleeping 在打盹，failed 晕倒。 */
export type Pose = 'working' | 'waiting' | 'sleeping' | 'failed'

/** 有手有脚的小人，胸前是 Agent 名字的首字母。只是装饰，状态文字由旁边的标签给出。 */
export function buddy(agent: string | null, pose: Pose) {
  const part = (name: string) => h('i', { class: name })
  const name = agentName(agent)
  return h('span', { class: `buddy ${pose}`, style: `--tint: ${tintOf(name)}`, 'aria-hidden': 'true' },
    part('ghost left'), part('ghost right'),
    h('span', { class: 'figure' },
      part('leg left'), part('leg right'), part('arm left'), part('arm right'),
      h('span', { class: 'torso' }, Array.from(name)[0].toUpperCase()),
      part('eye left'), part('eye right')),
    part('prop'), part('puff one'), part('puff two'), part('puff three'))
}
