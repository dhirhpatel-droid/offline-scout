// Numbers from official results: each Team's record and OPR. They need no
// scouting and no game rules, so they work for any game, on the phone, with
// no signal. Tested in tests/official.test.js.
//
// OPR (offensive power rating) is a standard FIRST statistic. An alliance's
// score is treated as the sum of what each robot adds:
//     OPR(a) + OPR(b) + OPR(c) = 87
// Every played match gives two of these. There are more equations than Teams,
// so no answer fits them all; OPR is the one with the smallest total squared
// error ("least squares"). It includes fouls and shared points: a clue about
// a robot, not a measurement of it.

// matches: event_matches rows → Map(team → { opr, record, wins, losses, ties })
export function officialStats(matches = [], robotsPerAlliance = 3) {
  const played = matches.filter((m) => m.level === 'qual' && m.played && m.red_score != null && m.blue_score != null);
  const stats = new Map();
  const of = (t) => stats.get(t) ?? stats.set(t, { opr: null, wins: 0, losses: 0, ties: 0 }).get(t);
  const rows = []; // [teams on an alliance, its score]
  for (const m of played) {
    for (const [side, ours, theirs] of [['red', m.red_score, m.blue_score], ['blue', m.blue_score, m.red_score]]) {
      const teams = (m[side] ?? []).filter(Boolean);
      for (const t of teams) of(t)[ours > theirs ? 'wins' : ours < theirs ? 'losses' : 'ties'] += 1;
      if (teams.length === robotsPerAlliance) rows.push([teams, ours]);
    }
  }
  for (const s of stats.values()) s.record = `${s.wins}–${s.losses}–${s.ties}`;
  for (const [team, opr] of solveOpr(rows)) of(team).opr = opr;
  return stats;
}

// Least squares: solve (AᵀA) x = Aᵀb, where AᵀA counts how often two Teams
// played together. Gaussian elimination, the way it's done by hand.
function solveOpr(rows) {
  const teams = [...new Set(rows.flatMap(([t]) => t))];
  const n = teams.length;
  const at = new Map(teams.map((t, i) => [t, i]));
  const M = Array.from({ length: n }, () => new Array(n + 1).fill(0)); // last column = Aᵀb
  for (const [alliance, score] of rows) {
    for (const a of alliance) {
      for (const b of alliance) M[at.get(a)][at.get(b)] += 1;
      M[at.get(a)][n] += score;
    }
  }
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    // Too few matches to tell the Teams apart: no numbers beats made-up ones.
    if (Math.abs(M[p][c]) < 1e-6) return new Map();
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = M[r][c] / M[c][c];
      if (k) for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
    }
  }
  return new Map(teams.map((t, i) => [t, Math.round((M[i][n] / M[i][i]) * 1e4) / 1e4]));
}
