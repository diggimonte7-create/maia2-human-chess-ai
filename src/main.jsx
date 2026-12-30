import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Chess } from "chess.js";
import "./style.css";

const PIECE_CODES = { w: { k: "wK", q: "wQ", r: "wR", b: "wB", n: "wN", p: "wP" }, b: { k: "bK", q: "bQ", r: "bR", b: "bB", n: "bN", p: "bP" } };
const FILES = "abcdefgh";

function App() {
  const [game, setGame] = useState(() => new Chess());
  const gameRef = useRef(game);
  const workerRef = useRef(null);
  const [selected, setSelected] = useState(null);
  const [elo, setElo] = useState(1500);
  const [style, setStyle] = useState("Balanced");
  const [status, setStatus] = useState("Lade zuerst das Maia2-Modell, danach kann die KI Schwarz spielen.");
  const [modelStatus, setModelStatus] = useState("Noch nicht geladen");
  const [modelReady, setModelReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pgn, setPgn] = useState("");

  useEffect(() => {
    const worker = new Worker(new URL("./maia.worker.js", import.meta.url), { type: "module" });
    workerRef.current = worker;
    worker.onmessage = ({ data }) => {
      if (data.type === "status") {
        setModelStatus(data.message);
        setStatus(data.message);
      } else if (data.type === "ready") {
        setModelReady(true);
        setModelStatus("Modell geladen");
        setStatus("Maia2 ist bereit. Du spielst Weiß.");
      } else if (data.type === "move") {
        const uci = data.move.uci;
        const next = new Chess(gameRef.current.fen());
        try {
          next.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" });
          gameRef.current = next;
          setGame(next);
          setBusy(false);
          setStatus("Maia2 spielt " + data.move.san);
        } catch {
          setBusy(false);
          setStatus("Maia2 lieferte einen ungültigen Zug. Bitte starte eine neue Partie.");
        }
      } else if (data.type === "error") {
        setBusy(false);
        setModelStatus("Ladefehler");
        setStatus("Maia2-Fehler: " + data.message);
      }
    };
    worker.onerror = (event) => {
      setBusy(false);
      setStatus("Worker-Fehler: " + event.message);
    };
    return () => worker.terminate();
  }, []);

  const legalTargets = useMemo(() => {
    if (!selected) return [];
    return game.moves({ square: selected, verbose: true }).map(m => m.to);
  }, [game, selected]);

  function refresh(next, message) {
    gameRef.current = next;
    setGame(next);
    setSelected(null);
    if (message) setStatus(message);
  }

  function askMaia(position) {
    if (!modelReady || !workerRef.current || position.isGameOver()) return;
    setBusy(true);
    setStatus("Maia2 überlegt …");
    workerRef.current.postMessage({ type: "move", fen: position.fen(), eloSelf: elo, eloOppo: elo });
  }

  function clickSquare(square) {
    if (game.isGameOver() || busy || game.turn() !== "w") return;
    if (selected && legalTargets.includes(square)) {
      const next = new Chess(game.fen());
      try {
        next.move({ from: selected, to: square, promotion: "q" });
        refresh(next, next.isGameOver() ? "Partie beendet." : (modelReady ? "Maia2 überlegt …" : "Weiß ist gezogen. Lade Maia2, damit Schwarz antwortet."));
        if (!next.isGameOver() && modelReady) askMaia(next);
        return;
      } catch { /* ignore invalid move */ }
    }
    const piece = game.get(square);
    if (piece && piece.color === "w") setSelected(square);
    else setSelected(null);
  }

  function reset() {
    const next = new Chess();
    refresh(next, "Neue Partie – du spielst Weiß.");
    setBusy(false);
  }

  function undo() {
    const next = new Chess(game.fen());
    if (next.history().length) next.undo();
    if (next.turn() === "b" && next.history().length) next.undo();
    refresh(next, "Zug zurückgenommen.");
    setBusy(false);
  }

  function exportPgn() {
    const blob = new Blob([game.pgn()], { type: "application/x-chess-pgn" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "maia-partie.pgn"; a.click();
    URL.revokeObjectURL(url);
  }

  function importPgn() {
    if (!pgn.trim()) return;
    try {
      const next = new Chess();
      next.loadPgn(pgn);
      refresh(next, "PGN erfolgreich geladen. Für eine neue Partie gegen Maia2 bitte Neue Partie wählen.");
    } catch {
      setStatus("PGN konnte nicht gelesen werden. Bitte prüfe das Format.");
    }
  }

  function loadModel() {
    if (!workerRef.current || busy || modelReady) return;
    setModelStatus("Modell wird geladen …");
    setStatus("Beim ersten Laden werden ungefähr 42 MB heruntergeladen. Danach wird das Modell im Browser-Cache gespeichert.");
    workerRef.current.postMessage({ type: "load" });
  }

  const board = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const square = FILES[c] + (8 - r);
      const piece = game.get(square);
      const light = (r + c) % 2 === 0;
      const isTarget = legalTargets.includes(square);
      board.push(
        <button
          key={square}
          className={`square ${light ? "light" : "dark"} ${selected === square ? "selected" : ""} ${isTarget ? "target" : ""}`}
          onClick={() => clickSquare(square)}
          aria-label={square}
        >
          {piece && <img className="piece-art" src={`/pieces/rhosgfx/${PIECE_CODES[piece.color][piece.type]}.svg`} alt={`${piece.color === "w" ? "Weiße" : "Schwarze"} Schachfigur`} draggable="false" />}
          {c === 0 && <small className="rank">{8-r}</small>}
          {r === 7 && <small className="file">{FILES[c]}</small>}
        </button>
      );
    }
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand"><div className="brand-mark">M</div><div><strong>MAIA2</strong><span>HUMAN CHESS AI</span></div></div>
        <div className="offline"><i /> BROWSER-APP</div>
      </header>
      <section className="intro">
        <div className="eyebrow">MENSCHLICHES SCHACH · LOKAL IM BROWSER</div>
        <h1>Spiel nicht perfekt.<br/><em>Spiel menschlich.</em></h1>
        <p>Maia2 läuft direkt in deinem Browser. Das Modell wird einmalig geladen und danach lokal aus dem Browser-Cache verwendet.</p>
      </section>
      <section className="workspace">
        <div className="board-panel">
          <div className="board-head"><div><strong>Spielbrett</strong><span>Du spielst Weiß · Maia2 spielt Schwarz</span></div><span className="turn">{game.turn() === "w" ? "WEISS AM ZUG" : "SCHWARZ AM ZUG"}</span></div>
          <div className="board">{board}</div>
          <div className="board-actions">
            <button className="secondary" onClick={undo}>↶ Zurück</button>
            <button className="secondary" onClick={reset}>＋ Neue Partie</button>
            <button className="primary" onClick={exportPgn}>PGN exportieren</button>
          </div>
          <div className="status">{status}</div>
        </div>
        <aside className="side-panel">
          <div className="panel-title">KI-EINSTELLUNGEN <span className="dot-label">{modelReady ? "BEREIT" : "MODELL"}</span></div>
          <label className="field-label">SPIELSTÄRKE <b>{elo} ELO</b></label>
          <input type="range" min="1000" max="2200" step="50" value={elo} onChange={e => setElo(Number(e.target.value))} disabled={busy}/>
          <div className="range-labels"><span>1000</span><span>2200</span></div>
          <label className="field-label">SPIELSTIL</label>
          <div className="styles">
            {["Balanced", "Aggressive", "Defensive", "Positional", "Tactical"].map(s =>
              <button key={s} onClick={() => setStyle(s)} className={style === s ? "style active" : "style"}>{s}</button>
            )}
          </div>
          <div className="model-card">
            <div className="model-icon">✦</div>
            <div><strong>Maia2-Modell</strong><span>{modelStatus}</span></div>
            <span className="pill">{modelReady ? "BEREIT" : "ONNX"}</span>
          </div>
          <button className="think-button" onClick={loadModel} disabled={busy || modelReady}>
            {modelReady ? "Maia2 ist geladen" : "Maia2-Modell laden"} <span>→</span>
          </button>
          <p className="note">Erster Download ca. 42 MB. Danach wird das Modell lokal im Browser-Cache gespeichert. Maia2 ordnet ELO in 100er-Kategorien ein. Die Spielstil-Auswahl ist vorbereitet und verändert die Maia2-Strategie derzeit noch nicht.</p>
          <div className="pgn-box">
            <label className="field-label">PGN IMPORTIEREN</label>
            <textarea value={pgn} onChange={e => setPgn(e.target.value)} placeholder="PGN einer Partie hier einfügen …" />
            <button className="secondary full" onClick={importPgn}>Partie laden</button>
          </div>
        </aside>
      </section>
      <footer>MAIA2 HUMAN CHESS AI <span>·</span> LOKALE BROWSER-INFERENZ<br/><small>Schachfiguren: RhosGFX · CC0 1.0</small></footer>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
