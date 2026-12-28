import wasm from "@earendil-works/pi-images/pi-images.wasm" with { type: "file" };
import { createPiImages } from "@earendil-works/pi-durable/images/pi-images";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";

let started: ImageProcessor | undefined;

const load = async () => WebAssembly.compile(await Bun.file(wasm).arrayBuffer());

export const images: ImageProcessor = {
  prepare(bytes, mimeType, limits) {
    started ??= createPiImages(load());
    return started.prepare(bytes, mimeType, limits);
  },
};
