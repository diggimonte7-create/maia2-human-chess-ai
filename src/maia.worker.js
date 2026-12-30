import * as ort from "onnxruntime-web";
import { createMaia, sampleMove } from "@indiefoundry/maia2-onnx";

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = "/ort/";

let maiaPromise;

async function loadModel() {
  if (maiaPromise) return maiaPromise;
  maiaPromise = (async () => {
    const modelUrl = "/models/maia2-rapid.fp16.onnx";
    const cache = await caches.open("maia2-model-v1");
    let response = await cache.match(modelUrl);
    if (!response) {
      self.postMessage({ type: "status", message: "Maia2-Modell wird heruntergeladen (ca. 42 MB) …" });
      response = await fetch(modelUrl);
      if (!response.ok) throw new Error("Modell-Datei konnte nicht geladen werden (HTTP " + response.status + ").");
      await cache.put(modelUrl, response.clone());
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    self.postMessage({ type: "status", message: "Maia2 wird im Browser initialisiert …" });
    const session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
    return createMaia({ session, Tensor: ort.Tensor });
  })();
  try {
    return await maiaPromise;
  } catch (error) {
    maiaPromise = undefined;
    throw error;
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "load") {
      await loadModel();
      self.postMessage({ type: "ready" });
      return;
    }
    if (data.type === "move") {
      const maia = await loadModel();
      const prediction = await maia.predict(data.fen, data.eloSelf, data.eloOppo);
      const move = sampleMove(prediction, { minP: 0.01 });
      self.postMessage({ type: "move", move, elapsed: 0 });
    }
  } catch (error) {
    self.postMessage({ type: "error", message: error?.message || "Unbekannter Maia2-Fehler." });
  }
};
