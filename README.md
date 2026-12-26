<p align="center"><img src="assets/logo.svg" width="120" alt="slash logo"></p>

# slash

A coding agent for the terminal. You type `/` and what you want done.

- Reads, writes, edits and runs commands in the current folder
- Saves each session, and runs in the background with Ctrl+B
- Asks before a risky action
- Undoes the file changes of a run
- Works on your other machines over SSH
- Uses your own provider login or API key, or Ollama

```text
$ / explain this project
/ in ~/code/app · anthropic/claude-opus-5-6

● Ran a command, read a file ✓
├ Ran ls -la
└ Read package.json

This project is a small web server ...
```

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/eznix86/slash/main/install.sh | sh
```

For macOS and Linux, on Arm and x64 chips. It updates itself, and `/ settings updates off` stops that. See [Installation](https://eznix86.github.io/slash/docs/installation) for what the script changes.

## Build

To build from source you need [Bun](https://bun.sh) 1.5:

```bash
git clone https://github.com/eznix86/slash
cd slash
bun install
bun run build
mkdir -p ~/.local/bin
cp dist/slash ~/.local/bin/
```

Put `~/.local/bin` in your `PATH`, then add `alias /='noglob slash'` to `~/.zshrc`.

## First steps

```bash
/ providers                        # connect a model provider
/ explain this project
git diff | / review this change
/ -b run the slow test suite       # in the background
/ undo                             # put back the files of the last run
/ help
```

## Documentation

<https://eznix86.github.io/slash/docs/>

## Develop

You need [Bun](https://bun.sh) 1.5.

```bash
bun install
bun start explain this project
bun run test
bun check
bun lint
bun fmt
```

See [Develop](https://eznix86.github.io/slash/docs/develop) for the layout of the code.

## License

[MIT](LICENSE)
