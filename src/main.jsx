import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Chess } from "chess.js";
import { chooseSafeMaiaCandidate, parseStockfishPv, parseStockfishScore } from "./candidate-policy.js";
import { createRecognizer, resolveOrientation, placementToFen } from "@scoriiu/fenshot";
import "./style.css";

const FILES = "abcdefgh";
const PIECE_NAME = { k: "König", q: "Dame", r: "Turm", b: "Läufer", n: "Springer", p: "Bauer" };
const STYLE_OPTIONS = [
  ["Balanced", "Ausgewogen"],
  ["Aggressive", "Aggressiv"],
  ["Defensive", "Defensiv"],
  ["Positional", "Positionsspiel"],
  ["Tactical", "Taktisch"],
];

function cloneGame(position) {
  const copy = new Chess();
  const pgn = position.pgn();
  if (pgn.trim()) {
    copy.loadPgn(pgn);
    return copy;
  }
  return position.fen() === copy.fen() ? copy : new Chess(position.fen());
}

function App() {
  const [game, setGame] = useState(() => new Chess());
  const workerRef = useRef(null);
  const stockfishRef = useRef(null);
  const engineReadyRef = useRef(false);
  const candidateEngineRef = useRef(null);
  const candidateEngineReadyRef = useRef(false);
  const candidateEngineInitRef = useRef(null);
  const candidateSearchRef = useRef(null);
  const gameRef = useRef(game);
  gameRef.current = game;
  const recognizerRef = useRef(null);
  const evalTurnRef = useRef("w");
  const requestIdRef = useRef(0);
  const [selected, setSelected] = useState(null);
  const [boardFlipped, setBoardFlipped] = useState(false);
  const [elo, setElo] = useState(1500);
  const [style, setStyle] = useState("Balanced");
  const [status, setStatus] = useState("Ziehe beide Seiten selbst. Maia2 schlägt nach jedem Zug automatisch eine Antwort vor.");
  const [modelStatus, setModelStatus] = useState("Noch nicht geladen");
  const [modelReady, setModelReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [suggestedFen, setSuggestedFen] = useState("");
  const [activeSuggestion, setActiveSuggestion] = useState(null);
  const [lastThink, setLastThink] = useState(null);
  const [pgn, setPgn] = useState("");
  const [showPgn, setShowPgn] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanMessage, setScanMessage] = useState("Importiere einen 2D-Screenshot eines vollständigen Schachbretts.");
  const [scanTurn, setScanTurn] = useState("w");
  const [engineStatus, setEngineStatus] = useState("Stockfish wird geladen …");
  const [engineScore, setEngineScore] = useState(null);

  useEffect(() => {
    const worker = new Worker(new URL("./maia.worker.js", import.meta.url), { type: "module" });
    workerRef.current = worker;

    worker.onmessage = ({ data }) => {
      if (data.type === "status") {
        setModelStatus(data.message);
        setStatus(data.message);
        return;
      }
      if (data.type === "ready") {
        setModelReady(true);
        setModelStatus("Bereit");
        setStatus("Maia2 ist bereit. Du kannst beide Seiten selbst ziehen.");
        return;
      }
      if (data.requestId && data.requestId !== requestIdRef.current) return;

      if (data.type === "suggestions") {
        const candidates = data.suggestions || [];
        setSuggestedFen(data.fen);
        setStatus("Maia2 liefert Kandidaten; Stockfish prüft sie und sucht zusätzlich nach einer eigenen taktischen Idee …");
        checkMaiaCandidates(data.fen, candidates)
          .then((scores) => finalizeMaiaSuggestion(data, scores?.candidates || candidates, scores))
          .catch(() => finalizeMaiaSuggestion(data, candidates, null));
        return;
      }

      if (data.type === "error") {
        setBusy(false);
        setModelStatus("Fehler");
        setStatus("Maia2-Fehler: " + data.message);
      }
    };

    worker.onerror = (event) => {
      setBusy(false);
      setModelStatus("Worker-Fehler");
      setStatus("Maia2-Worker: " + (event.message || "Unbekannter Fehler"));
    };

    requestMaia("suggest", game);
    return () => worker.terminate();
  }, []);

  useEffect(() => {
    const engine = new Worker("/stockfish/stockfish-19-lite-single.js");
    stockfishRef.current = engine;
    engine.onmessage = ({ data }) => {
      const line = String(data || "").trim();
      if (line === "uciok") {
        engine.postMessage("setoption name Threads value 1");
        engine.postMessage("isready");
      }
      if (line === "readyok") {
        engineReadyRef.current = true;
        setEngineStatus("Stockfish 19 bereit");
        evaluatePosition(gameRef.current);
      }
      if (line.startsWith("info ") && line.includes(" score ")) {
        const depth = Number(line.match(/\bdepth (\d+)/)?.[1] || 0);
        const cp = line.match(/\bscore cp (-?\d+)/);
        const mate = line.match(/\bscore mate (-?\d+)/);
        if (cp || mate) {
          const sign = evalTurnRef.current === "w" ? 1 : -1;
          setEngineScore({
            value: cp ? (Number(cp[1]) * sign / 100) : null,
            mate: mate ? Number(mate[1]) * sign : null,
            depth,
          });
        }
      }
    };
    engine.onerror = (event) => setEngineStatus("Stockfish-Fehler: " + (event?.message || "Engine-Datei oder WASM konnte nicht geladen werden"));
    engine.onmessageerror = () => setEngineStatus("Stockfish hat eine ungültige Nachricht gesendet");
    engine.postMessage("uci");
    return () => {
      disposeCandidateEngine();
      engine.terminate();
      stockfishRef.current = null;
      engineReadyRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (stockfishRef.current) evaluatePosition(game);
  }, [game]);

  const legalTargets = useMemo(() => {
    if (!selected) return [];
    return game.moves({ square: selected, verbose: true }).map((move) => move.to);
  }, [game, selected]);

  const moveRows = useMemo(() => {
    const history = game.history();
    const rows = [];
    for (let i = 0; i < history.length; i += 2) {
      rows.push({ number: Math.floor(i / 2) + 1, white: history[i], black: history[i + 1] || "…" });
    }
    return rows.slice(-6).reverse();
  }, [game]);

  const visibleSuggestions = suggestedFen === game.fen() ? suggestions : [];
  const highlightedMove = suggestedFen === game.fen() ? activeSuggestion : null;
  const lastMove = game.history({ verbose: true }).slice(-1)[0] || null;
  const checkedKingSquare = game.isCheck()
    ? game.board().flat().find((piece) => piece?.type === "k" && piece.color === game.turn())?.square ?? null
    : null;

  function clearSuggestions() {
    setSuggestions([]);
    setSuggestedFen("");
    setActiveSuggestion(null);
  }

  function refresh(next, message) {
    setGame(next);
    setSelected(null);
    clearSuggestions();
    if (message) setStatus(message);
  }

  function requestMaia(type, position, overrides = {}) {
    if (!workerRef.current || position.isGameOver()) {
      setBusy(false);
      return;
    }
    const requestId = ++requestIdRef.current;
    setBusy(true);
    setSuggestions([]);
    setSuggestedFen("");
    setActiveSuggestion(null);
    setSelected(null);
    setStatus("Maia2 berechnet den passenden Zug …");
    const eloValue = overrides.elo ?? elo;
    const styleValue = overrides.style ?? style;
    workerRef.current.postMessage({
      type: "suggest",
      requestId,
      fen: position.fen(),
      eloSelf: eloValue,
      eloOppo: eloValue,
      style: styleValue,
    });
  }

  function loadModel() {
    if (!workerRef.current || busy || modelReady) return;
    setModelStatus("Wird geladen …");
    setStatus("Beim ersten Start werden ungefähr 50 MB geladen (Modell plus WASM-Runtime). Danach bleibt das Modell im Browser-Cache.");
    requestMaia("suggest", game);
  }

  function makeMove(from, to) {
    if (game.isGameOver() || busy) return false;
    const piece = game.get(from);
    const target = game.get(to);
    if (!piece || piece.color !== game.turn() || target?.type === "k") return false;

    const legalMove = game.moves({ square: from, verbose: true })
      .find((move) => move.to === to && (!move.promotion || move.promotion === "q"));
    if (!legalMove) return false;

    const next = cloneGame(game);
    try {
      const played = next.move({ from, to, promotion: legalMove.promotion || "q" });
      if (!played) return false;
      if (next.isGameOver()) {
        refresh(next, played.san + " · Partie beendet.");
        return true;
      }
      refresh(next, played.san + " eingetragen. Maia2 sucht den nächsten Zug …");
      requestMaia("suggest", next);
      return true;
    } catch {
      return false;
    }
  }

  function clickSquare(square) {
    if (game.isGameOver() || busy) return;
    if (selected && legalTargets.includes(square) && makeMove(selected, square)) return;
    const piece = game.get(square);
    if (piece?.color === game.turn()) setSelected(square);
    else setSelected(null);
  }

  function handleDragStart(event, square, piece) {
    if (busy || game.isGameOver() || !piece || piece.color !== game.turn()) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", square);
    setSelected(square);
  }

  function handleDrop(event, to) {
    event.preventDefault();
    const from = event.dataTransfer.getData("text/plain");
    if (from) makeMove(from, to);
  }

  function reset() {
    requestIdRef.current += 1;
    const next = new Chess();
    refresh(next, "Neue Partie. Maia2 berechnet den ersten Vorschlag …");
    setBusy(false);
    requestMaia("suggest", next);
  }

  function undo() {
    if (busy) return;
    requestIdRef.current += 1;
    const next = cloneGame(game);
    if (next.history().length) next.undo();
    refresh(next, "Zug zurückgenommen. Maia2 aktualisiert den Vorschlag …");
    setBusy(false);
    requestMaia("suggest", next);
  }

  function suggestMoves() {
    requestMaia("suggest", game);
  }

  function playSuggestion() {
    if (!activeSuggestion || busy || suggestedFen !== game.fen()) return;
    const from = activeSuggestion.uci.slice(0, 2);
    const to = activeSuggestion.uci.slice(2, 4);
    const promotion = activeSuggestion.uci[4] || "q";
    if (game.get(to)?.type === "k") return;
    const legalMove = game.moves({ verbose: true })
      .find((move) => move.from === from && move.to === to && (!move.promotion || move.promotion === promotion));
    if (!legalMove) return;

    const next = cloneGame(game);
    const played = next.move({ from, to, promotion: legalMove.promotion || "q" });
    if (!played) return;
    if (next.isGameOver()) {
      refresh(next, "Vorschlag übernommen · Partie beendet.");
      return;
    }
    refresh(next, "Vorschlag übernommen. Maia2 berechnet direkt die Antwort für die neue Stellung …");
    requestMaia("suggest", next);
  }

  function evaluatePosition(position) {
    const engine = stockfishRef.current;
    if (!engine || !engineReadyRef.current || position.isGameOver()) return;
    evalTurnRef.current = position.turn();
    setEngineScore(null);
    setEngineStatus("Stockfish 19 analysiert …");
    engine.postMessage("stop");
    engine.postMessage("position fen " + position.fen());
    engine.postMessage("go depth 13");
  }

  function ensureCandidateEngine() {
    if (candidateEngineReadyRef.current && candidateEngineRef.current) {
      return Promise.resolve(candidateEngineRef.current);
    }
    if (candidateEngineInitRef.current) return candidateEngineInitRef.current;

    let engine = null;
    const initialization = new Promise((resolve, reject) => {
      try {
        engine = new Worker("/stockfish/stockfish-19-lite-single.js");
      } catch (error) {
        reject(error);
        return;
      }
      candidateEngineRef.current = engine;
      let ready = false;
      const readyTimer = setTimeout(() => {
        if (!ready) reject(new Error("Stockfish-Kandidatenprüfung wurde nicht rechtzeitig bereit."));
      }, 10000);

      engine.onmessage = ({ data }) => {
        const line = String(data ?? "").trim();
        if (line === "uciok") {
          engine.postMessage("setoption name Threads value 1");
          engine.postMessage("setoption name Hash value 32");
          engine.postMessage("isready");
          return;
        }
        if (line === "readyok") {
          ready = true;
          candidateEngineReadyRef.current = true;
          clearTimeout(readyTimer);
          resolve(engine);
          return;
        }

        const pending = candidateSearchRef.current;
        if (!pending) return;
        if (line.startsWith("info ")) {
          if (pending.phase === "root") {
            const pv = parseStockfishPv(line);
            if (pv && (!pending.rootCandidate || pv.depth >= pending.rootCandidate.depth)) {
              pending.rootCandidate = pv;
            }
            return;
          }
          const score = parseStockfishScore(line);
          if (score) {
            pending.lastScoreCp = score.scoreCp;
            pending.lastDepth = score.depth;
          }
          return;
        }
        if (line.startsWith("bestmove")) {
          if (pending.phase === "root") finishCandidateRootStep();
          else finishCandidateEngineStep();
        }
      };

      engine.onerror = (event) => {
        clearTimeout(readyTimer);
        const message = event?.message || "Stockfish-Kandidatenprüfung ist fehlgeschlagen.";
        candidateEngineReadyRef.current = false;
        candidateEngineInitRef.current = null;
        candidateEngineRef.current = null;
        const pending = candidateSearchRef.current;
        if (pending) {
          clearTimeout(pending.timeout);
          clearTimeout(pending.stopTimeout);
          candidateSearchRef.current = null;
          pending.resolve(null);
          evaluatePosition(gameRef.current);
        }
        try { engine.terminate(); } catch {}
        if (!ready) reject(new Error(message));
      };

      engine.postMessage("uci");
    });

    candidateEngineInitRef.current = initialization.catch((error) => {
      try { candidateEngineRef.current?.terminate(); } catch {}
      candidateEngineRef.current = null;
      candidateEngineReadyRef.current = false;
      candidateEngineInitRef.current = null;
      throw error;
    });
    return candidateEngineInitRef.current;
  }

  function finishCandidateRootStep() {
    const pending = candidateSearchRef.current;
    if (!pending) return;

    const pv = pending.rootCandidate;
    if (pending.timedOut) {
      finishCandidateSearch(pending, null);
      return;
    }
    if (pv && !pending.candidates.some((move) => move.uci === pv.uci)) {
      const next = new Chess(pending.rootFen);
      const move = { from: pv.uci.slice(0, 2), to: pv.uci.slice(2, 4) };
      if (pv.uci.length > 4) move.promotion = pv.uci[4];
      let played = null;
      try { played = next.move(move); } catch {}
      if (played) {
        // This is a low-weight discovery candidate, not a replacement for Maia2.
        pending.candidates.push({
          uci: pv.uci,
          san: played.san,
          p: 0.12,
          styleP: 0.12,
          source: "stockfish",
        });
        // Evaluate this discovered move from the child position too, so its
        // score is comparable with all Maia2 candidates at the same depth.
        moves.push({ uci: pv.uci, fen: next.fen() });
      }
    }

    pending.phase = "maia";
    if (!pending.moves.length) {
      finishCandidateSearch(
        pending,
        pending.scores.size === pending.candidates.length ? pending.scores : null,
      );
      return;
    }
    startCandidateEngineStep();
  }

  function startCandidateEngineStep() {
    const pending = candidateSearchRef.current;
    const engine = candidateEngineRef.current;
    if (!pending) return;
    const current = pending.moves[pending.index];
    if (!engine || !candidateEngineReadyRef.current || !current) {
      finishCandidateSearch(pending, pending.scores.size >= 3 ? pending.scores : null);
      return;
    }
    pending.lastScoreCp = null;
    pending.lastDepth = 0;
    engine.postMessage("position fen " + current.fen);
    engine.postMessage("go depth 8");
  }

  function finishCandidateSearch(pending, result) {
    if (candidateSearchRef.current !== pending) return;
    clearTimeout(pending.timeout);
    clearTimeout(pending.stopTimeout);
    candidateSearchRef.current = null;
    if (result && pending.candidates) result.candidates = pending.candidates;
    pending.resolve(result);
    evaluatePosition(gameRef.current);
  }

  function finishCandidateEngineStep() {
    const pending = candidateSearchRef.current;
    if (!pending) return;
    const current = pending.moves[pending.index];
    if (current && pending.lastScoreCp !== null) {
      // The child position has the opponent to move, so invert its score
      // to express the value from Maia2's side before the candidate move.
      pending.scores.set(current.uci, {
        scoreCp: -pending.lastScoreCp,
        depth: pending.lastDepth,
      });
    }
    pending.index += 1;
    if (pending.timedOut || pending.index >= pending.moves.length) {
      finishCandidateSearch(pending, pending.scores.size >= 3 ? pending.scores : null);
      return;
    }
    startCandidateEngineStep();
  }

  function checkMaiaCandidates(fen, candidates) {
    const shortlist = (Array.isArray(candidates) ? candidates : []).slice(0, 6);
    if (!shortlist.length || candidateSearchRef.current) return Promise.resolve(null);

    const scores = new Map();
    const moves = [];
    for (const candidate of shortlist) {
      const uci = String(candidate.uci || "");
      if (uci.length < 4) continue;
      const next = new Chess(fen);
      const move = { from: uci.slice(0, 2), to: uci.slice(2, 4) };
      if (uci.length > 4) move.promotion = uci[4];
      let played = null;
      try { played = next.move(move); } catch {}
      if (!played) continue;

      if (next.isCheckmate()) {
        scores.set(uci, { scoreCp: 30000, depth: 0 });
      } else if (next.isGameOver()) {
        scores.set(uci, { scoreCp: 0, depth: 0 });
      } else {
        moves.push({ uci, fen: next.fen() });
      }
    }

    if (!moves.length) return Promise.resolve(scores);

    return ensureCandidateEngine().then((engine) => new Promise((resolve) => {
      if (candidateSearchRef.current) {
        resolve(null);
        return;
      }
      stockfishRef.current?.postMessage("stop");
      setEngineStatus("Stockfish prüft Maia2-Kandidaten …");
      const pending = {
        phase: "root",
        rootFen: fen,
        rootCandidate: null,
        candidates: shortlist.map((candidate) => ({ ...candidate })),
        moves,
        index: 0,
        lastScoreCp: null,
        lastDepth: 0,
        scores,
        resolve,
        timedOut: false,
        timeout: null,
        stopTimeout: null,
      };
      candidateSearchRef.current = pending;
      pending.timeout = setTimeout(() => {
        if (candidateSearchRef.current !== pending) return;
        pending.timedOut = true;
        engine.postMessage("stop");
        pending.stopTimeout = setTimeout(() => {
          if (candidateSearchRef.current !== pending) return;
          try { engine.terminate(); } catch {}
          candidateEngineRef.current = null;
          candidateEngineReadyRef.current = false;
          candidateEngineInitRef.current = null;
          finishCandidateSearch(pending, pending.scores.size >= 3 ? pending.scores : null);
        }, 1500);
      }, 15000);
      setEngineStatus("Stockfish sucht eine zusätzliche taktische Idee …");
      engine.postMessage("position fen " + fen);
      engine.postMessage("go depth 8");
    })).catch(() => null);
  }

  function finalizeMaiaSuggestion(data, candidates, scores) {
    if (data.requestId !== requestIdRef.current) return;
    const selection = chooseSafeMaiaCandidate(candidates, scores, elo);
    const chosen = selection.chosen;
    setSuggestions(chosen ? [chosen] : []);
    setActiveSuggestion(chosen || null);
    setSuggestedFen(data.fen);
    setLastThink({
      ms: data.elapsedMs,
      bucket: data.eloCategory,
      engineCheck: selection.engineCheck,
      candidateCount: data.candidateCount || candidates.length,
    });
    setBusy(false);

    if (selection.engineCheck) {
      const check = selection.engineCheck;
      setStatus(
        "Stockfish prüfte " + check.checked + " Maia2- und Stockfish-Kandidaten (Tiefe " + check.depth + "); " +
        check.safeCount + " lagen innerhalb von " + check.toleranceCp + " cp. Maia2 bleibt bei der Auswahl gewichtet."
      );
    } else {
      setStatus("Maia2-Vorschlag bereit. Die zusätzliche Stockfish-Kandidatenprüfung war nicht verfügbar.");
    }
  }

  function disposeCandidateEngine() {
    const pending = candidateSearchRef.current;
    if (pending) {
      clearTimeout(pending.timeout);
      clearTimeout(pending.stopTimeout);
      candidateSearchRef.current = null;
      pending.resolve(null);
    }
    try { candidateEngineRef.current?.terminate(); } catch {}
    candidateEngineRef.current = null;
    candidateEngineReadyRef.current = false;
    candidateEngineInitRef.current = null;
  }

  async function importScreenshot(file) {
    if (!file || busy) return;
    setScanBusy(true);
    setScanMessage("Schachbrett wird erkannt …");
    try {
      if (!recognizerRef.current) {
        recognizerRef.current = createRecognizer({
          modelUrl: "/models/chess-tiles-v2.onnx",
          wasmPaths: "/ort/",
        });
      }
      const result = await recognizerRef.current.recognize(file);
      if (!result) {
        setScanMessage("Kein vollständiges 2D-Schachbrett erkannt. Bitte lade einen Screenshot hoch, auf dem das ganze Brett sichtbar und gerade ausgerichtet ist.");
        return;
      }
      if (!result.reliable) {
        setScanMessage("Das Brett wurde gefunden, aber einige Figuren sind unsicher erkannt. Bitte nutze einen schärferen Screenshot mit vollständig sichtbarem Brett.");
        return;
      }
      const resolved = resolveOrientation(result.placement);
      const fen = placementToFen(resolved.placement, scanTurn);
      const next = new Chess(fen);
      requestIdRef.current += 1;
      refresh(next, "Screenshot importiert. Maia2 berechnet den nächsten Zug …");
      setBoardFlipped(resolved.orientation === "black");
      setScanMessage("Stellung erkannt · " + Math.round(result.meanConfidence * 100) + "% mittlere Erkennungssicherheit.");
      setBusy(false);
      requestMaia("suggest", next);
    } catch (error) {
      setScanMessage("Screenshot konnte nicht gelesen werden: " + (error?.message || "Unbekannter Fehler"));
    } finally {
      setScanBusy(false);
    }
  }

  function exportPgn() {
    const blob = new Blob([game.pgn()], { type: "application/x-chess-pgn" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "maia2-partie.pgn";
    link.click();
    URL.revokeObjectURL(url);
  }

  function importPgn() {
    if (busy || !pgn.trim()) return;
    try {
      requestIdRef.current += 1;
      const next = new Chess();
      next.loadPgn(pgn);
      refresh(next, "PGN geladen. Maia2 berechnet einen Vorschlag für diese Stellung …");
      setBusy(false);
      setShowPgn(false);
      requestMaia("suggest", next);
    } catch {
      setBusy(false);
      requestIdRef.current += 1;
      setStatus("PGN konnte nicht gelesen werden. Bitte prüfe das Format.");
    }
  }

  const board = [];
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const square = boardFlipped ? FILES[7 - col] + (row + 1) : FILES[col] + (8 - row);
      const piece = game.get(square);
      const isLight = (row + col) % 2 === 0;
      const isTarget = legalTargets.includes(square);
      const isHintFrom = highlightedMove?.uci?.slice(0, 2) === square;
      const isHintTo = highlightedMove?.uci?.slice(2, 4) === square;
      const isLastMove = lastMove && (lastMove.from === square || lastMove.to === square);
      const isKingInCheck = square === checkedKingSquare;
      const className = [
        "square",
        isLight ? "light" : "dark",
        selected === square ? "selected" : "",
        isTarget ? "legal-target" : "",
        isHintFrom ? "hint-from" : "",
        isHintTo ? "hint-to" : "",
        isLastMove ? "last-move" : "",
        isKingInCheck ? "in-check" : "",
      ].filter(Boolean).join(" ");

      board.push(
        <button
          key={square}
          type="button"
          className={className}
          onClick={() => clickSquare(square)}
          aria-label={square + (piece ? ", " + (piece.color === "w" ? "weiß " : "schwarz ") + PIECE_NAME[piece.type] : "")}
          draggable={Boolean(piece) && !busy && piece.color === game.turn()}
          onDragStart={(event) => handleDragStart(event, square, piece)}
          onDragOver={(event) => { if (!busy) event.preventDefault(); }}
          onDrop={(event) => handleDrop(event, square)}
        >
          {piece && (
            <img
              className="piece-art"
              src={`/pieces/sahne/${piece.color}${piece.type.toUpperCase()}.svg`}
              alt=""
              draggable="false"
            />
          )}
          {isTarget && !piece && <span className="target-dot" />}
          {isTarget && piece && <span className="target-ring" />}
          {(boardFlipped ? col === 7 : col === 0) && <small className={"rank-label" + (boardFlipped ? " on-right" : "")}>{square[1]}</small>}
          {row === 7 && <small className="file-label">{square[0]}</small>}
        </button>
      );
    }
  }

  const turnLabel = game.isGameOver()
    ? "PARTIE BEENDET"
    : busy
      ? "MAIA2 ANALYSIERT"
      : game.turn() === "w"
        ? "WEISS AM ZUG"
        : "SCHWARZ AM ZUG";

  const evaluationWhiteShare = engineScore?.mate != null
    ? (engineScore.mate > 0 ? 97 : engineScore.mate < 0 ? 3 : 50)
    : engineScore?.value != null
      ? Math.max(3, Math.min(97, 100 / (1 + Math.exp(-engineScore.value * 1.15))))
      : 50;
  const evaluationText = engineScore?.mate != null
    ? (engineScore.mate > 0 ? "+" : engineScore.mate < 0 ? "-" : "") + "M" + Math.abs(engineScore.mate)
    : engineScore?.value != null
      ? (engineScore.value > 0 ? "+" : "") + engineScore.value.toFixed(1)
      : "—";

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Maia2 Human Chess AI">
          <span className="brand-mark">M</span>
          <span className="brand-copy"><strong>MAIA2</strong><small>HUMAN CHESS</small></span>
        </a>
        <div className={`model-state ${modelReady ? "is-ready" : ""}`}>
          <span className="state-dot" />
          <span>{modelReady ? "Modell bereit" : modelStatus}</span>
        </div>
      </header>

      <main className="main-content">
        <div className="page-heading">
          <div>
            <div className="eyebrow">MENSCHLICHE SCHACH-KI</div>
            <h1>Du gibst vor. <span>Maia2 antwortet.</span></h1>
            <p>Spiele beide Seiten selbst nach. Maia2 schlägt nach jedem Zug genau einen passenden nächsten Zug vor.</p>
          </div>
          <div className="rating-badge">
            <span>MAIA2-STÄRKE</span>
            <strong>{elo} <small>ELO</small></strong>
          </div>
        </div>

        <div className="workspace">
          <section className="board-card">
            <div className="board-card-head">
              <div>
                <span className="eyebrow">SPIELPARTIE</span>
                <h2>Du gegen Maia2</h2>
              </div>
              <div className={`turn-chip ${game.turn() === "w" ? "white-turn" : "black-turn"}`}>
                <span className="turn-dot" />
                {turnLabel}
              </div>
            </div>

            <div className="board-with-evaluation">
              <div className="evaluation-rail" title={engineStatus}>
                <div className="evaluation-score">{evaluationText}</div>
                <div
                  className={"evaluation-bar-vertical" + (boardFlipped ? " is-flipped" : "")}
                  role="meter"
                  aria-label="Stellungsbewertung für Weiß"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(evaluationWhiteShare)}
                  aria-valuetext={evaluationText}
                >
                  <span style={{ height: evaluationWhiteShare + "%" }} />
                </div>
                <div className="evaluation-meta">{engineScore ? "T" + engineScore.depth : engineStatus.includes("analysiert") ? "…" : engineStatus.includes("Fehler") || engineStatus.includes("konnte nicht geladen") ? "FEHLER" : "SF19"}</div>
              </div>
              <div className="board-frame">
              <div className="board-stage">
                <div className={"board" + (boardFlipped ? " is-flipped" : "")}>{board}</div>
                {highlightedMove && (() => {
                  const fileIndex = (square) => FILES.indexOf(square[0]);
                  const fromFile = fileIndex(highlightedMove.uci.slice(0, 2));
                  const fromRank = Number(highlightedMove.uci[1]);
                  const toFile = fileIndex(highlightedMove.uci.slice(2, 4));
                  const toRank = Number(highlightedMove.uci[3]);
                  const x1 = ((boardFlipped ? 7 - fromFile : fromFile) + 0.5) * 100;
                  const y1 = ((boardFlipped ? fromRank - 1 : 8 - fromRank) + 0.5) * 100;
                  const x2 = ((boardFlipped ? 7 - toFile : toFile) + 0.5) * 100;
                  const y2 = ((boardFlipped ? toRank - 1 : 8 - toRank) + 0.5) * 100;
                  return (
                    <svg className="move-arrow" viewBox="0 0 800 800" aria-label={`Maia2 empfiehlt ${highlightedMove.uci.slice(0, 2)} nach ${highlightedMove.uci.slice(2, 4)}`}>
                      <defs>
                        <marker id="maia-arrowhead" markerWidth="7" markerHeight="7" refX="5.5" refY="3.5" orient="auto" markerUnits="strokeWidth">
                          <path d="M0,0 L7,3.5 L0,7 Z" fill="#0878f9" stroke="#eaf4ff" strokeWidth="0.7" />
                        </marker>
                      </defs>
                      <line x1={x1} y1={y1} x2={x2} y2={y2} />
                    </svg>
                  );
                })()}
              </div>
              </div>
            </div>

            <div className="board-tools">
              <button type="button" className="tool-button" onClick={undo} disabled={busy || game.history().length === 0}>↶ <span>Zurück</span></button>
              <button type="button" className="tool-button" onClick={() => setBoardFlipped(value => !value)} aria-label="Brett drehen">↻ <span>Brett drehen</span></button>
              <button type="button" className="tool-button" onClick={reset} disabled={busy}>＋ <span>Neue Partie</span></button>
              <button type="button" className="tool-button" onClick={exportPgn}>↓ <span>PGN export</span></button>
              <button type="button" className="tool-button" onClick={() => setShowPgn(v => !v)}>⇧ <span>PGN import</span></button>
            </div>

            {showPgn && (
              <div className="pgn-editor">
                <textarea value={pgn} onChange={(event) => setPgn(event.target.value)} placeholder="PGN hier einfügen …" />
                <div className="pgn-actions">
                  <button type="button" className="tool-button" onClick={() => setShowPgn(false)}>Abbrechen</button>
                  <button type="button" className="action-button small" onClick={importPgn} disabled={busy}>Partie laden</button>
                </div>
              </div>
            )}

            <div className="status-line">
              <span className="status-dot" />
              <span>{status}</span>
            </div>
          </section>

          <aside className="sidebar">
            <section className="panel scan-panel">
              <div className="panel-heading compact">
                <div><span className="eyebrow">STELLUNG IMPORTIEREN</span><h2>Screenshot laden</h2></div>
                <span className="scan-icon">▧</span>
              </div>
              <p className="panel-intro">Lade einen 2D-Screenshot hoch. Das Brett wird direkt im Browser erkannt; dein Bild wird nicht hochgeladen.</p>
              <label className="control-label" htmlFor="scan-turn"><span>Wer ist am Zug?</span></label>
              <select id="scan-turn" className="scan-select" value={scanTurn} onChange={(event) => setScanTurn(event.target.value)}>
                <option value="w">Weiß</option><option value="b">Schwarz</option>
              </select>
              <label className="scan-upload" htmlFor="board-screenshot">
                <span>{scanBusy ? "Erkenne Stellung …" : "Bild auswählen"}</span><small>PNG, JPG oder WebP</small>
              </label>
              <input id="board-screenshot" className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" disabled={scanBusy || busy} onChange={(event) => importScreenshot(event.target.files?.[0])} />
              <p className="scan-message" aria-live="polite">{scanMessage}</p>
            </section>

            <section className="panel suggestion-panel">
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">MAIA2-ANTWORT</span>
                  <h2>Nächster Zug</h2>
                </div>
                <span className="sparkle">✦</span>
              </div>
              <p className="panel-intro">Maia2 liefert menschliche Zugkandidaten. Stockfish prüft sie und sucht zusätzlich nach einer starken taktischen Idee, ohne Maia2 als Haupt-Zugquelle zu ersetzen.</p>
              <button type="button" className="action-button secondary-action" onClick={suggestMoves} disabled={busy || game.isGameOver()}>
                {busy ? "Maia2 berechnet …" : "Vorschlag neu berechnen"}
                <span>↻</span>
              </button>

              {!modelReady && (
                <button type="button" className="load-link" onClick={loadModel} disabled={busy}>
                  Modell separat laden
                </button>
              )}

              {busy ? (
                <div className="empty-analysis is-thinking" aria-live="polite">
                  <div className="thinking-indicator"><span /><span /><span /></div>
                  <strong>Maia2 denkt nach</strong>
                  <span>Der Zug wird erst angezeigt, wenn die Berechnung abgeschlossen ist.</span>
                </div>
              ) : visibleSuggestions[0] ? (
                <div className="suggestion-results">
                  <div className="results-caption">
                    <span>MAIA2-VORSCHLAG</span>
                    <span>{lastThink ? lastThink.ms + " ms · Elo-Stufe " + lastThink.bucket + (lastThink.engineCheck ? " · " + lastThink.engineCheck.checked + " geprüft" : " · ohne Engine-Check") : ""}</span>
                  </div>
                  <div className="suggestion-row active">
                    <span className="move-rank">1</span>
                    <span className="move-notation">
                      <strong>{visibleSuggestions[0].san}</strong>
                      <small>{visibleSuggestions[0].uci.slice(0, 2)} → {visibleSuggestions[0].uci.slice(2, 4)} · {visibleSuggestions[0].source === "stockfish" ? "taktischer Engine-Kandidat" : "Maia2-Kandidat"}</small>
                    </span>
                    <span className="move-probability">{visibleSuggestions[0].source === "stockfish" ? "SF" : <>{(visibleSuggestions[0].p * 100).toFixed(1)}<small>%</small></>}</span>
                  </div>
                  <div className="probability-note">{visibleSuggestions[0].source === "stockfish" ? "Zusätzlicher Stockfish-Kandidat mit geringer Auswahlgewichtung; keine Maia2-Wahrscheinlichkeit." : lastThink?.engineCheck ? "Maia2-Wahrscheinlichkeit · Stockfish-Abstand zum besten geprüften Kandidaten: " + ((visibleSuggestions[0].engineLossCp || 0) / 100).toFixed(2) + " Bauern." : "Maia2-Wahrscheinlichkeit; die zusätzliche Stockfish-Prüfung war nicht verfügbar."}</div>
                  <button type="button" className="play-suggestion" onClick={playSuggestion} disabled={!activeSuggestion}>
                    Zug übernehmen
                  </button>
                </div>
              ) : (
                <div className="empty-analysis">
                  <div className="empty-icon">↗</div>
                  <strong>{game.isGameOver() ? "Partie beendet" : "Noch kein Vorschlag"}</strong>
                  <span>{game.isGameOver() ? "Diese Stellung ist abgeschlossen." : "Ziehe eine Figur auf ihr Zielfeld. Alternativ: Figur anklicken und Zielfeld anklicken."}</span>
                </div>
              )}
            </section>

            <section className="panel settings-panel">
              <div className="panel-heading compact">
                <div>
                  <span className="eyebrow">PERSÖNLICH EINSTELLEN</span>
                  <h2>Spielstil & Stärke</h2>
                </div>
              </div>
              <label className="control-label" htmlFor="elo-range">
                <span>Spielstärke</span>
                <strong>{elo} ELO</strong>
              </label>
              <input id="elo-range" className="elo-range" type="range" min="1000" max="2200" step="100" value={elo} onChange={(event) => setElo(Number(event.target.value))} onPointerUp={(event) => requestMaia("suggest", game, { elo: Number(event.currentTarget.value) })} onKeyUp={(event) => requestMaia("suggest", game, { elo: Number(event.currentTarget.value) })} disabled={busy} />
              <div className="range-labels"><span>1.000</span><span>2.200</span></div>

              <div className="control-label style-label"><span>Spielstil</span></div>
              <div className="style-grid">
                {STYLE_OPTIONS.map(([value, label]) => (
                  <button
                    type="button"
                    key={value}
                    className={style === value ? "style-chip active" : "style-chip"}
                    onClick={() => { setStyle(value); requestMaia("suggest", game, { style: value }); }}
                    disabled={busy}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="fine-print">Maia2 bleibt die Haupt-Zugquelle. Stockfish prüft bis zu sechs Maia2-Kandidaten und steuert höchstens eine zusätzliche Idee mit geringer Gewichtung bei; die Auswahl unter sicheren Zügen berücksichtigt weiterhin die menschliche Maia2-Wahrscheinlichkeit.</p>
            </section>

            <section className="panel history-panel">
              <div className="panel-heading compact">
                <div>
                  <span className="eyebrow">PARTIEVERLAUF</span>
                  <h2>Letzte Züge</h2>
                </div>
              </div>
              {moveRows.length ? (
                <div className="move-history">
                  {moveRows.map((row) => (
                    <div className="history-row" key={row.number}>
                      <span>{row.number}.</span><strong>{row.white}</strong><strong>{row.black}</strong>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="history-empty">Deine Stellung beginnt mit deinen eingetragenen Zügen.</p>
              )}
            </section>
          </aside>
        </div>

        <footer className="footer">
          <span>MAIA2 HUMAN CHESS</span>
          <span>Lokale Berechnung im Browser · Erststart ca. 50 MB</span>
          <span>Figuren: Sahne · MIT-0</span>
        </footer>
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
