import assert from "node:assert/strict";
import {
  chooseSafeMaiaCandidate,
  parseStockfishPv,
  parseStockfishScore,
  toleranceForElo,
} from "../src/candidate-policy.js";

assert.deepEqual(
  parseStockfishScore("info depth 8 seldepth 12 score cp -45 nodes 1234 pv e2e4"),
  { scoreCp: -45, depth: 8 },
);
assert.deepEqual(
  parseStockfishScore("info depth 11 score mate -3 pv e2e4"),
  { scoreCp: -29997, depth: 11 },
);
assert.equal(parseStockfishScore("info depth 5 nodes 100"), null);
assert.deepEqual(
  parseStockfishPv("info depth 9 score cp 35 nodes 1000 pv g1f3 b8c6"),
  { scoreCp: 35, depth: 9, uci: "g1f3" },
);
assert.equal(parseStockfishPv("info depth 5 score cp 3 nodes 100"), null);
assert.ok(toleranceForElo(1000) > toleranceForElo(2200));

const candidates = [
  { uci: "e2e4", san: "e4", p: 0.6, styleP: 0.6 },
  { uci: "d2d4", san: "d4", p: 0.25, styleP: 0.25 },
  { uci: "g1f3", san: "Nf3", p: 0.1, styleP: 0.1 },
];
const scores = new Map([
  ["e2e4", { scoreCp: -350, depth: 8 }],
  ["d2d4", { scoreCp: -20, depth: 8 }],
  ["g1f3", { scoreCp: -75, depth: 8 }],
]);

const filtered = chooseSafeMaiaCandidate(candidates, scores, 1900, () => 0.99);
assert.notEqual(filtered.chosen.uci, "e2e4", "A large tactical loss must be filtered out");
assert.equal(filtered.engineCheck.checked, 3);
assert.equal(filtered.engineCheck.safeCount, 2);
assert.ok(filtered.chosen.engineLossCp <= filtered.engineCheck.toleranceCp);

const partial = chooseSafeMaiaCandidate(
  candidates,
  new Map([["d2d4", { scoreCp: -20, depth: 8 }]]),
  1900,
);
assert.equal(partial.chosen.uci, "e2e4", "Partial analysis must not filter candidates");
assert.equal(partial.engineCheck, null);

const engineDiscovered = {
  uci: "c2c4",
  san: "c4",
  p: 0.06,
  styleP: 0.06,
  source: "stockfish",
};
const withEngineCandidate = [...candidates, engineDiscovered];
const engineScores = new Map([
  ["e2e4", { scoreCp: -250, depth: 8 }],
  ["d2d4", { scoreCp: -180, depth: 8 }],
  ["g1f3", { scoreCp: -210, depth: 8 }],
  ["c2c4", { scoreCp: 45, depth: 8 }],
]);
const tacticalChoice = chooseSafeMaiaCandidate(
  withEngineCandidate,
  engineScores,
  1900,
  () => 0.99,
);
assert.equal(tacticalChoice.chosen.uci, "c2c4", "A clearly stronger engine-discovered idea must be eligible");

const fallback = chooseSafeMaiaCandidate(candidates, null, 1500);
assert.equal(fallback.chosen.uci, "e2e4");
assert.equal(fallback.engineCheck, null);

console.log("Candidate-policy checks passed.");
