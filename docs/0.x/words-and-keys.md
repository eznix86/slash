---
description: Look up every word you can type after / and every key.
---

# Words and keys

## Words

A word goes after `/` in your shell, or after `/` in a chat: `/ todos` and `/todos`. A `first` word takes a prompt after it. An `alone` word is the whole input, so `/ models are slow, why` is a prompt.

| Word, short forms                          | Where     | In a chat | What it does                                                              |
| ------------------------------------------ | --------- | --------- | ------------------------------------------------------------------------- |
| `new`, `n`                                 | first     | yes       | start a new session                                                       |
| `chat`, `c`                                | first     | no        | chat, as `-i`                                                             |
| `global`, `g`                              | first     | yes       | the conversation of no folder. In a chat, also leaves it                  |
| `b`                                        | first     | yes       | run in the [background](./background-runs). Alone, list the tasks         |
| `sessions`, `session`, `s`                 | alone `g` | yes       | [choose a session](./sessions)                                            |
| `history`                                  | alone `g` | yes       | print the whole conversation                                              |
| `todos`, `todo`, `t`                       | alone `g` | yes       | the [todo list](./todos)                                                  |
| `undo`                                     | alone `g` | yes       | [undo](./undo) the files of the last run                                  |
| `usage`, `insight`                         | alone `g` | yes       | the [usage report](./costs#usage-report)                                  |
| `compact`                                  | alone `g` | yes       | [shorten](./compaction) a long chat. `/compact <words>` says what to keep |
| `sandbox`, `blocked`                       | alone `g` | yes       | the [sandbox](./sandbox): rules and what it blocked                       |
| `memory`, `memories`                       | alone `g` | yes       | the [memory](./memory)                                                    |
| `settings`, `setting`, `config`, `configs` | alone `g` | yes       | the [settings](./settings)                                                |
| `tasks`, `task`                            | alone     | yes       | [background tasks](./background-runs)                                     |
| `cron`                                     | alone     | yes       | [schedules](./schedules)                                                  |
| `models`, `model`, `m`                     | alone     | yes       | [choose the default model](./models)                                      |
| `providers`, `provider`, `p`               | alone     | no        | [connect a provider](./providers)                                         |
| `setup`                                    | alone     | no        | [run the setup again](./installation#run-the-setup-again)                 |
| `machines`, `machine`                      | alone     | yes       | [machines](./machines) over SSH                                           |
| `update`                                   | alone     | yes       | [update slash](./installation#update)                                     |
| `help`, `h`                                | alone     | yes       | show the help                                                             |
| `exit`, `quit`                             | chat      | yes       | leave a chat                                                              |

`alone g` means that `g` can go before it: `/ g todos` shows the global list. First words combine, as in `/ g n fix it`. Case does not matter.

## During a run

| Key             | What it does                                                      |
| --------------- | ----------------------------------------------------------------- |
| `/`             | [write to the agent](./working#steer-a-run)                       |
| `!`             | [run your own command](./your-commands#while-the-agent-works)     |
| Enter           | [send a queued message now](./background-work#send-a-message-now) |
| Ctrl+Enter, Tab | on a line you write: send now, or after the answer                |
| Ctrl+O          | open or close the [details](./output#details)                     |
| Ctrl+T          | next [thinking level](./models#thinking)                          |
| Ctrl+B          | send the run to the [background](./background-runs)               |
| ↓               | open the [list of work](./background-work#the-activity-bar)       |
| Esc, Ctrl+C     | [stop](./working#stop-or-leave-a-run)                             |
| Ctrl+Z          | pause the screen. `fg` brings it back                             |

After the sandbox blocked something in a chat, ↓ on the empty line selects `blocked by the sandbox`, and Enter opens it.

## Editing a line

| Key                       | What it does                        |
| ------------------------- | ----------------------------------- |
| ← →                       | move                                |
| Alt+B, Alt+F              | move by a word                      |
| Home, End, Ctrl+A, Ctrl+E | go to the start or end              |
| Ctrl+W, Alt+Backspace     | delete a word                       |
| Ctrl+U                    | delete from the cursor to the start |

## In a list

| Key                           | What it does                                         |
| ----------------------------- | ---------------------------------------------------- |
| ↑ ↓, Ctrl+P, Ctrl+N           | move                                                 |
| Enter                         | choose or open                                       |
| letters                       | filter the list, small typos are fine                |
| `x`, Backspace, Delete, twice | remove, in lists that can, while the filter is empty |
| Esc                           | close                                                |

Lists with more keys: [sessions](./sessions#the-list), [tasks](./background-runs#the-list-of-tasks), [todos](./todos#the-list), [memory](./memory#your-notes), [schedules](./schedules#list-and-remove), [undo](./undo), [settings](./settings), [sandbox](./sandbox#the-screen).

## At a question

| Key         | What it does                                         |
| ----------- | ---------------------------------------------------- |
| `y`         | yes, once                                            |
| `a`         | yes, for the rest of the session                     |
| `g`         | yes, in every project                                |
| `n`         | no, with a reason                                    |
| ↑ ↓, Enter  | choose an answer                                     |
| Space       | mark an answer, when you can pick several            |
| Ctrl+O      | show a long command                                  |
| Esc, Ctrl+C | [close the question](./questions#stop-at-a-question) |

## In a terminal visit

Ctrl+] leaves the program running and goes back. When the program has ended, Enter goes back.
