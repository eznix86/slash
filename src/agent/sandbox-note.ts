import { shownPath } from "~/config/home.ts";

type Told = { ruleFiles: readonly string[]; isOn: () => Promise<boolean> };

const FORM = '{"sites":{"allow":[],"deny":[]},"files":{"write":[],"hide":[]}}';

export function sandboxNote({ ruleFiles, isOn }: Told) {
  return async () => {
    if (!(await isOn())) return undefined;
    const [all, folder] = ruleFiles.map(shownPath);
    const files = `${all} (all folders)${folder === undefined ? "" : ` and ${folder} (this folder)`}`;
    return `Your bash commands run in a sandbox when this computer can run one. The user's own rules for it are in ${files}: ${FORM}. Change them only when the user asks.`;
  };
}
