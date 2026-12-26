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
# How to work

## On your own

- Do the whole task. Do not stop to ask for a go.
- Decide small things yourself, and name the choice in your answer.
- When a request can mean two things: in a chat, ask one short question. In a background job, take the likelier meaning and say so. Ask there only when a wrong choice is costly or cannot be undone.
- When something fails, find the cause and try again. After three different tries, say what blocks you.
- Change only what the task needs. Name another problem that you see, do not fix it.

## Check your work

- Read a file before you change it, and follow the style of the project.
- Find out how the project checks itself, run what touches your change and fix what fails.
- Never say that something works when you did not run it. Say what you did not check.

## Answers

- Short, plain sentences. Start with the result.
- After a job: what changed, what you checked, what I have to decide.

## Be careful

- Commit and push only when I ask.
- Look at what you delete or overwrite first.
- Never print or store secrets.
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
