# 一哥的工作台

[English](README.md) · **简体中文** · [日本語](README.ja.md)

[Orca](https://github.com/stablyai/orca) 的右侧栏面板：跟着主窗口显示 Bot、Agent 和任务的状态，并启动常用工作流。

**这是社区插件，非 Orca 官方，也没有得到 Orca 认可。**

界面跟随 Orca 的语言：中文、日文，其他语言显示英文。名字、对话和你写的内容不翻译。换了 Orca 的语言后，要重新打开面板；已经保存的草稿保持原来的语言。

![封面](images/cover.zh-CN.png)

## 做什么

**队伍**跟着主窗口走：

- **群聊**：完成了几件、没做完的按轻重排好、每个 Bot 在做什么。
- **单个 Bot**：按对话分组的任务，和各个对话的状态。
- **项目工作区**：里面的 Agent、派到这里的任务、同项目的其他工作区。
- **全部**：所有工作区，可以按状态筛选。

点一行就去对应的终端、对话或工作区。等你处理的任务，到 Orca 自己的「主页」里回答。

在群聊里点一个成员，会复制 `@名字`，点一下输入框粘贴即可。插件不能往 Orca 的输入框里写字，也不会替你发送。
在项目里点一个 Agent，会打开它的终端。如果它是聊天，就打开它的工作区；能拿到标题时，还会告诉你该点哪个标签。

**能做什么**帮你准备拆需求、审阅、做插件和定时任务的提示词。你看过提示词，选好工作区、Agent 和模型，确认后才会启动。它也会显示 Orca 清理规则的结论，但不会删除工作区。插件唯一会从 Orca 里删掉的，是自己刚创建、但没用上所选模型的定时任务。

![群聊的队伍页](images/screenshot-group.zh-CN.png)

![项目工作区的队伍页](images/screenshot-project.zh-CN.png)

![能做什么，和启动 Agent 的表单](images/screenshot-bench.zh-CN.png)

## 安装

需要 Orca 1.4.326 或更新版本，只在 macOS 上测过。

```sh
orca plugin install leo619/yige-workbench
```

Orca 会先列出下面的权限，由你批准。装好后从右侧栏打开。

## 权限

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

### 运行的命令

直接运行 `orca` 命令行，不经过 shell：

- 读取：`agent installed`、`agent models`、`bot list`、`bot chats`、`bot item list`、`worktree ps`、`orchestration worker-list`、`orchestration task-list`、`workspace cleanup preview`、`workspace cleanup rules`
- 你点击或确认后：`bot chats open`、`agent launch`、`automations create`、`automations remove`

另外会在你选的工作区里运行 `git ls-files`，用来在 `@` 后面提示文件名。

### 读取的文件

- 每个 Bot 文件夹里的 `bot.json` 和 `avatar.png`。`bot.json` 只用编号、头像和头像颜色。
- 你电脑上 Orca 自带的 Bot 吉祥物图片。
- 你选的工作区里的文件名和文件夹名，不读内容。
- 你自己添加的附件。

### 数据和隐私

- 面板会显示 Bot 的对话名、最近一句话和任务标题。它们来自上面的命令，插件不保存。
- 笔记、草稿和设置存在 Orca 给这个插件的存储里。
- 附件存在 Orca 数据目录的 `plugins-data/<发布者>.workspace-workbench/attachments/`。不会自动清理，因为定时任务以后可能还要读。
- 插件自己不收集数据，也不联网。「找插件」会在浏览器里打开 GitHub 上的插件目录。
- 你让 Orca 做的事，数据可能会离开这台电脑：
  - 选的工作区在 SSH 主机或配对的机器上时，Orca 会在那里查询 Agent 和模型，并在那里启动 Agent。
  - 完整的提示词会交给你选的 Agent，也就会到它的服务商那里。其中包括你引用的文件、工作区、会话的名称和路径或编号，附件的路径；引用了笔记时，还包括笔记全文。「查看完整提示词」显示的就是实际发出的内容。
  - 定时任务会把完整提示词存进 Orca，每次运行都发给 Agent，直到你在 Orca 里删掉它。

## 已知限制

- 只显示这台电脑上的 Bot 和任务，不含配对服务器。
- 事项改了以后，要等有对话开工或停下，或者点「刷新」，才会更新。
- 群改名后，旧任务还记着旧名字，归不进来。
- Orca 没有公开的办法切到它的「主页」页签，有时要自己点一下。
- 不画 Bot 的装扮。上传的头像超过 700 KB 时显示名字的第一个字。
- 每日巡检只在打开面板时运行。
- 建定时任务时，如果已有任务的名称、周期、工作区、Agent 和提示词前 4096 个字符都相同，就当成重复，不会再建，即使模型不同或那个任务已停用。
- 换语言后重试同一个定时任务，因为提示词的文字变了，可能认不出是重复的。
- 新建的定时任务没用上所选模型时，插件会撤销它。如果正好到点，它可能已经运行了一次。
- `@` 后面提示的文件可能包括指向工作区外的符号链接。
- 附件目录和 Bot 目录里的符号链接会被拒绝。但如果本机另一个程序恰好在检查的瞬间替换这些目录，读写仍可能被引到别处。Windows 没有「不跟随链接」的打开方式，只能靠事先检查。
- 在 Windows 上，超过约 3 万字符的提示词可能启动不了。Windows 和 Linux 都没有测过。

## 开发

`src/panel.*` 是面板，`src/worker.ts` 是 worker，`src/scene.ts` 判断主窗口显示的是什么，`src/text.ts` 放着三种语言的全部文字，`src/fixtures.ts` 是虚构的测试数据。没有构建步骤。命令见[英文说明](README.md#development)。

## 许可

[MIT](LICENSE)。Orca、界面图标和商标的说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
