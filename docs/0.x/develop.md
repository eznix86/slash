# Develop

slash is built on [Pi Durable](https://pi.dev/durable) and [Bun](https://bun.sh) 1.5.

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

## Layout

Each folder in `src` may import only the folders below it in this table. `bun lint` checks this. Always import with `~/`.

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
| `todos/`              | the todo list and its file                |
| `memory/`             | the notes and their files                 |
| `config/`             | names, paths and settings                 |
| `support/`            | locks and signals                         |

`agent/` and `sessions/` do not import each other. `tasks/` does not import `console/`.

## Add a command

1. Add one line to the table in `commands/command-line/words.ts`.
2. Add it to `Action` in `commands/command-line/action.ts` and to `wordAlone` in `commands/command-line/word-actions.ts`.
3. Write `commands/<name>.ts`, which takes `app`, and call it in `kernel.ts`.

## These docs

```bash
cd docs
bun install
bun run dev
```

The pages of a version are in one folder, such as `docs/0.x`. For a new version, copy the folder and add one entry to `VERSIONS` in `docs/.vitepress/versions.ts`.

A push to `main` that changes `docs/` publishes the site.
