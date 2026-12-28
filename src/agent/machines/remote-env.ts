import { closeSync, mkdtempSync, openSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import {
  type BinaryReader,
  err,
  type ExecutionEnv,
  ExecutionError,
  FileError,
  type FileInfo,
  LineScanner,
  ok,
  type Result,
  type ShellExecOptions,
  type ShellExecResult,
} from "@earendil-works/pi-durable/env";
import type { Workspace } from "~/agent/risk/finding.ts";
import type { Connections } from "~/machines/connections.ts";
import { Unreachable } from "~/machines/unreachable.ts";
import {
  canonicalBody,
  type Command,
  execScript,
  FAILED,
  fileScript,
  infoBody,
  found,
  type Found,
  lookBody,
  readBody,
  writeBody,
} from "~/machines/scripts.ts";
import { type Ran, runSession } from "~/machines/session.ts";
import { type Machine, machineName } from "~/machines/store.ts";
import { messageOf } from "~/support/message-of.ts";

export const LARGEST_READ = 50 * 1024 * 1024;

export const lostCommand = (name: string) =>
  `Lost the connection to ${name}. The command may have run or still run there: check before you run it again.`;

const mayStillRun = (name: string) => `${name} did not confirm the stop: the command may still run there.`;

const mayBeWritten = (name: string, path: string) =>
  `${name} did not confirm the stop: check ${path}, it may have been written.`;

type Exit = ShellExecResult & { leftProcesses?: boolean };

type Options = { connections: Connections; home: string; endsLeftovers?: boolean; warn: (message: string) => void };

export class RemoteExecutionEnv implements ExecutionEnv {
  readonly id: string;
  readonly name: string;
  cwd: string;
  private readonly running = new Set<AbortController>();

  constructor(
    private readonly machine: Machine,
    private readonly options: Options,
  ) {
    this.name = machineName(machine);
    this.id = `ssh:${this.name}`;
    this.cwd = this.placed(machine.folder ?? ".", options.home);
  }

  private placed(path: string, from: string) {
    const expanded = path === "~" ? this.options.home : path.replace(/^~\//, `${this.options.home}/`);
    return posix.resolve(from, expanded);
  }

  private async session(options: Omit<Parameters<typeof runSession>[1], "signal">, context: Context): Promise<Ran> {
    const stopper = new AbortController();
    const stop = () => stopper.abort();
    context.abortSignal?.addEventListener("abort", stop, { once: true });
    if (context.abortSignal?.aborted) stop();
    this.running.add(stopper);
    try {
      using lease = await this.options.connections.lease({ host: this.machine.host, name: this.name }, stopper.signal);
      return await runSession(lease, { ...options, signal: stopper.signal });
    } catch (error) {
      if (!stopper.signal.aborted) throw error;
      return { kind: "aborted", mayStillRun: false };
    } finally {
      this.running.delete(stopper);
      context.abortSignal?.removeEventListener("abort", stop);
    }
  }

  async exec(
    command: Command,
    options: ShellExecOptions | undefined,
    context: Context,
  ): Promise<Result<Exit, ExecutionError>> {
    const cwd = options?.cwd === undefined ? this.cwd : this.placed(options.cwd, this.cwd);
    const spill = spillOf(options?.spill);
    const decoder = new TextDecoder();
    let failed: unknown;
    const emit = (text: string) => {
      if (text && failed === undefined) options?.onOutput?.(text, context, { stream: "stdout" });
    };
    try {
      const ran = await this.session(
        {
          script: execScript({
            command,
            cwd,
            env: options?.env ?? {},
            endsLeftovers: this.options.endsLeftovers === true,
          }),
          stopsByEndingStdin: true,
          timeoutMs: options?.timeout === undefined ? undefined : options.timeout * 1000,
          onBytes(bytes) {
            try {
              spill.write(bytes);
              emit(decoder.decode(bytes, { stream: true }));
            } catch (error) {
              failed = error;
            }
          },
        },
        context,
      );
      emit(decoder.decode());
      if (failed !== undefined) return err(new ExecutionError("callback_error", messageOf(failed)));
      const result = this.outcome(ran, cwd, options?.timeout);
      if (result.ok) return ok({ ...result.value, ...(spill.path() ? { spillPath: spill.path() } : {}) });
      const spillPath = spill.path();
      if (spillPath) result.error.spillPath = spillPath;
      return result;
    } catch (error) {
      if (!(error instanceof Unreachable)) throw error;
      return err(new ExecutionError("spawn_error", error.message));
    } finally {
      spill.close();
    }
  }

  private outcome(ran: Ran, cwd: string, timeout: number | undefined): Result<Exit, ExecutionError> {
    switch (ran.kind) {
      case "aborted":
        if (!ran.mayStillRun) return err(new ExecutionError("aborted", "aborted"));
        this.options.warn(mayStillRun(this.name));
        return err(new ExecutionError("aborted", mayStillRun(this.name)));
      case "timedOut":
        if (!ran.mayStillRun) return err(new ExecutionError("timeout", `timeout:${timeout}`));
        return err(
          new ExecutionError("unknown", `Command timed out after ${timeout} seconds. ${mayStillRun(this.name)}`),
        );
      case "lost":
        return err(new ExecutionError("unknown", lostCommand(this.name)));
      case "unsent":
        return err(new ExecutionError("spawn_error", this.unsent(ran.stderr)));
      case "noFolder":
        return err(new ExecutionError("spawn_error", `There is no folder ${cwd} on ${this.name}`));
      case "ended":
        return ok({
          exitCode: ran.exitCode,
          ...(this.options.endsLeftovers ? { leftProcesses: ran.leftProcesses } : {}),
        });
    }
  }

  private unsent(stderr: string) {
    const last = stderr.trim().split("\n").at(-1);
    return `The connection to ${this.name} failed before anything was sent${last ? `: ${last}` : ""}`;
  }

  private async file(path: string, body: string[], context: Context, data?: Uint8Array) {
    const chunks: Uint8Array[] = [];
    let errors = "";
    try {
      const ran = await this.session(
        { script: fileScript(body), data, onBytes: (bytes) => void chunks.push(bytes) },
        context,
      );
      switch (ran.kind) {
        case "ended":
          if (ran.exitCode === 0) return ok<Uint8Array, FileError>(Buffer.concat(chunks));
          return err<Uint8Array, FileError>(fileError(ran.exitCode, path, this.name));
        case "aborted":
        case "timedOut":
          if (ran.mayStillRun && data) this.options.warn(mayBeWritten(this.name, path));
          return err<Uint8Array, FileError>(new FileError("aborted", "aborted", path));
        case "lost":
          errors = `Lost the connection to ${this.name} while it worked on ${path}. Check the file before you go on.`;
          break;
        case "unsent":
          errors = this.unsent(ran.stderr);
          break;
        case "noFolder":
          errors = `There is no folder for ${path} on ${this.name}`;
          break;
        default:
          ran satisfies never;
      }
    } catch (error) {
      if (!(error instanceof Unreachable)) throw error;
      errors = error.message;
    }
    return err<Uint8Array, FileError>(new FileError("unknown", errors, path));
  }

  private async look(paths: string[], context: Context): Promise<Found[] | undefined> {
    if (paths.length === 0) return [];
    const looked = await this.file(this.cwd, lookBody(paths), context);
    return looked.ok ? found(looked.value) : undefined;
  }

  async workspace(context: Context): Promise<Workspace | undefined> {
    const [start, home] = (await this.look([this.cwd, this.options.home], context)) ?? [];
    if (!start || !home || start.path === home.path || start.path === "/") return undefined;
    const place = (path: string) => this.placed(path, this.cwd);
    return { folder: start.path, place, look: (paths) => this.look(paths, context) };
  }

  async absolutePath(path: string) {
    return ok<string, FileError>(this.placed(path, this.cwd));
  }

  async joinPath(parts: string[]) {
    return ok<string, FileError>(posix.join(...parts));
  }

  async canonicalPath(path: string, context: Context) {
    const full = this.placed(path, this.cwd);
    const found = await this.file(full, canonicalBody(full), context);
    return found.ok
      ? ok<string, FileError>(posix.resolve(Buffer.from(found.value).toString()))
      : err<string, FileError>(found.error);
  }

  async readBinaryFile(path: string, context: Context) {
    const full = this.placed(path, this.cwd);
    const read = await this.file(full, readBody(full, LARGEST_READ + 1), context);
    if (!read.ok || read.value.length <= LARGEST_READ) return read;
    const tooLarge = `${full} on ${this.name} is larger than 50 MB. Use bash there, with head, tail, sed or grep.`;
    return err<Uint8Array, FileError>(new FileError("invalid", tooLarge, full));
  }

  async readTextFile(path: string, context: Context) {
    const read = await this.readBinaryFile(path, context);
    return read.ok
      ? ok<string, FileError>(Buffer.from(read.value).toString("utf8"))
      : err<string, FileError>(read.error);
  }

  async openBinaryReader(path: string, _options: unknown, context: Context) {
    const read = await this.readBinaryFile(path, context);
    if (!read.ok) return err<BinaryReader, FileError>(read.error);
    return ok<BinaryReader, FileError>(readerOf(this.placed(path, this.cwd), read.value));
  }

  async writeFile(path: string, content: string | Uint8Array, context: Context) {
    const full = this.placed(path, this.cwd);
    const bytes = typeof content === "string" ? Buffer.from(content) : content;
    const written = await this.file(full, writeBody(full, bytes.length), context, bytes);
    return written.ok ? ok<void, FileError>(undefined) : err<void, FileError>(written.error);
  }

  async fileInfo(path: string, context: Context) {
    const full = this.placed(path, this.cwd);
    const found = await this.file(full, infoBody(full), context);
    if (!found.ok) return err<FileInfo, FileError>(found.error);
    const [kind, size] = Buffer.from(found.value).toString().trim().split(" ");
    if (kind !== "file" && kind !== "directory" && kind !== "symlink") {
      return err<FileInfo, FileError>(new FileError("unknown", `Cannot look at ${full}`, full));
    }
    return ok<FileInfo, FileError>({ name: posix.basename(full), path: full, kind, size: Number(size), mtimeMs: 0 });
  }

  async exists(path: string, context: Context) {
    const info = await this.fileInfo(path, context);
    if (info.ok) return ok<boolean, FileError>(true);
    return info.error.code === "not_found" ? ok<boolean, FileError>(false) : err<boolean, FileError>(info.error);
  }

  private unsupported<Value>(operation: string) {
    return err<Value, FileError>(new FileError("not_supported", `${operation} does not work on ${this.name}`));
  }

  openTextLineReader = async () => this.unsupported<never>("openTextLineReader");
  readTextLines = async () => this.unsupported<string[]>("readTextLines");
  appendFile = async () => this.unsupported<void>("appendFile");
  truncateFile = async () => this.unsupported<void>("truncateFile");
  flushFile = async () => this.unsupported<void>("flushFile");
  flushDir = async () => this.unsupported<void>("flushDir");
  renameFile = async () => this.unsupported<void>("renameFile");
  listDir = async () => this.unsupported<FileInfo[]>("listDir");
  openDirReader = async () => this.unsupported<never>("openDirReader");
  watch = async () => this.unsupported<never>("watch");
  createDir = async () => this.unsupported<void>("createDir");
  remove = async () => this.unsupported<void>("remove");
  createTempDir = async () => this.unsupported<string>("createTempDir");
  createTempFile = async () => this.unsupported<string>("createTempFile");

  async cleanup() {
    for (const stopper of this.running) stopper.abort();
  }
}

const FILE_FAILURES = {
  [FAILED.notFound]: ["not_found", "ENOENT: no such file or directory"],
  [FAILED.isDirectory]: ["is_directory", "EISDIR: it is a directory"],
  [FAILED.denied]: ["permission_denied", "EACCES: permission denied"],
  [FAILED.invalid]: ["invalid", "Not a regular file"],
  [FAILED.truncated]: ["unknown", "Not all of the content arrived, the file is unchanged"],
  [FAILED.incomplete]: ["unknown", "Writing failed, the file may be incomplete"],
} as const;

function fileError(status: number, path: string, name: string) {
  const known = FILE_FAILURES[status as keyof typeof FILE_FAILURES];
  const [code, message] = known ?? (["unknown", `The machine could not do it (exit ${status})`] as const);
  return new FileError(code, `${message}: ${name}:${path}`, path);
}

function readerOf(path: string, bytes: Uint8Array): BinaryReader {
  const info: FileInfo = { name: posix.basename(path), path, kind: "file", size: bytes.length, mtimeMs: 0 };
  return {
    info: async () => ok(info),
    read: async (offset, length) => ok(bytes.subarray(offset, offset + length)),
    async scanLines({ startLine, endLine }) {
      const scanner = new LineScanner(startLine, endLine);
      scanner.push(bytes);
      return ok(scanner.finish());
    },
    async close() {},
  };
}

function spillOf(limits: ShellExecOptions["spill"]) {
  let kept: Uint8Array[] = [];
  let size = 0;
  let newlines = 0;
  let file: { path: string; descriptor: number } | undefined;
  return {
    write(bytes: Uint8Array) {
      if (!limits) return;
      if (file) return void writeSync(file.descriptor, bytes);
      kept.push(bytes);
      size += bytes.length;
      for (const byte of bytes) if (byte === 10) newlines++;
      const lines = newlines + (bytes.at(-1) === 10 ? 0 : 1);
      if (size <= limits.afterBytes && lines <= limits.afterLines) return;
      const path = join(mkdtempSync(join(tmpdir(), "tmp-")), `pi-output-${crypto.randomUUID()}.log`);
      file = { path, descriptor: openSync(path, "a", 0o600) };
      for (const part of kept) writeSync(file.descriptor, part);
      kept = [];
    },
    path: () => file?.path,
    close() {
      if (file) closeSync(file.descriptor);
    },
  };
}
