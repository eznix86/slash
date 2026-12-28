---
description: Have the agent do something later or at set times, and list or remove schedules.
---

# Schedules

Ask in a chat for something to happen later or at set times:

```text
› every morning at 9 check the build
› remind me in 20 minutes
```

From your shell, open a chat with the request: `/ c every morning at 9 check the build`. A single run, without `c`, also saves the schedule, and it starts when you open the chat with `/ -i`.

When it is time, you see one line and the agent does it:

```text
● check the build · scheduled 09:00
```

Each scheduled run costs money.

<a id="they-need-an-open-chat"></a>

## Keep them running

Schedules run only while their chat is open or in the background. Press Ctrl+B to keep them after you leave. Closing the terminal of a waiting chat pauses them. After a restart of the computer, open the chat again.

A time that passed while the chat was closed or the computer slept runs once, when the chat opens or the computer wakes. Opening the session again says `1 schedule active · next 09:00`.

## List and remove

```bash
/ cron
```

It lists all schedules with their next time and folder. In a chat, type `/cron`.

| Key                           | Effect                |
| ----------------------------- | --------------------- |
| Enter                         | open the conversation |
| `x`, Backspace, Delete, twice | remove                |

In a script:

```bash
/ cron                   # id, title, when, next time, folder
/ cron remove <id>
```

## Details

- Times are in the local time of your computer.
- The shortest interval is one minute, and a conversation holds at most 20 schedules.
- A schedule whose last run still works skips that time. After 5 failures in a row it pauses until you open the chat again.
- A schedule works on the [machine](./machines) that was current when you made it.
