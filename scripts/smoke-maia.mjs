import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Chess } from "chess.js";
import * as ort from "onnxruntime-web";
import { createMaia, eloCategory, sampleMove } from "@indiefoundry/maia2-onnx";

ort.env.wasm.numThreads = 1;

const modelPath = new URL("../public/models/maia2-rapid.fp16.onnx", import.meta.url);
const modelBytes = new Uint8Array(await readFile(modelPath));
assert.ok(modelBytes.byteLength > 1_000_000, "Maia2 ONNX model is missing or incomplete");

const started = performance.now();
const session = await ort.InferenceSession.create(modelBytes, {
  executionProviders: ["wasm"],
  graphOptimizationLevel: "all",
});
const loaded = performance.now();

try {
  const chess = new Chess();
  const maia = createMaia({ session, Tensor: ort.Tensor });
  const prediction = await maia.predict(chess.fen(), 1500, 1500);
  assert.ok(Array.isArray(prediction.moves) && prediction.moves.length > 0, "Maia2 returned no legal moves");

  const legalUci = new Set(chess.moves({ verbose: true }).map((move) => move.from + move.to + (move.promotion || "")));
  for (const move of prediction.moves) {
    assert.ok(legalUci.has(move.uci), `Maia2 suggested illegal move: ${move.uci}`);
    assert.ok(Number.isFinite(move.p) && move.p >= 0, `Invalid move probability for ${move.uci}`);
  }

  const probabilitySum = prediction.moves.reduce((sum, move) => sum + move.p, 0);
  assert.ok(Math.abs(probabilitySum - 1) < 0.02, `Move probabilities sum to ${probabilitySum}`);

  const chosen = sampleMove(prediction, { minP: 0.01 });
  assert.ok(legalUci.has(chosen.uci), `Sampler returned an illegal move: ${chosen.uci}`);

  // Also verify Maia2's mirrored-position path when Black is to move.
  chess.move("e4");
  const blackPrediction = await maia.predict(chess.fen(), 1500, 1500);
  const blackLegalUci = new Set(chess.moves({ verbose: true }).map((move) => move.from + move.to + (move.promotion || "")));
  assert.ok(blackPrediction.moves.length > 0, "Maia2 returned no moves for Black");
  for (const move of blackPrediction.moves) {
    assert.ok(blackLegalUci.has(move.uci), `Maia2 suggested illegal Black move: ${move.uci}`);
  }
  const blackChosen = sampleMove(blackPrediction, { minP: 0.01 });
  assert.ok(blackLegalUci.has(blackChosen.uci), `Black sampler returned illegal move: ${blackChosen.uci}`);
  assert.equal(eloCategory(1500), 5, "Elo category mapping changed unexpectedly");

  const elapsed = Math.round(performance.now() - started);
  console.log(JSON.stringify({
    ok: true,
    modelBytes: modelBytes.byteLength,
    whiteLegalMoves: prediction.moves.length,
    whiteTopMove: prediction.moves[0].san,
    whiteSample: chosen.san,
    blackLegalMoves: blackPrediction.moves.length,
    blackTopMove: blackPrediction.moves[0].san,
    blackSample: blackChosen.san,
    probabilitySum: Number(probabilitySum.toFixed(6)),
    sessionLoadMs: Math.round(loaded - started),
    totalMs: elapsed,
    backend: "onnxruntime-web/wasm",
  }));
} finally {
  await session.release();
}
