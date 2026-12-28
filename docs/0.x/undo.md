---
description: Put back the files that a run changed, and see what undo can and cannot restore.
---

# Undo

`/ undo` puts back the files of the last run.

```bash
/ undo
```

A run that changed files [ends with their list](./working#what-a-run-changed). `/ undo` lists them again. Press Enter to put the files back as they were before it. Each further `/ undo` goes one run further back.

```text
Undo the last run · 2 min ago · fix the login test
  changed  src/auth.ts  +3 -1
  created  src/token.ts  +20
  deleted  src/old.ts  -41
  changed  README.md  changed since, left alone
enter puts 3 files back · i includes files left alone · esc closes
```

| Key   | Effect                                                    |
| ----- | --------------------------------------------------------- |
| Enter | put the files back                                        |
| `i`   | include the files that are left alone                     |
| `o`   | show the run before, when everything here is left alone   |
| `r`   | take your last undo back, for files still as it left them |
| ↑ ↓   | scroll a long list                                        |
| Esc   | close                                                     |

`r` also works after new runs.

## In a chat and in scripts

`/undo` does the same in a chat. Without a terminal:

```bash
/ undo                    # print the list, change nothing
/ undo --yes              # put the files back, and say which run
/ undo back --yes         # take the last undo back
/ undo --older            # print the run before
/ undo --yes --older      # put the run before back
/ g undo                  # the global conversation
```

Repeat `--older` to go further. `--yes` never puts back a file that is left alone. Only the list on a terminal can do that, with `i`.

While a run works in the folder, `/ undo` does nothing and names that run. When every file of the last run is already back, Enter goes on to the run before, and so does a second `--yes`. When its files are left alone, press `o` or use `--yes --older`. With your next message the agent hears which files you put back.

## What is covered

slash takes snapshots of the folder before and after each run, with `git`, in a store of its own. Your repository is not touched: not its index, refs, hooks, config, stash or objects. So changes made by shell commands count too.

Not covered:

- files that `.gitignore`, `.git/info/exclude` or your own `core.excludesFile` ignores, `node_modules` and `.git`
- a rename that changes only upper and lower case, on a disk that takes both for the same name, as on macOS by default. A [job](./background-runs#a-job-works-alone) that works in a copy does deliver it, and undo takes it back
- nested repositories and submodules
- files outside the folder, and files on other [machines](./machines)
- effects outside the folder, such as a push, a database or a message
- files over 5 MB and files that cannot be read. The list names them when they changed

## Files left alone

slash writes or deletes a file only when it is certain that the run made the change and that nobody changed the file since. It leaves any other file alone and says why.

| The list says                          | When                                                                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `changed since`                        | the file changed after the run                                                                                             |
| `changed beside the run`               | the file was saved while no tool of the agent worked                                                                       |
| `may be older than the run`            | a file that looks new existed before: it was renamed, moved over another file, ignored until now or in a nested repository |
| `may hold what a file left alone had`  | a file that the run deleted or moved is not restored, or an ignored file or one too big to keep is gone after the run      |
| `holds an edit made while the job ran` | you changed the file between two deliveries of a job, and undo would remove your change too                                |
| `the run was cut off`                  | the run did not end, for example after a power loss, so you may have worked since                                          |

A file that you save while a command of the agent works counts as the change of the command. A file that you delete beside the tools is left deleted. The same can happen to a file that the run deleted, when you save another file in its folder afterwards. A file unpacked from an archive with an old time can show as `may be older than the run`.

## Nothing is destroyed

Every file that an undo overwrites or removes is first moved, with its mode, to:

```text
~/.slash/<folder>/undo/kept/<local time>/<path>
```

The same holds when you take an undo back. When the move fails, the file is left alone. When `kept` is on another disk, the file is first renamed to `.slash-undo-aside-…` beside itself, copied, checked and then removed. If a crash leaves that file behind, the next run or `/ undo` moves it to `kept`.

Kept files stay for 30 days, then a later run removes them, but not while `r` can still take that undo back. `kept` has no size limit. To empty it, remove the `kept` directory. The last undos can then no longer be taken back.

## Folders without a snapshot

In your home folder, in `/`, in a folder above your home and in the global conversation there is no snapshot. Only the files that the `write` and `edit` tools touched are kept, and not those that git ignores. The list names those when they changed.

The same holds for a folder whose snapshot has more than 20,000 files, or whose first snapshot takes more than 2.5 seconds. slash says so once. A folder that grows past this after runs were kept keeps them: later runs cover only `write` and `edit`. A later snapshot that takes too long covers only `write` and `edit` for that run. Its list says so, also when it has no file to show.

When runs work in one folder at the same time, each list can hold changes of the other, and it says so. A run that was cut off is listed with all that changed since it began. Without `git`, runs work as usual and there is nothing to undo.

## What a run is

A run starts with your message and ends when the answer is done, and the background commands and subagents that it waits for have ended. A message to a working run does not start another. Each scheduled run, and each run that slash starts by itself, is one run. A separate task or a run sent away with Ctrl+B is a run of its own, in the folder where it works. A [job](./background-runs#a-job-works-alone) that works in a copy is one run for the folder that it delivers to, with all its deliveries. A command that does not end by itself is not waited for: what it changes is `changed beside the run` or belongs to no run. So is what a `!` command of yours changes, unless a tool of the agent works at the same time.

## The store

The store is `~/.slash/<folder>/undo`, or `~/.slash/_global/undo` for the global conversation. It keeps the last 20 runs that changed something. Deleting sessions does not delete it. Remove the directory to drop the history, or to try a full snapshot of a large folder again.
