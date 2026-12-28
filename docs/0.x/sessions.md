---
description: Start, choose, name and delete sessions, and read the history of a conversation.
---

# Sessions

Each folder keeps its own sessions. A run goes on with the current one.

```bash
/ new fix the login    # start a new session
/ sessions             # choose a session
```

## The list

`/ sessions` lists the sessions of the folder, newest activity first: the name or else the first line of the first message, the age, and the number of messages, yours and the agent's together. The chosen session, or the one that the last run used, is current. Without a stored choice, the newest is current.

| Key                           | Effect                            |
| ----------------------------- | --------------------------------- |
| type                          | filter                            |
| Enter                         | choose the session                |
| `x`, Backspace, Delete, twice | delete, while the filter is empty |
| Esc                           | close                             |

A session that a run or a chat holds cannot be deleted.

`--session <id>` uses a session for one run only.

In a script:

```bash
/ sessions                # id, title, last activity, messages, current
/ sessions delete <id>
```

The columns are separated by tabs.

## Names

The agent names a session when it is clear what the conversation is about, with 2 to 6 words in your language.

```text
● Named the session · fix the login
```

It names it again when you ask, or when the subject has clearly changed. A single small question gets no name. A session that began with a greeting is named once it has a subject, and the agent is reminded of it at most five times. The agent asks you nothing for this. Renaming does not change the order of the list.

## History

Opening a conversation prints it, so the scroll, search and copy of your terminal work on it. This happens for a session chosen in a list, a task that you open or continue, and a chat in a folder that has one.

It looks as it did live: your messages, the answers, the tool rows, your `!` commands and the lines of schedules and compactions. Ctrl+O shows the thinking and the command output. What was before a [compaction](./compaction) is included. The figures of each run are not.

About the last 2,000 lines are printed, from the start of one of your messages or `!` commands. When none starts there, the cut is inside an answer. The first line then says how much is before:

```text
Earlier: 340 messages · /history
```

```bash
/ history                 # print everything
/ history | less
/ g history               # the global conversation
```

A single run prints no history.

## The global conversation

`/ g` talks in a conversation that belongs to no folder. It has its own sessions, todos and memory.

```bash
/ g what is a monad
/ g sessions
```

It works in the folder where you started `/`, with the `AGENTS.md` files of that folder. An unfinished run is resumed in that folder too.
