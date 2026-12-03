import { HEALTH_WEIGHTS, PRODUCT_IDS } from '../config/game';
import { PRODUCER_ROLES } from '../config/roles';
import type { SimState, SeatRole, ProducerRole } from './types';

const clamp = (x: number, a = 0, b = 100) => Math.min(b, Math.max(a, x));
const safe = (n: number, d: number, fallback = 1) => (d > 0 ? n / d : fallback);

export interface ProducerKpis {
  oee: number;
  availability: number;
  performance: number;
  quality: number;
  profit: number;
  margin: number;
  service: number;
  wasted: number;
  score: number;
}
export interface DistributorKpis {
  otif: number;
  profit: number;
  margin: number;
  logisticsCostPerUnit: number;
  backlog: number;
  score: number;
}
export interface BuyerKpis {
  satisfaction: number;
  costIndex: number;
  spent: number;
  lostByPrice: number;
  score: number;
}
export interface AllKpis {
  producers: Record<ProducerRole, ProducerKpis>;
  distributor: DistributorKpis;
  buyer: BuyerKpis;
  health: number;
}

export function producerKpis(s: SimState, role: ProducerRole): ProducerKpis {
  const p = s.producers[role];
  const availability = safe(p.availCap, p.plannedCap);
  const performance = safe(p.produced, p.availCap);
  const quality = safe(p.good, p.produced);
  const oee = availability * performance * quality;
  const profit = p.revenue - p.costs;
  const margin = p.revenue > 0 ? profit / p.revenue : profit < 0 ? -1 : 0;
  const service = safe(p.shipped, p.requested);
  const score = 0.5 * oee * 100 + 0.3 * clamp(50 + margin * 100) + 0.2 * service * 100;
  return { oee, availability, performance, quality, profit, margin, service, wasted: p.wasted, score };
}

export function distributorKpis(s: SimState): DistributorKpis {
  const d = s.distributor;
  const otif = safe(d.deliveredOnTime, d.ordersClosed);
  const profit = d.revenue - d.costs;
  const margin = d.revenue > 0 ? profit / d.revenue : profit < 0 ? -1 : 0;
  const logisticsCostPerUnit = d.delivered > 0 ? d.logisticsCosts / d.delivered : 0;
  const backlog = d.backlog.reduce((a, o) => a + o.qty, 0);
  const score = 0.6 * otif * 100 + 0.4 * clamp(50 + margin * 100);
  return { otif, profit, margin, logisticsCostPerUnit, backlog, score };
}

export function buyerKpis(s: SimState): BuyerKpis {
  const b = s.buyer;
  const satisfaction = safe(b.received, b.desired);
  const costIndex = b.refValue > 0 ? b.spent / b.refValue : 1;
  const score = 0.7 * satisfaction * 100 + 0.3 * clamp(100 - (costIndex - 1) * 200);
  return { satisfaction, costIndex, spent: b.spent, lostByPrice: b.lostByPrice, score };
}

export function chainHealth(s: SimState, k?: Omit<AllKpis, 'health'>): number {
  const kk = k ?? { producers: allProducers(s), distributor: distributorKpis(s), buyer: buyerKpis(s) };
  const oeeAvg = PRODUCER_ROLES.reduce((a, r) => a + kk.producers[r].oee, 0) / PRODUCER_ROLES.length;
  const days = Math.max(1, s.day);
  const stockoutRatio = PRODUCT_IDS.reduce((a, p) => a + s.stockoutDays[p] / days, 0) / PRODUCT_IDS.length;
  const wasteRatio = s.totals.producedGood > 0 ? s.totals.wasted / s.totals.producedGood : 0;
  const w = HEALTH_WEIGHTS;
  return clamp(
    100 *
      (w.otif * kk.distributor.otif +
        w.oee * oeeAvg +
        w.satisfaction * kk.buyer.satisfaction +
        w.noStockout * (1 - stockoutRatio) +
        w.noWaste * (1 - Math.min(1, wasteRatio))),
  );
}

function allProducers(s: SimState): Record<ProducerRole, ProducerKpis> {
  return Object.fromEntries(PRODUCER_ROLES.map((r) => [r, producerKpis(s, r)])) as Record<ProducerRole, ProducerKpis>;
}

export function allKpis(s: SimState): AllKpis {
  const k = { producers: allProducers(s), distributor: distributorKpis(s), buyer: buyerKpis(s) };
  return { ...k, health: chainHealth(s, k) };
}

export function roleScore(s: SimState, role: SeatRole): number {
  if (role === 'distribuidor') return distributorKpis(s).score;
  if (role === 'comprador') return buyerKpis(s).score;
  return producerKpis(s, role).score;
}

/** KPIs planos de un rol (para bitácora y paneles). */
export function roleKpisFlat(k: AllKpis, role: SeatRole): Record<string, number> {
  if (role === 'distribuidor') return { ...k.distributor };
  if (role === 'comprador') return { ...k.buyer };
  return { ...k.producers[role] };
}

export const KPI_LABELS: Record<string, { label: string; pct?: boolean; money?: boolean }> = {
  score: { label: 'Puntuación' },
  oee: { label: 'OEE', pct: true },
  availability: { label: 'Disponibilidad', pct: true },
  performance: { label: 'Rendimiento', pct: true },
  quality: { label: 'Calidad', pct: true },
  profit: { label: 'Beneficio', money: true },
  margin: { label: 'Margen', pct: true },
  service: { label: 'Nivel de servicio', pct: true },
  wasted: { label: 'Desperdicio (ud)' },
  otif: { label: 'OTIF', pct: true },
  logisticsCostPerUnit: { label: 'Coste por ud', money: true },
  backlog: { label: 'Pedidos pendientes (ud)' },
  satisfaction: { label: 'Satisfacción', pct: true },
  costIndex: { label: 'Índice de coste (1 = ref.)' },
  spent: { label: 'Gasto', money: true },
  lostByPrice: { label: 'No comprado por precio (ud)' },
};

export function fmtKpi(key: string, v: number): string {
  const l = KPI_LABELS[key];
  if (l?.pct) return `${(v * 100).toFixed(1)} %`;
  if (l?.money) return `${v.toLocaleString('es-ES', { maximumFractionDigits: 0 })} €`;
  if (key === 'costIndex') return v.toFixed(2);
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
