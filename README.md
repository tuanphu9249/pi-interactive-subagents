# pi-interactive-subagents

Async subagents for [pi](https://github.com/badlogic/pi-mono) — spawn, orchestrate, and manage sub-agent sessions in multiplexer panes. **Fully non-blocking** — the main agent keeps working while subagents run in the background.

https://github.com/user-attachments/assets/30adb156-cfb4-4c47-84ca-dd4aa80cba9f

## How It Works

Call `subagent()` and it **returns immediately**. The sub-agent runs in its own terminal pane. A live widget above the input shows all running agents with their current state — `starting`, `active`, `waiting`, `stalled`, or `running`. When a sub-agent finishes, its result is **steered back** into the main session as an async notification — triggering a new turn so the agent can process it.

```
╭─ Subagents ──────────────────────────── 2 running ─╮
│ 00:23  Scout: Auth (scout)        active · bash 7m │
│ 00:45  Scout: DB (scout)                waiting 2m │
╰────────────────────────────────────────────────────╯
```

For parallel execution, just call `subagent` multiple times — they all run concurrently:

```typescript
subagent({ name: "Scout: Auth", agent: "scout", task: "Analyze auth module" });
subagent({ name: "Scout: DB", agent: "scout", task: "Map database schema" });
// Both return immediately, results steer back independently
```

## Install

```bash
pi install git:github.com/HazAT/pi-interactive-subagents
```

Backends: Herdr Core and Rex. Run pi inside the Herdr app (`HC_TERMINAL_ID` set; `hc` and `herdr-app` on PATH). Each subagent is a Herdr terminal shown as a pane.

Rex: run pi inside Rex (`REX_SESSION` and `REX_BLOCK` set; `rex` on PATH, and `HC_TERMINAL_ID` not set). Each subagent is a Rex terminal block. The first child splits right of the parent with `splitRatio`, later children split below the last one; new blocks do not take focus (`--focus=false`). Past `maxSplitChildren`, or with `layout: "tab"`, children go to a `Subagents` tab. Rex blocks carry one text label (the subagent name) and no key=value labels, so the `pi.*` labels go to the Rex label store instead (see [Terminal labels](#terminal-labels)). Inside Herdr, the Herdr backend always wins.

Layout (new children only):

- `split` (default): children stack in one column to the right of the parent pane. The child column takes `splitRatio` of the width (default `1/3`; the parent keeps the rest). After `maxSplitChildren` (default 4) live children, new ones go to the tab.
- `tab`: children go into one shared tab named "Subagents" in the parent's space.

Herdr moves focus to a new split pane; the extension returns focus right after each split to the pane you had focused (read from `herdr-app status`, so it works across workspaces). If nothing was focused, it does not refocus. If status fails, it refocuses the parent pane. Set defaults in `~/.pi/agent/settings.json` (or project `.pi/settings.json`, read only when the project is trusted: see [Security](#security)):

```json
{ "hc-subagents": { "layout": "split", "maxSplitChildren": 4, "splitRatio": 0.33 } }
```

`splitRatio` is a number from `0.1` to `0.9`: the share of the width the child column takes. Other values are ignored and the default `1/3` applies. `herdr-app do pane.split` has no ratio argument, so after the first (right) split the extension sets the layout weights of the parent pane and the new pane with `layout.resize`. Later children split `down` inside the child column and stack evenly. If the resize fails, the split stays 50/50. It applies to new children only.

Change the layout for the rest of the session with `/subagents layout split|tab` (no argument shows the current layout). Each child terminal gets `hc` labels: `pi.subagent`, `pi.role`, `pi.name`, `pi.parent`, `pi.task`, `pi.started`, `pi.activity`, and with `taskId` also `pi.taskid`, `pi.tasksubject` (see [Terminal labels](#terminal-labels)).

If your shell startup is slow and subagent commands sometimes get dropped before the prompt is ready, set `PI_SUBAGENT_SHELL_READY_DELAY_MS` to a higher value (defaults to `500`):

```bash
export PI_SUBAGENT_SHELL_READY_DELAY_MS=2500
```

Child panes start a clean bash and get the launch command by `hc send`. Note: the `interactive` option controls parent status notifications, not terminal focus.

## What's Included

### Extensions

**Subagents** — 4 main-session tools + 5 commands, plus 1 subagent-only tool:

| Tool                 | Description                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------- |
| `subagent`           | Spawn a sub-agent in a dedicated multiplexer pane (async — returns immediately)             |
| `subagent_control`   | Steer, interrupt or stop a running Pi-backed subagent, or list running subagents and agent definitions |
| `subagent_resume`    | Resume a previous sub-agent session (async)                                                 |
| `task`               | Session task list: create, update, get, list. See [Tasks](#tasks)                           |

| Command                    | Description                          |
| -------------------------- | ------------------------------------ |
| `/plan`                    | Start a full planning workflow       |
| `/iterate`                 | Fork into a subagent for quick fixes |
| `/subagent <agent> <task>` | Spawn a named agent directly         |
| `/steer <name> <text>`     | Send a message to a running subagent |
| `/tasks`                   | Show the session task list           |

### Bundled Agents

| Agent             | Model                  | Role                                                                                     |
| ----------------- | ---------------------- | ---------------------------------------------------------------------------------------- |
| **planner**       | Opus (medium thinking) | Brainstorming — clarifies requirements, explores approaches, writes plans with a Tasks section |
| **scout**         | Haiku                  | Fast codebase reconnaissance — maps files, patterns, conventions                         |
| **worker**        | Sonnet                 | Implements one task from the plan — writes code, runs tests, makes polished commits            |
| **reviewer**      | Opus (medium thinking) | Reviews code for bugs, security issues, correctness                                      |
| **visual-tester** | Sonnet                 | Visual QA via Chrome CDP — screenshots, responsive testing, interaction testing          |

Agent discovery follows priority: **project-local** (`.pi/agents/`) > **global** (`~/.pi/agent/agents/`) > **package-bundled**. Override any bundled agent by placing your own version in the higher-priority location. Project-local agents load only when Pi trusts the project (`~/.pi/agent/trust.json`): an agent definition can set `cli` and `extensions`, so it is code.

---

## Async Subagent Flow

```
1. Agent calls subagent()          → returns immediately ("started")
2. Sub-agent runs in mux pane      → widget shows live status
3. User keeps chatting             → main session fully interactive
4. Sub-agent finishes              → result steered back as a normal completion/failure
5. Main agent processes result     → continues with new context
```

Multiple subagents run concurrently — each steers its result back independently as it finishes. The live widget above the input tracks all running agents:

```
╭─ Subagents ───────────────────────────────── 3 running ─╮
│ 01:23  Scout: Auth (scout)            active · write 7m │
│ 00:45  Researcher (researcher)               stalled 4m │
│ 00:12  Scout: DB (scout)                      starting… │
╰─────────────────────────────────────────────────────────╯
```

Completion messages render with a colored background and are expandable with `Ctrl+O` to show the full summary and session file path.

### In-progress status updates

The widget tracks each Pi-backed sub-agent from a child-written runtime snapshot and labels it with a coarse state:

- `starting` — launched, but no valid child snapshot has been observed yet
- `active` — the child is doing observed runtime work: agent turn, provider request, streaming, or tool execution
- `waiting` — the child finished a turn and is intentionally open for more input or another stage
- `stalled` — the parent has gone too long without a valid current child snapshot and can no longer trust the run is healthy
- `running` — fallback for backends without child snapshots (e.g. Claude)

These labels are no longer derived from session-file growth. Session JSONL is still used for transcript, resume, lineage, and result extraction, but Pi-backed liveness now comes from a small activity snapshot written by the child extension. A fixed internal watchdog marks a run as `stalled` when valid snapshots never appear, stop being readable, or stop matching the current child; valid long-running `active` or `waiting` states do not become `stalled` just because time passes. When a run enters `stalled` or recovers from it, the parent agent receives a steer message so it can react. All other status transitions stay in the widget only.

**Interactive subagents stay silent.** Long-running user-driven subagents (e.g. `planner`, or any `/iterate` fork) do not wake the parent session on `stalled`/`recovered` transitions — the user is working directly in the subagent's pane, and a steer message there would just burn an orchestrator turn on a no-op "still waiting" ping. The widget still updates normally, and child snapshots are still recorded/classified regardless of the `interactive` setting. Spawns are autonomous by default (they auto-exit when their turn ends and wake the parent on stall/recovery). A spawn is interactive when `interactive: true` is passed, the agent sets `interactive: true`, `fork: true` is used (the `/iterate` path), or the agent sets `auto-exit: false`. Override per-agent with `interactive: true|false` in frontmatter, or per-spawn with `interactive: true|false` on the tool call.

#### Configuration

Status display is controlled by `config.json` in the extension directory. Copy `config.json.example` to get started:

```bash
cp config.json.example config.json
```

```json
{
  "status": {
    "enabled": true
  }
}
```

`config.json` is gitignored so local overrides don't get committed.

---

## Spawning Subagents

```typescript
// Named agent with defaults from agent definition
subagent({ name: "Scout", agent: "scout", task: "Analyze the codebase..." });

// Force a full-context fork for this spawn
subagent({ name: "Iterate", fork: true, task: "Fix the bug where..." });

// Agent defaults can choose a different session-mode via frontmatter
subagent({ name: "Planner", agent: "planner", task: "Work through the design with me" });

// Custom working directory
subagent({ name: "Designer", agent: "game-designer", cwd: "agents/game-designer", task: "..." });
```

### Parameters

| Parameter              | Type    | Default        | Description                                                                                       |
| ---------------------- | ------- | -------------- | ------------------------------------------------------------------------------------------------- |
| `name`                 | string  | required       | Display name (shown in widget and pane title)                                                     |
| `task`                 | string  | required       | Task prompt for the sub-agent                                                                     |
| `agent`                | string  | —              | Load defaults from agent definition                                                               |
| `fork`                 | boolean | `false`        | Force the full-context fork mode for this spawn, overriding any agent `session-mode` frontmatter  |
| `interactive`          | boolean | derived        | Mark this spawn as interactive (don't wake the parent on stall/recovery). Defaults to the agent's `interactive` frontmatter, then interactive for `fork: true` or `auto-exit: false`, otherwise autonomous. |
| `model`                | string  | —              | Override agent's default model                                                                    |
| `systemPrompt`         | string  | —              | Append to system prompt                                                                           |
| `skills`               | string  | —              | Comma-separated skill names                                                                       |
| `tools`                | string  | —              | Comma-separated tool names                                                                        |
| `cwd`                  | string  | —              | Working directory for the sub-agent (see [Role Folders](#role-folders))                           |
| `taskId`               | string  | —              | Id of a `pending` task in the session task list. The spawn is rejected if the task does not exist or is not pending. See [Tasks](#tasks) |

---

## Controlling a running subagent

`subagent_control` takes `id` or `name` (exact), an `action`, and an optional `message`:

```typescript
subagent_control({ name: "Scout", action: "steer", message: "Skip tests, focus on src/" });
subagent_control({ name: "Scout", action: "interrupt" });
subagent_control({ name: "Scout", action: "interrupt", message: "Stop that. Do X instead." });
subagent_control({ name: "Scout", action: "stop" });
subagent_control({ action: "list" });
```

| Action      | Effect                                                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `steer`     | Queue `message` for the child. It reads it after its current tool call (Pi `deliverAs: "steer"`); an idle child starts a new turn. Delivered once, in order.                 |
| `interrupt` | Send Escape to the child pane, cancelling the in-progress turn. The pane, session file and polling stay alive. With `message`: Escape first, then the message as in `steer`. |
| `stop`      | End the child and return its partial result (its last assistant output) through the normal completion path.                                                                  |
| `list`      | List running subagents (id, name, state, elapsed), then available agent definitions (project `.pi/agents/` overrides global).                                                                                                  |

`steer` works through an inbox file (`PI_SUBAGENT_INBOX_FILE`, in the session artifacts next to the activity file). The parent appends a message; the child extension polls the file about once a second and records the last delivered message id in its activity snapshot. The tool waits up to about 5 seconds for that ack and reports `delivered` or `not confirmed`.

The user can steer from the parent session with `/steer <name> <text>`.

After an interrupt, the widget immediately moves the child back to `waiting`, and stale pre-interrupt snapshots are ignored. Interrupt is a turn-level cancel, not a way to end a session; use `stop` for that.

> **Note:** Only Pi-backed subagents are supported. Claude-backed runs return an "unsupported" error.

---

## Security

**Claude Code children.** An agent with `cli: claude` (for example the bundled `claude-code`) starts `claude` with your own Claude Code permission mode, settings and hooks. The fork adds only `--plugin-dir` (a Stop hook that signals the end), `--model`, `--append-system-prompt` and `--resume`. It sets no permission mode, no tool list and no settings override. A permission prompt shows in the child's pane and waits for you; the parent keeps polling once per second and reports no result until the child ends or its Stop hook fires.

To start Claude Code children with every permission prompt off (`--dangerously-skip-permissions`), set `PI_SUBAGENT_CLAUDE_SKIP_PERMISSIONS=1` in the environment of the Pi that launches them. It is off by default. In that mode Pi's guards (for example cc-safety-net, commit-guard) do not apply, because the child is Claude Code, not Pi.

**Private state.** The Claude sentinel files (the child's last reply) live in `$XDG_STATE_HOME/pi-subagents/run/claude-<id>/` (default `~/.local/state/pi-subagents/`): folders 0700, files 0600, the folder is made exclusively, and it is removed when the child ends (stale ones older than a day are removed at the next Claude launch). Launch scripts are 0700. Nothing is written to `/tmp`.

**Tools a child gets.** A child never gets a tool its parent is denied: the parent's `PI_DENY_TOOLS` is passed on (also on `resume`), on top of the agent's `spawning: false` and `deny-tools`. A Pi child has `--tools` only when the agent sets `tools`.

**Repo-local config.** A repo's `.pi/agent` folder becomes the child's config folder, and a repo's `.pi/settings.json` supplies `hc-subagents` settings (`childExtensions`, `defaultModel`, `providerMap`), only when the repo is trusted:

- Pi's own trust list `<agent dir>/trust.json` has `true` for the repo or a parent folder (nearest entry wins; `false` blocks), or the repo or a parent folder is a line in `~/.config/pi-subagents/trusted-repos` (one absolute path per line, `#` comments); and
- for `.pi/agent`: the folder, `settings.json`, `models.json`, `auth.json` and the entries of `extensions/` are owned by you and not writable by group or others.

Trust files must be owned by you and not group/other-writable. When a `.pi/agent` folder is not used, the child uses your own agent folder and the launch result says why. To trust a repo:

```bash
mkdir -p ~/.config/pi-subagents && echo /path/to/repo >> ~/.config/pi-subagents/trusted-repos
```


---

## Tasks

The `task` tool keeps one task list per Pi session. Only the parent session writes it. Children get no `task` tool: it is registered only where `subagent` is registered, and never in a child.

```typescript
task({ action: "create", subject: "Add the parser", description: "...", blockedBy: ["1"] });
task({ action: "update", id: "2", status: "completed", addBlockedBy: ["3"], removeBlockedBy: ["1"] });
task({ action: "get", id: "2" });
task({ action: "list" });
```

| Field         | Description                                                                              |
| ------------- | ---------------------------------------------------------------------------------------- |
| `id`          | String integer per session: `"1"`, `"2"`, ...                                            |
| `subject`     | Short, imperative                                                                        |
| `description` | Optional                                                                                 |
| `status`      | `pending`, `in_progress`, `completed`, `failed`, `cancelled`                             |
| `blockedBy`   | Ids of tasks that must be `completed` first                                              |
| `owner`       | Child name and id, set when a child starts the task                                      |
| `activeForm`  | Optional text for the widget while the task is in progress                               |

`list` marks a task `ready` when it is `pending` and all `blockedBy` tasks are `completed`. Unknown ids, unknown blockers and dependency cycles are rejected with an error and change nothing.

### Automatic status changes

Pass `taskId` to `subagent` and the fork sets the status for you:

| Event                                                      | New status                                   |
| ---------------------------------------------------------- | -------------------------------------------- |
| `subagent({ ..., taskId })`                                | `in_progress`; `owner` = child name and id   |
| The child result arrives                                   | `completed`                                  |
| The child fails, or exits without a result                 | `failed`                                     |
| `subagent_control` with `action: "stop"`                   | `cancelled`                                  |

A change applies only while the task is `in_progress`, so a status you set by hand is not overwritten. If the child calls `caller_ping`, or the parent session ends (`/new`, `/reload`), the task stays `in_progress`. A `taskId` that is unknown or not `pending` is rejected before any terminal is created.

### Storage and display

A `task` call stores the full list in its tool result `details`. A change made by the fork (a spawn or a child result) is stored as a `task-snapshot` custom entry. On session start, resume, fork and `/tree` navigation the list is rebuilt from the last snapshot on the current branch.

A widget above the editor shows `Tasks <completed>/<total>` (cancelled tasks are not counted), then a checklist in id order: `✓` completed (struck through, dimmed), `▶` in progress, `○` ready, `·` blocked, `✗` failed. Cancelled tasks are hidden. It shows at most 7 lines: open tasks always get a row, and the oldest completed tasks fold into one `✓ N done` line when room is short. It is hidden when the list is empty. `/tasks` prints the full list.

## Terminal labels

Each child terminal carries these `hc` labels: `pi.subagent`, `pi.role`, `pi.name`, `pi.parent`, `pi.task`, `pi.started` (spawn time, epoch ms) and `pi.activity` (current step, 80 characters max, e.g. `bash: npm test`, `thinking`, `waiting`). The child updates `pi.activity` itself, at most once per 2 seconds and only when the text changes.

A child spawned with `taskId` also gets `pi.taskid` (the task id) and `pi.tasksubject` (the subject, 80 characters max).

The parent terminal (`$HC_TERMINAL_ID`) gets two labels after every task change:

| Label         | Value                                                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `pi.tasks`    | `<completed>/<total>`, for example `3/7`. `total` does not count `cancelled` tasks.                                                |
| `pi.tasknow`  | `#<id> <subject>` of the first `in_progress` task that has no child owner, plus ` +N` for N more. Removed when there is none.      |

In Rex the same labels go to a JSON file per block, not to `hc`: `$XDG_STATE_HOME/pi-subagents/rex-labels/<block id with ":" as "_">.json` (`~/.local/state/...` when `XDG_STATE_HOME` is unset). The directory has mode 0700 and each file mode 0600, 16 KiB max, with the content `{"version":1,"block_id":"block:…","labels":{…},"updated":<ms>}`. A write merges into the file (an empty value removes the key) and replaces it by rename; it never follows symlinks. The parent's task labels go to `$REX_BLOCK`, a child writes `pi.activity` for its own `$REX_BLOCK`, and `pi.parent` is the parent's block id. Closing a child removes its file. The first write in a process also deletes files older than 7 days. The Rex session strip reads these files.

An empty value removes a label (`hc label <terminal> key=`). With an empty task list both parent labels are removed. A failed `hc label` call never fails the tool; the next change tries again.

---

## caller_ping — Child-to-Parent Help Request

The `caller_ping` tool lets a subagent request help from its parent agent. When called, the child session **exits** and the parent receives a notification with the help message. The parent can then **resume** the child session with a response using `subagent_resume`.

**`caller_ping` parameters:**
- `message` (required): What you need help with

**`subagent_resume` parameters:**
- `sessionPath` (required): Path to the child session `.jsonl` file
- `name` (optional): Display name for the resumed pane (defaults to `Resume`)
- `message` (optional): Follow-up prompt to send after resuming
- `autoExit` (optional): Whether the resumed session should auto-exit after its next response. Defaults to `true` for autonomous follow-up work; set `false` when resuming for an interactive handoff.

**Interaction flow:**
1. Child calls `caller_ping({ message: "Not sure which schema to use" })`
2. Child session exits (like `subagent_done`)
3. Parent receives a steer notification: *"Sub-agent Worker needs help: Not sure which schema to use"*
4. Parent resumes the child session via `subagent_resume` with the response
5. Child picks up where it left off with the parent's guidance

**Example:**
```typescript
// Inside a worker subagent
await caller_ping({
  message: "Found two conflicting migration files — should I use v1 or v2?"
});
// Session exits here. Parent receives the ping, then resumes this session
// with guidance like "Use v2, v1 is deprecated"
```

> **Note:** `caller_ping` is only available inside subagent contexts. Calling it from a standalone pi session returns an error.

---

## The `/plan` Workflow

The `/plan` command orchestrates a full planning-to-implementation pipeline.

```
/plan Add a dark mode toggle to the settings page
```

```
Phase 1: Investigation    → Quick codebase scan
Phase 2: Planning         → Interactive planner subagent (user collaborates)
Phase 3: Review Plan      → Confirm the plan's Tasks section, create tasks with `task`
Phase 4: Execute          → Scout + sequential workers, one per task (`subagent({ taskId })`)
Phase 5: Review           → Reviewer subagent checks all changes
```

Tab/window titles update to show current phase:

```
🔍 Investigating: dark mode → 💬 Planning: dark mode
→ 🔨 Executing: 1/3 → 🔎 Reviewing → ✅ Done
```

---

## The `/iterate` Workflow

For quick, focused work without polluting the main session's context.

```
/iterate Fix the off-by-one error in the pagination logic
```

This always forks the current session into a subagent with full conversation context. It does not inherit an agent default `session-mode`. Make the fix, verify it, and exit to return. The main session gets a summary of what was done.

---

## Custom Agents

Place a `.md` file in `.pi/agents/` (project) or `~/.pi/agent/agents/` (global):

```markdown
---
name: my-agent
description: Does something specific
model: anthropic/claude-sonnet-5-5
thinking: minimal
tools: read, bash, edit, write
session-mode: lineage-only
spawning: false
---

# My Agent

You are a specialized agent that does X...
```

### Frontmatter Reference

| Field         | Type    | Description                                                                                                                                                                                                                                                                 |
| ------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | string  | Agent name (used in `agent: "my-agent"`)                                                                                                                                                                                                                                    |
| `description` | string  | Shown in `subagent_control({ action: "list" })` output                                                                                                                                                                                                                                            |
| `model`       | string  | Default model (e.g. `anthropic/claude-sonnet-5-5`)                                                                                                                                                                                                                          |
| `thinking`    | string  | Thinking level: `minimal`, `medium`, `high`                                                                                                                                                                                                                                 |
| `tools`       | string  | Comma-separated **native pi tools only**: `read`, `bash`, `edit`, `write`, `grep`, `find`, `ls`                                                                                                                                                                             |
| `skills`      | string  | Comma-separated skill names to auto-load                                                                                                                                                                                                                                    |
| `session-mode` | string | Default child-session mode: `standalone`, `lineage-only`, or `fork` |
| `spawning`    | boolean | Set `false` to deny all subagent-spawning tools                                                                                                                                                                                                                             |
| `deny-tools`  | string  | Comma-separated extension tool names to deny                                                                                                                                                                                                                                |
| `auto-exit`   | boolean | Auto-shutdown when the agent finishes its turn — no `subagent_done` call needed. If the user sends any input, auto-exit is permanently disabled and the user takes over the session. Recommended for autonomous agents (scout, worker); not for interactive ones (planner). When unset, it follows `interactive`: autonomous spawns auto-exit. |
| `interactive` | boolean | derived        | Override whether stall/recovery transitions wake the parent session. Defaults: interactive for `fork: true` or `auto-exit: false`, otherwise autonomous (stall pings on). Explicit values take precedence. |
| `cwd`         | string  | Default working directory (absolute or relative to project root)                                                                                                                                                                                                            |
| `disable-model-invocation` | boolean | Hide this agent from discovery surfaces like `subagent_control({ action: "list" })`. The agent still remains directly invokable by explicit name via `subagent({ agent: "name", ... })`. |

---

Discovery still resolves precedence before visibility filtering. If a project-local hidden agent has the same name as a visible global or bundled agent, the hidden project agent wins and the lower-precedence agent does not appear in `subagent_control({ action: "list" })`.

### `session-mode`

Choose how a subagent session starts:

- `standalone` — default fresh session with no lineage link to the caller
- `lineage-only` — fresh blank child session with `parentSession` linkage, but no copied turns from the caller
- `fork` — linked child session seeded with the caller's prior conversation context

`lineage-only` is useful when you want session discovery and fork lineage UX to show the relationship later, but you do **not** want the child to inherit the parent's turns.

`fork: true` on the tool call always forces the `fork` mode for that specific spawn. `/iterate` uses this explicit override on purpose.

```yaml
---
name: planner
session-mode: lineage-only
---
```

### `auto-exit`

When set to `true`, the agent session shuts down automatically as soon as the agent finishes its turn — no explicit `subagent_done` call is needed.

**Behavior:**

- The session closes after the agent's final message (on the `agent_end` event)
- If the user sends **any input** before the agent finishes, auto-exit is permanently disabled for that session — the user takes over interactively
- The modeHint injected into the agent's task is adjusted accordingly: autonomous agents see "Complete your task autonomously." rather than instructions to call `subagent_done`

**When to use:**

- ✅ Autonomous agents (scout, worker, reviewer) that run to completion
- ❌ Interactive agents (planner, iterate) where the user drives the session

```yaml
---
name: scout
auto-exit: true
---
```

### `interactive`

Controls whether status transitions (`stalled`, `recovered`) wake the parent session with a steer message.

**Default:** autonomous. Spawns are autonomous by default (they auto-exit when their turn ends and wake the parent on stall/recovery). A spawn is interactive when `interactive: true` is passed, the agent sets `interactive: true`, `fork: true` is used (the `/iterate` path), or the agent sets `auto-exit: false`.

**Reporting back:** the result returned to the parent is the `summary` passed to `subagent_done`, or, if none, the child's last assistant message.

**Why it exists:** Interactive agents can run for minutes or hours while the user thinks, types, and reads in the subagent's pane. Child snapshots still update the widget, but stalled/recovered supervision messages rarely need to wake the parent for user-driven sessions. Skipping the steer keeps the parent quiet until the child actually finishes.

**When to override:**

- Set `interactive: false` on an agent that doesn't auto-exit but you still want stall pings for
- Set `interactive: true` on an autonomous agent you'd rather check on yourself

```yaml
---
name: planner
# interactive defaults to true because auto-exit is not set
---
```

Or per spawn:

```typescript
subagent({ name: "Scout", agent: "scout", interactive: true, task: "..." });
```

---

## Tool Access Control

By default, every sub-agent can spawn further sub-agents. Control this with frontmatter:

### `spawning: false`

Denies all subagent lifecycle tools (`subagent`, `subagent_control`, `subagent_resume`):

```yaml
---
name: worker
spawning: false
---
```

### `deny-tools`

Fine-grained control over individual extension tools:

```yaml
---
name: focused-agent
deny-tools: subagent
---
```

### Recommended Configuration

| Agent      | `spawning`  | Rationale                                    |
| ---------- | ----------- | -------------------------------------------- |
| planner    | _(default)_ | Legitimately spawns scouts for investigation |
| worker     | `false`     | Should implement tasks, not delegate         |
| researcher | `false`     | Should research, not spawn                   |
| reviewer   | `false`     | Should review, not spawn                     |
| scout      | `false`     | Should gather context, not spawn             |

---

## Role Folders

The `cwd` parameter lets sub-agents start in a specific directory with its own configuration:

```
project/
├── agents/
│   ├── game-designer/
│   │   └── CLAUDE.md          ← "You are a game designer..."
│   ├── sre/
│   │   ├── CLAUDE.md          ← "You are an SRE specialist..."
│   │   └── .pi/skills/        ← SRE-specific skills
│   └── narrative/
│       └── CLAUDE.md          ← "You are a narrative designer..."
```

```typescript
subagent({ name: "Game Designer", cwd: "agents/game-designer", task: "Design the combat system" });
subagent({ name: "SRE", cwd: "agents/sre", task: "Review deployment pipeline" });
```

Set a default `cwd` in agent frontmatter:

```yaml
---
name: game-designer
cwd: ./agents/game-designer
spawning: false
---
```

---

## Lean children

By default a child Pi loads your full extension setup. Extensions such as tool-discovery can then hide `subagent_done`, so the child never finishes. Set `childExtensions` to start children with `-ne` plus a fixed allowlist:

```json
"hc-subagents": {
  "layout": "split",
  "maxSplitChildren": 4,
  "childExtensions": [
    "~/.pi/agent/npm/node_modules/pi-claude-bridge",
    "~/.pi/agent/npm/node_modules/cc-safety-net",
    "~/.pi/agent/extensions/commit-guard.ts"
  ],
  "defaultModel": "claude-bridge/claude-haiku-5-5",
  "providerMap": { "anthropic": "claude-bridge" }
}
```

- `defaultModel` (`provider/id`): used when neither the `model` param nor the agent frontmatter sets a model.
- `providerMap`: rewrites the provider prefix of the final model (param > agent > `defaultModel`), keeping any `:thinking` suffix. It also applies to an explicit `model` param. Unmapped providers are untouched. Pi children only; Claude Code children are unchanged.

- Each entry is an absolute or `~/` path to an extension file, or to a package directory (its `package.json` `pi.extensions` entries are used). Missing entries are skipped with a warning.
- Command order: `-ne`, the allowlist, the agent's `extensions:` frontmatter (comma-separated or YAML list, same path rules), then `subagent-done.ts`.
- This package's own extension is never loaded in a child (no nesting).
- Unset: children inherit everything (old behavior). An empty array means `-ne` only.
- Providers that come from extensions (for example `claude-bridge/*` models) exist in a lean child only if you list that extension.
- On session shutdown, still-running children are closed (`hc kill` then `hc rm`).

## Tools Widget

Every sub-agent session displays a compact tools widget showing available and denied tools. Toggle with `Ctrl+J`:

```
[scout] — 12 tools · 4 denied  (Ctrl+J)              ← collapsed
[scout] — 12 available  (Ctrl+J to collapse)          ← expanded
  read, bash, edit, write, ...
  denied: subagent, subagent_control, ...
```

---

## Requirements

- [pi](https://github.com/badlogic/pi-mono) — the coding agent
- [Herdr](https://herdr.dev) app with Herdr Core (`hc`, `herdr-app`); run pi inside it
- or [Rex](https://www.superlogical.com/rex) (`rex`); run pi inside it

---

## Acknowledgements

The sub-agent status supervision and turn-only interruption features were inspired by [RepoPrompt](https://repoprompt.com/)'s sub-agent snapshot polling and run cancellation features.

---

## License

MIT
