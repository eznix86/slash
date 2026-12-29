---
description: Look up the options, script commands and exit codes of the slash command.
---

# Command line

```bash
/ [options] <prompt>
```

For example:

```bash
/ explain this project
git diff | / review this change
/ new fix the login
/ -b run the slow test suite and fix it
/ ! bun test
/ --model haiku a question
```

`/` alone shows the help. The examples use the [alias](./installation#what-is-in-each-shell) `/`. The program is `slash`.

## Options

| Option              | What it does                              |
| ------------------- | ----------------------------------------- |
| `-i, --interactive` | chat: ask again after each answer         |
| `-b, --background`  | run in the background, then see `tasks`   |
| `--new`             | start a new session                       |
| `--session <id>`    | use this session for this run             |
| `--model <id>`      | use this model once, as id or provider/id |
| `--once`            | run once, even when `chat` is on          |
| `-h, --help`        | show the help                             |
| `-v, --version`     | show the version                          |

Put options before the prompt. `-b` cannot go with `-i`, `--session` or a `!` command.

## Words

`/ sessions`, `/ todos` and `/ settings` are words, not prompts. [Words and keys](./words-and-keys#words) lists them all.

Quotes make a word part of a prompt: `/ "new login page"`. Also quote a prompt that has `'` in it, as your shell reads quotes.

`/ ! <command>` [runs a command yourself](./your-commands).

## For scripts

Lists such as `/ sessions`, `/ tasks`, `/ todos` and `/ settings` print plain text in a script or a pipe.

| Command                     | What it does            |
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
| `/ sandbox off`             | or `on`, `background`   |

## Exit codes

| Code | Meaning                                                   |
| ---- | --------------------------------------------------------- |
| 0    | success                                                   |
| 1    | the run failed                                            |
| 130  | stopped with Esc or Ctrl+C                                |
| 141  | the reader closed the pipe, as in `/ sessions \| head -1` |
