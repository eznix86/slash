import type { TaskId } from "@earendil-works/pi-durable";
import type { QuestionDesk } from "~/agent/questions/desk.ts";
import { underHome } from "~/config/home.ts";
import { type Ask, grantKey, type Target } from "~/sandbox/types.ts";
import type { Asked } from "~/support/question.ts";

function wordsFor(target: Target) {
  switch (target.kind) {
    case "site": {
      const all = target.isShared ? ["A yes counts for all commands that run now."] : [];
      return { reasons: ["The sandbox holds a connection to a new site.", ...all], subject: target.value };
    }
    case "read":
    case "write": {
      const doing = target.kind === "write" ? "writing" : "reading";
      return {
        reasons: [`The sandbox blocked ${doing}.`, "A yes runs the command again from the beginning."],
        subject: `${target.kind} ${underHome(target.value)}${target.isFolder ? " (the whole folder)" : ""}`,
      };
    }
    default:
      return target satisfies never;
  }
}

export function sandboxQuestion(desk: QuestionDesk): Ask {
  return async (target, { task, by }, context, ended) => {
    const { damaged, keeps } = await desk.everywhere();
    const note = damaged === undefined ? undefined : desk.sayOnce(damaged);
    const { reasons, subject } = wordsFor(target);
    const covers = underHome(target.value);
    const asked = {
      kind: "approval",
      verb: "Allow",
      reason: [...reasons, ...(note ? [note] : [])].join("\n"),
      subject,
      ...(by === undefined ? {} : { by }),
      covers,
      exact: true,
      ...(keeps ? { lasting: keeps } : {}),
    } satisfies Asked;
    const key = grantKey(target);
    const kept = { key, covers: `${target.kind} ${covers}` };
    const grants = { onAlways: [key], ...(keeps ? { onEverywhere: [kept] } : {}) };
    return desk.consult(task as TaskId, asked, context, grants, ended);
  };
}
