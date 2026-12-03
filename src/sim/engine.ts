// Motor de simulación puro y determinista. Sin Three.js, DOM ni red (CLAUDE.md §3, §5).
import { PRODUCTS, PRODUCT_IDS, LOGISTICS, EXTERNAL_DEFAULTS, suppliersFor, BOT_RULES } from '../config/game';
import { PRODUCER_ROLES, ROLE_PRODUCT, defaultParams, sanitizeParams } from '../config/roles';
import { makeRng, next, normal, chance } from './rng';
import { botDecide } from './bots';
import type {
  SimState,
  ProducerRole,
  ProducerState,
  ProductId,
  SeatRole,
  Params,
  SimEvent,
  External,
  Batch,
  BuyerOrder,
} from './types';

export interface CreateOptions {
  seed: number;
  days: number;
  external?: External;
  params?: Partial<Record<SeatRole, Params>>;
  bots?: SeatRole[];
}

export function defaultExternal(): External {
  return { ...EXTERNAL_DEFAULTS, volatility: { ...EXTERNAL_DEFAULTS.volatility } };
}

export function createState(opts: CreateOptions): SimState {
  const external = opts.external ?? defaultExternal();
  const producers = {} as Record<ProducerRole, ProducerState>;
  for (const role of PRODUCER_ROLES) {
    const params = { ...defaultParams(role), ...(opts.params?.[role] ?? {}) };
    producers[role] = {
      role,
      product: ROLE_PRODUCT[role],
      params,
      rawStock: params.lote,
      rawPipeline: [],
      finished: [{ qty: Math.round(params.capTurno), madeDay: 0 }],
      brokenToday: false,
      cash: 0,
      revenue: 0,
      costs: 0,
      plannedCap: 0,
      availCap: 0,
      produced: 0,
      good: 0,
      requested: 0,
      shipped: 0,
      wasted: 0,
      todayProduced: 0,
      todayUtil: 0,
    };
  }
  const dParams = { ...defaultParams('distribuidor'), ...(opts.params?.distribuidor ?? {}) };
  const bParams = { ...defaultParams('comprador'), ...(opts.params?.comprador ?? {}) };
  const stock = {} as Record<ProductId, Batch[]>;
  const incoming = {} as SimState['distributor']['incoming'];
  for (const p of PRODUCT_IDS) {
    stock[p] = [{ qty: dParams[objKey(p)], madeDay: 0 }];
    incoming[p] = [];
  }
  return {
    day: 0,
    days: opts.days,
    seed: opts.seed,
    rng: makeRng(opts.seed),
    external,
    producers,
    distributor: {
      params: dParams,
      stock,
      backlog: [],
      inTransit: [],
      incoming,
      cash: 0,
      revenue: 0,
      costs: 0,
      delivered: 0,
      deliveredOnTime: 0,
      ordersClosed: 0,
      wasted: 0,
      trucksOut: 0,
      logisticsCosts: 0,
    },
    buyer: { params: bParams, desired: 0, received: 0, spent: 0, refValue: 0, lostByPrice: 0, lostByBudget: 0 },
    events: [],
    stockoutDays: { pan: 0, textil: 0, electronica: 0 },
    totals: { producedGood: 0, wasted: 0 },
    bots: opts.bots ?? [],
  };
}

export const objKey = (p: ProductId) =>
  p === 'pan' ? 'objPan' : p === 'textil' ? 'objTextil' : 'objElectronica';
export const demandKey = (p: ProductId) =>
  p === 'pan' ? 'demandaPan' : p === 'textil' ? 'demandaTextil' : 'demandaElectronica';
export const maxKey = (p: ProductId) => (p === 'pan' ? 'maxPan' : p === 'textil' ? 'maxTextil' : 'maxElectronica');
export const producerOf = (p: ProductId): ProducerRole =>
  p === 'pan' ? 'productor-panaderia' : p === 'textil' ? 'productor-textil' : 'productor-electronica';

export const getBots = (s: SimState): SeatRole[] => s.bots;
export function setBots(s: SimState, bots: SeatRole[]): void {
  s.bots = [...bots];
}

export function getParams(s: SimState, role: SeatRole): Params {
  if (role === 'distribuidor') return s.distributor.params;
  if (role === 'comprador') return s.buyer.params;
  return s.producers[role].params;
}

/** Aplica cambios de parámetros validados. Devuelve los cambios efectivos o null si no son válidos. */
export function applyParams(s: SimState, role: SeatRole, changes: Params): Params | null {
  const clean = sanitizeParams(role, changes);
  if (!clean) return null;
  Object.assign(getParams(s, role), clean);
  return clean;
}

