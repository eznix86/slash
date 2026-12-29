---
description: Let commands work in your project, see what was blocked, and write your own rules.
---

# Sandbox

The sandbox lets the agent run commands with fewer worries. A command works in your project, and you decide which other files and sites it may use.

It is on by default on macOS. On Linux, install three programs to have it on, for example:

```bash
apt install bubblewrap socat ripgrep
```

You can change it at any time, and slash keeps your choice:

```bash
/ sandbox off           # never
/ sandbox background    # only / -b jobs
/ sandbox on            # every run
```

In the sandbox, a command writes in your project, the temporary folders and the usual caches. It reads everything but places with secrets, such as `~/.ssh` keys and `~/.aws`. `ssh` and `git` still use your SSH agent.

## When something is blocked

When you are there, slash asks:

```text
⚠ Allow this?

  registry.npmjs.org

  The sandbox holds a connection to a new site.

y once · a in this session · g everywhere · n no
```

Before a [package or a script](./inspect) from a new site, slash asks for the site once, so that it can read the code:

```text
⚠ Allow this?

  registry.npmjs.org

  To read and install is-odd.

y once · a in this session · g everywhere · n no
```

A yes counts for the reading and for the command. After a no, the command does not run.

A connection waits for your answer. For a file, the command runs again after a yes. `n` keeps it blocked and puts it on the list of `/ sandbox`.

When nobody can answer, in a background task that you do not have open, a script or a pipe, nothing waits. The agent is told, goes on with the rest, and names it in its answer. You see it after the answer, or with the notice of the finished job:

```text
2 blocked by the sandbox · / blocked
```

In a chat, press ↓ on the empty line and then Enter to open it.

## The screen

`/ sandbox` shows the switch, what was blocked in this folder, and your rules. `/ blocked` starts at the first blocked row. In a chat, type `/sandbox` or `/blocked`. The `Sandbox` row of `/ settings` opens it too.

```text
› Sandbox          on

Blocked, waiting for you
  api.example.com  connect · once
    task 2 · 5m ago · curl https://api.example.com/users

Sites
  *.npmjs.org      allowed · everywhere

Files
  ~/shared         can write · this folder

↑↓ select · enter change · esc close
```

The last line shows the keys of the selected row.

| Row     | Key        | Effect                                                  |
| ------- | ---------- | ------------------------------------------------------- |
| Sandbox | Enter      | on, then background jobs only, then off                 |
| blocked | `y`        | allow a version that slash [could not judge](./inspect) |
| blocked | `f`        | allow it in this folder                                 |
| blocked | `g`        | allow it everywhere                                     |
| blocked | `d`        | deny a site, or hide a file, everywhere                 |
| blocked | `x`        | forget it                                               |
| rule    | `f` or `g` | move it to this folder, or everywhere                   |
| rule    | `x`, twice | remove it, also an earlier `g` to a question            |

A hidden file cannot be read or written by the agent. `asks when you are there` marks a place that no rule opens, such as a secret: answer the question to use it. `always shut` marks a place that nothing opens. A file that only the command named, not the system, needs `f` or `g` twice.

In a script, `/ sandbox` and `/ blocked` print one line for each entry, with tabs between kind, place, rule, where and count.

## Your own rules

The screen writes rules for you. You can also write them in `~/.slash/sandbox.json`, for every folder:

```json
{
  "sites": { "allow": ["api.github.com", "*.npmjs.org"], "deny": ["*.example.com"] },
  "files": { "write": ["~/Projects/shared"], "hide": ["~/Documents/private"] }
}
```

`allow` and `write` open without a question. `deny` and `hide` block without a question, and win over all else.

- A folder can have its own file, `~/.slash/<folder name>/sandbox.json`, see [folder names](./files#folder-names). The global conversation uses only the file for every folder.
- A site is a host name or an IP address. `*.npmjs.org` covers the names below `npmjs.org`, not `npmjs.org` itself. `*` alone works in `deny`.
- A path is a full path or starts with `~/`. A folder covers all in it.
- Places with secrets, the slash home, git hooks and settings, editor settings and shell profiles stay shut.
- A change counts from the next command. When a file has a mistake, slash names it and runs no command until you fix it.

You can also ask the agent: "always allow api.github.com in the sandbox". It asks for your yes first.

## Good to know

- Your own `!` commands, terminals, `write`, `edit` and commands on [machines](./machines) run outside the sandbox. [The usual questions](./questions) still hold for the agent.
- `hide` also holds for the file tools of the agent, and `deny` for `web_read`. With a `hide` or `deny`, slash asks before it uses a terminal.
- A [background job](./background-runs#its-own-copy) hides the same places. `hide` does not cover git history: `git show` can still give a committed file.
- A command runs at most four times while you allow things.

## Limits

Run these yourself with `!`:

| Where    | What                                                                   |
| -------- | ---------------------------------------------------------------------- |
| anywhere | `docker`                                                               |
| anywhere | `git clone` into the project, `git config`, `git remote add`           |
| anywhere | `sed -i` outside the project, `git add` in a subfolder of a repository |
| macOS    | `ps`                                                                   |
| Linux    | `git add -A` and `git add .`. Name the files                           |
| Linux    | reaching a server that an earlier command started                      |

- When the sandbox cannot run, commands run without it, and `/ sandbox` says why. If you turned it on yourself, a run says so too.
- In Docker, start the container with `--security-opt seccomp=unconfined --security-opt systempaths=unconfined`.
- On macOS, a command reaches servers on your own computer without a question, and `deny` does not cover them.
- On Linux, a rule for a file counts once the file is there. A hidden folder looks empty: run `git add`, `commit` and `stash` yourself when it holds tracked files.
