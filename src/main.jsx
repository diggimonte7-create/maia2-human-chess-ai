import React, { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { Chess } from "chess.js";
import "./style.css";

const GLYPHS = {
  w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" }
};
const FILES = "abcdefgh";

function App() {
  const [game, setGame] = useState(() => new Chess());
  const [selected, setSelected] = useState(null);
  const [elo, setElo] = useState(1500);
  const [style, setStyle] = useState("Balanced");
  const [status, setStatus] = useState("Bereit – das Maia2-Modell wird im nächsten Schritt eingebunden.");
  const [pgn, setPgn] = useState("");

  const legalTargets = useMemo(() => {
    if (!selected) return [];
    return game.moves({ square: selected, verbose: true }).map(m => m.to);
  }, [game, selected]);

  function refresh(next) {
    setGame(next);
    setSelected(null);
    setStatus(next.isGameOver() ? "Partie beendet." : (next.turn() === "w" ? "Du bist am Zug." : "Schwarz ist am Zug."));
  }

  function clickSquare(square) {
    if (game.isGameOver()) return;
    if (selected && legalTargets.includes(square)) {
      const next = new Chess(game.fen());
      try {
        next.move({ from: selected, to: square, promotion: "q" });
        refresh(next);
        return;
      } catch { /* ignore invalid move */ }
    }
    const piece = game.get(square);
    if (piece && piece.color === game.turn()) setSelected(square);
    else setSelected(null);
  }

  function reset() {
    setGame(new Chess());
    setSelected(null);
    setStatus("Neue Partie – du spielst Weiß.");
  }

  function undo() {
    const next = new Chess(game.fen());
    next.undo();
    next.undo();
    refresh(next);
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
      refresh(next);
      setStatus("PGN erfolgreich geladen.");
    } catch {
      setStatus("PGN konnte nicht gelesen werden. Bitte prüfe das Format.");
    }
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
          {piece && <span className={piece.color === "w" ? "white-piece" : "black-piece"}>{GLYPHS[piece.color][piece.type]}</span>}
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
        <p>Eine Maia2-basierte Schach-KI, die menschliche Spielweisen nachbilden soll. Die Oberfläche steht – die Maia2-Inferenz wird als Nächstes integriert.</p>
      </section>

      <section className="workspace">
        <div className="board-panel">
          <div className="board-head"><div><strong>Spielbrett</strong><span>Du spielst Weiß · KI spielt Schwarz</span></div><span className="turn">{game.turn() === "w" ? "WEISS AM ZUG" : "SCHWARZ AM ZUG"}</span></div>
          <div className="board">{board}</div>
          <div className="board-actions">
            <button className="secondary" onClick={undo}>↶ Zurück</button>
            <button className="secondary" onClick={reset}>＋ Neue Partie</button>
            <button className="primary" onClick={exportPgn}>PGN exportieren</button>
          </div>
          <div className="status">{status}</div>
        </div>

        <aside className="side-panel">
          <div className="panel-title">KI-EINSTELLUNGEN <span className="dot-label">VORBEREITET</span></div>
          <label className="field-label">SPIELSTÄRKE <b>{elo} ELO</b></label>
          <input type="range" min="1000" max="2200" step="50" value={elo} onChange={e => setElo(Number(e.target.value))}/>
          <div className="range-labels"><span>1000</span><span>2200</span></div>
          <label className="field-label">SPIELSTIL</label>
          <div className="styles">
            {["Balanced", "Aggressive", "Defensive", "Positional", "Tactical"].map(s =>
              <button key={s} onClick={() => setStyle(s)} className={style === s ? "style active" : "style"}>{s}</button>
            )}
          </div>
          <div className="model-card">
            <div className="model-icon">✦</div>
            <div><strong>Maia2-Modell</strong><span>Noch nicht geladen</span></div>
            <span className="pill">IN ARBEIT</span>
          </div>
          <button className="think-button" disabled title="Wird nach Einbindung des Maia2-Modells aktiviert">Maia2 zieht <span>→</span></button>
          <p className="note">Die KI zieht später ausschließlich auf Basis des Maia2-Modells. Es werden keine Züge auf Chess.com oder anderen Live-Spielseiten vorgeschlagen oder automatisch ausgeführt.</p>
          <div className="pgn-box">
            <label className="field-label">PGN IMPORTIEREN</label>
            <textarea value={pgn} onChange={e => setPgn(e.target.value)} placeholder="PGN einer Partie hier einfügen …" />
            <button className="secondary full" onClick={importPgn}>Partie laden</button>
          </div>
        </aside>
      </section>
      <footer>MAIA2 HUMAN CHESS AI <span>·</span> EXPERIMENTELLER AUFBAU</footer>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
