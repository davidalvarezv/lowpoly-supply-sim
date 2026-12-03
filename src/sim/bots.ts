// IA sencilla de los bots que ocupan puestos libres (CLAUDE.md §1).
import { PRODUCTS, suppliersFor } from '../config/game';
import { ROLE_PRODUCT } from '../config/roles';
import type { SimState, SeatRole, Params, ProducerRole, ProductId } from './types';

const demandKeyOf = (p: ProductId) => (p === 'pan' ? 'demandaPan' : p === 'textil' ? 'demandaTextil' : 'demandaElectronica');

export function botDecide(s: SimState, role: SeatRole): Params | null {
  if (role === 'distribuidor') return distributorBot(s);
  if (role === 'comprador') return buyerBot(s);
  return producerBot(s, role);
}

function producerBot(s: SimState, role: ProducerRole): Params {
  const pr = s.producers[role];
  const p = ROLE_PRODUCT[role];
  const demand = s.buyer.params[demandKeyOf(p)] * (1 + s.external.gdpGrowthPct / 100);
  const target = demand * 1.08;
  const turnos = Math.min(3, Math.max(1, Math.ceil(target / pr.params.capTurno)));
  const sup = suppliersFor(p)[Math.round(pr.params.proveedor)] ?? suppliersFor(p)[0];
  const reorden = Math.round(target * (sup.leadMean + 1.5));
  const lote = Math.round(target * Math.max(2, sup.leadMean));
  const out: Params = { turnos, reorden, lote };
  // Si se desperdicia mucho producto perecedero, reduce un turno.
  if (PRODUCTS[p].shelfLife !== null && pr.wasted > pr.good * 0.15) out.turnos = Math.max(1, turnos - 1);
  return out;
}

function distributorBot(s: SimState): Params {
  const b = s.buyer.params;
  const g = 1 + s.external.gdpGrowthPct / 100;
  const total = (b.demandaPan + b.demandaTextil + b.demandaElectronica) * g;
  const d = s.distributor.params;
  const camiones = Math.min(6, Math.max(1, Math.ceil((total * 1.15 * d.frecuencia) / d.capCamion)));
  return {
    camiones,
    objPan: Math.round(b.demandaPan * g * 1.1),
    objTextil: Math.round(b.demandaTextil * g * 1.8),
    objElectronica: Math.round(b.demandaElectronica * g * 2),
  };
}

function buyerBot(s: SimState): Params | null {
  // Si mucho se queda sin comprar por precio, acepta pagar algo más (hasta +30 % sobre referencia).
  if (s.buyer.lostByPrice > s.buyer.desired * 0.1) {
    return {
      maxPan: Math.min(PRODUCTS.pan.refPrice * 1.3, s.buyer.params.maxPan * 1.05),
      maxTextil: Math.min(PRODUCTS.textil.refPrice * 1.3, s.buyer.params.maxTextil * 1.05),
      maxElectronica: Math.min(PRODUCTS.electronica.refPrice * 1.3, s.buyer.params.maxElectronica * 1.05),
    };
  }
  return null;
}
