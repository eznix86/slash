---
description: See what slash needs on your computer, what is good to have, and how much it does at once.
---

# Requirements

slash is one program. It needs no Node, Bun or Docker.

## You need

| What                              | Details                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| macOS or Linux                    | Apple and Intel chips on macOS, arm64 and x64 on Linux. On Windows, use WSL (not tested yet) |
| `bash`                            | slash runs its commands with it                                                              |
| `curl` or `wget`, and `tar`       | for the [install script](./installation#install-script)                                      |
| a [model provider](./providers)   | a subscription, an API key, or your own Ollama                                               |
| on Alpine: `bash` and `libstdc++` | `apk add bash libstdc++`                                                                     |

## Good to have

| What                                       | What it gives you                                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `git`                                      | [undo](./undo), and [background jobs](./background-runs#its-own-copy) that work in their own copy |
| `ssh` with a key                           | work on your [other computers](./machines)                                                        |
| on Linux: `notify-send` and a desktop      | a notification when a background task or a long run is done                                       |
| on Linux: `bubblewrap`, `socat`, `ripgrep` | the [sandbox](./sandbox), on by default once all three are installed                              |

## How much at once

| Thing                                       | Limit            |
| ------------------------------------------- | ---------------- |
| background commands per conversation        | 10               |
| subagents at once                           | 3                |
| terminals open at once                      | 3                |
| tasks running that one conversation started | 5                |
| schedules per conversation                  | 20               |
| shortest schedule interval                  | 1 minute         |
| your `!` commands beside a run              | 5                |
| ended tasks kept                            | 50, see below    |
| runs in the undo store                      | 20               |
| files in a folder that undo covers in full  | 20,000           |
| size of one memory file                     | 8,000 characters |
| size of `AGENTS.md` that is used            | 100 KB           |
| output kept of a background command         | last 32 to 64 KB |

A task whose copy holds changes that were not delivered is kept, also past 50.

## Good to know

- An image over 2000 x 2000 pixels, or about 4.5 MB, is made smaller before the model gets it. Your file does not change.
- Screen readers have little support in terminals. With one, pipe slash, for example `/ <prompt> | cat`. Piped output is complete plain text. To answer questions, set `TERM=dumb` instead and get plain lines.
- slash [asks first](./questions) before a step that is hard to take back. With the [sandbox](./sandbox) on, commands of the agent also reach only the files and sites that it allows. Without it, they run with your rights.
- On Linux with `systemd-coredump`, stop with Ctrl+C. Ctrl+\ can take half a minute, because the system writes a crash dump.
