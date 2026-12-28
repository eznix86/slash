# Questions and risky actions

slash asks before a risky action.

```text
● Run this? pushes to a remote
  git push --force origin main
y once · a always in this session: git push --force origin main · g everywhere · n no
```

The question is asked at the bottom of the screen. It is saved in the session: it stays open through Ctrl+B and a crash, and whoever opens the conversation can answer it once. Several questions wait in a queue. The other tool calls and subagents go on.

## What is asked

With `Ask first` on (the default), slash decides for each command of the agent if it asks first.

| Command | What decides |
|---|---|
| a command that a fixed rule speaks about, see below | it is always asked, and no model can change that |
| an obvious read, such as `ls`, `cat` or `git status` | it runs. No model is called |
| everything else | a [judge model](#the-judge-model) |

The fixed rules ask for:

- a delete or an overwrite that git cannot bring back, and a change outside the folder
- `sudo`, and erasing or formatting a disk
- pushes, work that git throws away or rewrites, a program stopped that the conversation did not start
- a downloaded script that is run, publishing and deploying
- a database that is dropped or emptied, changes of infrastructure, and production
- [private data](#private-data), and writes into a `.git` folder or into `~/.slash`. `.git/info/exclude` is free
- a git setting that can run a program, such as `core.hooksPath`, `core.pager`, `diff.external` or an alias, also with `--global` or for one run with `git -c`. Settings such as `user.name` or `pull.rebase` are not
- a command that changes slash itself: `slash settings <name> <value>`, `slash machines add` or `remove`, `slash providers`, `slash update`. Reading, such as `slash settings` or `slash models`, is free
- a command that starts or stops work of slash: `slash b`, `slash -b`, `slash tasks stop`, `slash cron remove`
- a command that takes work of slash away: `slash undo --yes` and `slash sessions delete`
- a [terminal](./terminals) of the agent that starts slash
- a `slash ! <command>` is judged like the command itself, and is asked when the command cannot be read
- a command that cannot be read and holds a risky word, such as `rm` or `push`

A command that cannot be read and holds no such word goes to the judge.

An obvious read is a line that slash understands as a whole. It holds no `$`, backtick, bracket, brace, `>`, `<` or `\`, quotes are around whole words only, and `git` and `rg` get only flags that neither write nor run a program.

`docker ps`, `images` and `logs`, `docker compose ps` and `logs`, and `kubectl get`, `describe` and `logs` are obvious reads too. A `kubectl` line that names a Secret, or that reads a file with `-f`, `-k` or `--raw`, is not.

The fixed rules alone decide for `write`, `edit`, `read` and `grep`, for lines typed into a [terminal](./terminals) and for commands on a [machine](./machines).

## Private data

slash asks `shows private data` before `bash`, `read` or `grep` shows one of these:

- files in `~/.ssh`, except `config`, `known_hosts`, `authorized_keys` and `*.pub`
- `~/.aws`, `~/.kube`, `~/.netrc`, `~/.npmrc`, `~/.pypirc`, `~/.pgpass`, `~/.git-credentials`, `~/.gnupg`, `~/.azure`, `~/.docker/config.json`, `~/.cargo/credentials.toml`, `~/.claude/.credentials.json`, `~/.config/gcloud`, `~/.config/gh`, `~/.config/op`
- `~/.slash/auth.json`
- key files anywhere: `*.pem`, `*.key`, `*.p12`, `*.pfx` and `id_*`, except `*.pub`
- `.env` files that hold values. `.env.example` is free, and so is a `.env` file that git already holds

A search asks too when it would print one of these: `grep -r`, `rg -uu`, `rg --hidden`, `rg --no-ignore` and the `grep` tool. A plain `rg` skips hidden and ignored files, and is free. `node_modules` and `.git` are not looked through.

`find -exec` and `xargs` follow the same list. When they print files that the line does not name, slash asks if a private file could be one of them.

A copy such as `cp .env .env.local` inside the folder shows nothing, and is free. On a [machine](./machines) slash goes by the path alone: it does not look at the files there.

These questions, writes into a `.git` folder or `~/.slash`, git settings that run a program, changes of slash and a terminal that starts slash are asked each time. `a` and `g` are not offered for them. Your own instructions, `~/.slash/AGENTS.md`, are asked like a file outside the folder, with `a`.

## The judge model

slash asks you who checks commands. It asks once, in a terminal, at the first start or the next one:

```text
Who checks commands before they run?
› jev 1.16               tested · the provider of your chat
  Claude Haiku 5.5       tested · through OpenRouter
  GPT-6 Luna             through OpenRouter
  Gemini 3.5 Flash Lite  through OpenRouter
  Qwen3.8 Flash          through OpenRouter
  Mistral 5 Flash        through OpenRouter
  Claude Haiku 5.5       tested · through Anthropic
  jev 1.16               tested · through TypeSafe, needs a key
  Always ask me          no model checks
  Another model…
```

The list holds a few small models that are picked by hand, then `Another model…` for all others. Type to filter it. `tested` marks the models that were measured as a judge: jev 1.16 and Claude Haiku 5.5.

1. The models of the provider of your chat model.
2. The models of your other connected providers. Commands then go to that company.
3. TypeSafe, OpenRouter and Anthropic, when not connected. Choose one and slash asks for the key or the login, then saves the judge. Your chat model stays. Esc in the login brings the question back and saves nothing.

When your provider has no judge, such as with a local model, the first row is `Always ask me`. Esc takes the first row, and never starts a login. `/ settings judge-model` changes the choice. In `/ settings`, the list of the `Judge model` row offers the same providers to connect.

With `Always ask me`, no model is called. You are asked about each command that no rule and no plain read decides, also about one that a model judged safe earlier. On a [production](./production) machine on `auto`, you are asked about each command.

With `automatic`, or before you choose, slash uses only the provider of your chat: the first model of the list above, such as `typesafe/jev-1.16` of OpenRouter or a Haiku of Anthropic. For another provider it takes a small model. With neither, slash asks you.

The judge gets the command, the folder and a few facts that slash checks itself: where each file is and if git can bring it back, the text of the package script (with its `pre` and `post` hooks) or of the `make` target (with what it needs) that the command runs, and if this conversation started the container that it stops. A long text is cut and says so. Tokens and passwords that slash recognises are replaced by `<hidden>`, but not a value that the command runs. It does not get the conversation. The same command with the same facts and scripts is judged once in a session. It costs money, which counts for the [cost limit](./costs).

When there is no model to use, or it fails, gives no clear answer or takes more than 20 seconds, slash asks.

::: warning
A model can be wrong. Small local models were wrong too often to be a judge, so they are used only when you choose one.
:::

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

`g` allows what `a` allows, in every project and every later session. slash keeps it in `~/.slash/allowed.json`, together with the sites and files of the [sandbox](#sandbox). If that file is damaged, nothing in it counts, a question says so once, and `g` is not offered. Once something is kept, `/ settings` has the row `Always allowed`. It lists what is kept, and Enter removes one. `g` is not offered when `a` is not, and never for production.

`a` allows exactly what the line says, for the rest of the session.

A command can run text of the project: a package script, `make`, a script file. `a` and `g` hold for that text only. After the text changes, or in a project with another text, slash asks again. They are not offered when slash cannot read the text, such as with `make -C` or `npm --prefix`.

What `a` allows:

| Question about                                                  | `a` allows                                                                                   |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| a command                                                       | exactly the same line in the same folder                                                     |
| `write`, `edit`                                                 | the folder that the line names                                                               |
| a change outside a temporary folder, in the global conversation | the folder that the line names                                                               |
| a command on another machine                                    | exactly that command on that machine                                                         |
| `write`, `edit` on another machine                              | that tool on exactly that file on that machine                                               |
| `write`, `edit` outside a start folder                          | the folder that the line names                                                               |
| a `kubectl` read that names production                          | all reads of that context                                                                    |

A line longer than two rows is shown as `this same command` or `this same folder`. `a` is not offered when slash cannot tell what the command acts on: a variable, a `*`, input from a pipe or a file, or a download.

A question takes a key only after a short pause without any key, so typed text does not answer it. While a steering text or typed-ahead text is there, it takes no key and says `send or clear your text to answer`. While the question is open, Ctrl+O shows all of a long command. A `!` command is never asked about.

::: warning
This guards against mistakes, not against an attack. the fixed rules do not read the scripts and programs that a command runs, so what they do is not asked about by those rules.
:::

## Stop at a question

Esc or Ctrl+C during an answer closes the question, also before it takes answer keys. An approval is refused without a reason, a choice gets no answer, and the agent goes on. Another press within 3 seconds stops the answer. In the reason field or the field for your own answer, Esc goes one step back and Ctrl+C closes the question.

## Other questions

The agent can ask you to choose between 2 to 4 answers, or to write your own.

With a `cost-limit`, no new model request starts over the limit until you say `y`, which allows the double. `n`, Esc and Ctrl+C stop the answer. Compaction requests are not held.

## Sandbox

The sandbox is experimental. `/ settings sandbox on` runs the `bash` commands of the agent in a sandbox. `background` does it only for `/ -b` jobs. It is `off` without a choice. It uses [sandbox-runtime](https://github.com/anthropics/sandbox-runtime).

A command in the sandbox:

- writes only in the project, the temporary folders and the usual caches. In the global conversation, not in your home folder
- reads everything but places with secrets, such as `~/.ssh` keys, `~/.aws`, `~/.gnupg`, `~/.kube`, `~/.npmrc`, `~/.pypirc`, `~/.cargo/credentials.toml`, `~/.config/op` and `~/.slash/auth.json`. `ssh` and `git` still use your SSH agent
- reaches no site that you did not allow

```text
● Allow this? the sandbox holds a connection to a new site
  registry.npmjs.org
y once · a this session · g everywhere · n no
```

A connection waits for your answer. A file that is blocked makes the command fail: after a yes, the command runs again from the beginning. A yes covers only the file that the question names, not its folder. When the name is a folder, the question says that the yes covers the whole folder. On Linux, a new `.lock` file is never asked about. Reading and writing are allowed apart. `g` saves the site or the file, never the command, in `~/.slash/allowed.json`. Without a terminal, a block is an error for the agent. A command is run four times at most. Nothing in the slash home is ever asked about. A yes to a site counts for all commands that run at that moment. A time limit does not count the time that a question waits.

Your own `!` commands, terminals, `write`, `edit` and commands on [machines](./machines) are not in the sandbox. The questions about risky actions are still asked, and they come first. A yes to one of them does not open the sandbox.

macOS needs nothing more. Linux needs `bubblewrap`, `socat` and `ripgrep`. When the sandbox cannot run, slash says so and runs commands without it. In a container, `bubblewrap` often needs more rights, for Docker `--security-opt seccomp=unconfined --security-opt systempaths=unconfined`.

[Some things do not work in it](./settings#sandbox). Also:

- on Linux, a blocked write is asked about only when the error names the file
- on Linux, a yes for a new file makes it empty before the command starts again. A plain `mkdir` then says that the folder exists
- on Linux, Unix sockets cannot be closed as a whole, or your SSH agent would not work. These are hidden: `/run`, the sockets of running tasks, those of `tmux`, `screen`, `ssh`, X11, Emacs, Neovim, VS Code, kitty and Docker in their usual places, and every socket up to two folders deep in the temporary folders. A socket anywhere else, or one made after a command starts, stays open to it

## When nobody can answer

A background task waits for the answer and is `waiting for you`. With notifications on, you are told. Without a terminal, in a script or a pipe, nothing waits: a risky action is refused, a question gets an error, and a run over the cost limit fails.
