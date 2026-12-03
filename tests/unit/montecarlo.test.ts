import { describe, expect, test } from 'vitest';
import { percentile, histogram, predict, evaluate, candidates } from '../../src/montecarlo/runner';
import { createState, step } from '../../src/sim/engine';
import { SEAT_ROLES } from '../../src/config/roles';
import { PROPOSAL_RULE } from '../../src/config/game';

describe('Monte Carlo', () => {
  test('percentiles', () => {
    const a = Array.from({ length: 101 }, (_, i) => i);
    expect(percentile(a, 0.05)).toBe(5);
    expect(percentile(a, 0.5)).toBe(50);
    expect(percentile(a, 0.95)).toBe(95);
  });
  test('histograma conserva el total', () => {
    const h = histogram([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 1, 10, 4);
    expect(h.reduce((a, b) => a + b, 0)).toBe(10);
  });
  test('probabilidad de mejora pareada', () => {
    const p = predict([2, 3, 4, 5], [1, 1, 5, 6], [50, 50, 50, 50], [50, 50, 50, 50]);
    expect(p.probImprove).toBe(0.5);
  });
  test('los candidatos respetan los rangos', () => {
    const s = createState({ seed: 1, days: 30 });
    for (const r of SEAT_ROLES) for (const c of candidates(s, r)) expect(Object.keys(c)).toHaveLength(1);
  });
  test('las propuestas cumplen la regla de §7', () => {
    const s = createState({ seed: 21, days: 30, bots: [] });
    for (let i = 0; i < 5; i++) step(s);
    const props = evaluate(s, { n: 60, roles: ['productor-electronica', 'distribuidor'] });
    for (const p of props) {
      expect((p.predicted.p50 - p.predicted.baseP50) / p.predicted.baseP50).toBeGreaterThanOrEqual(PROPOSAL_RULE.minP50Improvement);
      expect(p.predicted.probImprove).toBeGreaterThanOrEqual(PROPOSAL_RULE.minProbImprove);
      expect(p.predicted.healthP50).toBeGreaterThanOrEqual(p.predicted.baseHealthP50 - 1e-9);
    }
    // con la configuración por defecto, electrónica tiene roturas: debe haber alguna propuesta
    expect(props.length).toBeGreaterThan(0);
  }, 60000);
  test('Monte Carlo es determinista', () => {
    const s = createState({ seed: 4, days: 20, bots: [...SEAT_ROLES] });
    for (let i = 0; i < 3; i++) step(s);
    const a = evaluate(s, { n: 30, roles: ['distribuidor'] });
    const b = evaluate(s, { n: 30, roles: ['distribuidor'] });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  }, 60000);
});
