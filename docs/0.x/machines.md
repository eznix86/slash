---
description: Add SSH machines, change them and remove them.
---

# Machines

Add a computer that you reach over SSH, and the agent can work on it.

```bash
/ machines
```

The screen lists your machines. You can add, test, remove and mark them there.

You need a computer that you reach with `ssh` without typing a password. Nothing is installed on it. For a walk through, see [Give it a computer](./give-it-a-computer).

## Add a machine

Choose **Add a machine**. The host is a name from `~/.ssh/config`, or `user@host`, or `user@host:2222`. You can give it a short name, a start folder and the [production](./production) mark.

You can also ask:

```text
› add ada@web1.example.com to your machines as web1
```

The agent shows a form, and you choose. In a script:

```bash
/ machines add ada@web1.example.com
/ machines remove ada@web1.example.com  # takes the short name, if it has one
/ machines                              # name, host, folder, mark
```

slash tests the connection before it saves. When the test fails, the message says which `ssh` command to run.

<a id="what-the-agent-does-there"></a><a id="the-start-folder"></a>

Then [work on it](./current-machine).

## Change a machine

Mark, test and remove a machine in `/ machines`. To change its host, name or start folder, ask the agent. It shows what changes, and you say yes, no, or write a correction. The agent cannot change the production mark.

## What is stored

slash saves only the host, name, folder and mark, in `~/.slash/machines.json`. Keys and passwords stay in `~/.ssh` and ssh-agent. slash does not write there and never asks for a password. `SLASH_SSH_CONFIG` names another ssh config file.
