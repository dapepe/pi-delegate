# Antigravity

[Antigravity skills](https://antigravity.google/docs/skills/) and Codex both
discover `~/.agents/skills/pi` and project-local `.agents/skills/pi`. Install once.
A personal `~/.gemini/config/skills/pi` can take precedence. Check which copy
is active before updating. Local installations do not provision remote agents.

For a fresh Antigravity-only installation, run `node scripts/install.mjs --host antigravity`
from this source directory, then follow [installation](install.md) for the printed
path. Use `--host all` for all three hosts. Existing copies must be backed up outside
the discovery directories first. No rule files, plugins, shell settings or approval
policies need to be changed.

Select **pi** and ask to list personal sessions for the current project. Use
`antigravity` for `session` commands and `orchestrator`, and `Antigravity` as
`assessed_by`. See [native sessions](sessions.md).

For bounded delegation, follow the current host rules and [supervision contract](supervision.md).
Check the active surface for a real [native subagent](https://antigravity.google/docs/subagents/)
with a returned ID, a way to receive the bounded assignment, monitoring, and
retrievable results. Keep the actual ID and handle. The supervisor must access
the same approved snapshot and private receipts. Avoid placing persistent
artifacts in an automatically cleaned up subagent workspace. If these facilities
are unavailable, report the limitation and keep supervised execution blocked.
Never impersonate Codex, manufacture a receipt or substitute an interactive Pi
terminal. The primary Antigravity host makes every permission and integration
decision. Synthetic host-label tests do not establish UI compatibility.
