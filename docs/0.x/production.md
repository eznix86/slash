---
description: Mark a machine as production so that slash asks before it changes anything there.
---

# Production and auto

Mark a machine as production, and slash asks before it changes anything there.

Set the mark when you add the machine, or later in the menu of the machine in `/ machines`.

| Mark             | Effect                                                          |
| ---------------- | --------------------------------------------------------------- |
| none             | the [usual rules](./questions)                                  |
| production       | asks before each command, write and edit                        |
| production, auto | a small model checks commands, and asks you when it is not sure |

The list of a script shows `production` or `production auto`.

## The production rules

- slash asks before each `bash`, `write` and `edit`, also with `Ask first` off. Only `y` allows it, once.
- Without a terminal they are refused. Reading works.
- slash also asks, with asking off too, before a command connects to a production machine with `ssh`, `ssh-copy-id`, `sftp`, `scp` or `rsync`, also through `-o HostName=`. While a machine is marked, it asks as well when the host is not known before the command runs, such as `ssh "$HOST"`.
- The rules also hold in a [terminal](./terminals#production-in-a-terminal).

Two entries are the same server when they name the same host, or when `ssh` leads them to the same address and port, also by another name. A name that cannot be looked up is compared only as written, so another name of the same server may not be recognized. A server is production when one of its entries is.

## Auto

With auto, a small model checks each `bash` command on the machine, so that you are not asked about a command that only reads. The agent names the model that judges, such as Haiku.

A command goes this way:

1. The [usual rules](./questions) judge it first, also with asking off. When they find something, or the command cannot be read, you are asked. No model is called.
2. Else the small model judges. It gets the machine name, the start folder and the command, and nothing of the conversation. With `judge-model` set to `ask`, no model is called and you are asked.
3. When it says safe, the command runs, and its row shows it: `Ran on web1 · df -h · haiku-5-5: safe ✓`.
4. In every other case you are asked, and the question says why. This holds too when no model is named, when it does not answer within 20 seconds, and when the request fails. Without a terminal the command is refused.

For auto, a command also counts as not readable when a shell or an interpreter runs what it is fed, when a program name is made while it runs, or when a word has escape codes in `$'…'`. An earlier answer of `a` does not count here.

Auto is only for `bash` with that machine. `write`, `edit`, a terminal, and `ssh`, `scp` or `rsync` from this computer are asked as before. When another entry for the same server is production without auto, every command is asked. So it is when slash cannot tell whether such an entry is the same server, for example because a name is not found.

The cost of the model counts in the cost of the run and toward the cost limit.

::: tip
Auto saves you questions, and a small model is not always right. The text of a command can also mislead it. For a machine where each command matters, mark it as production without auto.
:::
