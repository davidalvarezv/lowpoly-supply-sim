import { describe, expect, test } from 'vitest';
import { createState, step, runToEnd, applyParams, qtyOf, cloneState } from '../../src/sim/engine';
import { allKpis, roleScore } from '../../src/sim/kpi';
import { SEAT_ROLES, PRODUCER_ROLES, sanitizeParams, defaultParams } from '../../src/config/roles';
import { PRODUCT_IDS } from '../../src/config/game';
import type { SimState } from '../../src/sim/types';

const run = (seed: number, bots = [...SEAT_ROLES]) => runToEnd(createState({ seed, days: 30, bots }));

describe('motor de simulación', () => {
  test('es determinista: misma semilla ⇒ mismo resultado', () => {
    const a = run(123);
    const b = run(123);
    expect(JSON.stringify(allKpis(a))).toBe(JSON.stringify(allKpis(b)));
    expect(a.rng.s).toBe(b.rng.s);
  });

  test('semillas distintas ⇒ resultados distintos', () => {
    expect(JSON.stringify(allKpis(run(1)))).not.toBe(JSON.stringify(allKpis(run(2))));
  });

  test('clonar a mitad de partida y continuar da el mismo resultado', () => {
    const a = createState({ seed: 9, days: 30, bots: [...SEAT_ROLES] });
    for (let i = 0; i < 12; i++) step(a);
    const b = cloneState(a);
    runToEnd(a);
    runToEnd(b);
    expect(allKpis(a)).toEqual(allKpis(b));
  });

  test('conservación de unidades: lo producido termina en stock, tránsito, entregas o caducidad', () => {
    const s = createState({ seed: 5, days: 30, bots: [] });
    const initial =
      PRODUCER_ROLES.reduce((a, r) => a + qtyOf(s.producers[r].finished), 0) +
      PRODUCT_IDS.reduce((a, p) => a + qtyOf(s.distributor.stock[p]), 0);
    runToEnd(s);
    const finalStock =
      PRODUCER_ROLES.reduce((a, r) => a + qtyOf(s.producers[r].finished), 0) +
      PRODUCT_IDS.reduce((a, p) => a + qtyOf(s.distributor.stock[p]) + s.distributor.incoming[p].reduce((x, y) => x + y.qty, 0), 0) +
      s.distributor.inTransit.reduce((a, t) => a + t.qty, 0);
    const delivered = s.distributor.delivered;
    expect(initial + s.totals.producedGood).toBe(finalStock + delivered + s.totals.wasted);
  });

  test('conservación de materia prima', () => {
    const s = createState({ seed: 8, days: 20, bots: [] });
    const r = 'productor-textil';
    const start = s.producers[r].rawStock;
    let ordered = 0;
    while (s.day < s.days) {
      step(s);
      ordered += s.events.filter((e) => e.role === r && e.data.flow === 'compra-mp').reduce((a, e) => a + Number(e.data.qty), 0);
    }
    const p = s.producers[r];
    const pipe = p.rawPipeline.reduce((a, o) => a + o.qty, 0);
    expect(start + ordered).toBe(p.rawStock + pipe + p.produced);
  });

  test('KPIs dentro de rango', () => {
    const s = run(77);
    const k = allKpis(s);
    expect(k.health).toBeGreaterThanOrEqual(0);
    expect(k.health).toBeLessThanOrEqual(100);
    for (const r of SEAT_ROLES) {
      const sc = roleScore(s, r);
      expect(sc).toBeGreaterThanOrEqual(0);
      expect(sc).toBeLessThanOrEqual(100);
    }
    expect(k.distributor.otif).toBeLessThanOrEqual(1);
    expect(k.buyer.satisfaction).toBeLessThanOrEqual(1.2);
  });

  test('precio por encima del máximo del comprador ⇒ no compra', () => {
    const s = createState({ seed: 3, days: 5, bots: [] });
    applyParams(s, 'productor-electronica', { precio: 200 });
    applyParams(s, 'distribuidor', { margen: 80 });
    runToEnd(s);
    expect(s.buyer.lostByPrice).toBeGreaterThan(0);
  });

  test('más camiones no empeoran el OTIF cuando falta capacidad', () => {
    const base = (camiones: number): SimState => {
      const s = createState({ seed: 11, days: 30, bots: [] });
      applyParams(s, 'distribuidor', { camiones, capCamion: 50 });
      return runToEnd(s);
    };
    expect(allKpis(base(6)).distributor.otif).toBeGreaterThanOrEqual(allKpis(base(1)).distributor.otif);
  });
});

describe('parámetros', () => {
  test('sanitizeParams ajusta a rango y paso', () => {
    expect(sanitizeParams('distribuidor', { camiones: 99 })).toEqual({ camiones: 6 });
    expect(sanitizeParams('productor-panaderia', { precio: 1.613 })).toEqual({ precio: 1.6 });
  });
  test('sanitizeParams rechaza claves desconocidas o no numéricas', () => {
    expect(sanitizeParams('comprador', { hack: 1 })).toBeNull();
    expect(sanitizeParams('comprador', { presupuesto: Number.NaN })).toBeNull();
  });
  test('los valores por defecto están dentro de rango', () => {
    for (const r of SEAT_ROLES) expect(sanitizeParams(r, defaultParams(r))).toEqual(defaultParams(r));
  });
});
