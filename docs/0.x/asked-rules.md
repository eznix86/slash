---
description: Look up which files are private, what the answer a covers, and the rules for other machines.
---

# What is asked, exactly

This page is for looking things up. For the keys and the short list, see [slash asks first](./questions).

## Private data

slash asks before `bash`, `read` or `grep` shows one of these:

| Kind              | Files                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------- |
| SSH               | files in `~/.ssh`, except `config`, `known_hosts`, `authorized_keys` and `*.pub`                                |
| cloud and tools   | `~/.aws`, `~/.azure`, `~/.kube`, `~/.config/gcloud`, `~/.config/gh`, `~/.config/op`, `~/.docker/config.json`    |
| other logins      | `~/.netrc`, `~/.npmrc`, `~/.pypirc`, `~/.pgpass`, `~/.git-credentials`, `~/.gnupg`, `~/.cargo/credentials.toml` |
| other agents      | `~/.claude/.credentials.json`                                                                                   |
| slash             | `~/.slash/auth.json`, `~/.slash/search-keys.json`                                                               |
| key files         | `*.pem`, `*.key`, `*.p12`, `*.pfx` and `id_*` anywhere, except `*.pub`                                          |
| environment files | `.env` files that hold values, but not `.env.example` or one that git already holds                             |

A search asks too when it would print one of these, such as `grep -r` or `rg --hidden`. A plain `rg` skips hidden and ignored files. A copy such as `cp .env .env.local` in your folder shows nothing, so this rule does not ask.

## Obvious reads

An obvious read runs with no model and no question. It is a simple line such as `ls`, `cat`, `head`, `git status`, `git log`, `docker ps` or `kubectl get pods`. A line with a variable, a redirect or a bracket is not obvious, and goes to the [judge](./judge-model).

## Free without asking

The fixed rules do not ask about these:

- work in temporary folders
- files and containers that the conversation made
- folders that are built again, such as `node_modules`, `.venv` or `test-results`
- `>` to a `*.log` file
- `git branch -d`, and `git restore` on a file with no change to lose

In a folder outside yours, or one that holds a `.git`, these still ask.

## What `a` covers

`a` allows what the question says, for the rest of the session. `g` allows the same in every project.

| Question about                 | `a` allows                                       |
| ------------------------------ | ------------------------------------------------ |
| a command                      | the same line in the same folder                 |
| `write` or `edit` outside      | that tool in that folder                         |
| a command on another machine   | that command on that machine                     |
| `write` or `edit` on a machine | that tool on that file, or that folder           |
| a `kubectl` read of production | all reads of that context                        |
| a script, `make` or `npm run`  | that text. After it changes, you are asked again |

`a` and `g` are not offered for:

- private data, a downloaded script, and changes to `.git` or slash itself
- a command whose target slash cannot tell, such as one with a variable or a `*`
- `write` over a file in your folder that git cannot bring back
- anything on a [production machine](./production)

`g` is also not offered for changes to infrastructure, such as `terraform apply`, or for a `kubectl` read of production. slash saves each `g` in `~/.slash/allowed.json`.

## What counts as a change to slash

Commands that change slash or its work are asked each time: `slash settings <name> <value>`, `slash machines add` and `remove`, `slash providers`, `slash update`, `slash -b`, `slash tasks stop`, `slash cron remove`, `slash undo --yes` and `slash sessions delete`. Commands that only read, such as `slash models`, are free.

The same holds for a git setting that can run a program, such as `core.hooksPath`, `core.pager` or an alias. `user.name` is free. Your own `~/.slash/AGENTS.md` is asked like a file outside your folder.

## Hard to read commands

When slash cannot read a command and it holds a risky word such as `rm` or `push`, it asks. Without such a word, the judge decides. It also asks when it cannot tell what a command deletes.

## Other machines

- slash asks before `ssh`, `scp`, `sftp` or `rsync` connects to a [production machine](./production).
- Over `ssh` or in a container, a write or delete outside `/tmp` is asked.
- On a [machine](./machines) you work on, every delete and every change outside `/tmp` and `/var/tmp` is asked. Changes in its [start folder](./current-machine#the-start-folder) are free, deletes are not.
- Over `ssh` to a host with `prod` in its name that is not a saved production machine, the judge decides about a plain read such as `ls`.
