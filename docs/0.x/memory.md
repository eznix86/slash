---
description: See, edit and remove the notes that the agent keeps between sessions.
---

# Memory

Memory holds short notes that the agent keeps between sessions. Ask it to remember something:

```text
› remember that the tests run with bun test
● Remembered: tests run with bun test
```

It also writes a note when you correct it, or when a fact about the project cost time to find. A change says `Changed a note:` and a removal says `Forgot:`.

## Your notes

```bash
/ memory       # notes of this folder
/ g memory     # global notes
```

| Key                           | Effect        |
| ----------------------------- | ------------- |
| Enter                         | edit a note   |
| `x`, Backspace, Delete, twice | remove a note |
| Esc                           | close         |

Without a terminal it prints one note per line.

## The files

Each folder has its own notes in `~/.slash/<folder>/memory.md`. The facts about you that count in every folder are in `~/.slash/_global/memory.md`. You can edit both by hand. A note is one line with the day it was written:

```markdown
- Tests run with bun test (2026-12-25)
```

A file holds at most 8,000 characters. When it is full, merge or remove notes.

## How the agent uses them

The notes are part of its instructions, as [AGENTS.md](./agents-md) is. Your message wins over `AGENTS.md`, and `AGENTS.md` wins over memory. Subagents read the notes and cannot change them.

The agent cannot save text that looks like a password, key or token. After an answer has used the [web](./web), it cannot change the notes until your next message.
