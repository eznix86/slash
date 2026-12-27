# Data and privacy

Your data stays on your computer, except what a run sends out.

## What is sent

| To                       | What                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------ |
| your model provider      | the conversation: your messages, instructions, notes, todos, files that the agent read, command output |
| the judge model provider | see [the judge](#the-judge) below |
| [Exa](https://exa.ai)    | the search words of `web_search` and the number of results                                             |
| the server of a web page | the address that `web_read` opens                                                                      |
| your machines            | the commands and files of the calls that work there                                                    |
| GitHub                   | a request for the releases of slash, and the download of a newer one                                   |

A released program asks GitHub at most once a day, when a chat opens, and when you run `/ update`. The request holds the address of the list and the name `slash`. It holds nothing about you, your computer or your work. As with each request, GitHub sees your IP address. `/ settings updates off` stops the daily request.

## The judge

The [judge](./questions#the-judge-model) is a model that helps decide if slash asks you first. Its provider is the one of the model in `/ settings judge-model`. With `automatic`, or before you choose, it is the provider of your chat, never another company. With `Always ask me` (`ask`), no judge is called.

That provider gets:

- the command
- the name of the folder
- facts about the files that the command names: where they are, and if git can bring them back
- the text of the package script or `make` target that the command runs

slash replaces tokens, cookies, passwords in addresses, in JSON and after `mysql -p` or `sshpass -p`, `Authorization` headers and values such as `NAME_TOKEN=…` with `<hidden>` first. A value that the command itself runs is sent, so that it can be judged. It recognises common forms only, so a secret in another form is sent as it is. On a machine with `auto`, the provider of the named model gets the machine name, its start folder and the command.

The agent also runs commands for you. A command can send data anywhere. See [Questions and risky actions](./questions).

## What is kept

Sessions, notes, todos, settings and logins are in [`~/.slash`](./files). The directory is readable by you only. API keys and logins are in `auth.json`.

Undo keeps copies of files of your folders, and `kept` holds overwritten files for 30 days. See [Undo](./undo#the-store). Deleting sessions does not delete the undo store.

SSH keys and passwords are never stored by slash. They stay in `~/.ssh` and ssh-agent.

## Remove it

Remove one session with `/ sessions delete <id>`. Disconnect a provider with `/ providers`. Remove everything by deleting `~/.slash`.
