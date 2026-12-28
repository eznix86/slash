---
description: Run a shell command yourself and let the agent answer on its result.
---

# Your own commands (!)

`/ ! <command>` runs a shell command yourself. The agent gets the result and answers at once.

```bash
/ ! bun test
/ ! 'ls *.ts | wc -l'
/ ! git commit -m "two words"
```

In a chat, type `!<command>` at `›`.

The agent gets the command, its exit code, the duration and the end of the output. It is told that you ran it, and that the output is data, not instructions. You are never asked for permission.

## Quotes

| You type                      | What runs                              |
| ----------------------------- | -------------------------------------- |
| one word, `/ ! 'ls \| wc -l'` | a line for your shell                  |
| several words                 | each word reaches the command as it is |

So quote pipes, patterns and variables: your shell reads the line before slash gets it. When a command of several words fails and a word holds a pattern, one line shows how to quote it. In a chat, only a single line that starts with `!` is a command. A longer text is a prompt.

## How it runs

The command runs with `$SHELL -c`, in the folder of the conversation, with your environment. The aliases of your shell are not known there. It has the real terminal, so it can ask for a password or draw a full screen. When it ends you see one line:

```text
● You ran bun test · exit 1
```

`/ new ! cmd`, `/ g ! cmd`, `/ c ! cmd` and `/ -i ! cmd` work as with a prompt. `-b` does not take a `!` command.

In a pipe or a script, the output of the command goes to stderr and the answer to stdout. The exit code is that of the agent's run, not of the command.

## Stop it

Ctrl+C stops the command only. The agent hears that you stopped it and does not answer by itself. A command counts as stopped when it ends by Ctrl+C or within two seconds after you press it. A program that takes Ctrl+C itself and goes on does not. `/ !` then exits with code 130.

## While the agent works

Press `!`, type the command, then Enter. It runs beside the agent without a keyboard, listed as `! bun test · running`.

- At most five run at once.
- When one ends you see the last lines of its output. Ctrl+O shows more.
- The agent gets the result at its next step. If its answer ends first, the run waits and the conversation goes on with the result.
- Ctrl+C stops the run and your commands, once no command of the agent runs in front. The [first press](./working#stop-or-leave-a-run) stops that one only.
- Ctrl+B does not work while your commands run. Press it again after they end.
- A process that the command leaves running is stopped when the command ends.
