---
description: See what leaves your computer, what slash keeps on it, and how to remove it.
---

# Data and privacy

Your data stays on your computer, except what a run sends out.

## What is sent

| To                                                                              | What                                                                                                   |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| your model provider                                                             | the conversation: your messages, instructions, notes, todos, files that the agent read, command output |
| the providers of your summary, explore and worker models, when you chose others | the conversation to summarize, or the task of the subagent and what it reads                           |
| the provider of the judge model                                                 | see [the judge](#the-judge)                                                                            |
| the npm registry and OSV ([osv.dev](https://osv.dev))                           | names and versions of public packages that are [checked](./inspect)                                    |
| the provider of the inspect model                                               | the code of those packages and of [checked scripts](./inspect)                                         |
| a [search service](./web#search-services)                                       | the search words, the number of results, and your key for it when you added one                        |
| the server of a web page                                                        | the address that the agent opens                                                                       |
| your machines                                                                   | the commands and files of the work there                                                               |
| the provider of the small model, with [auto](./production#auto)                 | the machine name, the start folder and the command                                                     |
| OpenAI                                                                          | the ID of this installation, when you connect with the ChatGPT sign-in                                 |
| GitHub                                                                          | a request for the releases of slash, and the download of a newer one                                   |

The agent also runs commands for you, and a command can send data. See [when slash asks first](./questions).

A released slash asks GitHub for new versions at most once a day, when a chat opens, and when you run `/ update`. The request holds only the address of the list and the name `slash`, nothing about you, your computer or your work. GitHub sees your IP address, as with each request. `/ settings updates off` stops the daily request.

The ID is a random value in `~/.slash/device-id`. It is not made from your computer or your name.

## The judge

The [judge model](./questions#the-judge-model) helps decide if slash asks you first. Without a choice, it is a small model of the provider of your chat. `/ settings judge-model` chooses it, and with `Always ask me` no judge is called.

It gets:

- the command and the path of the folder
- facts about the files that the command names: where they are, and if git can bring them back
- the text of the package script or `make` target that the command runs
- if this conversation started the container that the command stops

It does not get the conversation.

With jev, which slash recommends, each judged command is also sent to TypeSafe, directly or through OpenRouter. Through OpenRouter, both OpenRouter and TypeSafe see the command.

Before sending, slash replaces tokens, cookies, `Authorization` headers and passwords that it recognizes with `<hidden>`. A value that the command runs is sent, so that it can be judged. A secret in an uncommon form is sent as it is.

## What is kept

Everything is in [`~/.slash`](./files), which only you can read: sessions, notes, todos, settings, machines and logins. API keys and logins are in `auth.json`, and keys of search services in `search-keys.json`. SSH keys and passwords are never stored by slash. They stay in `~/.ssh` and ssh-agent.

- Sessions and command logs hold what the agent read and what commands printed, secrets included. Only what you type in a [terminal visit](./terminals#secrets) is masked, with the limits listed there.
- A [background job](./background-runs#its-own-copy) copies your project into `~/.slash/_copies`, ignored files such as `.env` included. The copy stays while it holds changes that were not delivered, until you remove the task.
- The [explore subagent](./subagents#what-explore-searches) can read files that only your private git excludes list.
- [Undo](./undo#the-store) keeps copies of your files, and `kept` holds overwritten files for 30 days. Deleting sessions does not delete them.

## Remove it

Remove one session with `/ sessions delete <id>`. Disconnect a provider with `/ providers`. Remove everything by deleting `~/.slash`.
