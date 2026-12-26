import type { Page } from "~/agent/web/convert.ts";
import { readableText } from "~/agent/web/readable.ts";

declare var self: Worker;

self.onmessage = ({ data }: MessageEvent<Page>) => postMessage(readableText(data.html, new URL(data.address)));
