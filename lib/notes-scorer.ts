// Scoring of the Notes de contexte, after X's Community Notes
// (github.com/twitter/communitynotes, Apache-2.0, "matrix_factorization" and "scoring_rules").
// A new, much smaller implementation of the same published model, not a copy of its code.
//
// Each rating is explained as   rating ≈ μ + rater_bias + note_bias + rater_factor × note_factor.
// The factor pair soaks up "which side you are on": a note that only one side likes gets a large
// factor and a small bias. Only a note that people on both sides find helpful keeps a high bias
// (its "intercept"), and only such notes are shown to everyone.

export type Rating = { note: string; rater: string; value: number };
export type NoteScore = { intercept: number; factor: number; count: number; status: "en_attente" | "utile" | "pas_utile" };

/** Same values as Community Notes' core model. */
export const NOTES = {
  lambdaIntercept: 0.15, // 0.03 × 5
  lambdaFactor: 0.03,
  helpfulIntercept: 0.4,
  helpfulMaxFactor: 0.5,
  notHelpfulBase: -0.05,
  notHelpfulSlope: 0.8,
  minRatingsPerNote: 5,
  /** Raters with fewer ratings than this are left out, so a crowd of new accounts cannot push a note. */
  minRatingsPerRater: 5,
  rounds: 60,
} as const;

/** A small fixed pseudo-random start, so the same ratings always give the same result. */
function seeded(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return ((h >>> 0) / 4294967295 - 0.5) * 0.2;
}

/** Solves min Σ (y - b - f·x)² + λb·b² + λf·f² for (b, f): a 2×2 ridge regression. */
function fit(ys: number[], xs: number[], lb: number, lf: number): [number, number] {
  let n = 0, sx = 0, sxx = 0, sy = 0, sxy = 0;
  for (let i = 0; i < ys.length; i++) {
    n += 1; sx += xs[i]; sxx += xs[i] * xs[i]; sy += ys[i]; sxy += xs[i] * ys[i];
  }
  const a11 = n + lb, a12 = sx, a22 = sxx + lf;
  const det = a11 * a22 - a12 * a12;
  if (Math.abs(det) < 1e-12) return [sy / a11, 0];
  return [(sy * a22 - a12 * sxy) / det, (a11 * sxy - a12 * sy) / det];
}

export function scoreNotes(all: Rating[], o: Partial<typeof NOTES> = {}): Map<string, NoteScore> {
  const k = { ...NOTES, ...o };
  const perRater = new Map<string, number>();
  for (const r of all) perRater.set(r.rater, (perRater.get(r.rater) ?? 0) + 1);
  const ratings = all.filter((r) => (perRater.get(r.rater) ?? 0) >= k.minRatingsPerRater);

  const byNote = new Map<string, Rating[]>();
  const byRater = new Map<string, Rating[]>();
  for (const r of ratings) {
    (byNote.get(r.note) ?? byNote.set(r.note, []).get(r.note)!).push(r);
    (byRater.get(r.rater) ?? byRater.set(r.rater, []).get(r.rater)!).push(r);
  }
  const nb = new Map<string, number>(), nf = new Map<string, number>();
  const ub = new Map<string, number>(), uf = new Map<string, number>();
  for (const n of byNote.keys()) { nb.set(n, 0); nf.set(n, seeded("n" + n)); }
  for (const u of byRater.keys()) { ub.set(u, 0); uf.set(u, seeded("u" + u)); }
  let mu = ratings.length ? ratings.reduce((s, r) => s + r.value, 0) / ratings.length : 0;

  for (let round = 0; round < k.rounds && ratings.length; round++) {
    for (const [n, rs] of byNote) {
      const [b, f] = fit(rs.map((r) => r.value - mu - ub.get(r.rater)!), rs.map((r) => uf.get(r.rater)!), k.lambdaIntercept, k.lambdaFactor);
      nb.set(n, b); nf.set(n, f);
    }
    for (const [u, rs] of byRater) {
      const [b, f] = fit(rs.map((r) => r.value - mu - nb.get(r.note)!), rs.map((r) => nf.get(r.note)!), k.lambdaIntercept, k.lambdaFactor);
      ub.set(u, b); uf.set(u, f);
    }
    let s = 0;
    for (const r of ratings) s += r.value - ub.get(r.rater)! - nb.get(r.note)! - uf.get(r.rater)! * nf.get(r.note)!;
    mu = s / ratings.length;
  }

  const out = new Map<string, NoteScore>();
  const counts = new Map<string, number>();
  for (const r of all) counts.set(r.note, (counts.get(r.note) ?? 0) + 1);
  for (const [n, count] of counts) {
    const intercept = nb.get(n) ?? 0;
    const factor = nf.get(n) ?? 0;
    const used = byNote.get(n)?.length ?? 0;
    let status: NoteScore["status"] = "en_attente";
    if (used >= k.minRatingsPerNote) {
      if (intercept >= k.helpfulIntercept && Math.abs(factor) < k.helpfulMaxFactor) status = "utile";
      else if (intercept < k.notHelpfulBase - k.notHelpfulSlope * Math.abs(factor)) status = "pas_utile";
    }
    out.set(n, { intercept, factor, count, status });
  }
  return out;
}
