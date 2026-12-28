---
description: Mark a machine as production so that slash asks before it changes anything there.
---

# Production and auto

Mark a [machine](./machines) as production, and slash asks before it changes anything there. Set the mark when you add it, or later in `/ machines`.

| Mark             | Effect                                                          |
| ---------------- | --------------------------------------------------------------- |
| none             | the [usual rules](./questions)                                  |
| production       | asks before each command, write and edit                        |
| production, auto | a small model checks commands, and asks you when it is not sure |

## The production rules

- Only `y` allows a step, once, also with `Ask first` off.
- Without a terminal, every command, write and edit is refused. Only reading a file works. With auto, a command that the small model finds safe still runs.
- slash also asks before a command from this computer connects to the machine with `ssh`, `scp`, `sftp` or `rsync`.

## Auto

With auto, a command that only reads runs without a question:

```text
● Ran on web1 · df -h · haiku-5-5: safe ✓
```

slash checks each command with the usual rules first. When they can read it and find nothing, a small model judges it. The model gets the machine name, the start folder and the command, not your conversation. When it is not sure or does not answer, you are asked. Its cost counts toward the cost limit.

Auto covers commands only. Writes, edits and terminals are asked as before.

::: tip
A small model is not always right, and the text of a command can mislead it. For a machine where each command matters, choose production without auto.
:::

## Details

- Two entries that lead to the same server are both treated as production when one is marked. A name that cannot be looked up is compared as written, so another name of the server may not be recognized.
- With auto, when another entry for the same server is production without auto, every command is asked.
- The rules hold in a [terminal](./terminals#production-in-a-terminal) too.
