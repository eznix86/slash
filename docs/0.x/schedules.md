---
description: Have the agent do something later or at set times, and list or remove schedules.
---

# Schedules

Ask in a chat for something to happen at certain times:

```text
› every morning at 9 check the build
› remind me in 20 minutes
```

The agent has a `schedule` tool for it: a cron expression with five fields in local time, or one local time that happens once. Each scheduled run costs money. The shortest interval is one minute. The agent is told to ask you before it repeats more often than every 10 minutes. A conversation holds at most 20. A schedule remembers the [machine](./machines) that was current when it was made, and works there.

Times are local to where the computer is now. After a change of time zone, an open chat takes the new one within a minute. A `TZ` set when slash starts wins.

When it is time, you see one dim line:

```text
● check the build · scheduled 09:00
```

A working run gets the message at its next step. An idle chat starts a run by itself, and what you have typed at `›` stays.

## They need an open chat

Schedules run only while their chat is open or in the background. Nothing starts them after you close the chat, log in or restart.

- A time that passed in between, or while the computer slept, runs once when the chat opens again or the computer wakes.
- A schedule whose last run still works skips that time.
- A message that still waits when you stop the run, or when the run fails, is not lost. It comes again with your next message or after a minute.
- A change of model in the same chat keeps the schedules running.
- A failed run is marked `● check the build · failed`. After 5 failures in a row the schedule pauses until the chat is opened again.

Leaving a chat with active schedules asks first: `Esc again pauses 1 schedule · ctrl+b keeps it running`. Pausing keeps them. Ctrl+B keeps the chat running in the background with them. Opening the session again says `1 schedule active · next 09:00`.

A single run does not wait for schedules. One that it creates starts when the session is open in a chat (`/ -i`) or the run is sent to the background with Ctrl+B. `/ -b` keeps running while it has schedules.

## List and remove

```bash
/ cron
```

It lists the schedules of all sessions, with their next time, `paused` or `paused after 5 failures`, and their folder. In a chat, `/cron` lists this conversation first.

| Key                           | Effect                |
| ----------------------------- | --------------------- |
| Enter                         | open the conversation |
| `x`, Backspace, Delete, twice | remove                |

Removing a schedule also removes its waiting message.

In a script:

```bash
/ cron                   # id, title, when, next time, folder
/ cron remove <id>
```

A schedule of a chat that is open elsewhere is removed through the process of that chat. When there is none, remove it in that chat. `/ tasks` shows the active schedules under their run.
