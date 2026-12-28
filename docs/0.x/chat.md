---
description: Keep a conversation open, with the keys and the slash words that a chat understands.
---

# Chat

A chat asks at a `›` prompt, answers, and asks again.

```bash
/ -i                 # open a chat
/ c fix the tests    # open a chat with a first message
```

`-i`, `--interactive` and the word `chat` do the same. So does a `new` or `global` with no prompt. With `chat` on in [settings](./settings), every prompt stays open as a chat, and `--once` asks for a single run.

`--new`, `--session` and `--model` apply. The chat holds its session until it ends or switches. A chat needs a terminal for both the keyboard and stderr. It does not read a pipe.

## Keys

| Key                              | Effect                                     |
| -------------------------------- | ------------------------------------------ |
| Enter                            | send                                       |
| Esc, Ctrl+C, Ctrl+D, empty Enter | end the chat                               |
| Esc or Ctrl+C during an answer   | [stop](./working#stop-or-leave-a-run)      |
| Ctrl+B                           | send the chat to the background            |
| ↓ on an empty line               | open the [list of work](./background-work) |

During an answer, the first press stops the command or subagent that runs, and a second one stops that answer only. When the answer ends on its own within 3 seconds of the first press, Esc and Ctrl+C at `›` do nothing for the rest of that time, so a late second press does not end the chat.

A pasted text keeps its line breaks. What you type during an answer waits at the next prompt. Its Enter does not send it.

With [background work](./background-work) or [schedules](./schedules), Esc, Ctrl+D and an empty line ask first. So does opening another run from `/tasks` or `/cron`: press Enter twice.

A failed answer prints its error and the chat goes on. Each answer ends with its own duration and CPU share. The memory is the peak since the program started.

## Words of the chat

When the whole message has one of these forms, the chat runs it. A space after the slash is allowed. Every other message goes to the agent.

| Message                                        | Effect                                      |
| ---------------------------------------------- | ------------------------------------------- |
| `/new`, `/n`                                   | start a new session                         |
| `/sessions`, `/session`, `/s`                  | switch to another [session](./sessions)     |
| `/history`                                     | print the whole conversation                |
| `/usage`, `/insight`                           | show the [usage report](./usage)            |
| `/global`, `/g`                                | switch to the global conversation, or back  |
| `/todos`, `/todo`, `/t`                        | show and edit the [todos](./todos)          |
| `/memory`, `/memories`                         | show and edit the [memory](./memory)        |
| `/machines`, `/machine`                        | add and remove [machines](./machines)       |
| `/models`, `/model`, `/m`                      | change the default model, and go on with it |
| `/tasks`, `/task`, `/b`                        | the list of work and background runs        |
| `/cron`                                        | list the schedules, or open one             |
| `/undo`                                        | [undo](./undo) the files of the last run    |
| `/settings`, `/setting`, `/config`, `/configs` | show and change the [settings](./settings)  |
| `/settings <name> [value]`                     | show or change one setting                  |
| `/update`                                      | [update slash](./installation#update) now   |
| `/b <prompt>`                                  | start a background run in this folder       |
| `/compact`                                     | [summarize](./compaction) the conversation  |
| `/compact <instructions>`                      | summarize, and say what to keep             |
| `/help`, `/h`                                  | list these                                  |
| `/exit`, `/quit`                               | end the chat, as Esc does                   |
| `!<command>`                                   | [run a command yourself](./your-commands)   |

`exit` and `quit` alone on the line also end the chat. During a run, `/exit` is not sent to the model. Ctrl+C stops the run.

A mistyped word such as `/modles` is not sent. The chat names the command that is near it, and keeps the line so that you can edit it. A second Enter sends it as it is.

A command that works only outside a chat, such as `/providers`, is not sent. The same goes for `/tasks read`, `/tasks stop` and `/cron remove`: type `/tasks` or `/cron` alone instead. Other script forms, such as `/todos add milk`, go to the agent as a message.

After a switch, the chat shows the first line and the conversation. It does not switch to a session that another run holds or that cannot be opened.
