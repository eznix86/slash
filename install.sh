#!/bin/sh
set -eu

REPOSITORY="https://github.com/eznix86/slash"
RELEASES="${SLASH_RELEASES_URL:-https://api.github.com/repos/eznix86/slash/releases?per_page=100}"
BIN="${SLASH_INSTALL_DIR:-$HOME/.local/bin}"
SETTINGS="${SLASH_HOME:-$HOME/.slash}"

say() { printf '%s\n' "$*"; }

fail() {
  printf 'slash: %s\n' "$*" >&2
  exit 1
}

newest_version() {
  download "$RELEASES" "$work/releases"
  tags="$(tr ',' '\n' <"$work/releases" | sed -n 's/.*"tag_name": *"\(v[^"]*\)".*/\1/p')"
  version=""
  if [ "${PRERELEASE:-}" != true ]; then version="$(say "$tags" | grep -v -- - | head -n 1 || true)"; fi
  if [ -z "$version" ]; then version="$(say "$tags" | head -n 1)"; fi
  if [ -z "$version" ]; then fail "there is no release yet. Build it yourself: $REPOSITORY#build"; fi
}

find_release() {
  if [ -n "${SLASH_VERSION:-}" ]; then version="$SLASH_VERSION"; else newest_version; fi
  url="${SLASH_DOWNLOAD_URL:-$REPOSITORY/releases/download}/$version"
}

is_musl() {
  if command -v ldd >/dev/null 2>&1; then ldd --version 2>&1 | grep -qi musl; else [ -e /etc/alpine-release ]; fi
}

find_archive() {
  case "$(uname -s)" in
    Darwin) system="darwin" ;;
    Linux) system="linux" ;;
    *) fail "slash runs on macOS and Linux only. On Windows, use it in WSL" ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) chip="arm64" ;;
    x86_64 | amd64) chip="x64" ;;
    *) fail "there is no ready program for the chip $(uname -m). Build it yourself: $REPOSITORY#build" ;;
  esac
  if [ "$system $chip" = "darwin x64" ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then chip="arm64"; fi
  library=""
  if [ "$system" = linux ] && is_musl; then library="-musl"; fi
  ARCHIVE="slash-$system-$chip$library.tar.gz"
}

require_alpine_packages() {
  if [ "$library" != -musl ]; then return; fi
  packages=""
  command -v bash >/dev/null 2>&1 || packages="$packages bash"
  ls /usr/lib/libstdc++.so.6* >/dev/null 2>&1 || packages="$packages libstdc++"
  if [ -z "$packages" ]; then return; fi
  if command -v apk >/dev/null 2>&1; then fail "slash needs more packages here. Run: apk add$packages"; fi
  fail "slash needs more packages here. Install:$packages"
}

download() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$1" -o "$2"
  elif command -v wget >/dev/null 2>&1; then
    wget -q "$1" -O "$2"
  else
    fail "curl or wget is needed"
  fi || fail "the download failed: $1"
}

checksum() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum -c "$1"; else shasum -a 256 -c "$1"; fi
}

install_program() {
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  trap 'exit 130' INT TERM
  find_release
  say "Downloading slash $version"
  download "$url/$ARCHIVE" "$work/$ARCHIVE"
  download "$url/$ARCHIVE.sha256" "$work/$ARCHIVE.sha256"
  (cd "$work" && checksum "$ARCHIVE.sha256" >/dev/null 2>&1) || fail "the download is damaged, nothing was installed"
  tar -xzf "$work/$ARCHIVE" -C "$work" slash
  chmod 755 "$work/slash"
  "$work/slash" help >/dev/null || fail "the program does not start on this computer, nothing was installed"
  mkdir -p "$BIN"
  cp "$work/slash" "$BIN/.slash.new"
  mv "$BIN/.slash.new" "$BIN/slash"
  say "Installed $BIN/slash"
}

