---
description: Put back the files that a run changed, and see what undo can and cannot restore.
---

# Undo

`/ undo` puts the files of the last run back as they were before it. It needs `git`.

```bash
/ undo
```

```text
Undo the last run · 2 min ago · fix the login test
  changed  src/auth.ts  +3 -1
  created  src/token.ts  +20
  deleted  src/old.ts  -41
  changed  README.md  changed since, left alone
enter puts 3 files back · i includes files left alone · esc closes
```

| Key   | Effect                                                  |
| ----- | ------------------------------------------------------- |
| Enter | put the files back                                      |
| `i`   | include the files that are left alone                   |
| `o`   | show the run before, when everything here is left alone |
| `r`   | take your last undo back                                |
| ↑ ↓   | scroll a long list                                      |
| Esc   | close                                                   |

Each further `/ undo` goes one run further back. In a chat, type `/undo`.

## In scripts

```bash
/ undo                    # print the list, change nothing
/ undo --yes              # put the files back
/ undo back --yes         # take the last undo back
/ undo --older            # print the run before
/ undo --yes --older      # put the run before back
/ g undo                  # the global conversation
```

`--yes` never puts back a file that is left alone.

## What is covered

Changes by the agent and by its shell commands, in your folder. Your git repository is not touched.

Not covered:

- files that git ignores, `node_modules` and `.git`
- files over 5 MB
- nested repositories and submodules
- files outside the folder, and on other [machines](./machines)
- effects such as a push, a database change or a message

## Files left alone

slash leaves a file alone when it sees that somebody else changed it. A file that you save while a command of the agent runs counts as a change of the run, so read the list before you press Enter. It says why it leaves a file alone:

| The list says                          | When                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------- |
| `changed since`                        | the file changed after the run                                            |
| `changed beside the run`               | the file was saved while no tool of the agent worked                      |
| `may be older than the run`            | a file that looks new existed before, for example renamed                 |
| `may hold what a file left alone had`  | a file that cannot be put back is gone, and this one may be its only copy |
| `holds an edit made while the job ran` | a background job changed the file twice, and you edited it in between     |
| `the run was cut off`                  | the run did not end, so you may have worked since                         |

## Details

**Nothing is destroyed.** A file that undo overwrites or removes is first moved to `~/.slash/<folder>/undo/kept`. It stays there for 30 days, or as long as `r` can bring it back. To free the space, remove `kept`. The last undos can then no longer be taken back.

<a id="folders-without-a-snapshot"></a>

**Folders without a snapshot.** In your home folder or above, in the global conversation, and in a folder with more than 20,000 files or a slow snapshot, undo covers only the files that the agent wrote or edited itself.

<a id="what-counts-as-one-run"></a>

**One run** is your message with its answer and the work that it waits for. Runs that work in one folder at the same time can list each other's changes, and the list says so.

<a id="the-store"></a>

**The store** is `~/.slash/<folder>/undo`, with the last 20 runs that changed something. Deleting sessions does not delete it.
