import { join } from "node:path";

process.env.PATH = `${join(import.meta.dir, "quiet-bin")}:${process.env.PATH}`;
