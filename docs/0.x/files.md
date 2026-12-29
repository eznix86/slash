---
description: Find where slash keeps your settings, logins and sessions, and which environment variables you can set.
---

# Files

Everything slash keeps is in `~/.slash`. To use another directory, set `SLASH_HOME`:

```bash
SLASH_HOME=~/slash-test / explain this project
```

## For every folder

| Path                       | What is in it                                                         |
| -------------------------- | --------------------------------------------------------------------- |
| `settings.json`            | your [settings](./settings)                                           |
| `AGENTS.md`                | your [instructions](./agents-md). The install script writes a starter |
| `auth.json`                | your logins and API keys                                              |
| `search-keys.json`         | the keys of [search services](./web#search-services)                  |
| `search-pauses.json`       | search services that are paused                                       |
| `allowed.json`             | what you answered [`g`](./questions#your-answer) to                   |
| `sandbox.json`             | your [sandbox rules](./sandbox#your-own-rules)                        |
| `machines.json`            | your [machines](./machines)                                           |
| `_global/`                 | global sessions and notes                                             |
| `_tasks/`                  | [background tasks](./background-runs) and their state                 |
| `_copies/<name>/`          | the [copy](./job-changes) a job works in                              |
| `programs/<version>/slash` | the programs in use and the two newest, to go on after an update      |
| `updates.json`             | when slash last checked for an [update](./installation#update)        |
| `device-id`                | a random ID of this installation, see [privacy](./privacy)            |

## For one folder

Each folder has its own directory, `~/.slash/<folder name>/`:

| Path            | What is in it                                                            |
| --------------- | ------------------------------------------------------------------------ |
| `<session id>/` | one session, as JSONL                                                    |
| `current`       | the chosen session                                                       |
| `todos.json`    | the [todo list](./todos)                                                 |
| `memory.md`     | the [notes](./memory) of the folder                                      |
| `sandbox.json`  | your sandbox rules for this folder                                       |
| `blocked.json`  | what the [sandbox](./sandbox) blocked, and what [was not run](./inspect) |
| `undo/`         | the [undo](./undo) store                                                 |

In a session, `jobs/<n>.log` is the output of a background command.

## Folder names

The folder name comes from the folder path: `/Users/ada/My Project` becomes `users-ada-my-project`. A second folder with the same name gets `-2`. The `folder` file inside says which folder owns the directory.

## Environment variables

| Variable             | What it does                                                            |
| -------------------- | ----------------------------------------------------------------------- |
| `SLASH_HOME`         | use this directory instead of `~/.slash`                                |
| `SLASH_SSH_CONFIG`   | the SSH config file for [machines](./machines)                          |
| `SLASH_INSTALL_DIR`  | install script: the folder for the program                              |
| `SLASH_VERSION`      | install script: the release tag to install                              |
| `PRERELEASE=true`    | install script: take [prereleases](./installation#try-a-prerelease) too |
| `SLASH_RELEASES_URL` | where install and update read the list of releases                      |
| `SLASH_DOWNLOAD_URL` | where install and update download releases                              |
| `SHELL`              | the shell that runs commands, else `/bin/sh`                            |
| `TZ`                 | the time zone of [schedules](./schedules)                               |

For `NO_COLOR` and `TERM`, see [colors and simple terminals](./display).

## Damaged files

slash never writes over a damaged file, except `updates.json`. Fix the file or delete it.

| File                 | What happens                                 |
| -------------------- | -------------------------------------------- |
| `auth.json`          | the run stops and names the file             |
| `settings.json`      | the run stops and names the file and the key |
| `machines.json`      | the run stops and names the file             |
| `search-keys.json`   | a search stops and names the file            |
| `allowed.json`       | nothing in it counts, a question says so     |
| `sandbox.json`       | no command runs until it is fixed            |
| `blocked.json`       | `/ sandbox` names it                         |
| `todos.json`         | the file is named, and the run goes on       |
| `memory.md`          | if not UTF-8: a warning, and no notes        |
| `search-pauses.json` | counts as no pauses                          |
| `updates.json`       | counts as never checked                      |
| `_tasks/*.json`      | the task is not listed                       |
