# Yige Workbench

**English** · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)

A right-sidebar panel for [Orca](https://github.com/stablyai/orca), listed there as 一哥的工作台. It shows what your bots, agents
and tasks are doing in the current window, and starts common workflows.

**This is a community plugin. It is not made or endorsed by Orca.**

The interface follows Orca's language: Chinese, Japanese, or English for every other language. Names, chats and
anything you write are never translated. After you change Orca's language, reopen the panel. Saved drafts keep the language they were saved in.

![Cover](images/cover.png)

## What it does

**Team** follows the main window:

- **Group chat:** finished tasks out of the total, unfinished tasks sorted by urgency, and what each bot is doing.
- **One bot:** its tasks by chat, and the state of its chats.
- **Project workspace:** its agents, the tasks sent to it, and other workspaces of the same project.
- **All:** every workspace, with filters.

Click a row to go to that terminal, chat or workspace. Tasks waiting for you are answered in Orca's own Home tab.

In a group chat, clicking a member copies `@name`. Click the message box and paste it. Plugins cannot type into Orca's message box, and nothing is sent for you.
In a project, clicking an agent opens its terminal. If it runs as a chat, its workspace opens, and the panel names the tab to click when it can get the title.

**Workflows** prepares prompts for splitting requirements, reviewing work, building a plugin
and scheduled tasks. You check the prompt and choose the workspace, agent and model. Nothing starts until
you confirm. It also shows what Orca's cleanup rules would remove; it never deletes a workspace.
The only thing the plugin removes from Orca is a scheduled task it has just created, if Orca did not use the model you chose.

![Team view of a group chat](images/screenshot-group.png)

![Team view of a project workspace](images/screenshot-project.png)

![Workflows and the form that starts an agent](images/screenshot-bench.png)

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
- The plugin itself collects nothing and makes no network requests. Find plugins opens the plugin catalog on GitHub in your browser.
- What you ask Orca to do can leave this computer:
  - If the workspace you choose is on an SSH host or a paired machine, Orca lists agents and models there and starts the agent there.
  - The full prompt goes to the agent you choose, and so to its provider. That includes the names, paths and IDs of the files, workspaces and chats you reference, attachment paths, and the whole text of your notes if you reference them. Show the full prompt displays exactly what will be sent.
  - A scheduled task stores its full prompt in Orca, and sends it to the agent on every run, until you delete the task in Orca.

## Known limits

- Only bots and tasks on this computer are shown, not those on paired servers.
- A changed task appears after a chat starts or stops, or when you press Refresh.
- After a group is renamed, older tasks still carry the old name and are not matched.
- Orca has no public way to select its Home tab, so you may need to click it yourself.
- Bot outfits are not drawn. Uploaded avatars over 700 KB show the first letter of the name.
- The daily check runs only when you open the panel.
- A scheduled task is treated as a duplicate if its name, schedule, workspace, agent and the first 4,096 characters of its prompt match an existing one, even if the model differs or that task is turned off.
- If you change the language and then retry the same scheduled task, the prompt text changes, so the plugin may not recognize the duplicate.
- If Orca does not accept the model for a new scheduled task, the plugin removes the task again. If the task is due at that very moment, it may already have run once.
- File suggestions after `@` can include symbolic links that lead outside the workspace.
- Symbolic links in the attachment and bot folders are refused, but another program on your computer that swaps one of those folders at the exact moment of a check could still redirect a read or write. Windows has no open mode that refuses links, so there the plugin relies on the check alone.
- On Windows, a prompt over about 30,000 characters may fail to start. Windows and Linux are untested.

## Development

`src/panel.*` is the panel, `src/worker.ts` the worker, `src/scene.ts` decides what the main window shows,
`src/text.ts` holds every text in the three languages, and `src/fixtures.ts` holds made-up test data. Code comments are in Chinese. There is no build step.

```sh
orca plugin types .        # writes .orca/types, needed by tsc
npx -p typescript tsc -p .
orca plugin validate .
orca plugin test .
orca plugin dev load .
```

## License

[MIT](LICENSE). Notices for Orca, the interface icons and trademarks: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
