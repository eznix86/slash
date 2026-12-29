---
description: See what slash asks before it does, which key to press, and what runs without asking.
---

# slash asks first

slash works on its own, and stops to ask you before a step that is hard to take back:

```text
⚠ Run this command?

  git push origin main

  It pushes to a remote.

y once · a in this session · g everywhere · n no
```

Press `y` to let it run, or `n` to refuse. The work waits for you.

<a id="your-answer"></a><a id="answer-keys"></a>

## Your answer

| Key | Answer                                                   |
| --- | -------------------------------------------------------- |
| `y` | yes, this once                                           |
| `a` | yes, and do not ask again in this session                |
| `g` | yes, and do not ask again in any project                 |
| `n` | no. You can say why, and the agent looks for another way |

Sometimes `a` and `g` allow more than the command on the screen. A line above the keys then says what, such as `a and g allow: write in ~/notes`. They are not offered for every question: [what `a` covers](./asked-rules#what-a-covers) says when.

A question takes a key after a short pause without typing. If you were writing a message, send or clear it first. Ctrl+O shows all of a long command.

To take back a `g`, open `/ settings`, choose `Always allowed` and press Enter on the entry.

<a id="what-is-asked"></a>

## What is asked

slash asks before the agent:

- deletes or writes over files that git cannot bring back, or deletes many files
- pushes, publishes or deploys, or changes infrastructure
- throws away or rewrites work in git
- changes things outside your folder, or uses `sudo`
- stops a program that it did not start, or runs a downloaded script
- empties a database, or erases a disk
- works on a [production machine](./production)
- shows [private data](./asked-rules#private-data), such as keys and `.env` files
- writes into `.git`, or changes slash itself

The [judge model](#the-judge-model) checks the commands that these rules do not settle, and can ask too. [Packages and scripts](./inspect) are read before they run. To turn asking off, set `Ask first` to off in the [settings](./settings). Production still asks.

<a id="what-it-does-on-its-own"></a><a id="obvious-reads"></a>

## What runs without asking

slash reads, searches and edits your project without asking. An obvious read such as `ls`, `cat` or `git status` runs at once. Tests and builds usually run too. In your project, [`/ undo`](./undo) takes back what a run changed.

::: tip
When you do not know a script or a program, ask the agent what it does before you say yes.
:::

## The judge model

A small model checks the commands that are not obvious reads. It is called the judge. At the first start, slash asks which model to use. Press Enter to take the first one.

To change it, run `/ settings judge-model`. See [the judge model](./judge-model) for what to choose and what it costs.

<a id="other-questions"></a>

## Other questions

The agent can ask you to choose between a few answers. Use ↑ ↓ and Enter, or choose `Something else` and write your own. When you can pick several, Space marks each one.

With a [cost limit](./costs#the-limit), slash also asks before it goes on with an answer that has cost more.

## Stop at a question

Press Esc or Ctrl+C to close a question. An approval is then refused, a choice gets no answer, and the agent goes on. Press again within 3 seconds to [stop the answer](./working#stop-or-leave-a-run). While you write a reason or your own answer, Esc goes one step back.

## When nobody can answer

A [background task](./background-runs) waits for you, and is `waiting for you` in `/ tasks`, except [for the sandbox](./sandbox#when-something-is-blocked). In a script or a pipe, nothing waits: what needs your yes is not done.

<a id="sandbox"></a><a id="your-own-rules"></a><a id="in-the-sandbox"></a>

## Limit what commands reach

The [sandbox](./sandbox) sets which files and sites the commands of the agent can use. It is on by default on macOS, and on Linux once [its programs](./limits#good-to-have) are installed.

<a id="details"></a><a id="private-data"></a><a id="asked-each-time"></a><a id="what-a-covers"></a><a id="commands-that-are-hard-to-read"></a><a id="other-machines"></a>

## The exact rules

[What is asked, exactly](./asked-rules) lists private files, what `a` covers and the rules for other machines.
