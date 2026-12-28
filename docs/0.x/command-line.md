---
description: Look up the options, words and exit codes of the slash command, also for scripts.
---

# Command line

```bash
/ [options] <prompt>
```

The prompt can also come from stdin. `/` alone shows the help, with the commands in groups: Start, Look back, Set up, In scripts, Options and While it works. In a terminal with no provider connected, it asks for one first. The examples use the [alias](./installation#what-is-in-each-shell) `/`. The program is `slash`.

```bash
/ explain this project
git diff | / review this change
/ new fix the login
/ g what is a monad
/ -b run the slow test suite and fix it
/ -i fix the tests
/ ! bun test
/ --model haiku a question
```

## Options

| Option              | Effect                                    |
| ------------------- | ----------------------------------------- |
| `-i, --interactive` | chat: ask again after each answer         |
| `-b, --background`  | run in the background, then see `tasks`   |
| `--new`             | start a new session                       |
| `--session <id>`    | use this session for this run             |
| `--model <id>`      | use this model once, as id or provider/id |
| `--once`            | run once, even when chat by default is on |
| `-h, --help`        | show the help                             |
| `-v, --version`     | show the version                          |

Put options before the prompt. They can also stand before the first words.

## Words

A `first` word can have a prompt after it. An `alone` word counts only when it is the whole input, so `/ models are slow, why` is a prompt.

| Word, or its short forms                   | Where | Effect                                                                 |
| ------------------------------------------ | ----- | ---------------------------------------------------------------------- |
| `new`, `n`                                 | first | start a new session. Without a prompt, chat                            |
| `chat`, `c`                                | first | chat, as `-i`                                                          |
| `global`, `g`                              | first | the global conversation. Without a prompt, chat                        |
| `b`                                        | first | run in the background, as `-b`. Alone, `tasks`                         |
| `tasks`, `task`                            | alone | [background runs](./background-runs)                                   |
| `cron`                                     | alone | [schedules](./schedules)                                               |
| `sessions`, `session`, `s`                 | alone | [choose a session](./sessions)                                         |
| `history`                                  | alone | print the whole conversation                                           |
| `todos`, `todo`, `t`                       | alone | the [todo list](./todos)                                               |
| `usage`, `insight`                         | alone | the [usage report](./usage)                                            |
| `undo`                                     | alone | [undo](./undo) the files of the last run                               |
| `models`, `model`, `m`                     | alone | [choose the default model](./models)                                   |
| `memory`, `memories`                       | alone | the [memory](./memory)                                                 |
| `machines`, `machine`                      | alone | the [machines](./machines) reached over SSH                            |
| `providers`, `provider`, `p`               | alone | [connect or disconnect a provider](./providers)                        |
| `setup`                                    | alone | [choose your models, step by step](./installation#run-the-setup-again) |
| `settings`, `setting`, `config`, `configs` | alone | the [settings](./settings)                                             |
| `sandbox`, `blocked`                       | alone | the [sandbox](./sandbox): what it blocked, and your rules              |
| `compact`                                  | alone | [summarize](./compaction) a long conversation                          |
| `update`                                   | alone | [update slash](./installation#update) now                              |
| `help`, `h`                                | alone | show the help                                                          |

First words combine: `/ g n fix it`. `/ g s` lists the global sessions and `/ g t` the global todos. Of the `alone` words, `g` goes only before `sessions`, `history`, `usage`, `todos`, `undo`, `memory`, `settings`, `sandbox` and `compact`. Before another one, the text is a prompt. Case does not matter.

Quotes make a word text: `/ "new login page"`. The shell still reads quotes, so put quotes around a prompt that has `'` in it.

`/ ! <command>` [runs a command yourself](./your-commands).

## For scripts

`settings`, `sessions`, `todos`, `memory`, `cron`, `tasks`, `providers`, `models`, `machines`, `sandbox` and `undo` print plain text when stdin, stdout or stderr is not a terminal.

| Command                     | Effect                  |
| --------------------------- | ----------------------- |
| `/ sessions delete <id>`    | delete one session      |
| `/ tasks read <n>`          | read one background run |
| `/ tasks stop <n>`          | stop one background run |
| `/ undo --yes`              | undo the last run       |
| `/ undo --yes --older`      | undo the run before it  |
| `/ undo back --yes`         | take the last undo back |
| `/ cron remove <id>`        | remove one schedule     |
| `/ machines add <host>`     | add a machine           |
| `/ machines remove <name>`  | remove a machine        |
| `/ todos add <text>`        | add a todo              |
| `/ todos done <id>`         | check off a todo        |
| `/ todos remove <id>`       | remove a todo           |
| `/ settings <name> <value>` | change a setting        |
| `/ sandbox on`              | or `background`, `off`  |

## Exit codes

| Code | Meaning                                                   |
| ---- | --------------------------------------------------------- |
| 0    | success                                                   |
| 1    | the run failed                                            |
| 130  | stopped with Esc or Ctrl+C                                |
| 141  | the reader closed the pipe, as in `/ sessions \| head -1` |

When the reader closes the pipe, a command ends without an error. A run stops as if you pressed Ctrl+C, and its session stays.
