import * as ort from "onnxruntime-web";
import { createMaia, eloCategory, sampleMove } from "@indiefoundry/maia2-onnx";

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = "/ort/";

let maiaPromise;

function modelSquarePiece(fen, square) {
  const placement = fen.split(" ")[0].split("/");
  const file = square.charCodeAt(0) - 97;
  const rank = 8 - Number(square[1]);
  const row = placement[rank] || "";
  let col = 0;
  for (const token of row) {
    if (/\d/.test(token)) col += Number(token);
    else {
      if (col === file) return token;
      col += 1;
    }
  }
  return "";
}

function styleFactor(fen, move, style) {
  const san = move.san || "";
  const capture = san.includes("x");
  const check = san.includes("+");
  const mate = san.includes("#");
  const castle = san.startsWith("O-O");
  const promotion = (move.uci || "").length > 4;
  const target = (move.uci || "").slice(2, 4);
  const piece = modelSquarePiece(fen, (move.uci || "").slice(0, 2));
  const central = ["c3","d3","e3","f3","c4","d4","e4","f4","c5","d5","e5","f5","c6","d6","e6","f6"].includes(target);

  let factor = 1;
  if (style === "Aggressive") {
    if (capture) factor *= 1.13;
    if (check) factor *= 1.22;
    if (mate) factor *= 1.6;
    if (promotion) factor *= 1.2;
  } else if (style === "Defensive") {
    if (castle) factor *= 1.2;
    if (capture) factor *= 0.96;
    if (promotion) factor *= 1.08;
  } else if (style === "Positional") {
    if (castle) factor *= 1.18;
    if (central) factor *= 1.11;
    if ((piece === "n" || piece === "b" || piece === "N" || piece === "B") && central) factor *= 1.1;
  } else if (style === "Tactical") {
    if (capture) factor *= 1.2;
    if (check) factor *= 1.24;
    if (mate) factor *= 1.8;
    if (promotion) factor *= 1.24;
  }
  return factor;
}

function rankMoves(fen, moves, style) {
  const ranked = moves.map((move) => ({
    ...move,
    weighted: Math.max(0, Number(move.p) || 0) * styleFactor(fen, move, style),
  })).sort((a, b) => b.weighted - a.weighted);
  const sum = ranked.reduce((total, move) => total + move.weighted, 0) || 1;
  return ranked.map((move) => ({ ...move, styleP: move.weighted / sum }));
}

function sampleWeighted(ranked) {
  let roll = Math.random();
  for (const move of ranked) {
    roll -= move.styleP;
    if (roll <= 0) return move;
  }
  return ranked[0];
}

async function loadModel() {
  if (!maiaPromise) {
    maiaPromise = (async () => {
      const modelUrl = new URL("/models/maia2-rapid.fp16.onnx", self.location.origin).toString();
      const cacheName = "maia2-model-v2";
      let response = null;

      self.postMessage({ type: "status", message: "Maia2-Modell wird geladen (ca. 42 MB beim ersten Start) …" });

      try {
        const cache = await caches.open(cacheName);
        response = await cache.match(modelUrl);
      } catch {
        // Browser without Cache Storage: continue with a normal download.
      }

      if (!response) {
        response = await fetch(modelUrl);
        if (!response.ok) {
          throw new Error("Modell-Datei nicht erreichbar (HTTP " + response.status + "). Bitte Seite neu laden oder Deployment prüfen.");
        }
        try {
          const cache = await caches.open(cacheName);
          await cache.put(modelUrl, response.clone());
        } catch {
          // A full/private browser cache must not prevent the model from running.
        }
      }

      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength < 1000000) {
        throw new Error("Die geladene Modell-Datei ist unvollständig (" + bytes.byteLength + " Bytes).");
      }

      self.postMessage({ type: "status", message: "ONNX-Modell wird im Browser initialisiert …" });
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
      const model = createMaia({ session, Tensor: ort.Tensor });
      self.postMessage({ type: "ready" });
      return model;
    })();
  }

  try {
    return await maiaPromise;
  } catch (error) {
    maiaPromise = undefined;
    throw error;
  }
}

async function analyse(data) {
  const started = performance.now();
  const maia = await loadModel();
  const prediction = await maia.predict(data.fen, Number(data.eloSelf), Number(data.eloOppo));
  const ranked = rankMoves(data.fen, prediction.moves, data.style || "Balanced");
  const suggestions = ranked.slice(0, 5).map(({ uci, san, p, styleP }) => ({ uci, san, p, styleP }));
  const common = {
    requestId: data.requestId,
    fen: data.fen,
    suggestions,
    elapsedMs: Math.round(performance.now() - started),
    eloCategory: eloCategory(Number(data.eloSelf)),
  };

  if (data.type === "suggest") {
    self.postMessage({ type: "suggestions", ...common });
    return;
  }

  const chosen = (data.style || "Balanced") === "Balanced"
    ? sampleMove(prediction, { minP: 0.01 })
    : sampleWeighted(ranked);
  self.postMessage({ type: "move", ...common, move: chosen });
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "load") {
      await loadModel();
      return;
    }
    if (data.type === "suggest" || data.type === "move") {
      await analyse(data);
    }
  } catch (error) {
    self.postMessage({
      type: "error",
      requestId: data.requestId,
      message: error?.message || "Unbekannter Maia2-Fehler.",
    });
  }
};
