// Descarga de métricas de España (Banco Mundial + Eurostat) con caché y respaldo (CLAUDE.md §6).
import { volatilityFromSeries, type MetricKey, type MetricValues } from './mapping';

const WB = 'https://api.worldbank.org/v2/country/ES/indicator/';
const ES = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/';
const CACHE_KEY = 'lpss-metrics-v1';
const TTL = 24 * 3600 * 1000;
const TIMEOUT = 8000;

export interface MetricsResult {
  origin: 'api' | 'cache-local' | 'fallback';
  fetchedAt: string;
  values: MetricValues;
  failures: string[];
}

const WB_IDS: [MetricKey, string][] = [
  ['inflationPct', 'FP.CPI.TOTL.ZG'],
  ['gdpGrowthPct', 'NY.GDP.MKTP.KD.ZG'],
  ['manufacturingPct', 'NV.IND.MANF.ZS'],
  ['lpi', 'LP.LPI.OVRL.XQ'],
];
const EU_NACE: [MetricKey, string][] = [
  ['volPan', 'C10'],
  ['volTextil', 'C13'],
  ['volElectronica', 'C26'],
];

async function getJson(url: string): Promise<unknown> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

/** Banco Mundial: [meta, [{date, value}, ...]] → primer valor no nulo. */
export function parseWorldBank(json: unknown): { value: number; period: string } | null {
  if (!Array.isArray(json) || !Array.isArray(json[1])) return null;
  for (const row of json[1] as { date?: string; value?: number | null }[]) {
    if (typeof row?.value === 'number' && Number.isFinite(row.value)) return { value: row.value, period: String(row.date) };
  }
  return null;
}

/** Eurostat JSON-stat 2.0 → serie ordenada por tiempo. */
export function parseEurostatSeries(json: unknown): { series: number[]; last: string } | null {
  const j = json as { value?: Record<string, number>; dimension?: { time?: { category?: { index?: Record<string, number> } } } };
  const idx = j?.dimension?.time?.category?.index;
  if (!j?.value || !idx) return null;
  const times = Object.entries(idx).sort((a, b) => a[1] - b[1]);
  const series: number[] = [];
  for (const [, i] of times) {
    const v = j.value[String(i)];
    if (typeof v === 'number') series.push(v);
  }
  if (series.length < 4) return null;
  return { series, last: times[times.length - 1][0] };
}

export async function fetchMetrics(force = false): Promise<MetricsResult> {
  if (!force) {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as (MetricsResult & { ts: number }) | null;
      if (c && Date.now() - c.ts < TTL) return { ...c, origin: 'cache-local' };
    } catch {
      /* caché corrupta */
    }
  }
  const values: MetricValues = {};
  const failures: string[] = [];
  await Promise.all([
    ...WB_IDS.map(async ([k, id]) => {
      try {
        const p = parseWorldBank(await getJson(`${WB}${id}?format=json&per_page=20`));
        if (!p) throw new Error('sin datos');
        values[k] = { ...p, source: `Banco Mundial ${id}` };
      } catch (e) {
        failures.push(`${id}: ${(e as Error).message}`);
      }
    }),
    ...EU_NACE.map(async ([k, nace]) => {
      try {
        const p = parseEurostatSeries(
          await getJson(`${ES}sts_inpr_m?geo=ES&nace_r2=${nace}&s_adj=SCA&unit=I21&lastTimePeriod=25`),
        );
        if (!p) throw new Error('sin datos');
        const v = volatilityFromSeries(p.series);
        if (!Number.isFinite(v)) throw new Error('serie corta');
        values[k] = { value: Number(v.toFixed(3)), period: `${p.series.length} meses hasta ${p.last}`, source: `Eurostat sts_inpr_m ${nace}` };
      } catch (e) {
        failures.push(`Eurostat ${nace}: ${(e as Error).message}`);
      }
    }),
  ]);

  const fb = await loadFallback();
  const got = Object.keys(values).length;
  for (const [k, v] of Object.entries(fb.values)) if (!(k in values)) values[k as MetricKey] = { ...v, source: `${v.source} [respaldo]` };
  const res: MetricsResult = {
    origin: got === 0 ? 'fallback' : 'api',
    fetchedAt: got === 0 ? fb.capturedAt : new Date().toISOString(),
    values,
    failures,
  };
  if (got > 0) localStorage.setItem(CACHE_KEY, JSON.stringify({ ...res, ts: Date.now() }));
  return res;
}

async function loadFallback(): Promise<{ capturedAt: string; values: MetricValues }> {
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}data/fallback-es.json`);
    return await r.json();
  } catch {
    return { capturedAt: 'sin datos', values: {} };
  }
}
