---
description: Install, update, build or remove slash on macOS and Linux.
---

# Installation

```bash
curl -fsSL https://raw.githubusercontent.com/eznix86/slash/main/install.sh | sh
```

Then open a new terminal and run `/`. See the [requirements](./limits). On Alpine, run `apk add bash libstdc++` first, or the script installs nothing. On Linux, also install `bubblewrap`, `socat` and `ripgrep` to have the [sandbox](./sandbox) on.

There is a program for macOS on Apple and Intel chips, and for Linux on arm64 and x64, with glibc (Debian, etc.) or musl (Alpine). On Windows, run the script inside WSL, which is not tested.

## Install script

The script installs the newest finished version. For a version that is still being tested, see [prereleases](#try-a-prerelease). It does this:

1. Downloads the release and checks its checksum.
2. Puts `slash` in `~/.local/bin`.
3. Adds that folder to your `PATH`, when it is not there.
4. Sets up `/` for your shell.
5. Writes a starter [`~/.slash/AGENTS.md`](./agents-md#the-starter-file), only when there is none. It goes with every request, so edit it to fit you.

### What `/` is in each shell

| Shell | Set up as                              | File                                 |
| ----- | -------------------------------------- | ------------------------------------ |
| zsh   | an alias, `alias /='noglob slash'`     | `~/.zshrc`, or under `ZDOTDIR`       |
| bash  | a function named `/`                   | Linux: `~/.bashrc`. macOS: see below |
| fish  | an abbreviation: `/ ` becomes `slash ` | `~/.config/fish/conf.d/slash.fish`   |

On macOS, bash uses the first of `~/.bash_profile`, `~/.bash_login` and `~/.profile` that is there. When a file already has another line for `/`, the script replaces it and keeps the old file beside it, with `.before-slash` added to its name. In another shell you set up `/` yourself.

In all shells, put quotes around a prompt that has `'` in it. In bash, also around one with `*` or `?`:

```bash
/ "why doesn't the login work"
```

### Options

| Variable            | Effect                                                                |
| ------------------- | --------------------------------------------------------------------- |
| `PRERELEASE=true`   | install the newest version, [prereleases](#try-a-prerelease) included |
| `SLASH_VERSION`     | install this release tag instead of the latest one                    |
| `SLASH_INSTALL_DIR` | install into this folder instead of `~/.local/bin`                    |
| `SLASH_HOME`        | write the starter `AGENTS.md` to this directory                       |

Set a variable for the `sh` that runs the script:

```bash
curl -fsSL https://raw.githubusercontent.com/eznix86/slash/main/install.sh \
  | SLASH_INSTALL_DIR="$HOME/bin" sh
```

## First start

```bash
/
```

A short guide asks one question on each screen: your [provider](./providers), your main model, the models for [explore, worker](./subagents) and [summaries](./compaction#the-summary-model), [who checks commands](./questions#the-judge-model) and [who reads new packages](./inspect#who-reads). Enter takes the first row. Each answer is saved at once, so you can stop and go on later.

## Run the setup again

```bash
/ setup
```

It asks the same questions again. Use it when you connect another provider or want other models:

```text
2 of 6  Your main model
Answers you and does the work

› Claude Opus 5.6                      Anthropic · recommended
  Claude Sonnet 5.6                    Anthropic · costs less
  Anthropic: Claude Opus 5.6           OpenRouter
  OpenAI: GPT-6.2 Sol                  OpenRouter · costs less
  Another model…                       all models
```

The provider beside a model is where your requests go and who bills them. Esc keeps what you have. To change one thing only, use [`/ settings`](./settings).

## Update

slash updates itself when you use the chat: at most once a day it looks for a new release in the background, and the next `/` is the new version. If you never open a chat, run `/ update` now and then.

| What                           | Effect                                                    |
| ------------------------------ | --------------------------------------------------------- |
| `/ update`                     | check and update now                                      |
| `/ settings updates automatic` | install a newer version for the next launch (the default) |
| `/ settings updates tell`      | only say at the bottom of a chat that a newer one is out  |
| `/ settings updates off`       | never check                                               |

Each release is signed, and an update is installed only when the signature is right. The install script checks only the checksum. A chat says `v0.1.1 ready · next launch` after an update. A failed update is tried again the next day, and `/ update` says why it failed.

slash must be able to write in the folder of the program. If it cannot, run the install script again as a user who can, with `SLASH_INSTALL_DIR` set to that folder.

The install script also updates: run it again. To stay on a version that you installed with `SLASH_VERSION`, run `/ settings updates off`.

## Try a prerelease

A prerelease has the next features before the finished version. Its number ends in `-rc.` and a number, such as `v0.2.0-rc.1`. Install the newest one with the `PRERELEASE=true` flag:

```bash
curl -fsSL https://raw.githubusercontent.com/eznix86/slash/main/install.sh \
  | PRERELEASE=true sh
```

You need the flag only once. From then on, slash updates to newer prereleases, and to the finished version when it is out. After that you get finished versions only.

To go back earlier, run the [install line](#installation) without the flag.

## When the command is not found

If your shell says `command not found: slash`, then `~/.local/bin` is not in your `PATH`. In zsh, add this to `~/.zshrc`:

```bash
export PATH="$HOME/.local/bin:$PATH"
```

`slash help` shows that the program runs.

## Remove slash

1. Delete the program: `rm ~/.local/bin/slash`.
2. Remove the `/` line, and the `PATH` line if the script added one, from the file in the [table](#what-is-in-each-shell). In fish, delete `slash.fish`.
3. To remove your sessions, logins and settings too, delete `~/.slash`.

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

Then add one line for your shell, and open a new terminal:

```bash
alias /='noglob slash'        # zsh, in ~/.zshrc
function / { slash "$@"; }    # bash, in ~/.bashrc
abbr -a -- / slash            # fish, in ~/.config/fish/conf.d/slash.fish
```

`noglob` stops zsh from reading `*`, `?` and `[ ]` in your words as file patterns. Without it, `/ why does this fail?` can stop with `no matches found`.

The program does not load `.env` or `bunfig.toml` from the folder where it runs. It does not [update itself](#update): pull and build again.
