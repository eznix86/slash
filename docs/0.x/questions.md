---
description: See what slash does on its own, when it checks with you first, and how to answer.
---

# slash asks first

slash works on its own, and checks with you before a step that is hard to take back:

```text
⚠ Run this command?

  git push origin main

  It pushes to a remote.

y once · a in this session · g everywhere · n no
```

The command is shown as it runs, and copies whole. Each reason has its own line. On a [production machine](./production), the title says `production`.

When `a` or `g` allow more than this exact call, a line above the keys says what. A write to `~/notes/today.md`, outside your project, shows:

```text
a and g allow: write in ~/notes
```

In a short window, long parts are cut and `ctrl+o` shows them all. When the title, the command and the keys do not fit, slash takes no yes until you make the window taller. `n` still works.

## Your answer

| Key | Answer                                                   |
| --- | -------------------------------------------------------- |
| `y` | yes, this once                                           |
| `a` | yes, and do not ask again for this in the session        |
| `g` | the same, in every project and every later session       |
| `n` | no. You can say why, and the agent looks for another way |

The question waits for you. It stays open when you send the run to the [background](./background-runs) or close the terminal, and the other work goes on.

To take back a `g`, open `/ settings`, choose `Always allowed` and press Enter on the entry. Production is always asked about, so `g` is not offered there.

## What it does on its own

