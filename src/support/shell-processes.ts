export const RUNS = [
  "runs() {",
  '  kill -0 "$1" 2>/dev/null || return 1',
  '  read -r slash_stat 2>/dev/null </proc/"$1"/stat || return 0',
  '  case $slash_stat in *") Z "*) return 1 ;; esac',
  "}",
].join("\n");

export const LISTED =
  "listed() { if [ -r /proc/self/stat ]; then cat /proc/[0-9]*/stat 2>/dev/null | " +
  "awk '{ pid = $1; sub(/^.*\\) /, \"\"); print pid, $2, $3, $1 }'; " +
  "else ps -A -o pid= -o ppid= -o pgid= -o stat=; fi; }";
