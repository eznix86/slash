---
description: Know when slash tells you that work ended or waits, and set it up on macOS and Linux.
---

# Notifications

slash sends a system notification when work ends or waits for you:

```text
Compare the login options
Waits for you · website
```

To turn it off:

```bash
/ settings notifications off
```

## When you get one

- a background task or a scheduled run finishes or fails
- a background task asks you a question
- a background task you do not watch starts to wait for its next schedule
- a run or answer that you watch takes more than 10 seconds

You get none for a task that you stop or have open, for a run that you stop or send to the background, or for a `!` command.

The first line is the [name of the session](./sessions#names). The second says what happened, and names the folder or `global`.

## macOS

The notifications come from an app named Slash. macOS asks once whether it may send them. Allow it then, or later in System Settings, under Notifications, Slash.

## Linux

Install `notify-send`. Without it, nothing is shown.
