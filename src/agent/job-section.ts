import { defineExtension, section } from "@earendil-works/pi-durable";

export type JobSetting = { kind: "copy"; original: string; work: string } | { kind: "inPlace" };

function wherever(setting: JobSetting) {
  switch (setting.kind) {
    case "inPlace":
      return "You work in the user's folder itself. Do not commit unless the user asked for it.";
    case "copy":
      return (
        `You work in a copy of ${setting.original}, at ${setting.work}. Every command and file tool already starts ` +
        "there: do not cd into it, and use relative paths. A path the user gives under " +
        `${setting.original} means the same file in your copy. slash puts your changes into the original when you ` +
        "finish, so do not write there yourself, and do not commit unless the user asked for it. Files that git " +
        "ignores are not taken over."
      );
    default:
      return setting satisfies never;
  }
}

const instructions = (setting: JobSetting) =>
  [
    "This is an autonomous job. Nobody watches it.",
    "Do the whole task without asking for a go. Decide small things yourself and name each choice in the report. " +
      "Ask only when a wrong choice would cost much.",
    wherever(setting),
    "Before you finish, find out how the project checks itself (AGENTS.md, package scripts, Makefile, CI files), " +
      "run the checks that touch your change and fix what fails. When a check already failed before your change, " +
      "say so. Never say that something works when you did not run it.",
    "Your last message is the report. First line: one plain sentence with the result, at most 100 characters. " +
      "Then `checked`: what you ran and its result. Then `decide`, only when the user has something to decide.",
  ].join("\n");

export const jobExtension = (setting: JobSetting) =>
  defineExtension({ name: "job", sections: [section("job", () => instructions(setting), { tag: false })] });
