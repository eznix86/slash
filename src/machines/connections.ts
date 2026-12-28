import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { ownConfigFile, sshProgram, sshTarget } from "~/machines/ssh-config.ts";
import { type Machine, machineName } from "~/machines/store.ts";
import { Unreachable } from "~/machines/unreachable.ts";
import { restoreOnExit } from "~/support/restore-on-exit.ts";
import { unlessAborted } from "~/support/unless-aborted.ts";

const SESSIONS_PER_CONNECTION = 8;
const KEPT_IDLE_SECONDS = 60;
export const READY_WITHIN_MS = 30_000;

export const noAnswerWithin = (milliseconds: number) => `did not answer within ${milliseconds / 1000} seconds`;

type Target = { host: string; name: string };

type Master = { host: string; path: string; active: number; opened: Promise<{ home: string }> };

export type Lease = {
  command: (remote: string) => string[];
  home: string;
  readyWithinMs: number;
  discard: () => void;
  [Symbol.dispose]: () => void;
};

function sshArguments(options: string[]) {
  const config = ownConfigFile();
  return [
    sshProgram(),
    ...(config === undefined ? [] : ["-F", config]),
    ...["-T", "-a", "-x"],
    ...[
      "BatchMode=yes",
      "ConnectTimeout=10",
      "ServerAliveInterval=15",
      "ServerAliveCountMax=3",
      "ClearAllForwardings=yes",
      "PermitLocalCommand=no",
      "RemoteCommand=none",
      ...options,
    ].flatMap((option) => ["-o", option]),
  ];
}

export function connectionFailure({ host, name }: Target, stderr: string) {
  const retry = `Run ssh ${sshTarget(host)} once`;
  if (/IDENTIFICATION HAS CHANGED/i.test(stderr)) {
    return `The host key of ${name} has changed. ${retry} and read what it says before you trust it.`;
  }
  if (/host key verification failed/i.test(stderr)) {
    return `${name} has an unknown host key. ${retry}, check the key and accept it, then try again.`;
  }
  if (/permission denied \(|too many authentication failures/i.test(stderr)) {
    return `${name} refused the login. Only keys and agents work, never a typed password. ${retry} to see why, then add your key to the machine or to ssh-agent.`;
  }
  const last = stderr.trim().split("\n").at(-1) || "ssh ended without a reason";
  return `Cannot reach ${name}: ${last}. ${retry} to see why.`;
}

export function openConnections({ readyWithinMs = READY_WITHIN_MS } = {}) {
  const masters = new Map<string, Master[]>();
  const retired = new Set<Master>();
  const connecting = new Set<Bun.Subprocess>();
  let opened: { folder: string; guard: Disposable } | undefined;
  let next = 0;

  const controlArguments = (path: string, extra: string[] = []) => sshArguments([`ControlPath=${path}`, ...extra]);

  function closeMaster({ path, host }: Pick<Master, "path" | "host">) {
    if (existsSync(path)) {
      Bun.spawnSync([...controlArguments(path), "-O", "exit", "--", sshTarget(host)], {
        stdout: "ignore",
        stderr: "ignore",
      });
    }
    rmSync(path, { force: true });
  }

  function close() {
    for (const child of connecting) child.kill("SIGKILL");
    for (const master of [...retired, ...[...masters.values()].flat()]) closeMaster(master);
    retired.clear();
    masters.clear();
    if (opened) rmSync(opened.folder, { recursive: true, force: true });
    const guard = opened?.guard;
    opened = undefined;
    guard?.[Symbol.dispose]();
  }

  function folder() {
    opened ??= { folder: mkdtempSync("/tmp/slash-ssh-"), guard: restoreOnExit(close) };
    return opened.folder;
  }

  async function connect(path: string, target: Target) {
    const mark = crypto.randomUUID();
    const persisting = ["ControlMaster=yes", `ControlPersist=${KEPT_IDLE_SECONDS}`];
    const command = `exec /bin/sh -c 'printf "%s%s%s" ${mark} "$HOME" ${mark}'`;
    const child = Bun.spawn([...controlArguments(path, persisting), "--", sshTarget(target.host), command], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
    });
    connecting.add(child);
    const silent = Promise.withResolvers<never>();
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      closeMaster({ path, host: target.host });
      const why = `${target.name} ${noAnswerWithin(readyWithinMs)}, so nothing was run there.`;
      silent.reject(new Unreachable(`${why} Run ssh ${sshTarget(target.host)} once to see why.`));
    }, readyWithinMs);
    try {
      const answered = Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      const [stdout, stderr, code] = await Promise.race([answered, silent.promise]);
      const home = stdout.split(mark)[1];
      if (code !== 0 || home === undefined) throw new Unreachable(connectionFailure(target, stderr));
      return { home };
    } finally {
      clearTimeout(timer);
      connecting.delete(child);
    }
  }

  function release(master: Master) {
    master.active--;
    if (master.active === 0 && retired.delete(master)) closeMaster(master);
  }

  function forget(master: Master) {
    const all = masters.get(master.host);
    const at = all?.indexOf(master) ?? -1;
    if (at >= 0) all!.splice(at, 1);
  }

  async function lease(target: Target, signal?: AbortSignal): Promise<Lease> {
    signal?.throwIfAborted();
    const { host } = target;
    const all = masters.get(host) ?? [];
    masters.set(host, all);
    let master = all.find((one) => one.active < SESSIONS_PER_CONNECTION);
    const isNew = !master;
    if (!master) {
      const path = `${folder()}/${next++}`;
      master = { host, path, active: 0, opened: connect(path, target) };
      all.push(master);
    }
    const taken = master;
    taken.active++;
    let home: string;
    try {
      signal?.throwIfAborted();
      ({ home } = await unlessAborted(taken.opened, signal));
    } catch (error) {
      if (!signal?.aborted) forget(taken);
      release(taken);
      throw error;
    }
    if (!isNew && !existsSync(taken.path)) {
      forget(taken);
      return lease(target, signal);
    }
    return {
      home,
      readyWithinMs,
      command: (remote) => [...controlArguments(taken.path, ["ControlMaster=no"]), "--", sshTarget(host), remote],
      discard() {
        forget(taken);
        retired.add(taken);
      },
      [Symbol.dispose]: () => release(taken),
    };
  }

  return { lease, close };
}

export type Connections = ReturnType<typeof openConnections>;

export async function testConnection(machine: Machine, signal?: AbortSignal) {
  const connections = openConnections();
  try {
    using _lease = await connections.lease({ host: machine.host, name: machineName(machine) }, signal);
  } finally {
    connections.close();
  }
}
