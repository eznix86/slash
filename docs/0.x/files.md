# Files

Everything is in `~/.slash`. Set `SLASH_HOME` to use another directory.

| Path                          | Content                                                               |
| ----------------------------- | --------------------------------------------------------------------- |
| `auth.json`                   | the logins and API keys                                               |
| `settings.json`               | the [settings](./settings)                                            |
| `allowed.json`                | what you answered [`g`](./questions#your-answer) to                   |
| `machines.json`               | the [machines](./machines)                                            |
| `updates.json`                | when slash last checked for an [update](./installation#update)        |
| `programs/<version>/slash`    | the programs in use and the two newest, to go on after an update      |
| `AGENTS.md`                   | your [instructions](./agents-md); the install script writes a starter |
| `device-id`                   | the ID of this installation                                           |
| `<folder name>/<session id>/` | one session, as JSONL                                                 |
| `_global/<session id>/`       | one global session                                                    |
| `<session>/jobs/<n>.log`      | the output of a background command                                    |
| `<session>/schedules`         | marks a session that has schedules                                    |
| `<session>/host`              | the socket of the process that ran it                                 |
| `<directory>/current`         | the chosen session                                                    |
| `<directory>/todos.json`      | the todo list                                                         |
| `<directory>/memory.md`       | the notes of the folder                                               |
| `<directory>/undo/`           | the [undo](./undo) store                                              |
| `_global/memory.md`           | the global notes                                                      |
| `_tasks/`                     | the background runs and their state                                   |
| `_copies/<name>/`             | the [copy](./background-runs#its-own-copy) a job works in             |

## Folder names

The folder name comes from the folder path. `/Users/ada/My Project` becomes `users-ada-my-project`. A second folder with the same name gets `-2`. The `folder` file inside says which folder owns the directory.

## Damaged files

| File            | What happens                           |
| --------------- | -------------------------------------- |
| `auth.json`     | the run stops and names the file       |
| `settings.json` | the run stops and names the file       |
| `allowed.json`  | nothing in it counts, a question says so |
| `todos.json`    | the file is named, and the run goes on |
| `updates.json`  | it counts as never checked             |

A damaged file is never overwritten, except `updates.json`. A wrong value in `settings.json` names its key and the `/ settings` command that replaces it. You can also fix that line. The other values are kept. A key that this version does not know stays.
