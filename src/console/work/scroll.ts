import type { Key } from "~/console/prompts/keys.ts";

const ANCHOR_ROWS = 3;

type Place = { kind: "following" } | { kind: "held"; top: number; anchor: string[]; unseen: number };

export function createScroll() {
  let place: Place = { kind: "following" };
  let body: string[] = [];
  let room = 0;

  const lowest = () => Math.max(0, body.length - room);

  function found({ top, anchor }: Extract<Place, { kind: "held" }>) {
    for (let at = Math.min(top, body.length - 1); at >= 0; at--) {
      if (anchor.every((line, index) => body[at + index] === line)) return at;
    }
    return undefined;
  }

  function hold(top: number, unseen: number) {
    place = { kind: "held", top, unseen, anchor: body.slice(top, top + ANCHOR_ROWS) };
  }

  function moveTo(wanted: number) {
    const top = Math.max(0, wanted);
    if (top >= lowest()) place = { kind: "following" };
    else hold(top, Math.max(place.kind === "held" ? place.unseen : body.length, top + room));
  }

  return {
    press(key: Key) {
      const top = place.kind === "held" ? place.top : lowest();
      if (key.name === "up") moveTo(top - 1);
      else if (key.name === "down") moveTo(top + 1);
      else if (key.name === "pageUp") moveTo(top - room);
      else if (key.name === "pageDown") moveTo(top + room);
      else if (key.name === "text" && !key.isPasted && key.text === "g") moveTo(0);
      else if (key.name === "text" && !key.isPasted && key.text === "G") moveTo(lowest());
    },
    window(next: string[], height: number) {
      body = next;
      room = height;
      if (place.kind === "following") return { lines: height > 0 ? body.slice(-height) : [], unseen: 0 };
      const at = found(place);
      const top = at ?? Math.min(place.top, lowest());
      const unseen = Math.min(body.length, Math.max(place.unseen + top - place.top, top + room));
      if (at !== undefined) hold(top, unseen);
      return { lines: body.slice(top, top + room), unseen: body.length - unseen };
    },
  };
}
