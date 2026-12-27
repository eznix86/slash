---
title: Quick start
---

<img class="mark" src="/logo.svg" width="72" height="72" alt="slash logo">

# Quick start

slash is a coding agent for the terminal. You type `/`, then what you want done, in the folder where you work.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/eznix86/slash/main/install.sh | sh
```

Open a new terminal. slash runs on macOS and Linux. See [Installation](./installation) for what the script changes, or to build from source.

## Connect a provider

```bash
/ providers
```

Sign in with a subscription or paste an API key. See [Providers and login](./providers).

You can also skip this step. At the first `/`, slash asks you for a provider and a model, and [who checks commands](./questions#the-judge-model). Then it runs what you typed.

## Ask

```bash
cd ~/code/app
/ explain this project
git diff | / review this change
/ new fix the login
/ ! bun test
```

A run looks like this:

```text
/ in ~/code/app · anthropic/claude-opus-5-6

● Ran a command, read a file ✓
├ Ran ls -la
└ Read package.json

This project is a small web server ...
```

slash answers, saves the session and exits. The next `/` in the same folder goes on with that session.

It can read, write, edit and run commands in the folder, and on the [machines](./machines) you add. It [asks](./questions) before a risky action.

## Read next

- [Working with slash](./working): runs, steering and the last line
- [Chat](./chat): stay at a prompt
- [Background runs](./background-runs): send long work away
- [Undo](./undo): put back the files of a run
- [Command line](./command-line): every word and option
