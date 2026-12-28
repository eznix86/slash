---
description: Install, update, build or remove slash on macOS and Linux.
---

# Installation

slash is one executable named `slash`. There is a program for each of these:

| System                          | Chips        |
| ------------------------------- | ------------ |
| macOS                           | Apple, Intel |
| Linux with glibc (Debian, etc.) | arm64, x64   |
| Linux with musl (Alpine)        | arm64, x64   |

The script needs `curl` or `wget`, and `tar`. On Windows, run it inside WSL, which is not tested.

On Alpine, the program needs two packages that are not there by default. Without them the script stops and installs nothing:

```bash
apk add bash libstdc++
```

## Install script

```bash
curl -fsSL https://raw.githubusercontent.com/eznix86/slash/main/install.sh | sh
```

The script picks the program for your computer, in the newest finished version. While there is none, it takes the newest release candidate. It does this:

1. Downloads the latest release and checks its checksum.
2. Puts `slash` in `~/.local/bin`.
3. Adds that folder to your `PATH`, when it is not there.
4. Sets up `/` for your shell.
5. Writes a starter `~/.slash/AGENTS.md`, only when there is none.

Then open a new terminal.

The [AGENTS.md](./agents-md#the-starter-file) file goes with every request, so read it and edit it to fit you.

### What `/` is in each shell

| Shell | Set up as                              | File                                 |
| ----- | -------------------------------------- | ------------------------------------ |
| zsh   | an alias, `alias /='noglob slash'`     | `~/.zshrc`, or under `ZDOTDIR`       |
| bash  | a function named `/`                   | Linux: `~/.bashrc`. macOS: see below |
| fish  | an abbreviation: `/ ` becomes `slash ` | `~/.config/fish/conf.d/slash.fish`   |

On macOS, bash uses the first of `~/.bash_profile`, `~/.bash_login` and `~/.profile` that is there.

In bash, patterns such as `*` in a prompt are expanded by the shell, so quote the prompt. In all shells, put quotes around a prompt that has `'` in it:

```bash
/ "why doesn't the login work"
```

When a file already has another line for `/`, the script replaces it and keeps the old file beside it, with `.before-slash` added to its name. In another shell it says so, and you set up `/` yourself.

### Update

slash updates itself. When a chat opens, at most once a day, it asks GitHub for the releases in the background. It downloads a newer version, checks it and puts it in place of the program. The next `/` is the new version, and the open chat goes on as it is. Pipes, single runs, background runs and help do not check.

| What                           | Effect                                                    |
| ------------------------------ | --------------------------------------------------------- |
| `/ update`                     | check and update now                                      |
| `/ settings updates automatic` | install a newer version for the next launch (the default) |
| `/ settings updates tell`      | only say at the bottom of a chat that a newer one is out  |
| `/ settings updates off`       | never check                                               |

- A finished version moves to finished versions only. A release candidate also moves to a newer candidate. slash never goes back to an older version.
- Each release is signed, and an update is installed only when the signature is right. The install script checks only the checksum, each time it runs.
- A failed update is silent and is tried again the next day. `/ update` says why it failed.
- slash must be able to write in the folder of the program. In a folder that it cannot write, run the install script again as a user who can write there, with `SLASH_INSTALL_DIR` set to that folder.
- A chat or a background run keeps its program in `~/.slash/programs`, so that it can go on after an update. The two newest versions stay there, and each version that is still in use.
- A program that you build yourself does not update itself.

The install script also updates: run it again.

### Options

| Variable            | Effect                                               |
| ------------------- | ---------------------------------------------------- |
| `PRERELEASE=true`   | take the newest version, release candidates included |
| `SLASH_VERSION`     | install this release tag instead of the latest one   |
| `SLASH_INSTALL_DIR` | install into this folder instead of `~/.local/bin`   |
| `SLASH_HOME`        | write the starter `AGENTS.md` to this directory      |

To stay on a version that you installed with `SLASH_VERSION`, run `/ settings updates off`.

Set a variable for the `sh` that runs the script:

```bash
curl -fsSL https://raw.githubusercontent.com/eznix86/slash/main/install.sh \
  | PRERELEASE=true sh
```

## Build from source

You need [Bun](https://bun.sh) 1.5.

```bash
git clone https://github.com/eznix86/slash
cd slash
bun install
bun run build
mkdir -p ~/.local/bin
cp dist/slash ~/.local/bin/
```

This program does not [update itself](#update). Pull and build again.

The build is compiled ahead of time with `--aot`, which Bun still marks as experimental. The executable does not load `.env` or `bunfig.toml` from the folder where it runs.

### Add the alias

Add one line for your shell, then open a new terminal:

```bash
alias /='noglob slash'        # zsh, in ~/.zshrc
function / { slash "$@"; }    # bash, in ~/.bashrc
abbr -a -- / slash            # fish, in ~/.config/fish/conf.d/slash.fish
```

`noglob` stops zsh from reading `*`, `?` and `[ ]` in your words as file patterns. Without it, `/ why does this fail?` can stop with `no matches found`.

## When the command is not found

If your shell says `command not found: slash`, then `~/.local/bin` is not in your `PATH`. In zsh, add this to `~/.zshrc`:

```bash
export PATH="$HOME/.local/bin:$PATH"
```

## Remove slash

1. Delete the program: `rm ~/.local/bin/slash`.
2. Remove the `/` line, and the `PATH` line if the script added one, from the file in the table above. In fish, delete `slash.fish`.
3. To remove your sessions, logins and settings too, delete `~/.slash`.

## Other tools

| Tool          | Used for                                                             |
| ------------- | -------------------------------------------------------------------- |
| `git`         | [undo](./undo). Without it, runs work and there is no undo           |
| `ssh`         | [machines](./machines)                                               |
| `bash`        | the commands that slash runs                                         |
| `notify-send` | [notifications](./settings#notifications) on Linux, from `libnotify` |

## Check it

```bash
slash help
```

## First start

```bash
/
```

The first start is a short guide, with one question on each screen:

| Step | Question                                                           |
| ---- | ------------------------------------------------------------------ |
| 1    | [connect a provider](./providers)                                  |
| 2    | your main model                                                    |
| 3    | the model for [explore](./subagents), which reads and searches     |
| 4    | the model for [worker](./subagents), which changes code            |
| 5    | the model for [summaries](./compaction#the-summary-model)          |
| 6    | [who checks commands](./questions#the-judge-model) before they run |

Each screen says in one line what the choice is for. Step 2 starts with a short list of recommended models, and `Another model…` opens all of them. In steps 2 to 6, Enter or Esc takes the first row. With `ask-first` off there are five steps.

At the end, one summary shows what is set. If a step fails or you stop, the guide says what stays set.

Each answer is saved at once, so if you stop with Ctrl+C, the next `/`, prompt or chat goes on where you were. A first prompt such as `/ hello` runs the same guide and then answers.

## Run the setup again

```bash
/ setup
```

It asks the same questions again, one screen at a time. Use it when you connect another provider or want other models:

```text
2 of 6  Your main model
Answers you and does the work

› Claude Opus 5.6                      Anthropic · recommended
  Claude Sonnet 5.6                    Anthropic · costs less
  Anthropic: Claude Opus 5.6           OpenRouter
  OpenAI: GPT-6.2 Sol                  OpenRouter · costs less
  Another model…                       all models
```

The provider beside a model is where your requests go and who bills them. The same model can be in the list twice: here once with your Anthropic login, and once through OpenRouter.

| Key    | Effect                                                |
| ------ | ----------------------------------------------------- |
| ↑ ↓    | move                                                  |
| Enter  | take the selected row. It starts at what you have now |
| Esc    | keep what you have and go to the next question        |
| Ctrl+C | stop. The answers so far stay                         |

To change one thing only, use [`/ settings`](./settings). It also has the rest, such as notifications and the cost limit.