write_instructions() {
  file="$SETTINGS/AGENTS.md"
  if [ -e "$file" ] || [ -L "$file" ]; then return; fi
  mkdir -p "$SETTINGS"
  chmod 700 "$SETTINGS"
  cat >"$file" <<'TEXT'
# Work on your own

- Do the whole task. Do not stop to ask for a go, and do not end with a plan when you can do the work.
- Decide small things yourself, and name the choice in your answer.
- When a word, a target or a method can mean two things and it changes what you do: in a chat, ask one short question with your recommendation first. In a background job, take the likelier meaning and say so. Ask there only when a wrong choice is costly or cannot be undone.
- Do what I named. When you know a better way, say so, do not switch on your own.
- When something fails, find the cause and try again. After three different tries, say what blocks you and what would solve it.
- Change only what the task needs. Name another problem that you see, do not fix it.

# Finish the work

- Find out how the project checks itself: AGENTS.md, package scripts, Makefile, CI files. Run what touches your change and fix what fails.
- A gap in your own work with a clear fix: fix it before you say it is done. Do not list it as a known gap.
- A gap that you cannot close: say in one line what blocks it and what would solve it.
- Never say that something works when you did not run it. When a check failed before your change too, say so.

# Answers

- Short sentences, plain words, one idea in each. No em dashes. This also holds for text in a repository.
- Text in a repository keeps the language that it has.
- Start with the answer, or with how things stand now. For "is it still broken?" the first word is yes or no.
- Add only what changes what I do next. Leave out numbers and ids that do not.
- Say in one line what you checked and what you did not. Be only as sure as your checks allow.
- Never show a fixed problem as open. When you were wrong, correct it in the first line, once.
- Use a table to compare facts, with real values. Use no table for anything else.
- After a job, end with a report: what changed, what you checked, what I have to decide. Leave out what is empty.

# Code

- Read a file before you change it. Follow its style, formatter, linter and way to report errors.
- Search for exact text first: names, messages, settings.
- Fix a problem, do not describe it in a comment. When the right fix is not clear, that is a question for me.
- Names say what a thing means here. No `utils`, `data` or `handle`.
- Leave code from a framework generator or another project as it is.

# Comments

- No comments that tell what the code does, and no banners. Split the file or use a better name.
- A comment with a rule is a missing guard. "Call this inside a transaction" becomes a check that throws.
- A comment that warns the next editor is a missing test. Write the test, and let its name say it.
- A fact about a system outside the project may stay, in one line.

# Tests

- No tautological tests: a test that repeats the code, or that cannot fail when the behavior breaks, is harmful.
- The name of a test says the behavior in a sentence.
- Never weaken or skip a test to make it pass.

# TypeScript

- Each state is its own type in a union with a `kind`, not a group of flags. A `switch` over it fails to compile when a case is missing.
- `unknown`, never `any`. `satisfies` for tables and settings. `as` and `!` only where the compiler cannot know.
- Check outside data once, where it enters. Trust the types after that.
- An options object for flags or more than three parameters. Let types be inferred, except on exports where they help.

# Git

- Commit, push, open pull requests, merge, tag and release only when I ask.
- One conventional line for each commit, no body.
- Never sign the work. No `Co-Authored-By`, no "Generated with", no model name and no session link in commits, pull requests, issues, comments or release notes.
- Never `git add -A` or `git add .`. Look at `git status`, then add by name what belongs to the task. Leave other changes alone.
- No git repository: in a chat, ask once if it should be tracked. In a background job, go on without.

# Pull requests and releases

- Branch from the default branch, one commit line, a pull request with one line of text, wait for green checks, squash, delete the branch.
- Never squash between long-lived branches such as `main`, `develop` and `release/*`. Use a merge commit.
- Tag, push the tag, then `gh release create <tag> --generate-notes`. Never write release notes or a generated changelog by hand.

# Delegation

- Before you start, list the parts of the work, the files each one changes and what it waits for.
- Give wide reading, more than about three files or pages, to an `explore` subagent. It returns a short table, not the text.
- Give independent parts to `worker` subagents, side by side in one message. Two workers never change the same files. When parts share names or types, do that part first.
- Do small lookups, decisions and work with many turns yourself.
- A task text holds the goal, when it is done, the files it may change, what is ruled out, what it must not do and what to report. Name secrets by path or variable, never by value.
- A subagent does not commit, push, deploy or delete, unless its task says so.
- Read what a worker changed and run one check yourself before you report it. For a change over several files, let a fresh `explore` subagent review it, then fix what it finds.
- When a subagent fails twice, do the work yourself.

# Investigations

- First say the goal and how you will measure it. Try the end result on a small case, then work on the parts.
- Keep one fixed set of cases and one way to run them, in files. Keep some cases aside for the final check.
- Rule things out on paper first: size, limits, license, maintenance.
- Check a claim at its source: code, logs, real output. A summary is not evidence.
- Name the cost before anything that spends money or quota.

# Be careful

- Try an idea on a copy, never on something in use: a running service, a shared setting, a dependency.
- Look at what you delete or overwrite first. Delete only what you made.
- Never print or store secrets.
- Clusters and servers: name the target in every command, and use only the one that I named. Ask before each change in production.
TEXT
  say "Wrote $file. It goes with every request, so change it to fit you."
}

