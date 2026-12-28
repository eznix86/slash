import { dlopen } from "bun:ffi";
import { closeSync } from "node:fs";

const MUSL_ARCH = process.arch === "arm64" ? "aarch64" : "x86_64";

const FLUSH_INPUT = process.platform === "darwin" ? 1 : 0;
const LIBRARIES = process.platform === "darwin" ? ["libSystem.B.dylib"] : ["libc.so.6", `libc.musl-${MUSL_ARCH}.so.1`];
let system: ReturnType<typeof openSystem> | undefined;

export function isForeground(descriptor = 0) {
  system ??= openSystem();
  const owner = system?.tcgetpgrp(descriptor);
  return owner === undefined || owner < 0 ? undefined : owner === system!.getpgrp();
}

export function flushInput(descriptor = 0) {
  system ??= openSystem();
  system?.tcflush(descriptor, FLUSH_INPUT);
}

export function sessionLeader() {
  system ??= openSystem();
  const leader = system?.getsid(0);
  return leader !== undefined && leader > 0 ? leader : undefined;
}

export function isJobOfAShell(descriptor = 0) {
  if (isForeground(descriptor) !== true) return false;
  const { getpgrp, getpgid, getsid } = system!;
  return getsid(process.ppid) === getsid(0) && getpgid(process.ppid) !== getpgrp();
}

function closeStdinInBackground() {
  if (isForeground() === false) closeSync(0);
}

export function keepExitFromResettingTheTerminal() {
  if (!process.listeners("exit").includes(closeStdinInBackground)) process.on("exit", closeStdinInBackground);
}

function openSystem() {
  for (const library of LIBRARIES) {
    const system = openLibrary(library);
    if (system) return system;
  }
  return undefined;
}

function openLibrary(library: string) {
  try {
    return dlopen(library, {
      getpgrp: { args: [], returns: "int" },
      getpgid: { args: ["int"], returns: "int" },
      getsid: { args: ["int"], returns: "int" },
      tcgetpgrp: { args: ["int"], returns: "int" },
      tcflush: { args: ["int", "int"], returns: "int" },
    }).symbols;
  } catch {
    return undefined;
  }
}
