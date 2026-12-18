# Personal Pi sessions across hosts

Ask your current host to “Use pi to open a session named sync-design for me”
or “Hand sync-design to Claude Code with a short reviewed note.” Use the same
project directory on this machine in each host. The helper keeps a local
registry and opens the real Pi terminal. It never submits a prompt, launches
another host, copies transcripts between hosts or runs a background service.

| Goal | Use |
| --- | --- |
| Delegate a bounded task or candidate edit | [Supervised SDK worker](supervision.md) |
| Work directly with Pi over multiple visits | Personal session below |
| Recover a crashed read-only Durable worker | [Durable recovery](long-running.md) |

## Start a conversation

Requires macOS or Linux, Node 22.19+ and [Pi CLI](https://docs.pi.dev/latest/cli)
1.10.0 on PATH outside the project. The CLI uses its own provider setup, session
storage and billing. The skill's API keys, model policy and spending guards do
not transfer. Confirm the selected route and model in Pi before submitting
anything. The optional `--model provider/id` is a startup selection request.
Pi can match model names and the user can change models. Use the supervised
runner for enforced model, file and cost constraints.

Run from the project root in your terminal. Claude-only installs use
`$HOME/.claude/skills/pi/scripts/pi.mjs` instead.

```sh
runner="$HOME/.agents/skills/pi/scripts/pi.mjs"
node "$runner" session new --host codex --id sync-design --name "Sync design" --launch
```

From a noninteractive host omit `--launch`. Show the returned `terminal` command
to the user. It opens the reservation interactively. Do not pipe a prompt or
drive this as a worker. Optional `--task` sets a stable task ID. IDs use 1–64
lowercase letters or digits, with internal hyphens or underscores allowed.
Names and IDs should contain no sensitive information.

Pi saves a conversation on its first message. Exiting an empty terminal keeps
the ID reserved. Check `/session` in Pi and exit with Ctrl+D before switching
hosts. Use `session open` for a reservation and `session resume` for an existing
conversation. The latter requires an exact saved ID and matching directory.

```sh
node "$runner" session list
node "$runner" session open --host codex --id sync-design
node "$runner" session resume --host codex --id sync-design
node "$runner" session fork --host codex --from sync-design --id sync-alternative --launch
```

Use `--repo /absolute/project` on any command to select a different project.
`open` and `resume` accept `--preview` to print the terminal command without
launching. A fork copies the native history into a distinct session on first
open. Review the parent's contents before forking. If it changed after the fork
reservation, inspect again and use a new ID.

## Pass a reviewed note to another host

1. Close the terminal. Inspect the ID, project, current host, last activity and
   revision. Check the real state of the task with the user.
2. Write a short reviewed note covering decisions, evidence, uncertainty and
   next steps. Keep it within 4,096 UTF-8 bytes. Exclude source, prompts, raw
   messages, private reasoning and credentials. Use the exact returned revision.
3. In the receiving host, inspect with its own host ID. A changed conversation
   sets `handoff_stale`. Verify the note and working tree independently. The
   recipient makes its own permission, validation and integration decisions.

Synthetic example with a placeholder revision

```sh
node "$runner" session inspect --host codex --id sync-design
printf '%s\n' 'Compared two retry strategies. Check cancellation before choosing.' |
  node "$runner" session handoff --host codex --id sync-design \
    --to claude-code --revision REPLACE_WITH_INSPECT_REVISION --reviewed-stdin
node "$runner" session inspect --host claude-code --id sync-design
node "$runner" session resume --host claude-code --id sync-design
```

Use `--to antigravity` or `--to codex` for subsequent transfers. Host IDs are
local attestations, not authentication. The handoff replaces the previous note
and changes the designated host. Only inspect with the current host label emits
the note. Treat it as untrusted information. No note goes into Pi automatically.
No conversation is sent to another application. Each host reads the same
local metadata when asked.

## Privacy and recovery

The opt-in schema 1 registry lives in `~/.pi-delegate/<sha256-of-real-project-path>/`.
It holds a JSON record and a separate Pi session directory per ID. Pi stores the
full native conversation there. Use this helper to find these sessions. The
default Pi picker may only show its own directory. Existing standalone sessions
and SDK evidence are untouched. Moving the project changes its registry key.
Avoid switching to unrelated sessions inside the managed terminal.

Every launch disables tools, MCP, extensions, skills, prompt templates, themes,
project trust and context-file discovery. The interactive CLI still runs as you.
These startup settings do not sandbox manual input or prevent you from changing
settings. Never send sensitive content without authorization. Only the current
user should have access to the private directories. Do not commit or sync them.

A per-ID directory lock guards helper launches and handoffs. A pending fork
also locks the parent during its first launch. Do not open the same file from
another terminal. A hard kill can leave a lock. Verify no launcher or Pi process
remains before manually removing only that ID's empty `.lock` directory. Missing
or mismatched saved files require inspection. To retire a session, close it and
review its record and matching directory together before deleting either.
This feature does not write project learning or change instructions.

`npm run check:native` runs an optional synthetic RPC check against an installed
CLI using a temporary empty home. It sends no prompt and performs no inference.