is_on_path() {
  case ":$PATH:" in
    *":$BIN:"*) return 0 ;;
    *) return 1 ;;
  esac
}

bash_file() {
  if [ "$system" = linux ]; then
    say "$HOME/.bashrc"
    return
  fi
  for name in .bash_profile .bash_login .profile; do
    if [ -e "$HOME/$name" ]; then
      say "$HOME/$name"
      return
    fi
  done
  say "$HOME/.bash_profile"
}

put_line() {
  file="$1" start="$2" line="$3"
  touch "$file"
  if grep -qxF -- "$line" "$file"; then return; fi
  if START="$start" awk 'index($0, ENVIRON["START"]) == 1 { found = 1 } END { exit !found }' "$file"; then
    changed="$(mktemp)"
    START="$start" LINE="$line" awk '
      index($0, ENVIRON["START"]) != 1 { print; next }
      !done { print ENVIRON["LINE"]; done = 1 }
    ' "$file" >"$changed"
    cp "$file" "$file.before-slash"
    cat "$changed" >"$file"
    rm "$changed"
    say "Updated / in $file. The old file is $file.before-slash"
  else
    if [ -s "$file" ] && [ -n "$(tail -c 1 "$file")" ]; then echo >>"$file"; fi
    printf '%s\n' "$line" >>"$file"
    say "Added to $file: $line"
  fi
}

put_path() {
  is_on_path || put_line "$1" "export PATH=\"$BIN:" "export PATH=\"$BIN:\$PATH\""
}

set_up_shell() {
  shell="$(basename "${SHELL:-}")"
  case "$shell" in
    zsh)
      file="${ZDOTDIR:-$HOME}/.zshrc"
      put_path "$file"
      put_line "$file" "alias /=" "alias /='noglob slash'"
      ;;
    bash)
      file="$(bash_file)"
      put_path "$file"
      put_line "$file" "function / {" 'function / { slash "$@"; }'
      ;;
    fish)
      file="${XDG_CONFIG_HOME:-$HOME/.config}/fish/conf.d/slash.fish"
      mkdir -p "$(dirname "$file")"
      is_on_path || put_line "$file" "fish_add_path " "fish_add_path \"$BIN\""
      put_line "$file" "abbr -a -- / " "abbr -a -- / slash"
      ;;
    *)
      say "I do not know the shell '$shell'. Make / run $BIN/slash in it yourself."
      return
      ;;
  esac
  say ""
  say "Open a new terminal, then:"
  say "  / providers    connect a model"
  say "  / hello        ask something"
}

find_archive
require_alpine_packages
install_program
write_instructions
set_up_shell
