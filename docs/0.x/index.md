---
title: Quick start
description: Install slash, let it fix a bug, take the fix back, and send work to the background. About five minutes.
---

<img class="mark" src="/logo.svg" width="72" height="72" alt="slash logo">

# Quick start

In about five minutes you let slash fix a bug, take the fix back, and send work to the background. You need a project with `git` and an account with a model provider. See the [requirements](./limits).

## 1. Install

```bash
curl -fsSL https://raw.githubusercontent.com/eznix86/slash/main/install.sh | sh
```

Open a new terminal. slash runs on macOS and Linux, and is open source under the MIT license. See [Installation](./installation) for what the script changes.

## 2. Connect a model

```bash
/ providers
```

Sign in with a subscription, paste an API key, or choose Ollama. Then choose a model. See [Providers and login](./providers). On the first start, `/` alone [guides you through it](./installation#first-start).

At the first start slash also asks [who checks commands](./questions#the-judge-model). Press Enter to take the first row.

## 3. Fix something

Go to a project of yours and ask:

```bash
cd ~/code/shop
/ find one small bug here and fix it
```

slash reads, edits and checks. It shows each changed line, then you are back in your shell:

```text
● Edited src/price.ts +1 -1
│  3 -   for (let i = 1; i < prices.length; i++) sum += prices[i]!;
│  3 +   for (let i = 0; i < prices.length; i++) sum += prices[i]!;

Fixed. total in src/price.ts skipped the first price because
its loop started at index 1.

● src/price.ts changed +1 -1 · / undo takes it back
```

Before a step that is hard to take back, such as a push, it [asks first](./questions). Press `y` or `n`.

::: tip
Put quotes around a prompt with a `'` in it: `/ "why doesn't it work"`. In bash, also around one with `*` or `?`.
:::

## 4. Take it back

```bash
/ undo
```

It lists what the last run changed. Press Enter, and the files are as they were. See [what undo covers](./undo#what-is-covered).

## 5. Hand over work

```bash
/ -b write tests for src and run them
```

The job works in its own copy of the project, so you can go on. Look at it when you like:

```bash
/ tasks
```

You get a notification when it is done or needs an answer. The new tests are then in your folder. See [Background tasks](./background-runs).

## While it works

| You                | Effect                                                             |
| ------------------ | ------------------------------------------------------------------ |
| `/`, text, Enter   | [write to the agent](./working#steer-a-run). Enter again sends now |
| Esc or Ctrl+C      | [stop](./working#stop-or-leave-a-run) the command, then the answer |
| Ctrl+B             | send the run to the [background](./background-runs)                |
| close the terminal | the run goes on. `/ tasks` finds it                                |

## Next

- [Give it a computer](./give-it-a-computer): let it check a server
- [Working with slash](./working): runs, steering, pipes and scripts
- [Chat](./chat): stay at a prompt with `/ -i`
- [Command line](./command-line): every word and option
