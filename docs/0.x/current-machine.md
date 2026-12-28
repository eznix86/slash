---
description: Switch the agent to work on another machine, and back to this computer.
---

# Current machine

The current machine is where a tool call works when it names no machine. It is this computer until you agree to another.

```text
› work on web1 from now
```

The agent asks first. Then `bash`, `read`, `write`, `edit`, `find` and `grep` work there, and the prompt shows `on web1`. Going back to this computer does not ask.

The yes only switches. A [production machine](./production) still asks, as its mark says.

## Rules

- A call that names a machine goes there.
- `local` names this computer, so no machine can be saved under that name. A machine that was already saved as `local` cannot be used until you rename it.
- A call without a machine does not run when it comes after a switch in the same message.
- The choice stays with the session, also after you reopen it. A new session, also a background one, starts on this computer.
- A schedule and a background job remember their machine, and their messages name it. When such a message comes from another place than the current machine, a call without a machine does not run until it names one. So a call without a machine only ever runs on the current machine.
- A subagent starts on the current machine of its agent and keeps it.
- When the current machine is removed or renamed, or its host changes, calls without a machine fail until a new choice.

## What stays on this computer

Your `!` commands, [terminals](./terminals), [memory](./memory), [todos](./todos), [AGENTS.md](./agents-md) and [`/ undo`](./undo) stay on this computer. Undo does not cover remote files.
