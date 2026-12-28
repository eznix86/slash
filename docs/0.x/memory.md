---
description: See, edit and remove the notes that the agent keeps between sessions.
---

# Memory

The agent keeps short notes between sessions. It writes one when you ask it to remember something, when you correct it, or when a fact about the project cost time to find.

```text
● Remembered: tests run with bun test
```

A change says `Changed a note:` and a removal says `Forgot:`.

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

Each folder has its own `memory.md`. One global file holds the facts about you that count in every folder. A note is one line of plain Markdown with the day it was written:

```markdown
- Tests run with bun test (2026-12-25)
```

You can edit both files by hand. A line that is indented below a note belongs to that note. Headings and other lines stay as they are.

A file holds at most 8,000 characters. A full file refuses new notes until some are merged or removed. Of a file that you made longer by hand, the agent gets the start.

## How the agent uses them

- The notes are part of the instructions, as [AGENTS.md](./agents-md) is. Where they disagree, your message wins, then `AGENTS.md`, then memory.
- They are read when a session is opened and stay the same until it is closed. A note that you edit or remove with `/ memory` reaches the open chat with your next message.
- A resumed session with other notes gets them as an update after its history. Models that cannot take such an update get the whole conversation again without the prompt cache.
- Subagents get the notes and cannot change them.
- The global conversation gets the global notes only.

## What it refuses

The tool refuses text that looks like a password, key or token. Once an answer has used `web_search` or `web_read`, itself or through a subagent that it waited for, the agent cannot add, change or remove a note until your next message.
