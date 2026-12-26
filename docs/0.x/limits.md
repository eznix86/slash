# Known limits

## Platform

slash is made on macOS. It is tested on macOS with Apple chips, and on Linux with glibc (Debian) and musl (Alpine). Windows is not supported: use WSL, which is not tested.

- On Linux, a notification needs `notify-send` and a desktop session. Without them nothing is shown.
- On Linux with `systemd-coredump`, Ctrl+\ can take half a minute to end slash, because the system writes a crash dump. Ctrl+C has no such delay.
- On Alpine, slash needs `bash` and `libstdc++`.

The build uses `--aot`, which Bun still marks as experimental.

## Safety

- [Questions](./questions) guard against mistakes, not against an attack. slash does not read the scripts and programs that a command runs.
- A small model in [auto](./production#auto) can be wrong.
- A secret prompt with unusual words, in a [terminal](./terminals#secrets), is not recognised.
- [Undo](./undo#what-is-covered) does not cover ignored files, nested repositories, files over 5 MB, files outside the folder, other machines or effects such as a push.

## Numbers

| Thing                                       | Limit            |
| ------------------------------------------- | ---------------- |
| background commands per conversation        | 10               |
| subagents at once                           | 3                |
| terminals open at once                      | 3                |
| tasks running that one conversation started | 5                |
| schedules per conversation                  | 20               |
| shortest schedule interval                  | 1 minute         |
| your `!` commands beside a run              | 5                |
| ended tasks kept                            | 50               |
| runs in the undo store                      | 20               |
| size of one memory file                     | 8,000 characters |
| size of `AGENTS.md` that is used            | 100 KB           |
| output kept of a background command         | last 32 to 64 KB |

## Other

- Schedules run only while their chat is open or in the background.
- A session takes one run at a time.
- `CLAUDE.md` is not read.
- `web_read` does not read PDF files or images.
