---
description: Add a server over SSH, ask slash if it has been compromised, and approve each change yourself.
---

# Give it a computer

slash can work on any computer that you reach with `ssh`. This guide gives it a server and asks one question: has somebody broken in?

You need a server that you reach with `ssh` without typing a password, as root or as a user whose `sudo` asks for none. Nothing is installed on it.

## 1. Add it

```bash
/ machines
```

Choose **Add a machine**. slash asks four things:

1. The host, such as `root@web1.example.com`, or one from your ssh config.
2. A short name, such as `web1`.
3. A start folder. Press Enter for the home folder.
4. If it is a production machine. Choose **Yes, auto**.

slash tests the connection and saves the machine. Press Esc to close the list.

On a [production](./production) machine, slash asks before each command. With auto, a small model decides which commands only read, and those run without a question. A command with `sudo` is always asked about.

::: tip
The small model is right most of the time, not always. To see each command first, choose **Yes, ask me before each command**.
:::

## 2. Ask

```bash
/ check if web1 has been compromised
```

Name the computer as you saved it. slash looks at logins, open ports, programs, scheduled jobs and changed files:

```text
● Ran commands ✓
├ Ran on web1 · last -n 20 · haiku-5-5: safe
├ Ran on web1 · journalctl -u ssh | grep Accepted · haiku-5-5: safe
├ Ran on web1 · ss -tlnp · haiku-5-5: safe
├ Ran on web1 · ps -eo pid,user,pcpu,args · haiku-5-5: safe
├ Ran on web1 · crontab -l; ls -la /etc/cron.d · haiku-5-5: safe
└ Ran on web1 · find /etc -type f -mtime -7 · haiku-5-5: safe
```

These commands only read, so they run without a question. The end of each row says which model judged the command. For anything else, slash asks first, also for a command that shows keys or passwords.

## 3. Read what it found

```text
Yes, probably. Three things do not belong here:

- /tmp/.x/sysupd uses 97% of the CPU, as www-data, since Tuesday
- /etc/cron.d/sysupd starts it again every 5 minutes
- both appeared 2 minutes after a POST to /upload.php

I found no unknown login over SSH. I have changed nothing.
```

::: tip
A clean answer is a good sign, not a proof. An intruder with root can hide from the programs of the server.
:::

## 4. Decide

Stay in the same folder. The next `/` there goes on with the same conversation, so it knows what it found:

```bash
/ keep a copy of both files, then stop it
```

Now slash asks before each step:

```text
● Run this on web1 (root@web1.example.com)? works on a
  production machine, deletes files that git cannot bring back
  rm /etc/cron.d/sysupd

y once · n no
```

Press `y` to run this one command, or `n` to say why not. The agent reads your reason and looks for another way. [Undo](./undo) does not cover other computers, so read a command before you press `y`.

Stopping the program does not make the server safe again. Close the way in, change the passwords and keys that were on it, and set it up again from a clean image.

## More to ask

```bash
/ why is the disk of web1 full
/ which updates does web1 need
/ why does nginx on web1 answer with 502
```

## Next

- [Machines](./machines): what the agent does there, and what is stored
- [Production and auto](./production): the exact rules
- [Terminals](./terminals): when a program on the server asks for a password
