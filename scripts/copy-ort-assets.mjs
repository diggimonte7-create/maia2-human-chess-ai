import { mkdir, copyFile } from "node:fs/promises";
import { resolve } from "node:path";

const source = resolve("node_modules/onnxruntime-web/dist");
const target = resolve("public/ort");
await mkdir(target, { recursive: true });
for (const file of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
  await copyFile(resolve(source, file), resolve(target, file));
}
console.log("Copied ONNX Runtime Web assets to public/ort.");
