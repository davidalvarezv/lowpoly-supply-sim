// ÚNICO lugar donde los datos externos se convierten en parámetros del modelo (CLAUDE.md §6).
import { EXTERNAL_DEFAULTS } from '../config/game';
import type { External } from '../sim/types';

export interface MetricValue {
  value: number;
  period: string;
  source: string;
}
export type MetricValues = Partial<Record<MetricKey, MetricValue>>;
export type MetricKey =
  | 'inflationPct'
  | 'gdpGrowthPct'
  | 'manufacturingPct'
  | 'lpi'
  | 'volPan'
  | 'volTextil'
  | 'volElectronica';

export const METRIC_INFO: Record<MetricKey, { label: string; effect: string; unit: string }> = {
  inflationPct: { label: 'Inflación (IPC anual)', effect: 'Sube coste de materia prima, mano de obra y transporte', unit: '%' },
  gdpGrowthPct: { label: 'Crecimiento del PIB', effect: 'Multiplica la demanda del comprador', unit: '%' },
  manufacturingPct: { label: 'Manufactura (% PIB)', effect: 'Contexto industrial (informativo)', unit: '%' },
  lpi: { label: 'Índice de desempeño logístico', effect: 'Probabilidad de retraso en transporte', unit: '/5' },
  volPan: { label: 'Volatilidad producción alimentación (C10)', effect: 'Ruido de demanda y defectos en pan', unit: '' },
  volTextil: { label: 'Volatilidad producción textil (C13)', effect: 'Ruido de demanda, plazos y defectos en textil', unit: '' },
  volElectronica: { label: 'Volatilidad producción electrónica (C26)', effect: 'Ruido de demanda, plazos y defectos en electrónica', unit: '' },
};

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** Desviación típica de variaciones relativas mes a mes → volatilidad del modelo. */
export function volatilityFromSeries(series: number[]): number {
  const ch: number[] = [];
  for (let i = 1; i < series.length; i++) if (series[i - 1] > 0) ch.push(series[i] / series[i - 1] - 1);
  if (ch.length < 3) return NaN;
  const m = ch.reduce((a, x) => a + x, 0) / ch.length;
  const sd = Math.sqrt(ch.reduce((a, x) => a + (x - m) ** 2, 0) / (ch.length - 1));
  return clamp(sd * 2, 0.03, 0.25);
}

export function toExternal(v: MetricValues): External {
  const d = EXTERNAL_DEFAULTS;
  const num = (k: MetricKey, def: number, lo: number, hi: number) => {
    const x = v[k]?.value;
    return typeof x === 'number' && Number.isFinite(x) ? clamp(x, lo, hi) : def;
  };
  return {
    inflationPct: num('inflationPct', d.inflationPct, -5, 25),
    gdpGrowthPct: num('gdpGrowthPct', d.gdpGrowthPct, -15, 15),
    manufacturingPct: num('manufacturingPct', d.manufacturingPct, 0, 50),
    lpi: num('lpi', d.lpi, 1, 5),
    volatility: {
      pan: num('volPan', d.volatility.pan, 0.03, 0.25),
      textil: num('volTextil', d.volatility.textil, 0.03, 0.25),
      electronica: num('volElectronica', d.volatility.electronica, 0.03, 0.25),
    },
  };
}
