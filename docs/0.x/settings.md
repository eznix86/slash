---
description: Look up every setting, its values and its default.
---

# Settings

```bash
/ settings                  # the list
/ settings cost-limit       # show one
/ settings cost-limit 2     # change one
```

One set of settings counts for every folder. In the list, move with ↑ ↓, change with Enter or Space, and close with Esc. In a chat, type `/settings`.

## General

| Name            | What it does                                                    | Values                      | Default     |
| --------------- | --------------------------------------------------------------- | --------------------------- | ----------- |
| `chat`          | `/ <prompt>` stays open as a chat. `--once` runs once           | `on`, `off`                 | `off`       |
| `notifications` | [notifications](./notifications) about finished or waiting work | `on`, `off`                 | `on`        |
| `web-search`    | the [search services](./web#search-services) in use             | a service and `on` or `off` | all on      |
| `updates`       | how slash [updates itself](./installation#update)               | `automatic`, `tell`, `off`  | `automatic` |
| `motion`        | moving signs and flowing text, see [motion](./display#motion)   | `on`, `off`                 | `on`        |

## Models

| Name            | What it does                                                         | Values                    | Default          |
| --------------- | -------------------------------------------------------------------- | ------------------------- | ---------------- |
| `model`         | the [default model](./models)                                        | a connected model         | the built-in one |
| `thinking`      | the [thinking level](./models#thinking) of the default model         | a level of the model      | the model's own  |
| `explore-model` | the model of [explore subagents](./subagents#which-model)            | a model or `conversation` | `conversation`   |
| `worker-model`  | the model of [worker subagents](./subagents#which-model)             | a model or `conversation` | `conversation`   |
| `summary-model` | the model that [shortens long chats](./compaction#the-summary-model) | a model or `conversation` | `conversation`   |

## Safety

| Name            | What it does                                           | Values                      | Default       |
| --------------- | ------------------------------------------------------ | --------------------------- | ------------- |
| `ask-first`     | [ask before risky steps](./questions)                  | `on`, `off`                 | `on`          |
| `judge-model`   | the [judge model](./judge-model)                       | a model, `ask`, `automatic` | `automatic`   |
| `inspect`       | [read packages and scripts](./inspect) before they run | `on`, `off`                 | `on`          |
| `inspect-model` | the model that [reads them](./inspect#who-reads)       | a model, `ask`, `automatic` | `automatic`   |
| `sandbox`       | the [sandbox](./sandbox)                               | `off`, `background`, `on`   | `on` or `off` |

The `sandbox` is `on` by default on macOS, and on Linux once [its three programs](./sandbox) are installed. Else it is `off`.

## Cost and size

| Name           | What it does                                            | Values                   | Default   |
| -------------- | ------------------------------------------------------- | ------------------------ | --------- |
| `cost-limit`   | [dollars per answer](./costs#the-limit) before asking   | an amount, `off`         | `off`     |
| `compact-at`   | context size at which [compaction](./compaction) starts | tokens, `default`        | `default` |
| `compact-idle` | compaction while idle above this size                   | tokens, `default`, `off` | `150K`    |

Write tokens as `300K`, 20K or more. A model without prices never reaches the cost limit.

<a id="from-the-command-line"></a><a id="when-a-change-holds"></a>

## When a change counts

A change counts from the next run. In a chat, most count at once. The default model and chat by default count from the next run, and updates from the next chat. To change the model of the chat you are in, use `/models`.

## More rows in the list

- `Always allowed` shows after you answer `g` to a question. Press Enter on an entry to take it back.
- Enter on `Sandbox` opens [its screen](./sandbox#the-screen).
- `/ setup` asks the main choices again, one at a time.

<a id="sandbox"></a><a id="notifications"></a><a id="motion"></a><a id="themes-and-simple-terminals"></a>

## Other pages

- [Sandbox](./sandbox)
- [Notifications](./notifications)
- [Colors and simple terminals](./display)

::: tip
The old name `risky-actions` still works for `ask-first`. To run a prompt that starts with the word `settings` or `config`, put it in quotes.
:::
