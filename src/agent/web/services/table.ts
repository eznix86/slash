import { exa } from "~/agent/web/services/exa.ts";
import { firecrawl } from "~/agent/web/services/firecrawl.ts";
import { keenable } from "~/agent/web/services/keenable.ts";
import { parallel } from "~/agent/web/services/parallel.ts";
import type { Service } from "~/agent/web/services/service.ts";
import { you } from "~/agent/web/services/you.ts";

export const SERVICES: readonly Service[] = [exa, parallel, keenable, you, firecrawl];

export const SERVICE_IDS = SERVICES.map(({ id }) => id);

export const serviceNamed = (typed: string) => SERVICES.find(({ id }) => id === typed.toLowerCase());