export function salePrice(s: SimState, p: ProductId): number {
  return s.producers[producerOf(p)].params.precio * (1 + s.distributor.params.margen / 100);
}

export const qtyOf = (b: Batch[]) => b.reduce((a, x) => a + x.qty, 0);

function take(batches: Batch[], qty: number): Batch[] {
  const out: Batch[] = [];
  let left = qty;
  while (left > 0 && batches.length) {
    const b = batches[0];
    const t = Math.min(b.qty, left);
    out.push({ qty: t, madeDay: b.madeDay });
    b.qty -= t;
    left -= t;
    if (b.qty <= 0) batches.shift();
  }
  return out;
}

const costFactor = (s: SimState) => 1 + s.external.inflationPct / 100;
const demandFactor = (s: SimState) => 1 + s.external.gdpGrowthPct / 100;
export const transportDelayProb = (s: SimState) => Math.min(0.3, Math.max(0.03, (5 - s.external.lpi) / 12));

/** Avanza un día. Muta el estado y deja los eventos del día en s.events. */
export function step(s: SimState): SimState {
  const day = s.day + 1;
  const ev: SimEvent[] = [];
  const r = s.rng;
  const d = s.distributor;
  const b = s.buyer;

  // 0. Bots revisan parámetros
  if ((day - 1) % BOT_RULES.reviewEveryDays === 0) {
    for (const role of getBots(s)) {
      const ch = botDecide(s, role);
      if (ch) {
        const applied = applyParams(s, role, ch);
        if (applied && Object.keys(applied).length) ev.push({ day, type: 'cambio-parametros', role, data: { bot: true, ...applied } });
      }
    }
  }

  // 1. Proveedores entregan materia prima
  for (const role of PRODUCER_ROLES) {
    const pr = s.producers[role];
    const arriving = pr.rawPipeline.filter((o) => o.arriveDay <= day);
    pr.rawPipeline = pr.rawPipeline.filter((o) => o.arriveDay > day);
    for (const o of arriving) {
      pr.rawStock += o.qty;
      ev.push({ day, type: 'entrega', role, data: { flow: 'materia-prima', supplierId: o.supplierId, qty: o.qty, product: pr.product } });
    }
  }

  // 2. Producción
  for (const role of PRODUCER_ROLES) {
    const pr = s.producers[role];
    const spec = PRODUCTS[pr.product];
    const vol = s.external.volatility[pr.product];
    const cap = pr.params.capTurno * pr.params.turnos;
    const mant = pr.params.mantenimiento;
    pr.brokenToday = chance(r, spec.baseBreakdown * (1 - mant / 25));
    const avail = pr.brokenToday ? 0.5 : 1;
    if (pr.brokenToday) ev.push({ day, type: 'averia', role, data: { product: pr.product } });
    const maxByRaw = Math.floor(pr.rawStock / spec.rawPerUnit);
    const produce = Math.max(0, Math.min(Math.floor(cap * avail), maxByRaw));
    if (produce < Math.floor(cap * avail) && maxByRaw < cap * avail)
      ev.push({ day, type: 'rotura-stock', role, data: { product: pr.product, raw: spec.raw, missing: Math.floor(cap * avail) - produce } });
    const defect = Math.min(0.5, Math.max(0, spec.baseDefect * (1 - mant / 30) + normal(r, 0, vol * 0.15)));
    const good = Math.round(produce * (1 - defect));
    pr.rawStock -= produce * spec.rawPerUnit;
    if (good > 0) pr.finished.push({ qty: good, madeDay: day });
    pr.plannedCap += cap;
    pr.availCap += cap * avail;
    pr.produced += produce;
    pr.good += good;
    pr.todayProduced = good;
    pr.todayUtil = cap > 0 ? produce / cap : 0;
    s.totals.producedGood += good;
    const labor = spec.laborCostPerShift * pr.params.turnos * costFactor(s);
    const maint = spec.maintenanceBase * mant;
    pr.costs += labor + maint;
    pr.cash -= labor + maint;
  }

  // 3. Distribuidor recibe lo comprado a productores ayer
  for (const p of PRODUCT_IDS) {
    const arr = d.incoming[p].filter((x) => x.arriveDay <= day);
    d.incoming[p] = d.incoming[p].filter((x) => x.arriveDay > day);
    for (const a of arr) d.stock[p].push({ qty: a.qty, madeDay: a.madeDay });
  }

  // 4. Entregas al comprador que llegan hoy
  const tol = b.params.tolerancia;
  const arrivals = d.inTransit.filter((t) => t.arriveDay <= day);
  d.inTransit = d.inTransit.filter((t) => t.arriveDay > day);
  for (const t of arrivals) {
    const onTime = t.arriveDay - t.orderDay <= LOGISTICS.baseTransitDays + tol;
    const amount = t.qty * t.price;
    b.received += t.qty;
    b.spent += amount;
    b.refValue += t.qty * PRODUCTS[t.product].refPrice;
    d.revenue += amount;
    d.cash += amount;
    d.delivered += t.qty;
    d.ordersClosed += t.qty;
    if (onTime) d.deliveredOnTime += t.qty;
    ev.push({ day, type: onTime ? 'entrega' : 'entrega-tardia', role: 'distribuidor', data: { flow: 'entrega', product: t.product, qty: t.qty } });
    ev.push({ day, type: 'pago', role: 'comprador', data: { flow: 'pago-comprador', amount: round2(amount) } });
  }

  // 5. Demanda del comprador
  let budget = b.params.presupuesto;
  const season = 1 + 0.05 * Math.sin((day / 7) * 2 * Math.PI);
  for (const p of PRODUCT_IDS) {
    const base = b.params[demandKey(p)];
    if (base <= 0) continue;
    const vol = s.external.volatility[p];
    const qty = Math.max(0, Math.round(base * demandFactor(s) * (p === 'textil' ? season : 1) * (1 + normal(r, 0, vol))));
    if (qty === 0) continue;
    b.desired += qty;
    const price = salePrice(s, p);
    if (price > b.params[maxKey(p)]) {
      b.lostByPrice += qty;
      continue;
    }
    const affordable = Math.min(qty, Math.floor(budget / price));
    if (affordable < qty) b.lostByBudget += qty - affordable;
    if (affordable > 0) {
      d.backlog.push({ product: p, qty: affordable, day, price });
      budget -= affordable * price;
      ev.push({ day, type: 'pedido', role: 'comprador', data: { product: p, qty: affordable } });
    }
  }

  // 6. Distribuidor despacha (camiones)
  d.trucksOut = 0;
  const stockout = new Set<ProductId>();
  if ((day - 1) % d.params.frecuencia === 0 && d.backlog.length) {
    let capLeft = d.params.camiones * d.params.capCamion;
    const order = sortBacklog(d.backlog, d.params.prioridad);
    let sent = 0;
    const perProduct: Record<string, number> = {};
    for (const o of order) {
      if (capLeft <= 0) break;
      const avail = qtyOf(d.stock[o.product]);
      const q = Math.min(o.qty, avail, capLeft);
      if (q < o.qty && avail < o.qty) stockout.add(o.product);
      if (q <= 0) continue;
      take(d.stock[o.product], q);
      const delay = chance(r, transportDelayProb(s)) ? 1 : 0;
      d.inTransit.push({ product: o.product, qty: q, orderDay: o.day, arriveDay: day + LOGISTICS.baseTransitDays + delay, price: o.price });
      o.qty -= q;
      capLeft -= q;
      sent += q;
      perProduct[o.product] = (perProduct[o.product] ?? 0) + q;
    }
    d.backlog = d.backlog.filter((o) => o.qty > 0);
    if (sent > 0) {
      d.trucksOut = Math.ceil(sent / d.params.capCamion);
      const trip = d.trucksOut * LOGISTICS.tripCostPerTruck * costFactor(s);
      d.costs += trip;
      d.logisticsCosts += trip;
      d.cash -= trip;
      ev.push({ day, type: 'pedido', role: 'distribuidor', data: { flow: 'despacho', trucks: d.trucksOut, qty: sent, perProduct } });
    }
  } else {
    for (const o of d.backlog) if (qtyOf(d.stock[o.product]) < o.qty) stockout.add(o.product);
  }
  // pedidos demasiado antiguos se cancelan (no a tiempo)
  const maxAge = tol + 3;
  for (const o of d.backlog) {
    if (day - o.day > maxAge) {
      d.ordersClosed += o.qty;
      o.qty = 0;
    }
  }
  d.backlog = d.backlog.filter((o) => o.qty > 0);
  for (const p of stockout) {
    s.stockoutDays[p] += 1;
    ev.push({ day, type: 'rotura-stock', role: 'distribuidor', data: { product: p } });
  }

  // 7. Distribuidor repone comprando a productores (llega mañana)
  for (const p of PRODUCT_IDS) {
    const pr = s.producers[producerOf(p)];
    const onHand = qtyOf(d.stock[p]);
    const onOrder = d.incoming[p].reduce((a, x) => a + x.qty, 0);
    const pending = d.backlog.filter((o) => o.product === p).reduce((a, o) => a + o.qty, 0);
    const need = Math.max(0, Math.round(d.params[objKey(p)] + pending - onHand - onOrder));
    if (need <= 0) continue;
    pr.requested += need;
    const ship = Math.min(need, qtyOf(pr.finished));
    if (ship <= 0) continue;
    const batches = take(pr.finished, ship);
    const amount = ship * pr.params.precio;
    pr.shipped += ship;
    pr.revenue += amount;
    pr.cash += amount;
    d.costs += amount;
    d.cash -= amount;
    for (const bt of batches) d.incoming[p].push({ qty: bt.qty, arriveDay: day + 1, unitCost: pr.params.precio, madeDay: bt.madeDay });
    ev.push({ day, type: 'entrega', role: pr.role, data: { flow: 'producto', product: p, qty: ship } });
    ev.push({ day, type: 'pago', role: 'distribuidor', data: { flow: 'pago-productor', product: p, amount: round2(amount) } });
  }

  // 8. Productores reponen materia prima
  for (const role of PRODUCER_ROLES) {
    const pr = s.producers[role];
    const pipe = pr.rawPipeline.reduce((a, o) => a + o.qty, 0);
    if (pr.rawStock + pipe >= pr.params.reorden) continue;
    const sup = suppliersFor(pr.product)[Math.round(pr.params.proveedor)] ?? suppliersFor(pr.product)[0];
    const vol = s.external.volatility[pr.product];
    let lead = Math.max(1, Math.round(normal(r, sup.leadMean, sup.leadSd * (1 + vol))));
    if (!chance(r, sup.reliability)) lead += 2;
    const unitCost = sup.price * costFactor(s);
    const qty = pr.params.lote;
    pr.rawPipeline.push({ qty, arriveDay: day + lead, supplierId: sup.id, unitCost });
    pr.costs += qty * unitCost;
    pr.cash -= qty * unitCost;
    ev.push({ day, type: 'pedido', role, data: { flow: 'compra-mp', supplierId: sup.id, qty, lead } });
    ev.push({ day, type: 'pago', role, data: { flow: 'pago-proveedor', amount: round2(qty * unitCost) } });
  }

  // 9. Caducidad y costes de almacén
  for (const role of PRODUCER_ROLES) {
    const pr = s.producers[role];
    const spec = PRODUCTS[pr.product];
    if (spec.shelfLife !== null) {
      const life = spec.shelfLife;
      const expired = pr.finished.filter((x) => day - x.madeDay >= life);
      const w = qtyOf(expired);
      if (w > 0) {
        pr.finished = pr.finished.filter((x) => day - x.madeDay < life);
        pr.wasted += w;
        s.totals.wasted += w;
        ev.push({ day, type: 'caducidad', role, data: { product: pr.product, qty: w } });
      }
    }
    const hold = qtyOf(pr.finished) * spec.holdingCost;
    pr.costs += hold;
    pr.cash -= hold;
  }
  for (const p of PRODUCT_IDS) {
    const spec = PRODUCTS[p];
    if (spec.shelfLife !== null) {
      const life = spec.shelfLife + 1; // el distribuidor tiene un día más de vida útil comercial
      const expired = d.stock[p].filter((x) => day - x.madeDay >= life);
      const w = qtyOf(expired);
      if (w > 0) {
        d.stock[p] = d.stock[p].filter((x) => day - x.madeDay < life);
        d.wasted += w;
        s.totals.wasted += w;
        ev.push({ day, type: 'caducidad', role: 'distribuidor', data: { product: p, qty: w } });
      }
    }
    const hold = qtyOf(d.stock[p]) * spec.holdingCost * LOGISTICS.distributorHoldingFactor;
    d.costs += hold;
    d.logisticsCosts += hold;
    d.cash -= hold;
  }

  // consumir un número del rng para desacoplar días aunque no haya eventos aleatorios
  next(r);
  s.day = day;
  s.events = ev;
  return s;
}

function sortBacklog(backlog: BuyerOrder[], prioridad: number): BuyerOrder[] {
  const arr = [...backlog];
  if (prioridad === 1) arr.sort((a, b) => b.price - a.price || a.day - b.day);
  else if (prioridad === 2) arr.sort((a, b) => Number(b.product === 'pan') - Number(a.product === 'pan') || a.day - b.day);
  else arr.sort((a, b) => a.day - b.day);
  return arr;
}

export const round2 = (x: number) => Math.round(x * 100) / 100;

export function cloneState(s: SimState): SimState {
  return structuredClone(s);
}

export function runToEnd(s: SimState): SimState {
  while (s.day < s.days) step(s);
  return s;
}
