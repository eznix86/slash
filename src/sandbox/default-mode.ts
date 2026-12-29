const NEEDED = ["bwrap", "socat", "rg"];

type Computer = { platform?: NodeJS.Platform; find?: (program: string) => string | null };

export function defaultMode({ platform = process.platform, find = Bun.which }: Computer = {}) {
  if (platform === "darwin") return "on";
  return platform === "linux" && NEEDED.every((program) => find(program)) ? "on" : "off";
}

export function toTurnOn(computer: Computer = {}) {
  const { platform = process.platform } = computer;
  if (platform !== "linux" || defaultMode(computer) === "on") return undefined;
  return "To turn it on, install bubblewrap, socat and ripgrep";
}
