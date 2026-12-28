---
description: slash reads outside packages and scripts before they are installed or run, and asks you when one is not safe.
---

# Packages and scripts

When the agent installs a package or runs a script, slash reads it first. A safe one runs as usual. For the others, slash asks:

```text
⚠ Install this?  unsafe

  npm install fancy-dates

  fancy-dates 2.4.1: its install script sends your npm token to a server that is not its own
  (postinstall.js)

y once · n no
```

Nothing is installed or run to read it.

## Your answer

| Key | Answer                                                              |
| --- | ------------------------------------------------------------------- |
| `y` | yes. An `unsafe` yes counts this time only                          |
| `n` | no. The agent is told what was found, and not to get it another way |

A question without the word `unsafe` means that slash could not tell, and it says what was not read. Your yes is then remembered for these versions.

The question shows three findings. Press `ctrl+o` to see them all. A command that is risky on its own, such as a push, is asked about once, with the findings below its reasons.

## What you see

While slash reads, one line counts the packages. Press Esc to stop it. A row then says what was done:

```text
• Inspecting 214 packages (12s)
```

```text
Inspected 214 packages · 9 read by haiku-5-5
```

There is no row when every package was checked before. After an install, slash also checks the versions that the lock file gained, and tells you when one is not safe.

## What is checked

- packages that `npm`, `bun`, `pnpm` and `yarn` install or run, with everything they depend on
- shell scripts that a command runs, also the ones in your project
- scripts that go from `curl` or `wget` into a shell. After your yes, the copy that was checked runs

Each package gets a quick check of its files, and a model reads the ones that matter. The list of known harmful packages on [osv.dev](https://osv.dev) is asked too. An answer is kept in `~/.slash/inspected.jsonl`, so the same version is read once.

## Who reads

[`/ setup`](./installation#run-the-setup-again) asks who reads new packages. Without a choice, it is Claude Haiku 5.5 when Anthropic is connected, else a small model of the provider of your chat.

```bash
/ settings inspect-model anthropic/claude-haiku-5-5
/ settings inspect-model ask
```

With `ask`, or when no model is there, you are asked about each new package. A model is right most of the time, not always. See [what is sent](./privacy) and [what it costs](./costs).

## Turn it off

```bash
/ settings inspect off
```

With [`ask-first`](./questions) off, slash still asks about `unsafe` code, and runs the rest.

## Limits

- Without you there, such as in a script, a pipe or a [`-b` job](./background-runs), code that is not safe does not run.
- Commands on [machines](./machines), your own [`!` commands](./your-commands) and [terminals](./terminals) are not checked.
- Other tools, such as `pip`, `brew` or `cargo`, are not checked. The [judge model](./judge-model) still looks at the command.
- A script that the command itself makes or downloads to a file cannot be read, so slash asks.
- A very large install is not all read by the model. The quick check still runs on every package.
