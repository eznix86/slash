const CSI = String.raw`(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]`;
const STRING = String.raw`(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\p{Cc}]*(?:\x07|\x1b\\|\x9c)`;
const SHORT = String.raw`\x1b(?![\[\]PX^_])[ -/]*[0-~]`;
const SEQUENCES = new RegExp(`${CSI}|${STRING}|${SHORT}`, "gu");

export function clean(text: string) {
  return text
    .replace(SEQUENCES, "")
    .replace(/\p{Cc}/gu, (control) => (control === "\n" || control === "\t" ? control : ""));
}
