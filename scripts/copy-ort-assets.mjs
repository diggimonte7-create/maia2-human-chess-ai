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


// Optional first-use assets for screenshot-to-position and Stockfish 19.
const fenshotModel = resolve("node_modules/@scoriiu/fenshot/model/chess-tiles-v2.onnx");
const modelTarget = resolve("public/models/chess-tiles-v2.onnx");
await mkdir(resolve("public/models"), { recursive: true });
await copyFile(fenshotModel, modelTarget);

const stockfishSource = resolve("node_modules/stockfish/bin");
const stockfishTarget = resolve("public/stockfish");
await mkdir(stockfishTarget, { recursive: true });
for (const file of ["stockfish-19-lite-single.js", "stockfish-19-lite-single.wasm"]) {
  await copyFile(resolve(stockfishSource, file), resolve(stockfishTarget, file));
}

await copyFile(resolve("node_modules/@scoriiu/fenshot/LICENSE"), resolve("public/models/FENSHOT-LICENSE"));
await copyFile(resolve("node_modules/stockfish/Copying.txt"), resolve("public/stockfish/Copying.txt"));
console.log("Copied fenshot classifier, Stockfish 19 lite assets, and their licenses.");
