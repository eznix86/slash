function starts() {
  if (!["bwrap", "socat", "rg"].every((program) => Bun.which(program))) return false;
  const probe = "bwrap --unshare-user --unshare-pid --unshare-net --ro-bind / / --dev /dev --proc /proc true";
  return Bun.spawnSync(probe.split(" "), { stdout: "ignore", stderr: "ignore" }).success;
}

export const canSandbox = process.platform === "darwin" || starts();
