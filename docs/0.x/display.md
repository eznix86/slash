---
description: Set motion and colors, and use slash in a simple terminal.
---

# Colors and simple terminals

slash picks colors for a light or a dark background on its own.

## Motion

To stop everything that moves on the screen:

```bash
/ settings motion off
```

Text then arrives in whole pieces, and the time on the activity line changes once each second.

## Colors

| You set                           | You get                                     |
| --------------------------------- | ------------------------------------------- |
| `NO_COLOR`                        | no colors                                   |
| `COLORTERM`                       | `truecolor` gives the logo its exact colors |
| `TERM=xterm`, without `COLORTERM` | 16 colors, the colors of your terminal      |
| `TERM=dumb`                       | plain text, no motion                       |

The other 16 color names are `linux`, `screen`, `ansi`, `vt100`, `vt220`, `rxvt` and names that end in `-16color`.

To find the background, slash asks the terminal. A terminal that does not answer is read from `COLORFGBG`, and else counts as dark.

## With `TERM=dumb`

Lists print as plain text, with a line that says what to type to change them. Use `/ <prompt>` instead of a chat: it goes on in the same conversation.

A question prints as plain lines. Type the answer and press Enter:

| Question | What to type                                                         |
| -------- | -------------------------------------------------------------------- |
| approval | one of the letters shown. `n` can have a reason: `n use another way` |
| choice   | a number, or numbers with commas. `0` is for your own words          |
| cost     | `y` or `n`                                                           |

Ctrl+D answers no, and Ctrl+C stops the run.

## Screen readers

Terminals support screen readers poorly. To get plain lines and still answer questions, set `TERM=dumb`. To only read an answer, pipe it: `/ <prompt> | cat`.
