---
description: Keep a todo list per folder that you and the agent share.
---

# Todos

Each folder has one todo list that you and the agent share. The global conversation has its own. Open items stay for later sessions.

```bash
/ todos
```

The agent gets the list with your message. It keeps it for work with several steps, and a run shows it:

```text
● Todos · 2 of 5 done
├ ✓ read the config
├ ✓ write the test
├ › fix the parser
├ · update the README
└ · run everything
```

`✓` is done, `›` is in work and `·` is open.

During a long run, the program reminds the agent of the items in work, so that it marks the finished ones. The reminder is not saved.

## The list

| Key                           | Effect                |
| ----------------------------- | --------------------- |
| ↑ ↓                           | move                  |
| Space, Enter                  | check off or reopen   |
| `a`                           | add                   |
| `e`                           | edit                  |
| `x`, Backspace, Delete, twice | remove an item        |
| `c`, twice                    | remove the done items |
| Esc                           | close                 |

Changes are saved at once.

## In scripts

Without a terminal, `/ todos` prints the id, state and text of each item, with tabs between them.

```bash
/ todos add write the release notes
/ todos done 3
/ todos remove 3
```

Other text after `todos` is a prompt.
