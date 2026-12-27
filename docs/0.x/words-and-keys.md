# Words and keys

Words you can type after `/` are on [Command line](./command-line#words). Words for a chat are on [Chat](./chat#words-of-the-chat), and `/exit` or `/quit` leaves one. `/ update` [updates slash](./installation#update).

## During a run

| Key      | Effect                                                            |
| -------- | ----------------------------------------------------------------- |
| `/`      | [write to the agent](./working#steer-a-run)                       |
| Enter    | [send a queued message now](./background-work#send-a-message-now) |
| `!`      | [run your own command](./your-commands#while-the-agent-works)     |
| Ctrl+O   | open or close the [details](./working#details) page               |
| Ctrl+T   | next [thinking level](./models#thinking)                          |
| Ctrl+B   | send the run to the [background](./background-runs)               |
| ↓        | open the [list of work](./background-work#the-activity-bar)       |
| Ctrl+C   | [stop](./working#stop-or-leave-a-run), the command first          |
| Esc      | the same, when nothing is open                                    |
| Ctrl+Z   | stop the screen only. `fg` brings it back                         |
| `Ctrl+\` | works as usual                                                    |

In a single run, other keys are ignored.

## Editing a line

| Key                       | Effect              |
| ------------------------- | ------------------- |
| ← →                       | move                |
| Alt+B, Alt+F              | move by a word      |
| Home, End, Ctrl+A, Ctrl+E | start, end of line  |
| Ctrl+W, Alt+Backspace     | delete a word       |
| Ctrl+U                    | delete to the start |

## In lists

| Key                           | Effect                    |
| ----------------------------- | ------------------------- |
| ↑ ↓                           | move                      |
| Enter                         | choose or open            |
| `x`, Backspace, Delete, twice | remove, in lists that can |
| Esc                           | close                     |

Each list has more keys: [sessions](./sessions#the-list), [tasks](./background-runs#the-list-of-tasks), [todos](./todos#the-list), [memory](./memory#your-notes), [schedules](./schedules#list-and-remove), [undo](./undo), [settings](./settings).

## At a question

| Key    | Effect                                                |
| ------ | ----------------------------------------------------- |
| `y`    | allow this one action                                 |
| `a`    | allow what the line says, for the rest of the session |
| `g`    | allow what `a` allows, in every project               |
| `n`    | no, with a reason for the agent                       |
| Ctrl+O | show a long command                                   |

See [Questions and risky actions](./questions).

## In a terminal visit

Ctrl+] leaves the program running and goes back.
