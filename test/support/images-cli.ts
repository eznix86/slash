import { images } from "~/agent/images.ts";

const limits = { maxWidth: 2000, maxHeight: 2000, maxBytes: 4_500_000 };
const prepared = await images.prepare(await Bun.file(process.argv[2]!).bytes(), "image/png", limits);
process.stdout.write(Buffer.from(prepared!.data, "base64"));
