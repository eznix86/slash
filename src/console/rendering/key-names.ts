import type { Palette } from "~/console/rendering/palette.ts";

const CHORD = String.raw`[Cc]trl\+(?:[Ee]nter|[A-Za-z\]])`;
const NAMED = String.raw`[Ee]nter(?: again)?|[Ee]sc|[Tt]ab|[Ss]pace|[Bb]ackspace|[Dd]elete|↑↓|↑|↓`;
const STARTING = String.raw`(?<=^\s*| · )(?:${NAMED}|[a-z](?![^ ])|[/!](?= ))(?![\w+'])`;
const PRESSED = String.raw`(?<=[Pp]ress )[a-z](?= again)`;
const KEY_NAMES = new RegExp(`(${STARTING}|${PRESSED}|(?<![\\w+])${CHORD}(?![\\w+]))`);

export function keyed(hint: string, palette: Palette, paint: (part: string) => string = palette.dim) {
  return hint
    .split(KEY_NAMES)
    .map((part, at) => (at % 2 ? palette.accent(part) : paint(part)))
    .join("");
}
