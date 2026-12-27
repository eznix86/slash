# AGENTS.md

Put your standing instructions in `AGENTS.md` files. The agent follows them.

```markdown
Use bun, not npm.
Run `bun test` before you say a change is done.
```

## The starter file

The [install script](./installation#install-script) writes a `~/.slash/AGENTS.md` when you have none. It asks the agent to do the whole task on its own, to check its work, to answer in short sentences, and to commit and push only when you ask. It also has rules for comments, tests, TypeScript, git, releases, servers, investigations and subagents. It ends with open questions, such as which small model reads web pages. The agent asks one when a task needs it, writes your answer into the file as a rule, and removes the question. After the last one the section is gone. In a chat the agent asks when a request is unclear. In a background job it decides, and asks only when a wrong choice is costly. The file goes with every request, about 3,200 tokens, so edit it to fit you. The script never changes a file that is there.

## Which files are read

| Order | File                                                          |
| ----- | ------------------------------------------------------------- |
| 1     | `~/.slash/AGENTS.md`, or the one under `SLASH_HOME`           |
| 2     | one per folder, from the root of the git repository downwards |
| 3     | the one in the current folder                                 |

Later files are more specific and win. Without a git repository, only the current folder is read, after your own file.

```text
~/.slash/AGENTS.md          for every folder
~/code/app/AGENTS.md        repository root
~/code/app/web/AGENTS.md    wins inside web/
```

`CLAUDE.md` is not read.

## Rules

- The files are read again before each request to the model, so an edit applies to your next message.
- A file that cannot be read gives one warning.
- Of a file over 100 KB only the start is used.
- Your message wins over `AGENTS.md`, and `AGENTS.md` wins over [memory](./memory).
- Subagents read them too.
