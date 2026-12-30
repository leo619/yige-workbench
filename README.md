# 一哥的工作台

A right-sidebar panel for [Orca](https://github.com/stablyai/orca) that shows what your bots, agents
and tasks are doing in the current window, and starts common workflows.

**This is a community plugin. It is not made or endorsed by Orca.** The interface is in Chinese only.

[中文说明](#中文说明)

![Cover](images/cover.png)

## What it does

**队伍 (Team)** follows the main window:

- **Group chat:** finished tasks out of the total, unfinished tasks sorted by urgency, and what each bot is doing.
- **One bot:** its tasks by chat, and the state of its chats.
- **Project workspace:** its agents, the tasks sent to it, and other workspaces of the same project.
- **全部 (All):** every workspace, with filters.

Click a row to go to that terminal, chat or workspace. Tasks waiting for you are answered in Orca's own Home tab.

**能做什么 (Workflows)** prepares prompts for splitting requirements, reviewing work, building a plugin
and scheduled tasks. You check the prompt and choose the workspace, agent and model. Nothing starts until
you confirm. It also shows what Orca's cleanup rules would remove; it never deletes anything.

## Install

Requires Orca 1.4.326 or later. It has only been tested on macOS.

```sh
orca plugin install leo619/yige-workbench
```

Orca lists the access below and asks you to approve it first. Then open the panel from the right sidebar.

## Access

This plugin has **full access**: its worker is a normal program that runs with your user account.
Orca's permissions limit what it can ask Orca to do, not what the program could do. Read the code before you install.

Each permission allows more than the plugin uses:

| Permission | What Orca allows with it | What this plugin does with it |
| --- | --- | --- |
| `workspace:read` | Read projects, workspaces and their terminals, and hear about changes | Lists workspaces and agents, and notices when the main window changes |
| `agent:read` | Hear when an agent's status changes | Refreshes when an agent starts or stops |
| `storage:own` | Store data in the plugin's own folder | Keeps your notes, drafts and settings |
| `agent:launch` | Start and resume agents in any workspace, local or SSH | Starts one agent, after you confirm |
| `automation:read` | Read all automations, including their prompts | Lists your scheduled tasks |
| `automation:write` | Create, change and delete automations | Creates one after you confirm. Removes only one it has just created, if Orca did not accept the chosen model |
| `workspace:write` | Open and rename workspaces, hide projects, focus terminals, open files, run built-in commands | Opens the workspace or terminal you click, and nothing else |

### Commands it runs

It runs the `orca` command line directly, without a shell:

- **Reads:** `agent installed`, `agent models`, `bot list`, `bot chats`, `bot item list`, `worktree ps`, `orchestration worker-list`, `orchestration task-list`, `workspace cleanup preview`, `workspace cleanup rules`
- **After you click or confirm:** `bot chats open`, `agent launch`, `automations create`, `automations remove`

It also runs `git ls-files` in the workspace you choose, to suggest file names after `@`.

### Files it reads

- `bot.json` and `avatar.png` in each bot's folder. From `bot.json` it uses only the id, avatar and avatar color.
- The bot mascot images inside your copy of Orca.
- File and folder names in the workspace you choose, not their contents.
- Files you attach yourself.

### Data and privacy

- The panel shows bot chat titles, each bot's latest message and task titles. It gets them from the commands above and does not save them.
- Notes, drafts and settings are in Orca's storage for this plugin.
- Attachments are in `plugins-data/<publisher>.workspace-workbench/attachments/` in Orca's data folder. They are not cleaned up automatically, because a scheduled task may still need them.
- The plugin itself collects nothing and makes no network requests. 找插件 opens the plugin catalog on GitHub in your browser.
- What you ask Orca to do can leave this computer:
  - If the workspace you choose is on an SSH host or a paired machine, Orca lists agents and models there and starts the agent there.
  - The full prompt goes to the agent you choose, and so to its provider. That includes the names, paths and IDs of the files, workspaces and chats you reference, attachment paths, and the whole text of your notes if you reference them. 查看完整提示词 shows exactly what will be sent.
  - A scheduled task stores its full prompt in Orca, and sends it to the agent on every run, until you delete the task in Orca.

## Known limits

- Only bots and tasks on this computer are shown, not those on paired servers.
- A changed task appears after a chat starts or stops, or when you press 刷新 (Refresh).
- After a group is renamed, older tasks still carry the old name and are not matched.
- Orca has no public way to select its Home tab, so you may need to click it yourself.
- Bot outfits are not drawn. Uploaded avatars over 700 KB show the first letter of the name.
- The daily check runs only when you open the panel.
- A scheduled task is treated as a duplicate if its name, schedule, workspace, agent and the first 4,096 characters of its prompt match an existing one, even if the model differs or that task is turned off.
- If Orca does not accept the model for a new scheduled task, the plugin removes the task again. If the task is due at that very moment, it may already have run once.
- File suggestions after `@` can include symbolic links that lead outside the workspace.
- Symbolic links in the attachment and bot folders are refused, but another program on your computer that swaps one of those folders at the exact moment of a check could still redirect a read or write. Windows has no open mode that refuses links, so there the plugin relies on the check alone.
- On Windows, a prompt over about 30,000 characters may fail to start. Windows and Linux are untested.

---

## 中文说明

[Orca](https://github.com/stablyai/orca) 的右侧栏面板：跟着主窗口显示 Bot、Agent 和任务的状态，并启动常用工作流。

**这是社区插件，非 Orca 官方，也没有得到 Orca 认可。** 界面只有中文。

### 做什么

**队伍**跟着主窗口走：

- **群聊**：完成了几件、没做完的按轻重排好、每个 Bot 在做什么。
- **单个 Bot**：按对话分组的任务，和各个对话的状态。
- **项目工作区**：里面的 Agent、派到这里的任务、同项目的其他工作区。
- **全部**：所有工作区，可以按状态筛选。

点一行就去对应的终端、对话或工作区。等你处理的任务，到 Orca 自己的「主页」里回答。

**能做什么**帮你准备拆需求、审阅、做插件和定时任务的提示词。你看过提示词，选好工作区、Agent 和模型，确认后才会启动。它也会显示 Orca 清理规则的结论，只看不删。

### 安装

需要 Orca 1.4.326 或更新版本，只在 macOS 上测过。

```sh
orca plugin install leo619/yige-workbench
```

Orca 会先列出下面的权限，由你批准。装好后从右侧栏打开。

### 权限

这个插件有**完全访问权**：它的 worker 是一个普通程序，用你的账户运行。Orca 的权限只限制它能让 Orca 做什么，限制不了程序本身。安装前请先看代码。

每项权限允许的都比插件实际用的多：

| 权限 | Orca 因此允许什么 | 这个插件实际做什么 |
| --- | --- | --- |
| `workspace:read` | 读取项目、工作区和里面的终端，并得知变化 | 列出工作区和 Agent，知道主窗口换了 |
| `agent:read` | 得知 Agent 状态变化 | Agent 开工或停下时刷新 |
| `storage:own` | 在插件自己的目录里存数据 | 保存笔记、草稿和设置 |
| `agent:launch` | 在任何工作区启动和恢复 Agent，包括 SSH | 你确认后启动一个 Agent |
| `automation:read` | 读取所有定时任务，包括提示词 | 列出你的定时任务 |
| `automation:write` | 创建、修改和删除定时任务 | 你确认后创建一个。只有刚建好的任务没用上所选模型时，才会把它撤销 |
| `workspace:write` | 打开和重命名工作区、隐藏项目、定位终端、打开文件、运行内置命令 | 只打开你点的工作区或终端 |

**运行的命令**：直接运行 `orca` 命令行，不经过 shell。

- 读取：`agent installed`、`agent models`、`bot list`、`bot chats`、`bot item list`、`worktree ps`、`orchestration worker-list`、`orchestration task-list`、`workspace cleanup preview`、`workspace cleanup rules`
- 你点击或确认后：`bot chats open`、`agent launch`、`automations create`、`automations remove`

另外会在你选的工作区里运行 `git ls-files`，用来在 `@` 后面提示文件名。

**读取的文件**

- 每个 Bot 文件夹里的 `bot.json` 和 `avatar.png`。`bot.json` 只用编号、头像和头像颜色。
- 你电脑上 Orca 自带的 Bot 吉祥物图片。
- 你选的工作区里的文件名和文件夹名，不读内容。
- 你自己添加的附件。

**数据和隐私**

- 面板会显示 Bot 的对话名、最近一句话和任务标题。它们来自上面的命令，插件不保存。
- 笔记、草稿和设置存在 Orca 给这个插件的存储里。
- 附件存在 Orca 数据目录的 `plugins-data/<发布者>.workspace-workbench/attachments/`。不会自动清理，因为定时任务以后可能还要读。
- 插件自己不收集数据，也不联网。「找插件」会在浏览器里打开 GitHub 上的插件目录。
- 你让 Orca 做的事，数据可能会离开这台电脑：
  - 选的工作区在 SSH 主机或配对的机器上时，Orca 会在那里查询 Agent 和模型，并在那里启动 Agent。
  - 完整的提示词会交给你选的 Agent，也就会到它的服务商那里。其中包括你引用的文件、工作区、会话的名称和路径或编号，附件的路径；引用了笔记时，还包括笔记全文。「查看完整提示词」显示的就是实际发出的内容。
  - 定时任务会把完整提示词存进 Orca，每次运行都发给 Agent，直到你在 Orca 里删掉它。

### 已知限制

- 只显示这台电脑上的 Bot 和任务，不含配对服务器。
- 事项改了以后，要等有对话开工或停下，或者点「刷新」，才会更新。
- 群改名后，旧任务还记着旧名字，归不进来。
- Orca 没有公开的办法切到它的「主页」页签，有时要自己点一下。
- 不画 Bot 的装扮。上传的头像超过 700 KB 时显示名字的第一个字。
- 每日巡检只在打开面板时运行。
- 建定时任务时，如果已有任务的名称、周期、工作区、Agent 和提示词前 4096 个字符都相同，就当成重复，不会再建，即使模型不同或那个任务已停用。
- 新建的定时任务没用上所选模型时，插件会撤销它。如果正好到点，它可能已经运行了一次。
- `@` 后面提示的文件可能包括指向工作区外的符号链接。
- 附件目录和 Bot 目录里的符号链接会被拒绝。但如果本机另一个程序恰好在检查的瞬间替换这些目录，读写仍可能被引到别处。Windows 没有「不跟随链接」的打开方式，只能靠事先检查。
- 在 Windows 上，超过约 3 万字符的提示词可能启动不了。Windows 和 Linux 都没有测过。

---

## Development

`src/panel.*` is the panel, `src/worker.ts` the worker, `src/scene.ts` decides what the main window shows,
and `src/fixtures.ts` holds made-up test data. Code comments are in Chinese. There is no build step.

```sh
orca plugin types .        # writes .orca/types, needed by tsc
npx -p typescript tsc -p .
orca plugin validate .
orca plugin test .
orca plugin dev load .
```

## License

[MIT](LICENSE). Notices for Orca, the interface icons and trademarks: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
