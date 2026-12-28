---
description: Start, choose, name and delete sessions, and read the history of a conversation.
---

# Sessions

A session is one conversation. Each folder keeps its own, and a run goes on with the current one.

```bash
/ new fix the login    # start a new session
/ sessions             # choose a session
/ history              # read the conversation
```

## The list

`/ sessions` lists the sessions of the folder, the newest activity first. Each row shows the name or the first message, the age and the number of messages.

| Key                           | Effect                            |
| ----------------------------- | --------------------------------- |
| type                          | filter                            |
| Enter                         | choose the session                |
| `x`, Backspace, Delete, twice | delete, while the filter is empty |
| Esc                           | close                             |

A session that is open in another tab, or still working, cannot be deleted, and only one run at a time works in it.

To use a session for one run only, add `--session <id>`. In a script:

```bash
/ sessions                # id, title, last activity, messages, current
/ sessions delete <id>
```

The columns are separated by tabs.

## Names

The agent names a session when the subject is clear:

```text
● Named the session · fix the login
```

It names it again when you ask, or when the subject clearly changes.

## History

When you open a conversation, slash prints it, so you can scroll, search and copy it in your terminal. This happens when you choose a session, open or continue a task, or open a chat in a folder that has one.

About the last 2,000 lines are printed. The first line says how much is before:

```text
Earlier: 340 messages · /history
```

```bash
/ history                 # print everything
/ history | less
/ g history               # the global conversation
```

## The global conversation

`/ g` talks in a conversation that belongs to no folder. It has its own sessions, todos and memory.

```bash
/ g what is a monad
/ g sessions
```

It works in the folder where you started `/`, with the `AGENTS.md` files of that folder.
