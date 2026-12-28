---
description: Keep a conversation open, with the keys and the slash words that a chat understands.
---

# Chat

A chat keeps the conversation open: you ask at a `›` prompt, it answers, and it asks again.

```bash
/ -i                 # open a chat
/ c fix the tests    # open a chat with a first message
```

To open a chat for every prompt, turn `chat` on in [settings](./settings).

## Keys

| Key                              | Effect                                     |
| -------------------------------- | ------------------------------------------ |
| Enter                            | send                                       |
| Esc, Ctrl+C, Ctrl+D, empty Enter | end the chat                               |
| Esc or Ctrl+C during an answer   | [stop](./working#stop-or-leave-a-run)      |
| Ctrl+B                           | send the chat to the background            |
| ↓ on an empty line               | open the [list of work](./background-work) |

To say something while an answer runs, [press `/`](./working#write-to-the-agent). When commands or schedules still run, Esc, Ctrl+D and an empty Enter [ask first](./background-work#when-you-leave). Ctrl+C leaves at once.

## Words of the chat

Type one of these as the whole message. Every other message goes to the agent. A mistyped word such as `/modles` is not sent: the chat names the right one and keeps your line.

| Message                                        | Effect                                        |
| ---------------------------------------------- | --------------------------------------------- |
| `/new`, `/n`                                   | start a new session                           |
| `/sessions`, `/session`, `/s`                  | switch to another [session](./sessions)       |
| `/history`                                     | print the whole conversation                  |
| `/usage`, `/insight`                           | show the [usage report](./costs#usage-report) |
| `/global`, `/g`                                | switch to the global conversation, or back    |
| `/todos`, `/todo`, `/t`                        | show and edit the [todos](./todos)            |
| `/memory`, `/memories`                         | show and edit the [memory](./memory)          |
| `/machines`, `/machine`                        | add and remove [machines](./machines)         |
| `/models`, `/model`, `/m`                      | change the default model, and go on with it   |
| `/tasks`, `/task`, `/b`                        | the list of work and background runs          |
| `/cron`                                        | list the schedules, or open one               |
| `/undo`                                        | [undo](./undo) the files of the last run      |
| `/settings`, `/setting`, `/config`, `/configs` | show and change the [settings](./settings)    |
| `/settings <name> [value]`                     | show or change one setting                    |
| `/update`                                      | [update slash](./installation#update) now     |
| `/b <prompt>`                                  | start a background run in this folder         |
| `/compact`                                     | [summarize](./compaction) the conversation    |
| `/compact <instructions>`                      | summarize, and say what to keep               |
| `/help`, `/h`                                  | list these                                    |
| `/exit`, `/quit`, `exit`, `quit`               | end the chat                                  |
| `!<command>`                                   | [run a command yourself](./your-commands)     |

Some commands work only in your shell, such as `/ providers`. Leave the chat to run them.
