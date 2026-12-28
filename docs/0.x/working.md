---
description: Run a prompt, write to the agent while it works, stop or leave a run, and see what it changed.
---

# Working with slash

Give slash a task in the folder of your project. It works, shows each step and gives your shell back.

```bash
/ add a test for the date parser
/ new explain the build    # the same, in a new session
```

To give it a file or a picture, name its path: `/ what is wrong in ~/Desktop/screen.png`.

One prompt and its answer are a run. To stay at a prompt instead, open a [chat](./chat).

## A run

A run starts with the folder and the model:

```text
/ in ~/code/app · anthropic/claude-opus-5-6
```

It goes on with the current [session](./sessions) of the folder, so the agent remembers what you said before. Each step shows as a row, and an edit shows the lines that changed:

```text
● Edited src/cart.ts +2 -1
│ 41    const items = cart.items;
│ 42 -  return items.length;
│ 42 +  const sum = add(items);
│ 43 +  return round(sum);
```

<a id="steer-a-run"></a>

## Write to the agent

Press `/` while the agent works, type, and press Enter. It reads your message at its next step.

| Key         | Effect                                       |
| ----------- | -------------------------------------------- |
| Enter       | send                                         |
| Enter again | send now: the running command goes on behind |
| Tab         | send, to be taken after the present answer   |
| Esc         | close the line without sending               |

When a run stops or fails, a `Not sent:` line shows what the agent did not get.

Press `!` instead of `/` to run a [command of your own](./your-commands#while-the-agent-works).

## Stop or leave a run

| Key    | Effect                                              |
| ------ | --------------------------------------------------- |
| Esc    | stop the running command, else the answer           |
| Ctrl+C | the same                                            |
| Ctrl+B | send the run to the [background](./background-runs) |

The first press stops only the command or [subagent](./subagents) that the agent waits for, and the agent goes on:

```text
Stopped 1 command · again stops the answer
```

Press again within 3 seconds to stop the whole answer. With no command running, the first press stops the answer.

## Close the terminal

<a id="two-processes"></a>

You can close the terminal while a run works. It goes on as a [background run](./background-runs), and `/ tasks` finds it. A chat that only waits at `›` ends with its terminal. Pipes and scripts do not go on like this.

## What a run changed

A run that changed files ends with their list:

```text
● 3 files changed +64 -12 · / undo takes it back
  src/cart.ts +22 -8
  test/cart.test.ts new +40
  README.md +2 -4
```

[`/ undo`](./undo) takes them back. In a chat the command is `/undo`. The list is left out when slash is not sure of it, for example in a folder where [undo keeps no snapshot](./undo#folders-without-a-snapshot).

<a id="details"></a><a id="the-last-line"></a>

To see each command with its output, press Ctrl+O. See [Read the output](./output).

## Pipes and scripts

```bash
git diff | / review this change
/ summarize the changelog > summary.md
/ fix the lint errors </dev/null
```

- The answer goes to stdout, everything else to stderr.
- A script with nothing to pipe adds `</dev/null`. Without it, the prompt waits for stdin to end.
- Nothing waits for you without a terminal. A step that [needs your yes](./questions) is not done.

The exit code is 0 for an answer, 1 for a failed run and 130 for a stopped one.
