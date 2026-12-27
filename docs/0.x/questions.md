# Questions and risky actions

slash asks before a risky action.

```text
● Run this? pushes to a remote
  git push --force origin main
y once · a always in this session: git push --force origin main · n no
```

The question is asked at the bottom of the screen. It is saved in the session: it stays open through Ctrl+B and a crash, and whoever opens the conversation can answer it once. Several questions wait in a queue. The other tool calls and subagents go on.

## What is asked

With `Ask before risky actions` on (the default), slash asks before the agent:

- deletes or writes over files that git cannot bring back, or deletes many files
- formats or erases a disk
- pushes, or throws away or rewrites work in git
- changes things outside the folder
- uses `sudo`
- stops a program that it did not start
- runs a downloaded script
- publishes or deploys
- drops or empties a database
- changes infrastructure or touches production

It also asks when it cannot tell what a command deletes. It follows the shell: after `[ -n "$CI" ] && d=/tmp/a`, `$d` may be empty, so `rm -rf "$d"` is free and `rm -rf "$d"/*` is asked. In `sh -c '…'` without `export`, the value of `$d` is not known. The script of `trap` is read too. The `write` tool is asked like a command that writes over the same file. On this computer, a write to a path that slash cannot work out, such as `> $NAME/x`, is not asked.

It asks before `ssh`, `ssh-copy-id`, `sftp`, `scp` or `rsync` connects to a machine that is marked as [production](./production). In a container or over `ssh`, a write or a delete outside `/tmp` is asked. With a `machine`, every delete and every change outside `/tmp` and `/var/tmp` is asked, except changes in its [start folder](./machines#the-start-folder), and git there is taken to hold work that is not committed.

## What is free

- temporary folders, which count as inside
- files and containers that the conversation created or wrote over
- folders and files that are built again, such as `node_modules`, `.venv`, `test-results` or `*.tsbuildinfo`, and a lock file next to `node_modules`
- `>` to a `*.log` file
- `git branch -d`, and `git restore` or `git checkout --` on files with no change to lose
- `ls`, `cat`, `tail`, `head`, `grep`, `df`, `ps`, `uptime` and `journalctl` over `ssh` on a production host, when nothing is written

A folder outside, or one that holds a `.git`, is never free.

## Your answer

`y` allows this one action. `n` takes a reason for the agent.

`a` allows exactly what the line says, for the rest of the session:

| Question about                                                  | `a` allows                                                                                   |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| a command                                                       | the same command in the same folder. Only a commit message or a pull request text may change |
| `write`, `edit`                                                 | the folder that the line names                                                               |
| a change outside a temporary folder, in the global conversation | the folder that the line names                                                               |
| a command on another machine                                    | exactly that command on that machine                                                         |
| `write`, `edit` on another machine                              | that tool on exactly that file on that machine                                               |
| `write`, `edit` outside a start folder                          | the folder that the line names                                                               |
| a `kubectl` read that names production                          | all reads of that context                                                                    |

A line longer than two rows is shown as `this same command` or `this same folder`. `a` is not offered when slash cannot tell what the command acts on: a variable, a `*`, input from a pipe or a file, or a download.

A question takes a key only after a short pause without any key, so typed text does not answer it. While a steering text or typed-ahead text is there, it takes no key and says `send or clear your text to answer`. While the question is open, Ctrl+O shows all of a long command. A `!` command is never asked about.

::: warning
This guards against mistakes, not against an attack. slash does not read the scripts and programs that a command runs, so what they do is not asked about.
:::

## Stop at a question

Esc or Ctrl+C during an answer closes the question, also before it takes answer keys. An approval is refused without a reason, a choice gets no answer, and the agent goes on. Another press within 3 seconds stops the answer. In the reason field or the field for your own answer, Esc goes one step back and Ctrl+C closes the question.

## Other questions

The agent can ask you to choose between 2 to 4 answers, or to write your own.

With a `cost-limit`, no new model request starts over the limit until you say `y`, which allows the double. `n`, Esc and Ctrl+C stop the answer. Compaction requests are not held.

## When nobody can answer

A background task waits for the answer and is `waiting for you`. With notifications on, you are told. Without a terminal, in a script or a pipe, nothing waits: a risky action is refused, a question gets an error, and a run over the cost limit fails.
