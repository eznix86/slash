---
description: Build slash from source, run its checks, add a command, and work on these docs.
---

# Develop

Build and change slash from its source. It is built on [Pi Durable](https://pi.dev/durable) and [Bun](https://bun.sh) 1.5.

```bash
git clone https://github.com/eznix86/slash
cd slash
bun install
bun start explain this project
```

## Checks

```bash
bun run test
bun check
bun lint
bun fmt
```

`scripts/check.sh` installs, checks, builds and runs every test, as the release does.

## Layout

Always import with `~/`. `bunfig.toml` holds the import rules, and `bun lint` checks them. This is what each folder of `src` contains:

| Path                  | Content                                   |
| --------------------- | ----------------------------------------- |
| `main.ts`             | the providers and the start of the binary |
| `kernel.ts`           | reads the action and runs its command     |
| `commands/`           | the commands, and the process of a run    |
| `app.ts`              | what a command works with                 |
| `tasks/`              | background runs and their sockets         |
| `agent/`, `sessions/` | the run, and where it is saved            |
| `auth/`               | sign-in and stored logins                 |
| `models/`             | providers, models and the default model   |
| `machines/`           | the saved machines and SSH                |
| `console/`            | everything drawn or typed                 |
| `jobs/`               | the copy of a job and its delivery        |
| `updates/`            | the signed updates                        |
| `todos/`              | the todo list and its file                |
| `memory/`             | the notes and their files                 |
| `config/`             | names, paths and settings                 |
| `undo/`               | the snapshots and undo                    |
| `sandbox/`            | the experimental sandbox                  |
| `support/`            | locks and signals                         |

## Add a command

1. Add one line to the table in `commands/command-line/words.ts`.
2. Add it to `Action` in `commands/command-line/action.ts` and to `wordAlone` in `commands/command-line/word-actions.ts`.
3. Write `commands/<name>.ts`, which takes `app`, and call it in `kernel.ts`.
4. When it works in a chat, add it to `SLASH_COMMANDS` in `commands/chat/chat-switch.ts`.
5. When it takes arguments, add it to `IN_SCRIPTS` in `commands/command-line/word-actions.ts`.

## These docs

```bash
cd docs
bun install
bun run dev
```

The pages of a version are in one folder, such as `docs/0.x`. For a new version, copy the folder and add one entry to `VERSIONS` in `docs/.vitepress/versions.ts`.

A push to `main` that changes `docs/` publishes the site.
