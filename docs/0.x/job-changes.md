---
description: See how the changes of a background job reach your folder, and what stays in its copy.
---

# What a job changes

A job started with `/ -b` works in a copy of your project. The project is the git repository around your folder, or else the folder itself. The copy holds everything, also uncommitted changes, `node_modules` and `.env`. It is in `~/.slash/_copies`.

When the job is done, its changes go into your folder. `/ undo` takes them all back. If the task says that the delivery is not complete, the rest is in the copy.

## When you changed a file too

slash merges both. When it cannot, your file stays and the agent gets one message to solve it in its copy. If that fails, the task shows `conflict` and the path of the copy.

## Commits and tags

Commits and stashes of the job go to a new branch, `slash/task-<number>`. Your own branches do not move. The changed files are also in your folder. New tags of the job come over under their own names.

## What stays in the copy

The task names each of these:

- files that git ignores, if the job made or changed them
- changes in a repository inside your project
- files over 5 MB

Files in `node_modules` and in usual build folders are left out. A failed or stopped job changes nothing in your folder, and its task says `changes are in <path>`.

## When there is no copy

The job works in your folder itself, and says so:

- in your home folder or above it, and in the global conversation
- without `git`
- in a linked worktree or a submodule, or when `.git` is a link
- when the project holds `~/.slash`, or the copy cannot be made, for example on a full disk

Ctrl+B, tasks that the agent starts and `c` on a task always work in your folder.
