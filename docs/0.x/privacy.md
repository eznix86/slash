---
description: See what leaves your computer, what slash keeps on it, and how to remove it.
---

# Data and privacy

Your data stays on your computer, except what a run sends out.

## What is sent

| To                                                              | What                                                                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| your model provider                                             | the conversation: your messages, instructions, notes, todos, files that the agent read, command output |
| the provider of the judge model                                 | see [the judge](#the-judge)                                                                            |
| a [search service](./web#search-services)                       | the search words of `web_search`, the number of results, and your key for it when you added one        |
| the server of a web page                                        | the address that `web_read` opens                                                                      |
| your machines                                                   | the commands and files of the calls that work there                                                    |
| the provider of the small model, with [auto](./production#auto) | the machine name, the start folder and the command                                                     |
| OpenAI                                                          | the ID of this installation, when you connect with the ChatGPT sign-in                                 |
| GitHub                                                          | a request for the releases of slash, and the download of a newer one                                   |

A released program asks GitHub at most once a day, when a chat opens, and when you run `/ update`. The request holds the address of the list and the name `slash`. It holds nothing about you, your computer or your work. As with each request, GitHub sees your IP address. `/ settings updates off` stops the daily request.

The ID is a random value in `~/.slash/device-id`. It is not made from your computer or your name.

The agent also runs commands for you, and a command can send data. See [when slash asks first](./questions).

## The judge

The [judge model](./questions#the-judge-model) helps decide if slash asks you first. `/ settings judge-model` chooses it. Without a choice, it is a small model of the provider of your chat. With jev, which slash recommends, each judged command is also sent to TypeSafe, directly or through OpenRouter.

It gets:

- the command and the path of the folder
- facts about the files that the command names: where they are, and if git can bring them back
- the text of the package script or `make` target that the command runs
- if this conversation started the container that the command stops

It does not get the conversation.

OpenRouter passes each request on to the company that runs the model. With jev, that company is TypeSafe, so OpenRouter and TypeSafe both see the command.

Before sending, slash replaces tokens, cookies, `Authorization` headers and passwords that it recognises with `<hidden>`. A value that the command runs is sent, so that it can be judged. A secret in an uncommon form is sent as it is.

With `Always ask me`, no judge is called.

## What is kept

Sessions, notes, todos, settings, machines and logins are in [`~/.slash`](./files). The directory is readable by you only. API keys and logins are in `auth.json`, and keys of search services in `search-keys.json`.

Sessions and command logs hold what the agent read and what commands printed, secrets included. Only what you type in a [terminal visit](./terminals#secrets) is masked, with the limits listed there.

A [background job](./background-runs#its-own-copy) copies your project into `~/.slash/_copies`, ignored files such as `.env` included. The copy stays while it holds changes that were not delivered, until you remove the task.

Undo keeps copies of files of your folders, and `kept` holds overwritten files for 30 days. See [Undo](./undo#the-store). Deleting sessions does not delete the undo store.

SSH keys and passwords are never stored by slash. They stay in `~/.ssh` and ssh-agent.

## Remove it

Remove one session with `/ sessions delete <id>`. Disconnect a provider with `/ providers`. Remove everything by deleting `~/.slash`.
