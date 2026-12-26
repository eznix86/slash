# Data and privacy

Your data stays on your computer, except what a run sends out.

## What is sent

| To                       | What                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------ |
| your model provider      | the conversation: your messages, instructions, notes, todos, files that the agent read, command output |
| [Exa](https://exa.ai)    | the search words of `web_search` and the number of results                                             |
| the server of a web page | the address that `web_read` opens                                                                      |
| your machines            | the commands and files of the calls that work there                                                    |
| GitHub                   | a request for the releases of slash, and the download of a newer one                                   |

A released program asks GitHub at most once a day, when a chat opens, and when you run `/ update`. The request holds the address of the list and the name `slash`. It holds nothing about you, your computer or your work. As with each request, GitHub sees your IP address. `/ settings updates off` stops the daily request.

The agent also runs commands for you. A command can send data anywhere. See [Questions and risky actions](./questions).

## What is kept

Sessions, notes, todos, settings and logins are in [`~/.slash`](./files). The directory is readable by you only. API keys and logins are in `auth.json`.

Undo keeps copies of files of your folders, and `kept` holds overwritten files for 30 days. See [Undo](./undo#the-store). Deleting sessions does not delete the undo store.

SSH keys and passwords are never stored by slash. They stay in `~/.ssh` and ssh-agent.

## Remove it

Remove one session with `/ sessions delete <id>`. Disconnect a provider with `/ providers`. Remove everything by deleting `~/.slash`.
