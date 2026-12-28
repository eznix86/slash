---
description: Each terminal tab keeps its conversation. Start, choose and delete sessions, and read the history.
---

# Sessions

A session is one conversation. Each terminal tab keeps its own for each folder, so `/` goes on where you left off.

```bash
/ fix the login        # in this tab's session
/ and add a test       # the same one
/ new write the docs   # a new session for this tab
/ sessions             # choose another
```

A new tab takes the last session of the folder that no open tab has and that is not at work, or starts a new one. A session that started as a [background task](./background-runs) counts once a tab has used it. When a tab takes one up, the first line says which:

```text
continues "fix the login"
```

Your choice in one tab stays in that tab. Scripts, cron and pipes go on with the session that was used last.

## The list

`/ sessions` lists sessions and [background tasks](./background-runs) together. `/ tasks` is the same list, and starts at the first task.

```text
Sessions

  1  write the changelog    done 14:02
›    fix the login          just now · current
     write docs             working · other tab
  Other folders
     port the parser        waiting for you · ~/code/parser
```

Your folder comes first. `Other folders` shows what works or waits for you there, and ended tasks that you have not read.

Each session has one row. It shows its task while the task works or waits, and after it ends until you say more. A row says `working`, `waiting for you`, `done`, or when it was last used. `current` marks the session that this tab goes on in, and `other tab` one that another open tab has.

| Key                           | Effect                                                         |
| ----------------------------- | -------------------------------------------------------------- |
| ↑ ↓                           | move                                                           |
| type                          | filter                                                         |
| Enter                         | choose a session, open a running task or print an ended one    |
| `c`                           | go on with an ended task, as a chat in its folder              |
| `x`, Backspace, Delete, twice | delete a session, stop a running task, or remove an ended one |
| Esc                           | close                                                          |

`x` and `c` work while the filter is empty. A session with a chat or a run in it cannot be deleted.

## Move a conversation between tabs

Press Enter on a session with `other tab` to take it. A chat or a run in the other tab moves here without stopping, with the text that you had not sent. That tab says `Moved to another tab`. If the text cannot move, that tab shows it as `Not sent`.

If your own tab's session works somewhere else, for example after [Ctrl+B](./background-runs#send-a-run-to-the-background), `/` asks:

```text
"fix the login" is working in another tab

› Open it here
  Start a new session
```

Esc starts nothing.

## In a script

```bash
/ sessions                 # id, title, last activity, messages, current
/ sessions delete <id>
/ --session <id> <prompt>  # use a session for this run only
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
