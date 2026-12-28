import { redactText } from "~/agent/questions/redact.ts";
import { excerptsOf } from "~/inspect/excerpts.ts";
import { type Files, filesIn } from "~/inspect/files.ts";
import { type Quick, quickCheck } from "~/inspect/quick.ts";
import { Refusal, type Subject } from "~/inspect/types.ts";
import { pathsIn, unpack } from "~/inspect/unpack.ts";

export type ScanRequest =
  | { kind: "quick"; subject: Subject; now: number }
  | { kind: "excerpts"; subject: Subject; quick: Quick; scratch: string }
  | { kind: "unpack"; packed: Uint8Array; into: string }
  | { kind: "paths"; packed: Uint8Array };

declare const self: Worker;

async function filesOf({ folder, before }: Subject) {
  const old: Files = before ? await filesIn(before) : new Map();
  return { files: await filesIn(folder), before: old };
}

async function scan(request: ScanRequest) {
  switch (request.kind) {
    case "unpack":
      return unpack(request.packed, request.into);
    case "paths":
      return pathsIn(request.packed);
    case "quick": {
      const { files, before } = await filesOf(request.subject);
      const size = [...files.values()].reduce((total, source) => total + source.size, 0);
      return { quick: quickCheck(request.subject, files, before, request.now), size };
    }
    case "excerpts": {
      const { subject, quick, scratch } = request;
      const excerpts = await excerptsOf({ subject, quick, ...(await filesOf(subject)) }, scratch);
      return subject.isOwn ? { ...excerpts, text: redactText(excerpts.text) } : excerpts;
    }
    default:
      return request satisfies never;
  }
}

type Results = {
  quick: { quick: Quick; size: number };
  excerpts: Awaited<ReturnType<typeof excerptsOf>>;
  unpack: void;
  paths: Set<string>;
};

export type Scanned<Kind extends ScanRequest["kind"]> = Results[Kind];

export type Posted<Kind extends ScanRequest["kind"]> = { done: Scanned<Kind> } | { refused: string };

self.onmessage = async ({ data }) => {
  try {
    postMessage({ done: await scan(data as ScanRequest) });
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    postMessage({ refused: error.message });
  }
};
