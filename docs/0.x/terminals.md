---
description: Let the agent use a REPL, an installer or a full-screen program, and take over the terminal yourself.
---

# Terminals

Some programs ask questions while they run: a REPL, an installer, a debugger. The agent can open them in a terminal, type and read the screen.

```text
› try this function in python
● Opened a terminal t1 · python3
● Typed in t1 · print(1+1)
● Closed t1 · exit 0
```

Ctrl+O shows the screen as the agent saw it. The agent sees no colors. Up to three terminals are open at once.

## Visit a terminal

You can take over the program, for example to type a password. Press ↓ or type `/tasks`, choose the terminal and press Enter. You type in the program until you press Ctrl+].

The agent does not type or read during your visit. It hears that you typed, and sees the screen, not your keys.

## Secrets

When a program hides what is typed, or asks for a password, token or code in usual words, the agent asks you to type it. Other prompts may not be noticed, so do not give the agent a secret to type.

What you type can stay on the screen. When the agent reads it, each piece of 6 characters or more shows as `[typed by the user]`. A shorter piece, or a value that the program prints in another form, is not hidden.

## Questions

With `Ask first` on, slash asks about commands in a terminal as about [`bash` commands](./questions):

```text
⚠ Run this in t1?
```

Text for a program such as Python, `psql` or vim is not checked. What goes into a shell, `ssh` or `docker` is checked.

<a id="production-in-a-terminal"></a>

## Production in a terminal

The [production rules](./production) hold here too, also with `Ask first` off. While `ssh` to a production machine is in front, slash asks before each line that Enter runs. Only `y` allows it, once.

## Details

- A line that slash cannot read, such as one edited with arrows or taken from history with `!!`, is always asked about.
- After `cd`, `ssh`, `sudo` or your own typing, slash does not know the folder any more. It asks more often and does not offer `a`.
- A terminal stops with the chat, or goes on with Ctrl+B. A single run closes it when the answer is done.
