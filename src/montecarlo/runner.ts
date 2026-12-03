// Monte Carlo puro (se usa desde el Web Worker y en tests). CLAUDE.md §7.
import { PROPOSAL_RULE } from '../config/game';
import { PARAM_SPECS, SEAT_ROLES, sanitizeParams } from '../config/roles';
import { applyParams, cloneState, getParams, step } from '../sim/engine';
import { roleScore, chainHealth } from '../sim/kpi';
import { deriveSeed, makeRng } from '../sim/rng';
import type { Params, SeatRole, SimState } from '../sim/types';

export interface Change {
  param: string;
  from: number;
  to: number;
}

export interface Prediction {
  kpi: string;
  p5: number;
  p50: number;
  p95: number;
  probImprove: number;
  n: number;
  baseP5: number;
  baseP50: number;
  baseP95: number;
  healthP50: number;
  baseHealthP50: number;
  hist: number[]; // histograma de la puntuación candidata
  baseHist: number[];
  histMin: number;
  histMax: number;
}

export interface Proposal {
  id: string;
  day: number;
  targetRole: SeatRole;
  changes: Change[];
  predicted: Prediction;
}

const EXCLUDED = new Set(['demandaPan', 'demandaTextil', 'demandaElectronica', 'presupuesto']);
const MIN_HORIZON = 7;

export function percentile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function histogram(values: number[], min: number, max: number, bins = 12): number[] {
  const h = new Array(bins).fill(0);
  const w = (max - min) / bins || 1;
  for (const v of values) h[Math.min(bins - 1, Math.max(0, Math.floor((v - min) / w)))]++;
  return h;
}

/** Simula desde `base` hasta el final (o al menos MIN_HORIZON días) para cada semilla. */
export function runScenario(base: SimState, role: SeatRole | null, changes: Params | null, n: number) {
  const scores: Record<SeatRole, number[]> = Object.fromEntries(SEAT_ROLES.map((r) => [r, []])) as never;
  const health: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = cloneState(base);
    s.rng = makeRng(deriveSeed(base.seed + base.day * 7919, i));
    s.days = Math.max(s.days, s.day + MIN_HORIZON);
    if (role && changes) applyParams(s, role, changes);
    while (s.day < s.days) step(s);
    for (const r of SEAT_ROLES) scores[r].push(roleScore(s, r));
    health.push(chainHealth(s));
  }
  return { scores, health };
}

/** Genera variaciones de 1 parámetro dentro de rango. */
export function candidates(s: SimState, role: SeatRole): Params[] {
  const cur = getParams(s, role);
  const out: Params[] = [];
  for (const spec of PARAM_SPECS[role]) {
    if (EXCLUDED.has(spec.key)) continue;
    const v = cur[spec.key];
    const values = new Set<number>();
    if (spec.options) spec.options.forEach((_, i) => i !== Math.round(v) && values.add(i));
    else {
      const range = spec.max - spec.min;
      const big = Math.max(spec.step, range * 0.2);
      for (const dlt of [-big, -spec.step * Math.max(1, Math.round(range / spec.step / 20)), spec.step * Math.max(1, Math.round(range / spec.step / 20)), big])
        values.add(v + dlt);
    }
    for (const nv of values) {
      const clean = sanitizeParams(role, { [spec.key]: nv });
      if (clean && clean[spec.key] !== v) out.push(clean);
    }
  }
  // quitar duplicados
  const seen = new Set<string>();
  return out.filter((c) => {
    const k = JSON.stringify(c);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export interface EvaluateOptions {
  n: number;
  roles?: SeatRole[];
  onProgress?: (done: number, total: number) => void;
}

/** Evalúa candidatos para cada rol y devuelve las propuestas que cumplen la regla de §7. */
export function evaluate(base: SimState, opts: EvaluateOptions): Proposal[] {
  const roles = opts.roles ?? SEAT_ROLES;
  const nScreen = Math.max(20, Math.round(opts.n * PROPOSAL_RULE.screeningFraction));
  const baseScreen = runScenario(base, null, null, nScreen);
  const baseFull = runScenario(base, null, null, opts.n);
  const proposals: Proposal[] = [];
  const all = roles.map((r) => ({ r, cands: candidates(base, r) }));
  const total = all.reduce((a, x) => a + x.cands.length, 0) + roles.length * PROPOSAL_RULE.maxCandidatesPerRole;
  let done = 0;
  for (const { r, cands } of all) {
    const baseMed = median(baseScreen.scores[r]);
    const scored = cands.map((c) => {
      const res = runScenario(base, r, c, nScreen);
      opts.onProgress?.(++done, total);
      return { c, gain: median(res.scores[r]) - baseMed };
    });
    scored.sort((a, b) => b.gain - a.gain);
    for (const { c, gain } of scored.slice(0, PROPOSAL_RULE.maxCandidatesPerRole)) {
      opts.onProgress?.(++done, total);
      if (gain <= 0) continue;
      const full = runScenario(base, r, c, opts.n);
      const pred = predict(full.scores[r], baseFull.scores[r], full.health, baseFull.health);
      const improvement = pred.baseP50 > 0 ? (pred.p50 - pred.baseP50) / pred.baseP50 : 0;
      if (
        improvement >= PROPOSAL_RULE.minP50Improvement &&
        pred.probImprove >= PROPOSAL_RULE.minProbImprove &&
        pred.healthP50 >= pred.baseHealthP50 - 1e-9
      ) {
        const cur = getParams(base, r);
        proposals.push({
          id: `P${base.day}-${r}-${Object.keys(c).join('-')}`,
          day: base.day,
          targetRole: r,
          changes: Object.entries(c).map(([param, to]) => ({ param, from: cur[param], to })),
          predicted: pred,
        });
        break; // la mejor propuesta válida por rol
      }
    }
  }
  return proposals;
}

function median(a: number[]): number {
  return percentile([...a].sort((x, y) => x - y), 0.5);
}

export function predict(cand: number[], base: number[], candH: number[], baseH: number[]): Prediction {
  const sc = [...cand].sort((a, b) => a - b);
  const sb = [...base].sort((a, b) => a - b);
  let better = 0;
  for (let i = 0; i < cand.length; i++) if (cand[i] > base[i] + 1e-9) better++;
  const min = Math.min(sc[0], sb[0]);
  const max = Math.max(sc[sc.length - 1], sb[sb.length - 1]);
  return {
    kpi: 'score',
    p5: percentile(sc, 0.05),
    p50: percentile(sc, 0.5),
    p95: percentile(sc, 0.95),
    baseP5: percentile(sb, 0.05),
    baseP50: percentile(sb, 0.5),
    baseP95: percentile(sb, 0.95),
    probImprove: cand.length ? better / cand.length : 0,
    n: cand.length,
    healthP50: median(candH),
    baseHealthP50: median(baseH),
    hist: histogram(cand, min, max),
    baseHist: histogram(base, min, max),
    histMin: min,
    histMax: max,
  };
}