It reads, searches and edits your project. Tests and builds are ordinary work, and the [judge model](#the-judge-model) lets them run. In the project, [`/ undo`](./undo) takes back what a run changed.

An obvious read, such as `ls`, `cat` or `git status`, runs with no model called. The fixed rules do not ask about these:

- temporary folders, which count as inside
- files and containers that the conversation created or wrote over
- folders and files that are built again, such as `node_modules`, `.venv`, `test-results` or `*.tsbuildinfo`, and a lock file next to `node_modules`
- `>` to a `*.log` file
- `git branch -d`, and `git restore` or `git checkout --` on files with no change to lose
- `ls`, `cat`, `tail`, `head`, `grep`, `df`, `ps`, `uptime` and `journalctl` over `ssh` to a host with `prod` or `production` in its name, when nothing is written. `ssh` to a saved [production machine](./production) always asks

This does not hold for a folder outside, or one that holds a `.git`.

## What is asked

A fixed rule always asks before the agent:

- deletes or writes over files that git cannot bring back, or deletes many files
- pushes, publishes or deploys
- throws away or rewrites work in git
- changes things outside the folder, or uses `sudo`
- stops a program that it did not start
- runs a downloaded script
- empties a database, or erases a disk
- changes infrastructure, or works on [production](./production)
- shows [private data](#private-data)
- writes into `.git` or `~/.slash`, changes slash, or starts or stops its work

The judge model checks the other commands, and can ask too.

You can turn this off with `Ask first` in the [settings](./settings). Production still asks.

::: tip
The fixed rules read the command, not the scripts and programs that it runs. When you do not know a script, ask the agent what it does before you say yes.
:::

## The judge model

slash recommends jev, a model made for this check. With jev, your command is also sent to TypeSafe, whose model it is, directly or through OpenRouter. You do not have to take it.

At the first start, slash asks who checks commands. With a chat model of OpenRouter, it looks like this:

```text
Who checks commands before they run?

› jev 1.16               OpenRouter · recommended · made for this
  Claude Haiku 5.5       OpenRouter · tested
  GPT-6 Luna             OpenRouter
  Gemini 3.5 Flash Lite  OpenRouter
  Qwen3.8 Flash          OpenRouter
  Mistral 5 Flash        OpenRouter
  Claude Haiku 5.5       Anthropic · tested
  Always ask me          no model checks
  Another model…
```

Press Enter to take the first row, or type to filter. `tested` marks the models that were measured as a judge: jev 1.16 and Claude Haiku 5.5. Esc takes the first row too, and never starts a login.

When TypeSafe or OpenRouter is connected, jev is the first row, also when your chat runs on another provider. When neither is, the judge of your chat provider stays first, and jev is the next row, marked `recommended · needs a TypeSafe key`. With a local model and neither connected, `Always ask me` is first and jev is second. A saved choice is never changed.

The list holds:

- small models of the provider of your chat
- small models of your other connected providers. Your commands then go to that company
- TypeSafe, OpenRouter and Anthropic when they are not connected. Choose one, and slash asks for the key or the login. Your chat model stays
- `Always ask me`: no model checks, so you are asked about every command that is not an obvious read, unless you answered `a` or `g` to it
- `Another model…` for all others

Change the choice with `/ settings judge-model`. Without a choice it is `automatic`: a small model of the provider of your chat. When there is none, such as with a local model, slash asks you.

The judge gets the command, the folder and a few facts, not the conversation. See [what is sent](./privacy#the-judge). Each call costs money, which counts for the [cost limit](./settings). The same command is judged once in a session, until its facts or scripts change. When the judge fails, is not sure or takes more than 20 seconds, slash asks you.

::: tip
A model is right most of the time, not always. To decide each command yourself, choose `Always ask me`.
:::

## Sandbox

The sandbox is experimental and off by default. `/ settings sandbox on` runs the `bash` commands of the agent in it. `background` does it only for `/ -b` jobs.

In the sandbox, a command writes in the project, the temporary folders and the usual caches. It reads everything but places with secrets, and it reaches the sites that you allow:

```text
⚠ Allow this?

  registry.npmjs.org

  The sandbox holds a connection to a new site.

y once · a in this session · g everywhere · n no
```

| Key | Answer                                 |
| --- | -------------------------------------- |
| `y` | allow it once                          |
| `a` | allow it for the rest of the session   |
| `g` | allow it in every project, from now on |
| `n` | keep it blocked                        |

A connection waits for your answer. A blocked file makes the command fail, and after a yes it runs again from the beginning. A yes covers the site or file that the question names, never the command. Take back a `g` with `Always allowed` in `/ settings`.

macOS needs nothing more. Linux needs `bubblewrap`, `socat` and `ripgrep`. See [what works outside the sandbox only](./settings#sandbox).

### Your own rules

Write what you always want to open or shut into `~/.slash/sandbox.json`, for every folder. A folder can have its own file, `~/.slash/<folder name>/sandbox.json`, see [folder names](./files#folder-names). slash never reads such a file from the project.

```json
{
  "sites": { "allow": ["api.github.com", "*.npmjs.org"], "deny": ["*.example.com"] },
  "files": { "write": ["~/Projects/shared"], "hide": ["~/Documents/private"] }
}
```

- The lists of both files are added together, and every part is optional.
- `allow` and `write` open without a question, also in scripts and jobs.
- `deny` and `hide` block without a question. They win over everything, also over an earlier `a` or `g`.

A site is a host name or an IP address. `*.npmjs.org` covers all names below `npmjs.org`, not `npmjs.org` itself. `*` alone works in `deny` only. An entry covers the whole site, reading and writing. A file or folder is a full path or starts with `~/`, and a folder covers all under it.

Some places stay shut even when `write` names them: `~/.ssh` and other places with secrets, the slash home, git hooks and settings (those of submodules too), editor folders, Claude commands, agents, hooks and settings, and shell profiles. slash warns about such an entry.

You can ask the agent to write a rule, such as "always allow api.github.com in the sandbox". With the sandbox on, it asks for your yes each time, also with [`ask-first`](./settings) off. With a mistake in a file, slash runs no command and uses no file, search or web tool. It can still read and repair the rules files themselves. The error names the file and the mistake. Changes count from the next command.

With the sandbox on, `hide` also holds for the `read`, `write`, `edit`, `grep` and `find` tools of the agent and its subagents, and `deny` for `web_read`, each redirect included. Web search is not affected. Nothing here covers commands on [machines](./machines) or your own `!` commands.

The `terminal` tool runs outside the sandbox, where your rules do not hold. With any `hide` or `deny`, slash asks before it opens a terminal and before it types into one, also with `ask-first` off. `a` allows it for the session.

A [background job](./background-runs#its-own-copy) hides the same places. Its copy does not hold them, files that git tracks included, and a commit there keeps them as they were. A job delivers nothing into a hidden place. With any `hide`, sandboxed commands also cannot read the copies of other jobs or the [undo](./undo) stores. `hide` does not cover git history: `git show` can still give a file that was committed.

On Linux a hidden folder looks empty, so git takes its files for deleted. When a repository has tracked files in a hidden place, slash does not run a command that calls `git commit`, `git add` or `git stash` in it. Run those yourself with `!`. A script or a git alias that calls them is not caught. Also on Linux, a folder from `write` that has no repository cannot get one with `git init` in the sandbox, because hooks and settings stay shut there.

## Stop at a question

Esc or Ctrl+C during an answer closes the question, also before it takes answer keys. An approval is refused without a reason, a choice gets no answer, and the agent goes on. Another press within 3 seconds stops the answer. In the reason field or the field for your own answer, Esc goes one step back and Ctrl+C closes the question.

## Other questions

The agent can ask you to choose between 2 to 4 answers, or to write your own. When it takes several answers, Space marks each one and Enter sends them.

With a [`cost-limit`](./settings), slash asks before the next model request once an answer has cost more than the limit. `y` doubles the limit, again if needed, until it is over what was spent. The next answer starts at the limit again. `n`, Esc and Ctrl+C stop the answer. Compaction requests are not held, and compaction while idle does not count.

## When nobody can answer

A background task waits for the answer and is `waiting for you`. With notifications on, you are told. Without a terminal, in a script or a pipe, nothing waits: an action that needs your yes is not done, a question gets an error, and a run over the cost limit fails.

## Details

### Private data

slash asks `shows private data` before `bash`, `read` or `grep` shows one of these:

- files in `~/.ssh`, except `config`, `known_hosts`, `authorized_keys` and `*.pub`
- `~/.aws`, `~/.kube`, `~/.netrc`, `~/.npmrc`, `~/.pypirc`, `~/.pgpass`, `~/.git-credentials`, `~/.gnupg`, `~/.azure`, `~/.docker/config.json`, `~/.cargo/credentials.toml`, `~/.claude/.credentials.json`, `~/.config/gcloud`, `~/.config/gh`, `~/.config/op`
- `~/.slash/auth.json` and `~/.slash/search-keys.json`
- key files anywhere: `*.pem`, `*.key`, `*.p12`, `*.pfx` and `id_*`, except `*.pub`
- `.env` files that hold values. `.env.example` is free, and so is a `.env` file that git already holds

A search asks too when it would print one of these: `grep -r`, `rg -uu`, `rg --hidden`, `rg --no-ignore` and the `grep` tool. A plain `rg` skips hidden and ignored files, and is free. `node_modules` and `.git` are not looked through. `find -exec` and `xargs` follow the same list. When they print files that the line does not name, slash asks if a private file could be one of them.

A copy such as `cp .env .env.local` inside the folder shows nothing, and is free. On a [machine](./machines) slash goes by the path alone.

### Asked each time

`a` and `g` are not offered for private data, writes into `.git` or `~/.slash`, git settings that run a program, changes of slash and a terminal that starts slash. `.git/info/exclude` is free. Your own instructions, `~/.slash/AGENTS.md`, are asked like a file outside the folder, with `a`.

A git setting that can run a program is one such as `core.hooksPath`, `core.pager`, `diff.external` or an alias, also with `--global` or `git -c`. `user.name` and `pull.rebase` are not.

A change of slash is `slash settings <name> <value>`, `slash machines add` or `remove`, `slash providers` or `slash update`. Its work is `slash b`, `slash -b`, `slash tasks stop`, `slash cron remove`, `slash undo --yes` and `slash sessions delete`. Reading, such as `slash settings` or `slash models`, is free. `slash ! <command>` is judged like the command.

### Obvious reads

An obvious read is a line that slash understands as a whole. It holds no `$`, backtick, bracket, brace, `>`, `<` or `\`, quotes are around whole words only, and `git` and `rg` get only flags that neither write nor run a program. `docker ps`, `images` and `logs`, `docker compose ps` and `logs`, and `kubectl get`, `describe` and `logs` are obvious reads too. A `kubectl` line that names a Secret, or that reads a file with `-f`, `-k` or `--raw`, is not.

The fixed rules alone decide for `write`, `edit`, `read` and `grep`, for lines typed into a [terminal](./terminals) and for commands on a [machine](./machines).

### What `a` covers

`a` allows exactly what the line says, for the rest of the session:

| Question about                                                  | `a` allows                                     |
| --------------------------------------------------------------- | ---------------------------------------------- |
| a command                                                       | exactly the same line in the same folder       |
| `write`, `edit`                                                 | that tool in the folder that the line names    |
| a change outside a temporary folder, in the global conversation | the folder that the line names                 |
| a command on another machine                                    | exactly that command on that machine           |
| `write`, `edit` on another machine                              | that tool on exactly that file on that machine |
| `write`, `edit` outside a start folder                          | that tool in the folder that the line names    |
| a `kubectl` read of a production context, named in the command  | all reads of that context                      |

The line above the keys names a rule that allows more than the exact call. A rule longer than two rows is cut, and `ctrl+o` shows it. `a` is not offered when slash cannot tell what the command acts on: a variable, a `*`, input from a pipe or a file, or a download. Nor for a `write` in the folder over a file that git cannot bring back.

`g` keeps the same in `~/.slash/allowed.json`. If that file is damaged, nothing in it counts, a question says so once, and `g` is not offered.

A command can run text of the project: a package script, `make`, a script file. `a` and `g` hold for that text only. After the text changes, or in a project with another text, slash asks again. They are not offered when slash cannot read the text, such as with `make -C` or `npm --prefix`.

### Answer keys

The question is at the bottom of the screen, and is saved in the session. Whoever opens the conversation can answer it once. Several questions wait in a queue.

A question takes a key only after a short pause without any key, so typed text does not answer it. While a steering text or typed-ahead text is there, it takes no key and says `send or clear your text to answer`. Ctrl+O shows all of a long command. A `!` command is never asked about.

### Commands that are hard to read

A command that cannot be read and holds a risky word, such as `rm` or `push`, is asked. Without such a word it goes to the judge.

It also asks when it cannot tell what a command deletes. It follows the shell: after `[ -n "$CI" ] && d=/tmp/a`, `$d` may be empty, so `rm -rf "$d"` is free and `rm -rf "$d"/*` is asked. In `sh -c '…'` without `export`, the value of `$d` is not known. The script of `trap` is read too. The `write` tool is asked like a command that writes over the same file. On this computer, a write to a path that slash cannot work out, such as `> $NAME/x`, is not asked.

### Other machines

It asks before `ssh`, `ssh-copy-id`, `sftp`, `scp` or `rsync` connects to a machine that is marked as [production](./production). In a container or over `ssh`, a write or a delete outside `/tmp` is asked. With a `machine`, every delete and every change outside `/tmp` and `/var/tmp` is asked. Changes in its [start folder](./machines#the-start-folder) are free, but deletes there are still asked. Git on a machine is taken to hold work that is not committed.

### In the sandbox

- Secret places are `~/.ssh` keys, `~/.aws`, `~/.gnupg`, `~/.kube`, `~/.npmrc`, `~/.pypirc`, `~/.cargo/credentials.toml`, `~/.config/op`, `~/.slash/auth.json`, `~/.slash/search-keys.json` and the like. `ssh` and `git` still use your SSH agent. In the global conversation, your home folder is not writable.
- A yes for a file does not cover its folder. When the name is a folder, the question says that the yes covers all of it. Reading and writing are allowed apart. On Linux, a new `.lock` file is never asked about.
- A command is run four times at most. A yes to a site counts for all commands that run at that moment. A time limit does not count the time that a question waits.
- Without a terminal, a block is an error for the agent. Nothing in the slash home is ever asked about.
- Your own `!` commands, terminals, `write`, `edit` and commands on [machines](./machines) run outside it. The questions about risky actions come first, and a yes to one of them does not open the sandbox.
- On Linux, `hide` cannot cover a file or folder that appears while a command runs. It counts from the next command. On macOS it holds at once.
- On macOS, `deny` does not cover a server on your own computer.
- When the sandbox cannot run, slash says so and runs commands without it. In a container, `bubblewrap` often needs more rights, for Docker `--security-opt seccomp=unconfined --security-opt systempaths=unconfined`.
- On Linux, a blocked write is asked about when the error names the file. A yes for a new file makes it empty before the command starts again, so a plain `mkdir` then says that the folder exists.
- On Linux, your SSH agent needs Unix sockets, so they stay open. These are hidden: `/run`, the sockets of running tasks, those of `tmux`, `screen`, `ssh`, X11, Emacs, Neovim, VS Code, kitty and Docker in their usual places, and every socket up to two folders deep in the temporary folders. A socket anywhere else, or one made after a command starts, stays open to the command.
