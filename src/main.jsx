import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Chess } from "chess.js";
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

function App() {
  const [game, setGame] = useState(() => new Chess());
  const gameRef = useRef(game);
  const workerRef = useRef(null);
  const requestIdRef = useRef(0);
  const [selected, setSelected] = useState(null);
  const [elo, setElo] = useState(1500);
  const [style, setStyle] = useState("Balanced");
  const [status, setStatus] = useState("Ziehe beide Seiten selbst. Nach dem Gegnerzug klickst du auf „Antwort finden“.");
  const [modelStatus, setModelStatus] = useState("Noch nicht geladen");
  const [modelReady, setModelReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [suggestedFen, setSuggestedFen] = useState("");
  const [activeSuggestion, setActiveSuggestion] = useState(null);
  const [lastThink, setLastThink] = useState(null);
  const [pgn, setPgn] = useState("");
  const [showPgn, setShowPgn] = useState(false);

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
        setSuggestions(data.suggestions || []);
        setSuggestedFen(data.fen);
        setActiveSuggestion(data.suggestions?.[0] || null);
        setLastThink({ ms: data.elapsedMs, bucket: data.eloCategory });
        setBusy(false);
        setStatus("Antworten berechnet. Wähle aus, welchen Zug du spielen möchtest.");
        return;
      }

      if (data.type === "move") {
        if (gameRef.current.fen() !== data.fen) {
          setBusy(false);
          return;
        }
        const next = new Chess(data.fen);
        const played = next.move({
          from: data.move.uci.slice(0, 2),
          to: data.move.uci.slice(2, 4),
          promotion: data.move.uci[4] || "q",
        });
        if (played) {
          gameRef.current = next;
          setGame(next);
          setSuggestions([]);
          setSuggestedFen("");
          setActiveSuggestion(null);
          setLastThink({ ms: data.elapsedMs, bucket: data.eloCategory });
          setStatus("Maia2 spielt " + played.san + " · " + data.elapsedMs + " ms");
        } else {
          setStatus("Maia2 hat einen ungültigen Zug geliefert. Starte bitte eine neue Partie.");
        }
        setBusy(false);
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

    return () => worker.terminate();
  }, []);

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

  function clearSuggestions() {
    setSuggestions([]);
    setSuggestedFen("");
    setActiveSuggestion(null);
  }

  function refresh(next, message) {
    gameRef.current = next;
    setGame(next);
    setSelected(null);
    clearSuggestions();
    if (message) setStatus(message);
  }

  function requestMaia(type, position) {
    if (!workerRef.current || position.isGameOver()) return;
    const requestId = ++requestIdRef.current;
    setBusy(true);
    setSuggestions([]);
    setSuggestedFen("");
    setActiveSuggestion(null);
    setStatus("Maia2 analysiert die Stellung und sucht passende Antworten für die Seite am Zug …");
    workerRef.current.postMessage({
      type,
      requestId,
      fen: position.fen(),
      eloSelf: elo,
      eloOppo: elo,
      style,
    });
  }

  function loadModel() {
    if (!workerRef.current || busy || modelReady) return;
    setModelStatus("Wird geladen …");
    setStatus("Beim ersten Start werden ungefähr 50 MB geladen (Modell plus WASM-Runtime). Danach bleibt das Modell im Browser-Cache.");
    workerRef.current.postMessage({ type: "load" });
  }

  function clickSquare(square) {
    if (game.isGameOver() || busy) return;

    if (selected && legalTargets.includes(square)) {
      const next = new Chess(game.fen());
      try {
        next.move({ from: selected, to: square, promotion: "q" });
        refresh(next, "Zug eingetragen. Gib den nächsten Zug selbst ein oder lass Maia2 jetzt eine Antwort finden.");
        return;
      } catch {
        // Keep the current position when a move is rejected.
      }
    }

    const piece = game.get(square);
    if (piece?.color === game.turn()) setSelected(square);
    else setSelected(null);
  }

  function reset() {
    requestIdRef.current += 1;
    const next = new Chess();
    refresh(next, "Neue Analyse. Du kannst beide Seiten selbst ziehen.");
    setBusy(false);
  }

  function undo() {
    if (busy) return;
    requestIdRef.current += 1;
    const next = new Chess(game.fen());
    if (next.history().length) next.undo();
    refresh(next, "Zug zurückgenommen.");
    setBusy(false);
  }

  function suggestMoves() {
    requestMaia("suggest", game);
  }

  function playSuggestion() {
    if (!activeSuggestion || busy || suggestedFen !== game.fen()) return;
    const next = new Chess(game.fen());
    const played = next.move({
      from: activeSuggestion.uci.slice(0, 2),
      to: activeSuggestion.uci.slice(2, 4),
      promotion: activeSuggestion.uci[4] || "q",
    });
    if (!played) return;
    refresh(next, "Maia2-Vorschlag übernommen. Du kannst jetzt den nächsten Zug selbst eingeben.");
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
    if (!pgn.trim()) return;
    try {
      requestIdRef.current += 1;
      const next = new Chess();
      next.loadPgn(pgn);
      refresh(next, "PGN geladen. Du kannst die Stellung jetzt analysieren.");
      setBusy(false);
      setShowPgn(false);
    } catch {
      setStatus("PGN konnte nicht gelesen werden. Bitte prüfe das Format.");
    }
  }

  const board = [];
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const square = FILES[col] + (8 - row);
      const piece = game.get(square);
      const isLight = (row + col) % 2 === 0;
      const isTarget = legalTargets.includes(square);
      const isHintFrom = highlightedMove?.uci?.slice(0, 2) === square;
      const isHintTo = highlightedMove?.uci?.slice(2, 4) === square;
      const isLastMove = lastMove && (lastMove.from === square || lastMove.to === square);
      const className = [
        "square",
        isLight ? "light" : "dark",
        selected === square ? "selected" : "",
        isTarget ? "legal-target" : "",
        isHintFrom ? "hint-from" : "",
        isHintTo ? "hint-to" : "",
        isLastMove ? "last-move" : "",
      ].filter(Boolean).join(" ");

      board.push(
        <button
          key={square}
          type="button"
          className={className}
          onClick={() => clickSquare(square)}
          aria-label={square + (piece ? ", " + (piece.color === "w" ? "weiß " : "schwarz ") + PIECE_NAME[piece.type] : "")}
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
          {col === 0 && <small className="rank-label">{8 - row}</small>}
          {row === 7 && <small className="file-label">{FILES[col]}</small>}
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
            <p>Spiele beide Seiten selbst nach. Maia2 zeigt dir danach passende Antworten für die aktuelle Stellung.</p>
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
                <span className="eyebrow">DEINE ANALYSE</span>
                <h2>Spielbrett</h2>
              </div>
              <div className={`turn-chip ${game.turn() === "w" ? "white-turn" : "black-turn"}`}>
                <span className="turn-dot" />
                {turnLabel}
              </div>
            </div>

            <div className="board-frame">
              <div className="board">{board}</div>
            </div>

            <div className="board-tools">
              <button type="button" className="tool-button" onClick={undo} disabled={busy || game.history().length === 0}>↶ <span>Zurück</span></button>
              <button type="button" className="tool-button" onClick={reset}>＋ <span>Neue Partie</span></button>
              <button type="button" className="tool-button" onClick={exportPgn}>↓ <span>PGN export</span></button>
              <button type="button" className="tool-button" onClick={() => setShowPgn(v => !v)}>⇧ <span>PGN import</span></button>
            </div>

            {showPgn && (
              <div className="pgn-editor">
                <textarea value={pgn} onChange={(event) => setPgn(event.target.value)} placeholder="PGN hier einfügen …" />
                <div className="pgn-actions">
                  <button type="button" className="tool-button" onClick={() => setShowPgn(false)}>Abbrechen</button>
                  <button type="button" className="action-button small" onClick={importPgn}>Partie laden</button>
                </div>
              </div>
            )}

            <div className="status-line">
              <span className="status-dot" />
              <span>{status}</span>
            </div>
          </section>

          <aside className="sidebar">
            <section className="panel suggestion-panel">
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">MAIA2-ANTWORT</span>
                  <h2>Antwort finden</h2>
                </div>
                <span className="sparkle">✦</span>
              </div>
              <p className="panel-intro">Du bestimmst selbst die Züge von Weiß und Schwarz. Nach dem Gegnerzug zeigt Maia2 dir die wahrscheinlichsten Antworten für die Seite, die jetzt am Zug ist.</p>
              <button type="button" className="action-button" onClick={suggestMoves} disabled={busy || game.isGameOver()}>
                {busy ? "Maia2 analysiert …" : "Antwort finden"}
                <span>→</span>
              </button>

              {!modelReady && (
                <button type="button" className="load-link" onClick={loadModel} disabled={busy}>
                  Modell separat laden
                </button>
              )}

              {visibleSuggestions.length > 0 ? (
                <div className="suggestion-results">
                  <div className="results-caption">
                    <span>TOP-ZÜGE</span>
                    <span>{lastThink ? `${lastThink.ms} ms · Elo-Stufe ${lastThink.bucket}` : ""}</span>
                  </div>
                  {visibleSuggestions.map((move, index) => (
                    <button
                      type="button"
                      key={move.uci}
                      className={`suggestion-row ${activeSuggestion?.uci === move.uci ? "active" : ""}`}
                      onClick={() => setActiveSuggestion(move)}
                    >
                      <span className="move-rank">{index + 1}</span>
                      <span className="move-notation">
                        <strong>{move.san}</strong>
                        <small>{move.uci.slice(0, 2)} → {move.uci.slice(2, 4)}</small>
                      </span>
                      <span className="move-probability">{(move.p * 100).toFixed(1)}<small>%</small></span>
                    </button>
                  ))}
                  <div className="probability-note">Maia2-Wahrscheinlichkeit · Zugreihenfolge kann vom gewählten Stil beeinflusst werden.</div>
                  <button
                    type="button"
                    className="play-suggestion"
                    onClick={playSuggestion}
                    disabled={!activeSuggestion || busy}
                  >
                    Antwort auf dem Brett übernehmen
                  </button>
                </div>
              ) : (
                <div className="empty-analysis">
                  <div className="empty-icon">↗</div>
                  <strong>Bereit für deine Stellung</strong>
                  <span>Ziehe beide Seiten selbst nach. Klicke danach auf „Antwort finden“, um bis zu fünf Maia2-Antworten zu erhalten.</span>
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
              <input id="elo-range" className="elo-range" type="range" min="1000" max="2200" step="100" value={elo} onChange={(event) => setElo(Number(event.target.value))} disabled={busy} />
              <div className="range-labels"><span>1.000</span><span>2.200</span></div>

              <div className="control-label style-label"><span>Spielstil</span></div>
              <div className="style-grid">
                {STYLE_OPTIONS.map(([value, label]) => (
                  <button
                    type="button"
                    key={value}
                    className={style === value ? "style-chip active" : "style-chip"}
                    onClick={() => setStyle(value)}
                    disabled={busy}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="fine-print">Maia2 bleibt die Zugquelle. Der Stil verändert nur leicht die Gewichtung von Schachmotiven; er ersetzt keine zusätzliche Engine-Analyse.</p>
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
