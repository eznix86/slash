import { appNotifier } from "~/support/alert.ts";

appNotifier(process.argv[2]!)({ title: "title", line: "line" });
