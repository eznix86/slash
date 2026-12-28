---
description: Add SSH machines, change or remove them, and let the agent work on them.
---

# Machines

The agent can work on other machines over SSH. It chooses the machine for each tool call.

```bash
/ machines
```

The screen lists your machines. You can add, remove, test and mark them there.

## Add a machine

A host is a `Host` name in `~/.ssh/config`, or a new one: `user@host`, or `user@host:2222` with its own port. A new host uses your usual SSH keys and ssh-agent. In the screen you can also give it a short name and a start folder, and mark it as [production](./production).

In a script:

```bash
/ machines add ada@web1.example.com
/ machines remove ada@web1.example.com  # takes the short name, if it has one
/ machines                              # name, host, folder, mark
```

You can also ask the agent:

```text
› add ada@web1.example.com to your machines as web1
```

It shows a form with the host, the name and the start folder. You choose to add it, to add it as production, with or without auto, or not. After a yes it tests the connection and saves the machine. A run without a terminal cannot add one.

Adding tests the connection, not the start folder. If it fails, nothing is saved, and the message says which `ssh` command to run.

When you had no machine before, the agent can use the one it adds from your next message, once no background work runs. A background task sees it when it starts again.

## What is stored

slash saves only the host, name, folder and marks, in `~/.slash/machines.json`. Keys and passwords stay in `~/.ssh` and ssh-agent. slash does not write there and does not change how host keys are checked. It runs `ssh` with `BatchMode`, so it never asks for a password. `SLASH_SSH_CONFIG` names another ssh config file.

## What the agent does there

`bash`, `read`, `write` and `edit`, and the `find` and `grep` of explore subagents, take a `machine`. Without it they work on the [current machine](./current-machine). The agent can use only saved machines. The other machine needs only `sh` and the usual POSIX tools. Calls to one machine share connections, which close when idle and when slash ends.

- A stopped command also stops on the machine, with its children. When the machine does not answer, or one of those programs is still there, slash says that the command may still run there. A program that detaches itself completely, such as a daemon, is not seen.
- A machine that does not answer within 30 seconds, for example when its login shell hangs, is given up. Nothing is run there.
- When a command has ended but a background program still writes, slash reads at most one more second.
- After a lost connection, a command is not sent again. The error says that it may have run.
- `write` keeps the owner and the mode of a file. It refuses what is not a regular file, such as `/dev/null`. For a file of another user, a file whose group a new copy would not get, or a folder that you cannot write in, it writes into the file itself.
- A question names the machine and, when the name differs, its host: `⚠ Run this on web1 (ada@web1.example.com)?`, with `production` beside it for a production machine.

## Change or remove a machine

In `/ machines` you can mark, test and remove a machine. To change its host, name or start folder, ask the agent. The agent can also remove it. A form shows what changes, and you say yes, no, or write a correction. With a new host or folder, the connection is tested before the change is saved.

- The agent cannot change the production marks. Use `/ machines`.
- A new host on an auto machine is saved as production without auto.
- For a production machine the form warns that a removal, a new host or a new name weakens its protection, and names the other entries of the same server that would ask less.
- When the window is too small to show a form, you cannot say yes until it is taller.
- A run without a terminal can do none of this.

When a saved machine is changed or removed while a question about it is open, or while a small model [judges](./production#auto) a command, nothing runs.

## The start folder

On a machine that is not marked as production, the start folder counts as the folder of the conversation, unless it is the home folder or `/`:

- `write`, `edit` and commands that change files inside it are free, also without a terminal.
- A change outside it is asked. For `write` and `edit`, `a` then allows that tool in that folder for the session.
- The [other steps](./questions#what-is-asked) are asked as usual, such as deletes, `sudo`, work thrown away in git and stopped programs. So is a write over an existing file with `>`, `tee`, `cp` or `mv`.

Some cases are less obvious:

- Links are followed on the machine, so a link that leads outside is outside. After `ln` in a command, the later writes of that command are asked.
- Nothing counts as the start folder inside an `ssh` or a container that the command starts there.
- A command that saves into its folder, such as `curl -O`, `wget`, `tar x` or `unzip`, changes that folder.
- A `*` in the last part of a path, as in `*.sh`, counts as its folder. A copy, a move or a `>` onto such a pattern is asked, as is `mv` of one.

On any machine:

- `grep` takes a POSIX extended regular expression, and `find` and `grep` do not apply `.gitignore`.
- A file larger than 50 MB cannot be read with `read`. Use `bash` for it.
- [`/ undo`](./undo) covers files on this computer only.
