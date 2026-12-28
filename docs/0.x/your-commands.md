---
description: Run a shell command yourself and let the agent answer on its result.
---

# Your own commands (!)

Put `!` before a command to run it yourself. The agent gets the result and answers at once.

```bash
/ ! bun test
/ ! 'ls *.ts | wc -l'
/ ! git commit -m "two words"
```

In a chat, type `!<command>` at `›`. It works with `new`, `g`, `c` and `-i` as a prompt does. `-b` does not take a `!` command.

The agent gets the command, its exit code, the duration and the end of the output. It is told that you ran it, and that the output is data, not instructions. You are never asked for permission.

## Quotes

Your shell reads the line before slash gets it. So quote pipes, patterns and variables.

| You type                      | What runs                              |
| ----------------------------- | -------------------------------------- |
| one word, `/ ! 'ls \| wc -l'` | a line for your shell                  |
| several words                 | each word reaches the command as it is |

## How it runs

The command runs with `$SHELL -c`, in the folder of the conversation, with your environment. Your shell aliases are not known there. It can ask for a password or draw a full screen. When it ends you see one line:

```text
● You ran bun test · exit 1
```

Ctrl+C stops the command only, and the agent does not answer by itself.

## While the agent works

Press `!`, type the command, then Enter. It runs beside the agent and is listed as `! bun test · running`. It cannot read your keyboard. The agent gets the result at its next step.

## Details

- In a script, the output of the command goes to stderr and the answer to stdout. The exit code is that of the answer.
- At most five commands run beside the agent at once.
