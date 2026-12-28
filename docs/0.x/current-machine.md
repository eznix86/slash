---
description: Let the agent run commands and edit files on a saved machine, and switch to it.
---

# Work on a machine

Name a saved [machine](./machines) in your prompt:

```text
› how full is the disk on web1?
```

The agent reads, edits, searches and runs commands there. A question names the machine:

```text
⚠ Run this on web1 (ada@web1.example.com)?
```

## Stay on one machine

```text
› work on web1 from now
```

The agent asks first. Then it works there until you ask to come back, and the prompt shows `on web1`. The choice stays with the session. A new session starts on this computer.

Your `!` commands, [terminals](./terminals), [memory](./memory), [todos](./todos), [AGENTS.md](./agents-md) and [undo](./undo) stay on this computer. Undo does not cover remote files.

## The start folder

On a machine that is not production, the start folder counts as your project. The agent writes and edits files inside it without a question. Deletes, `sudo` and [other risky steps](./questions#what-is-asked) are still asked, as is a change outside the folder. The home folder and `/` never count.

## Details

- A stopped command also stops on the machine. When slash cannot confirm it, it says that the command may still run. A program that detaches itself, such as a daemon, is not seen.
- A machine that does not answer within 30 seconds is given up.
- After a lost connection a command is not sent again. The error says that it may have run.
- A schedule and a background job remember their machine.
- `local` means this computer, so no machine can have that name.
