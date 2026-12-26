# Installation

slash is one executable named `slash`. There is a program for each of these:

| System                          | Chips        |
| ------------------------------- | ------------ |
| macOS                           | Apple, Intel |
| Linux with glibc (Debian, etc.) | arm64, x64   |
| Linux with musl (Alpine)        | arm64, x64   |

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
5. Writes a short `~/.slash/AGENTS.md`, only when there is none.

Then open a new terminal.

The [AGENTS.md](./agents-md#the-starter-file) file goes with every request, so edit it to fit you.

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

Run the script again.

### Options

| Variable            | Effect                                               |
| ------------------- | ---------------------------------------------------- |
| `PRERELEASE=true`   | take the newest version, release candidates included |
| `SLASH_VERSION`     | install this release tag instead of the latest one   |
| `SLASH_INSTALL_DIR` | install into this folder instead of `~/.local/bin`   |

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

The build is compiled ahead of time with `--aot`, which Bun still marks as experimental. The executable does not load `.env` or `bunfig.toml` from the folder where it runs.

### Add the alias

Add this line to `~/.zshrc`, then open a new terminal:

```bash
alias /='noglob slash'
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

Then [connect a provider](./providers).
