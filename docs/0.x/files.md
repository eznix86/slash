---
description: Find where slash keeps sessions, settings and logins, and which environment variables you can set.
---

# Files

Everything is in `~/.slash`. Set `SLASH_HOME` to use another directory.

| Path                          | Content                                                               |
| ----------------------------- | --------------------------------------------------------------------- |
| `auth.json`                   | the logins and API keys                                               |
| `settings.json`               | the [settings](./settings)                                            |
| `search-keys.json`            | the keys of [search services](./web#search-services)                  |
| `search-pauses.json`          | the search services that are paused                                   |
| `allowed.json`                | what you answered [`g`](./questions#your-answer) to                   |
| `machines.json`               | the [machines](./machines)                                            |
| `sandbox.json`                | your [sandbox rules](./sandbox#your-own-rules) for every folder       |
| `updates.json`                | when slash last checked for an [update](./installation#update)        |
| `programs/<version>/slash`    | the programs in use and the two newest, to go on after an update      |
| `AGENTS.md`                   | your [instructions](./agents-md); the install script writes a starter |
| `device-id`                   | a random ID of this installation, see [privacy](./privacy)            |
| `<folder name>/<session id>/` | one session, as JSONL                                                 |
| `_global/<session id>/`       | one global session                                                    |
| `<session>/jobs/<n>.log`      | the output of a background command                                    |
| `<session>/schedules`         | marks a session that has schedules                                    |
| `<session>/host`              | the name of the socket of the process that ran it                     |
| `<directory>/current`         | the chosen session                                                    |
| `<directory>/todos.json`      | the todo list                                                         |
| `<directory>/memory.md`       | the notes of the folder                                               |
| `<directory>/sandbox.json`    | your [sandbox rules](./sandbox#your-own-rules) for the folder         |
| `<directory>/blocked.json`    | what the [sandbox](./sandbox) blocked                                 |
| `<directory>/undo/`           | the [undo](./undo) store                                              |
| `_global/memory.md`           | the global notes                                                      |
| `_tasks/`                     | the background runs and their state                                   |
| `_copies/<name>/`             | the [copy](./background-runs#its-own-copy) a job works in             |

## Environment variables

| Variable             | Effect                                                      |
| -------------------- | ----------------------------------------------------------- |
| `SLASH_HOME`         | use this directory instead of `~/.slash`                    |
| `SLASH_SSH_CONFIG`   | the SSH config file for [machines](./machines)              |
| `SLASH_RELEASES_URL` | where the list of releases is read, for install and update  |
| `SLASH_DOWNLOAD_URL` | where releases are downloaded, for install and update       |
| `SLASH_INSTALL_DIR`  | install script: the folder for the program                  |
| `SLASH_VERSION`      | install script: the release tag to install                  |
| `PRERELEASE=true`    | install script: take release candidates too                 |
| `SHELL`              | the shell that runs commands, `/bin/sh` when not set        |
| `TZ`                 | the time zone of [schedules](./schedules)                   |
| `NO_COLOR`           | no colors                                                   |
| `TERM`               | `dumb` gives plain text, `xterm` and the like 16 colors     |
| `COLORTERM`          | `truecolor` or `24bit` gives the logo its exact colors      |
| `COLORFGBG`          | selects the colors when the terminal does not say its color |

## Folder names

The folder name comes from the folder path. `/Users/ada/My Project` becomes `users-ada-my-project`. A second folder with the same name gets `-2`. The `folder` file inside says which folder owns the directory.

## Damaged files

| File                 | What happens                             |
| -------------------- | ---------------------------------------- |
| `auth.json`          | the run stops and names the file         |
| `settings.json`      | the run stops and names the file         |
| `search-keys.json`   | a search stops and names the file        |
| `search-pauses.json` | it counts as no pauses                   |
| `machines.json`      | the run stops and names the file         |
| `allowed.json`       | nothing in it counts, a question says so |
| `sandbox.json`       | no command runs, only the rules files open |
| `blocked.json`       | `/ sandbox` names it, the run goes on    |
| `todos.json`         | the file is named, and the run goes on   |
| `updates.json`       | it counts as never checked               |
| `memory.md`          | not UTF-8: a warning, its notes unused   |
| `_tasks/*.json`      | the task is not listed                   |

A damaged file is never overwritten, except `updates.json`. A wrong value in `settings.json` names its key and the `/ settings` command that replaces it. You can also fix that line. The other values are kept. A key that this version does not know stays.
