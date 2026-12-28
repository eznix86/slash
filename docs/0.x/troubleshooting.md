---
description: Find the fix for a message or a problem, and how to report one.
---

# Troubleshooting

| What you see                                                                | What to do                                                                               |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `command not found: slash`                                                  | add `~/.local/bin` to your [PATH](./installation#when-the-command-is-not-found)          |
| `no matches found` from zsh                                                 | use the [alias with `noglob`](./installation#what-is-in-each-shell)                      |
| the shell waits after a `'`                                                 | put [quotes around the prompt](./installation#what-is-in-each-shell)                     |
| `Waiting for the piped text to end`                                         | stdin is piped. In a script with nothing to pipe, add `</dev/null`                       |
| the model list is offered at a run                                          | the provider of your model is not [connected](./providers)                               |
| a run without a terminal stops at the model                                 | run `/ models` once in a terminal                                                        |
| an action that needs your yes is not done                                   | there is no terminal to [ask](./questions) on. Run it in a terminal                      |
| `Ctrl+B` does nothing in a run                                              | the [second process](./working#two-processes) did not start. A line says so              |
| `Ctrl+B waits until your command has ended`                                 | press Ctrl+B again when your `!` command has ended                                       |
| nothing to undo                                                             | [`git` is missing](./undo), or the run changed nothing that is covered                   |
| adding a machine fails                                                      | run the `ssh` command that the message names, and fix the login there                    |
| `The release is not signed` or `The signature of the download is not right` | nothing was installed. Try `/ update` later. If it stays, [report it](#report-a-problem) |
| `(still closing the session)` after an error                                | wait until it is closed. The error before it is the reason                               |
| a schedule did not run                                                      | schedules run only while their [chat is open](./schedules#they-need-an-open-chat)        |
| an Ollama model forgets the start                                           | raise its [context](./providers#ollama)                                                  |

## Linux

`Error loading shared library libstdc++.so.6` on Alpine: run `apk add libstdc++`.

No command runs on Alpine: run `apk add bash`.

No notification: install `notify-send` (package `libnotify-bin` on Debian, `libnotify` on Alpine). A server without a desktop shows none.

## Damaged files

slash names a damaged file and does not overwrite it. See [Files](./files#damaged-files).

## Report a problem

Open an issue at [github.com/eznix86/slash](https://github.com/eznix86/slash/issues). Do not paste keys or the content of `auth.json`.
