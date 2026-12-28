export const ASK_BACKGROUND = "\x1b]11;?\x07\x1b[c";

const AMBIGUOUS = 2;
const LONGEST_REPLY = 80;
export type Holding = "nothing" | "keys" | "reply";

const BACKGROUND = /^\x1b\]11;([^\x00-\x1f]*)(?:\x07|\x1b\\)/;
const ATTRIBUTES = /^\x1b\[\?[\d;]*c/;
const PARTIAL = /^\x1b(?:\](?:1(?:1(?:;[^\x00-\x1f]*\x1b?)?)?)?|\[(?:\?[\d;]*)?)?$/;
const BROKEN_OFF = /^\x1b(?:\]11;[^\x00-\x1f]*|\[\?[\d;]*)(?=[\x00-\x1a\x1c-\x1f]|\x1b(?!\\|$))/;

export type ReplyListener = { background: (color: string) => void; attributes: () => void };

export function createReplyFilter(listener: ReplyListener) {
  let held = "";

  function takeReply(text: string) {
    const background = BACKGROUND.exec(text);
    if (background) {
      listener.background(background[1]!);
      return background[0].length;
    }
    const attributes = ATTRIBUTES.exec(text);
    if (!attributes) return BROKEN_OFF.exec(text)?.[0].length ?? 0;
    listener.attributes();
    return attributes[0].length;
  }

  function read(written: string) {
    let kept = "";
    let text = written;
    for (let at = text.indexOf("\x1b"); at >= 0; at = text.indexOf("\x1b")) {
      kept += text.slice(0, at);
      text = text.slice(at);
      const length = takeReply(text);
      if (length === 0 && text.length <= LONGEST_REPLY && PARTIAL.test(text)) {
        held = text;
        return kept;
      }
      kept += text.slice(0, length === 0 ? 1 : 0);
      text = text.slice(length || 1);
    }
    return kept + text;
  }

  return {
    read(chunk: Uint8Array) {
      const written = held + Buffer.from(chunk).toString("latin1");
      held = "";
      return Buffer.from(read(written), "latin1");
    },
    holding(): Holding {
      if (held === "") return "nothing";
      return held.length <= AMBIGUOUS ? "keys" : "reply";
    },
    release() {
      const keys = held.length <= AMBIGUOUS ? held : "";
      held = "";
      return Buffer.from(keys, "latin1");
    },
  };
}

export type ReplyFilter = ReturnType<typeof createReplyFilter>;
