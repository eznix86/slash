---
description: Run a prompt, write to the agent while it works, stop or leave a run, and read what it changed.
---

# Working with slash

One run is one prompt and its answer. slash runs in the current folder, streams its work, saves the session and exits.

```bash
/ add a test for the date parser
```

## A run

A run starts with one line: the folder and the model.

```text
/ in ~/code/app · anthropic/claude-opus-5-6
```

A thinking level that you chose follows the model. A session started with `new` adds `· new session`. The [global conversation](./sessions#the-global-conversation) starts with `/ global in`.

A run goes on with the current [session](./sessions) of the folder. Use `new` to start another. Runs in different sessions of one folder can work at the same time. A session takes one run at a time.

The tool calls between two pieces of the answer form one group:

```text
● Ran a command, read a file ✓
├ Ran ls -la
└ Read package.json
```

A path in the folder is shown relative to it. A path under your home starts with `~`. A [line below](#the-last-line) shows what the run is doing.

An edit shows the lines that it changed, each with its line number:

```text
● Edited src/cart.ts +2 -1
│ 41    const items = cart.items;
│ 42 -  return items.length;
│ 42 +  const sum = add(items);
│ 43 +  return round(sum);
```

On a terminal the answer is shown as rendered Markdown.

## Steer a run

While the agent works, press `/` to write to it. A `›` line opens under the answer. Press `!` instead to run a [command of your own](./your-commands#while-the-agent-works). This needs a terminal for both the keyboard and stderr.

| Key         | Effect                                                        |
| ----------- | ------------------------------------------------------------- |
| Enter       | send: the agent reads it at its next step                     |
| Enter again | send it now: the running command goes to the background       |
| Ctrl+Enter  | both in one press, on terminals that tell it apart from Enter |
| Tab         | send: the agent takes it after its present answer             |
| Esc, Ctrl+D | close the line, send nothing. Then Esc stops the run          |

- A message shows as `› text · queued` until the agent takes it.
- A step lasts as long as its tool calls. While a command of the agent runs, the row adds `· enter again sends it now`. Press Enter again, with no line open. The command [goes on in the background](./background-work#send-a-message-now) and the agent reads your message. A narrow terminal leaves the words out.
- The run stays open until every message is answered, and while the line is open.
- Ctrl+C or a failed run drops what was not taken and prints each text in a `Not sent:` line. This includes messages that a killed run had queued. A chat puts the text back at the next `›`.
- A paste never opens the line. In a chat, `/` is a normal character once you have typed other text.

Ctrl+T goes to the next [thinking level](./models#thinking) of the model.

## Stop or leave a run

| Key    | Effect                                                  |
| ------ | ------------------------------------------------------- |
| Esc    | stop what runs in front, else the answer                |
| Ctrl+C | the same. A stopped run has exit code 130               |
| Ctrl+B | send the run to the [background](./background-runs)     |
| Ctrl+Z | stop the screen only. The agent works on. `fg` shows it |

While the agent waits for a command or a [subagent](./subagents), the activity row says `esc stops it`, where there is room.

- The first press stops only that work, here and on a [machine](./machines). The agent gets the output so far, hears that you stopped it, and goes on. A line says `Stopped 1 command · again stops the answer`.
- A command or subagent that has not started yet, for example while slash checks if it has to ask, is stopped too and never starts.
- A call that is just ending or moving to the background is left alone. The line says `Nothing was stopped · again stops the answer`.
- A second press within 3 seconds stops the whole answer. Later, a press is a first press again.
- With nothing in front, the first press stops the answer at once.
- With a [question](./questions) on screen, the first press closes the question.
- With a steering line, a page of the [work list](./background-work) or a list open, Esc closes that first.
- Commands and subagents in the background, terminals and your `!` commands are not touched by the first press.
- While a run only waits for background work, Esc does nothing.
- A signal from `kill`, a closed pipe, or a script stops the whole run at once.

A failed run exits with code 1. When it failed on a usage limit, the network or a login, the error ends with what to do next. A command that still runs when slash is stopped is ended too. If a run dies before it ends, the next run finishes it first.

## Close the terminal

A run does not need its terminal. Close it, or kill the screen with `kill -9`, and a run that works becomes a [background run](./background-runs), as with Ctrl+B. A chat that waits at `›` with nothing in the background ends, also when it has schedules. A run that works for 30 seconds says once:

```text
still working · you can close the terminal, it goes on · ctrl+b gives your shell back
```

This needs the [second process](#two-processes). Without it, the run ends with its terminal.

## What a run changed

A run that changed files ends with a short list, just above the line of figures:

```text
● 3 files changed +64 -12 · / undo takes it back
  src/cart.ts +22 -8
  test/cart.test.ts new +40
  README.md +2 -4

48s · 17 MB · 3% CPU · haiku-5-5 · 13K/1M · CH 66%
```

It counts what changed in the folder, by the tools and by commands, as [undo](./undo) records it. A file that you save while a tool runs is listed too: [`/ undo`](./undo) lists the files and asks before it changes anything. In a chat it covers the last message only, and the command is `/undo`. A run that is stopped or fails shows it too.

## Pipes and scripts

```bash
git diff | / review this change
/ summarize the changelog > summary.md
```

- The answer goes to stdout. Everything else goes to stderr.
- On a terminal the answer streams. When stdout is piped, each message is written once it is complete, so a failed attempt leaves nothing there.
- When stdin is piped, the prompt waits for it to end. In a script with nothing to pipe, add `</dev/null`.
- Without a terminal nothing waits for you. A step that [needs your yes](./questions) is not done.

## The last line

While the agent works, the line shows `Thinking`, `Working` while tools run, or `Retrying` with the number of the try. Then come the time, the size of the context and the tokens that this answer used:

```text
• Working (65s) · 291K/1M · ↑1.9M ↓22.9k
```

In a narrow terminal the arrows are left out first, then the size.

Long lines wrap between words, under the text they belong to, and a list breaks its key row between keys. A window of fewer than 16 rows leaves out the extra blank lines of questions, lists and chats.

A successful run ends with one line of figures:

```text
4.2s · 15 MB · 3% CPU · opus-5-6 · 217K/1M · CH 99% · $26.17
```

| Part       | Meaning                                                          |
| ---------- | ---------------------------------------------------------------- |
| `4.2s`     | the time of the run                                              |
| `15 MB`    | peak memory of the process that runs the agent                   |
| `3% CPU`   | CPU share of that process                                        |
| `opus-5-6` | the model that answered, without `claude-`                       |
| `217K/1M`  | the tokens of the conversation now, over the context window      |
| `CH 99%`   | the share of this answer's input that was read from the cache    |
| `$26.17`   | the cost of the whole session, as the providers' prices count it |

Memory and CPU do not cover the screen or the commands that bash starts. `CH` and the cost include the subagents. A part that is unknown, or would show as zero, is left out. Piped stderr gets the same line.

## Details

The chat stays short. Ctrl+O opens the details on their own page: the thinking of the model, each shell command with its output, every changed line of an edit, the reports of subagents and the answers. Ctrl+O or Esc takes you back.

- The page opens at the end and goes on while a run works. Move with ↑ ↓, Page Up, Page Down, `g` and `G`.
- It works during a run, between turns and at the prompt of a chat. Esc on the page does not stop the run, and your draft stays.
- When a single run ends while the page is open, the page stays until you close it.
- It has the turns since `/` started, and the earlier turns of a chat that you resume. A very long history loses its oldest lines, and the page says so.
- The thinking is the summary that the provider sends. Some models send none.
- A `· ctrl+o` hint on the line below means that there is something to show.

Keys are read while a run works, when stdin and stderr are terminals and the run is in the foreground.

## Display details

### Colors

The text of the answer is gray. Green marks the `/` of the first line, the `›` of your messages, the dot of work that runs and the names of keys. A failed call has a red dot. Code blocks and added lines color comments, strings, numbers and keywords of common languages. Removed lines are red. A block in another language stays plain.

The colors [follow the background of your terminal](./settings#themes-and-simple-terminals). `COLORTERM=truecolor` gives the exact green. `NO_COLOR` turns the colors off.

### Changed lines and files

At most 8 rows are shown, the changed lines first. When not all of them fit, at most 3 are removed lines if there are enough added ones. A row such as `… 12 more lines` counts the rest, and Ctrl+O shows them. A source line is one row, cut to the width. At most 400 lines of one edit are kept.

The list at the end of a run names at most 5 files, the most changed lines first. A new or deleted file says so. A binary file has no counts.

### Command output

At most 100 lines of output are shown per command: the first 20 and the last 80. While a command runs, only its last lines are shown. When slash did not keep the start of a long output, a first line counts what is missing and the end follows.

### When there is no list of changes

- A file over 5 MB or one that cannot be read has no counts. Then the list does not offer undo. It does not offer it either while another run works in the folder.
- There is no list when slash is not sure of it: a [folder without a snapshot](./undo#folders-without-a-snapshot), no `git`, a file [left alone](./undo#files-left-alone) by undo, another run that changed files here, a resumed run, a command left over from the run before or still running when a chat shows its answer, or a record that is not ready within 1 second.
- A [job](./background-runs#a-job-works-alone) that works in a copy has its own report instead.

### Two processes

On a terminal, under a shell with job control, the agent works in a process of its own and `/` is its screen. The run goes on when its [terminal closes](#close-the-terminal). It ends on Ctrl+C, and when the screen gets SIGTERM or SIGQUIT. Pipes and scripts use one process. When the second process cannot start, a line says so, and Ctrl+B is not possible in that run.
