export function parseStockfishScore(line) {
  const value = String(line ?? "");
  if (!value.startsWith("info ")) return null;

  const depth = Number(value.match(/\bdepth (\d+)/)?.[1] || 0);
  const centipawns = value.match(/\bscore cp (-?\d+)/);
  if (centipawns) return { scoreCp: Number(centipawns[1]), depth };

  const mate = value.match(/\bscore mate (-?\d+)/);
  if (mate) {
    const distance = Number(mate[1]);
    const scoreCp = distance === 0
      ? 0
      : Math.sign(distance) * (30000 - Math.min(Math.abs(distance), 1000));
    return { scoreCp, depth };
  }

  return null;
}

export function parseStockfishPv(line) {
  const score = parseStockfishScore(line);
  if (!score) return null;
  const uci = String(line).match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)/i)?.[1]?.toLowerCase();
  return uci ? { ...score, uci } : null;
}

export function toleranceForElo(elo) {
  const rating = Math.min(2200, Math.max(1000, Number(elo) || 1500));
  return Math.round(130 - ((rating - 1000) / 1200) * 70);
}

export function chooseSafeMaiaCandidate(candidates, scores, elo = 1500, random = Math.random) {
  const moves = Array.isArray(candidates) ? candidates : [];
  if (!moves.length) return { chosen: null, engineCheck: null };

  const evaluated = moves
    .map((move) => {
      const result = scores?.get?.(move.uci);
      return result && Number.isFinite(result.scoreCp)
        ? { ...move, engineScoreCp: result.scoreCp, engineDepth: result.depth || 0 }
        : null;
    })
    .filter(Boolean);

  // Never treat a partial Stockfish run as proof that a candidate is safe.
  if (evaluated.length !== moves.length) {
    return { chosen: moves[0], engineCheck: null };
  }

  const bestScoreCp = Math.max(...evaluated.map((move) => move.engineScoreCp));
  const toleranceCp = toleranceForElo(elo);
  const safe = evaluated.filter((move) => bestScoreCp - move.engineScoreCp <= toleranceCp);
  const pool = safe.length ? safe : [evaluated.find((move) => move.engineScoreCp === bestScoreCp)];
  const weightOf = (move) => {
    const styleP = Number(move.styleP);
    if (Number.isFinite(styleP) && styleP > 0) return styleP;
    return Math.max(0, Number(move.p) || 0);
  };
  const totalWeight = pool.reduce((sum, move) => sum + weightOf(move), 0);
  let chosen = pool[0];

  if (totalWeight > 0 && pool.length > 1) {
    const sample = Math.min(1 - Number.EPSILON, Math.max(0, Number(random()) || 0));
    let roll = sample * totalWeight;
    for (const move of pool) {
      roll -= weightOf(move);
      if (roll <= 0) {
        chosen = move;
        break;
      }
    }
  }

  const maxDepth = Math.max(...evaluated.map((move) => move.engineDepth));
  return {
    chosen: {
      ...chosen,
      engineLossCp: Math.max(0, bestScoreCp - chosen.engineScoreCp),
    },
    engineCheck: {
      checked: evaluated.length,
      safeCount: pool.length,
      toleranceCp,
      depth: maxDepth,
    },
  };
}
