import { mkdir, copyFile } from "node:fs/promises";
import { resolve } from "node:path";

const source = resolve("node_modules/onnxruntime-web/dist");
const target = resolve("public/ort");
await mkdir(target, { recursive: true });

// onnxruntime-web's default ESM entry uses the JSEP build, even when the
// application selects the WASM execution provider. Keep the plain WASM pair
// as well, so either runtime variant can resolve its files from /ort/.
const files = [
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
];

for (const file of files) {
  await copyFile(resolve(source, file), resolve(target, file));
}

console.log("Copied ONNX Runtime Web JSEP and WASM assets to public/ort.");
