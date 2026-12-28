---
description: Let the agent use a REPL, an installer or a full-screen program, and take over the terminal yourself.
---

# Terminals

Some programs need a real terminal and several steps: a REPL, an installer that asks, a debugger, a full-screen program. The agent has a `terminal` tool for them. It opens a command or your shell, types in it, reads the screen and closes it.

```text
● Opened a terminal t1 · python3
● Typed in t1 · print(1+1)
● Closed t1 · exit 0
```

Ctrl+O shows the screen as the agent saw it. The agent sees no colors. A row that a program shows in inverse video starts with `>` for it, so it can tell which choice is selected. A choice that is marked only with a color cannot be seen.

At most three terminals are open at once. They belong to the process of the conversation and stop, or stay with Ctrl+B, as [background commands](./background-work) do. A single run ends them when the answer is done. The next message tells the agent that they are gone.

## Visit a terminal

The [activity bar](./background-work#the-activity-bar) counts the open terminals. Press ↓ or type `/tasks`, go to the row under `Terminals` and press Enter. This works at `›` and during a run, and the run goes on.

The program takes the whole terminal, at your size, and you type in it.

| Key      | Effect                                |
| -------- | ------------------------------------- |
| Ctrl+]   | leave the program running and go back |
| anything | goes to the program                   |

Inside pasted text, Ctrl+] is text. When the visit ends another way, because the program ended or the terminal was closed, what you type is dropped until you press Enter at `t1 has ended · enter goes back`. The list then says what happened. The agent does not type or read while you are in it, and hears that you typed. It gets the screen, not your keys. A terminal of another task can be read and closed from the list, but open the task first to type in it.

## Questions

With `Ask first` on, a command that the agent opens a terminal with is asked about like a `bash` command. So is each line that it types into a shell, when Enter runs it. The question names the terminal: `⚠ Run this in t1?`, with the line and the reason `It pushes to a remote.`.

Before each check, slash asks `ps` what is in front in the terminal. Text for a program that reads it itself, such as Python, Node, `psql`, vim or `less`, is not judged. Everything else is judged as a shell: a shell under any name, `ssh`, `su`, `sudo`, `tmux`, `screen`, `docker`, `podman`, `kubectl`, `oc` and every program that slash does not know. When a program that is not judged ends in the middle of a text, the lines after it are not typed into the shell.

After `cd`, `ssh`, `sudo`, `doas` or another shell inside the terminal, and after you typed in it, the folder is unknown: a path without `/` in front counts as lost, and `a` is not offered. Two kinds of line are always asked about:

- a line whose program name is a variable, such as `$tool -rf src`
- a line that slash cannot read, because arrows, Tab, Ctrl+R or another such key changed it, or because you left it unfinished

A line that takes from the history of the shell, such as `!!`, `!rm`, `!$` or `^old^new`, cannot be read either. `!` in single quotes, `!=` and `! command` are read as they are. The question shows the row of the cursor as it was before the call.

Inside `ssh`, a container or another host, no folder is free: a write or a delete outside `/tmp` is asked, and `a` is not offered.

## Production in a terminal

The [production rules](./production) hold here too, also with `Ask first` off: only `y` allows, once, and without a terminal the call is refused.

- A command to open a terminal, and a typed line, that connects to a production machine is asked about.
- While `ssh` to a production machine is in front, each line that Enter runs is asked about.
- When `ps` does not show where that `ssh` goes, it counts as production while a machine is marked.
- With asking off, a line that cannot be read is also asked about while a machine is marked.
- A key without Enter is not asked about.

A line is not typed if the terminal has moved on to a production machine since the check.

## Secrets

The agent does not type when the program hides what is typed, or when the row of the cursor ends in `:` or `?` and asks for a password, passphrase, token, PIN, OTP, API key, secret key, or a code such as a login or verification code. It asks you to type it.

A full-screen program on its own screen, such as an editor, is only checked for hidden typing. tmux and screen use that screen too, and there the row is still checked. The check is made before each line and key, so the rest of a text is not typed into a prompt that the first line opened. Ctrl+C is still typed. A prompt for a secret that is worded another way, in a program that reads keys one by one, is not recognised.

What you type in a visit can still be on the screen. In what the agent reads, each piece of 6 characters or more that you typed shows as `[typed by the user]`. A piece is what you typed between two control keys, such as Enter, Tab or an arrow. A shorter piece, or a value that the program prints in another form, is not masked.

## Other rules

The agent cannot put control characters other than Tab and line breaks in a text. It names those keys one by one. When you visit the terminal, or another call types in it, after a call was checked, that call is not typed.
