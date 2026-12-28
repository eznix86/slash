---
description: Turn features on or off and set the model, cost limit, compaction and updates.
---

# Settings

```bash
/ settings
```

There is one set of settings for every folder and the global conversation. [`/ setup`](./installation#run-the-setup-again) asks the main choices again, one at a time.

The list is in groups: General, Models, Safety, and Cost and size. It shows each model by its name and provider, and `same as the conversation` for a model setting of `conversation`.

| Key          | Effect                                  |
| ------------ | --------------------------------------- |
| ↑ ↓          | move                                    |
| Enter, Space | turn a switch on or off, or open a list |
| Esc          | close                                   |

| Name            | What it sets                                                                 | Without a choice |
| --------------- | ---------------------------------------------------------------------------- | ---------------- |
| `chat`          | a `/ <prompt>` answers and then stays open as a chat                         | off              |
| `model`         | the default model, as in `/ models`                                          | the built-in one |
| `thinking`      | the thinking level of the default model                                      | the model's own  |
| `notifications` | a system notification about background work and long runs                    | on               |
| `explore-model` | the model of [explore subagents](./subagents#which-model)                    | `conversation`   |
| `worker-model`  | the model of [worker subagents](./subagents#which-model)                     | `conversation`   |
| `summary-model` | the model that [shortens long conversations](./compaction#the-summary-model) | `conversation`   |
| `ask-first`     | [ask first](./questions) before a step that is hard to take back             | on               |
| `judge-model`   | the model that [judges commands](./questions#the-judge-model)                | `automatic`      |
| `web-search`    | the [search services](./web#search-services) that are on                     | all of them      |
| `sandbox`       | experimental: run commands in a [sandbox](#sandbox)                          | `off`            |
| `cost-limit`    | cost limit per answer in dollars. A model without prices never has one       | off              |
| `compact-at`    | the tokens of context at which [compaction](./compaction) starts             | `default`        |
| `compact-idle`  | compaction while idle above this many tokens                                 | `150K`           |
| `updates`       | how slash [updates itself](./installation#update)                            | `automatic`      |
| `motion`        | moving signs and text that flows in. See [motion](#motion)                   | on               |

## From the command line

```bash
/ settings                        # one name<TAB>value line each, without a terminal
/ settings cost-limit             # one name<TAB>value line, also on a terminal
/ settings chat on
/ settings cost-limit 2
/ settings compact-at 300K
/ settings web-search exa off
```

| Setting            | Values                                                      |
| ------------------ | ----------------------------------------------------------- |
| switches           | `on`, `off`                                                 |
| the model settings | a connected model. All but `model` also take `conversation` |
| `judge-model`      | a connected chat or classifier model, `ask` or `automatic`  |
| `thinking`         | a thinking level of the model                               |
| `cost-limit`       | an amount, or `off`                                         |
| `compact-at`       | tokens such as `300K`, or `default`                         |
| `compact-idle`     | tokens, `default` or `off`                                  |
| `updates`          | `automatic`, `tell` or `off`                                |
| `sandbox`          | `off`, `background` or `on`                                 |
| `web-search`       | a service and `on` or `off`. Keys are added in the list     |

The list of the `Judge model` row in `/ settings` also offers [providers to connect](./questions#the-judge-model). A typed model of a provider that is not connected is refused: run `/ providers` first.

Tokens are 20K or more. An amount over what the model allows changes nothing.

Exactly two words after `settings` are read as a name and a value, and one setting name alone as a question. In a chat, `/settings <name>` and `/settings <name> <value>` do the same. Quote a prompt of this shape that starts with `settings` or `config`.

The old name `risky-actions` still works for `ask-first`. `explore-model` and `worker-model` replace `subagent-model`. A saved `subagent-model` still counts for each of them until you set that one.

Once you answered [`g`](./questions#your-answer) to a question, `/ settings` has one more row, `Always allowed`. Choose it and press Enter on an entry to take it back.

The details are not a setting: Ctrl+O [shows them](./working#details).

## Motion

`motion` is on by default. With `/ settings motion off`, nothing on the screen moves. The sign before the activity line stays as it is, the time in that line changes once each second, and text comes in whole pieces as soon as it arrives. `TERM=dumb` has no motion either.

## Themes and simple terminals

slash picks its colors for a light or a dark background. When it starts a chat, a prompt, a list or the first guide, it asks the terminal for its background color. A command that only prints does not ask. A terminal that does not answer this is read from `COLORFGBG`, and without that slash takes a dark background. To ask, slash needs a terminal for the keyboard, the output and the messages. A command with `!`, a pipe and a background job do not ask.

When `COLORTERM` is not set, these names of `TERM` mean 16 colors: `xterm`, `linux`, `screen`, `ansi`, `vt100`, `vt220`, `rxvt` and names that end in `-16color`. Such a terminal gets bold, dim, reverse and its own 16 colors. Every other name gets 256 colors.

With `TERM=dumb`, lists are printed as plain text, with one line that says what to type to change them. A chat needs a full terminal: type `/ <prompt>` instead, it goes on in the same conversation.

A question of the agent is printed as plain lines. Type the answer and press Enter:

| Question | What to type                                                                                |
| -------- | ------------------------------------------------------------------------------------------- |
| approval | one of the letters on the last line. `n` can have a reason: `n use the other branch`        |
| choice   | the number, or numbers with commas when more than one is allowed. `0` is for your own words |
| cost     | `y` or `n`                                                                                  |

An empty or unknown answer asks again. Text that you typed before the question does not count. A paste of more than one line answers nothing. Ctrl+D answers no, and Ctrl+C stops the run.

`NO_COLOR` turns the colors off.

## Sandbox

`sandbox` is experimental and off by default. `on` runs the `bash` commands of the agent in [the sandbox](./questions#sandbox), and `background` only those of `/ -b` jobs. You can add [your own rules](./questions#your-own-rules) for sites and files.

These work outside the sandbox only:

| Where    | What                                                                   |
| -------- | ---------------------------------------------------------------------- |
| anywhere | `docker`                                                               |
| anywhere | `git clone` into the project, `git config`, `git remote add`           |
| anywhere | `sed -i` outside the project, `git add` in a subfolder of a repository |
| macOS    | `ps`                                                                   |
| Linux    | `git add -A` and `git add .`. Name the files                           |
| Linux    | reaching a server that an earlier command started                      |

On macOS, a command reaches servers on your own computer without a question. On Linux, a hidden secret looks like a missing file, and what a command writes into a hidden folder is lost.

## When a change holds

A change holds from the next run. In a chat, `motion`, `notifications`, `sandbox`, `explore-model`, `worker-model`, `summary-model`, `ask-first`, `judge-model`, `cost-limit`, `compact-at`, `compact-idle`, `web-search` and the `thinking` of the model of the chat count at once. `updates` counts from the next chat. The chat keeps its model, so use `/models` to change it there.

With `chat` on, `--once` asks for a single run. A run is also single when stdin, stdout or stderr is not a terminal, in a script, with `-b` and with a `!` command.

## Notifications

With `notifications` on, you are told when a background task or a scheduled run finishes or fails, when a background task asks you a question, and when a background task that you do not watch starts to wait for its next schedule. Schedules that are due together give one notification. The last single time of a background task gives only the notification of the task. A task that you stop, or that is open on a screen, sends no task notification. When a screen showed you the end of the last run, the task sends none when it closes later.

You are also told when a run that you watch in the terminal finishes or fails after more than 10 seconds. In a chat, each answer counts. A run that you stop or send to the background is not told. A run without a terminal, a run of a `!` command and a compaction are not told.

The title of a notification is the [name of the session](./sessions#names), or your message while it has no name. A scheduled run has the title of its schedule. The second line says what happened and names the folder, or `global`:

```text
Compare the login options
Waits for you · website
```

A background job that reports says the first line of its report in place of the folder.

On macOS it is a system notification from an app named Slash, with the logo of slash. slash makes this app in `~/.slash/notifier` at the first notification. macOS asks once whether Slash may send notifications. Allow it there, or later in System Settings, under Notifications, Slash. Until you allow it, macOS does not show the notifications of Slash. The first notification is also sent without the app, so you still get it. When the app cannot be made or opened, notifications are sent without it and without the logo. slash tries to make it again after a day.

On Linux it is sent with `notify-send`, with the logo of slash. Nothing is shown when that program is missing, so there is no logo without `notify-send`.
