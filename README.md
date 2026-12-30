# Maia2 Human Chess AI

A browser-based chess app using the Maia-2 rapid ONNX model. Maia2 inference runs locally in the browser through ONNX Runtime Web (WASM); no Python or local game server is required.

## Features
- Manual analysis mode: enter legal moves for both White and Black, using click-to-move or drag-and-drop.
- Maia2 proposes up to six high-probability human-style candidates after each move; Stockfish 19 checks the shortlist and can add one low-weight engine-discovered idea before one candidate is selected.
- Among candidates whose shallow engine scores remain within an Elo-dependent tolerance, the final move is sampled using Maia2's probability distribution rather than always selecting Stockfish's top move. The additional Stockfish idea has a small prior weight and becomes preferred when the evaluated Maia2 candidates are materially worse.
- If the candidate check is unavailable or incomplete, the app safely falls back to Maia2's highest-ranked move and does not label the shortlist as engine-verified.
- The suggestion stays hidden while Maia2 is calculating; accept it or ignore it and enter another move yourself.
- Flip the board to play from either side's perspective.
- Adjust the model Elo input from 1000 to 2200.
- Choose Balanced, Aggressive, Defensive, Positional, or Tactical move weighting.
- Move history, one-ply undo, new game, PGN import and export.
- Responsive blue interface with the existing Sahne Staunton SVG pieces (MIT-0).
- Import 2D chess screenshots in-browser with `@scoriiu/fenshot`; recognition stays on the device and reports low-confidence reads instead of silently importing them.
- Stockfish 19 lite single-threaded WASM evaluation with a large score display; the candidate filter uses a second worker so position display and candidate analysis do not share UCI state.
- Best-effort browser cache for the model so repeat visits do not need to download it again.

## Model details
The app loads `public/models/maia2-rapid.fp16.onnx` (about 42.5 MB) with ONNX Runtime Web in a Web Worker. The model was exported from Maia-2 rapid weights using the `maia2-onnx` project. The npm package provides the encoder, decoder and sampler; it does not include the ONNX model file.

Maia2 returns a probability distribution over legal moves for its Elo conditioning categories. Elo settings are mapped to 11 categories: below 1100 maps to category 0, each 100 Elo from 1100 to 2000 maps to categories 1–10, and 2000+ maps to category 10. Consequently, the slider is a conditioning input, not a calibrated promise of playing strength.

The style presets lightly rerank Maia2's move distribution using transparent chess-motif weights. They are not independent chess engines, and the displayed probability is Maia2's policy probability, not an objective evaluation of the position.

The tactical candidate check is intentionally a shallow guardrail: it checks up to six Maia2 candidates at Stockfish depth 8, then keeps candidates within a provisional Elo-dependent centipawn tolerance (about 1.30 pawns at 1000 Elo down to 0.60 pawns at 2200 Elo). These thresholds are heuristics, not calibrated playing-strength guarantees. A shallow search cannot prove that a move is tactically sound or replace deeper analysis; it mainly helps catch obvious one-line blunders while preserving Maia2's human move distribution.

## Development
Hosted use does not require local setup. For optional local development:

```bash
npm install
npm run dev
```

Production build:

```bash
npm run build
```

The build script copies ONNX Runtime Web assets into `public/ort/`, the fenshot classifier into `public/models/`, and Stockfish 19 lite assets into `public/stockfish/`. The screenshot classifier is loaded only when an image is imported. Stockfish uses the lite single-threaded network to avoid cross-origin isolation requirements; the full engine is substantially larger.

## Asset licenses
- Maia-2 model export and attribution: see `public/models/NOTICE`.
- Sahne chess pieces: MIT No Attribution (MIT-0), see `public/pieces/sahne/LICENSE`.
- Screenshot recognition library: MIT, see `public/models/FENSHOT-LICENSE`.
- Stockfish.js engine: GPL-3.0, see `public/stockfish/Copying.txt`.
