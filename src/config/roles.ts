import type { ProducerRole, ProductId, SeatRole, Params } from '../sim/types';

export interface ParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  def: number;
  unit?: string;
  options?: string[]; // parámetro categórico (índice)
  help?: string;
}

export const PRODUCER_ROLES: ProducerRole[] = ['productor-panaderia', 'productor-textil', 'productor-electronica'];
export const SEAT_ROLES: SeatRole[] = [...PRODUCER_ROLES, 'distribuidor', 'comprador'];

export const ROLE_PRODUCT: Record<ProducerRole, ProductId> = {
  'productor-panaderia': 'pan',
  'productor-textil': 'textil',
  'productor-electronica': 'electronica',
};

export const ROLE_LABEL: Record<string, string> = {
  anfitrion: 'Anfitrión',
  'productor-panaderia': 'Productor · Panadería',
  'productor-textil': 'Productor · Textil',
  'productor-electronica': 'Productor · Ensamble electrónico',
  distribuidor: 'Distribuidor',
  comprador: 'Comprador',
};

export const ROLE_MAIN_KPI: Record<SeatRole, { key: string; label: string }> = {
  'productor-panaderia': { key: 'score', label: 'Puntuación' },
  'productor-textil': { key: 'score', label: 'Puntuación' },
  'productor-electronica': { key: 'score', label: 'Puntuación' },
  distribuidor: { key: 'score', label: 'Puntuación' },
  comprador: { key: 'score', label: 'Puntuación' },
};

function producerSpecs(p: ProductId): ParamSpec[] {
  const t = {
    pan: { cap: [40, 300, 10, 120], price: [0.8, 3, 0.05, 1.6], reo: [0, 1500, 50, 300], lot: [50, 2000, 50, 400], sup: ['Molino local', 'Harinera importada'] },
    textil: { cap: [10, 80, 5, 30], price: [6, 30, 0.5, 15], reo: [0, 400, 10, 80], lot: [20, 500, 10, 120], sup: ['Hilatura nacional', 'Algodón importado'] },
    electronica: { cap: [2, 25, 1, 8], price: [60, 200, 5, 110], reo: [0, 200, 5, 40], lot: [5, 200, 5, 50], sup: ['Distribuidor UE', 'Fábrica Asia'] },
  }[p];
  return [
    { key: 'capTurno', label: 'Capacidad por turno', min: t.cap[0], max: t.cap[1], step: t.cap[2], def: t.cap[3], unit: 'ud' },
    { key: 'turnos', label: 'Turnos al día', min: 1, max: 3, step: 1, def: 2 },
    { key: 'precio', label: 'Precio de venta al distribuidor', min: t.price[0], max: t.price[1], step: t.price[2], def: t.price[3], unit: '€' },
    { key: 'proveedor', label: 'Proveedor', min: 0, max: 1, step: 1, def: 0, options: t.sup as string[] },
    { key: 'reorden', label: 'Punto de reorden (materia prima)', min: t.reo[0], max: t.reo[1], step: t.reo[2], def: t.reo[3], unit: 'ud' },
    { key: 'lote', label: 'Lote de compra', min: t.lot[0], max: t.lot[1], step: t.lot[2], def: t.lot[3], unit: 'ud' },
    { key: 'mantenimiento', label: 'Inversión en mantenimiento', min: 0, max: 20, step: 1, def: 5, unit: '%', help: 'Reduce averías y defectos' },
  ];
}

export const PARAM_SPECS: Record<SeatRole, ParamSpec[]> = {
  'productor-panaderia': producerSpecs('pan'),
  'productor-textil': producerSpecs('textil'),
  'productor-electronica': producerSpecs('electronica'),
  distribuidor: [
    { key: 'camiones', label: 'Camiones', min: 1, max: 6, step: 1, def: 2 },
    { key: 'capCamion', label: 'Capacidad por camión', min: 50, max: 400, step: 10, def: 150, unit: 'ud' },
    { key: 'frecuencia', label: 'Rutas cada N días', min: 1, max: 3, step: 1, def: 1, unit: 'días' },
    { key: 'margen', label: 'Margen sobre compra', min: 5, max: 80, step: 1, def: 30, unit: '%' },
    { key: 'objPan', label: 'Stock objetivo pan', min: 0, max: 800, step: 10, def: 250, unit: 'ud' },
    { key: 'objTextil', label: 'Stock objetivo textil', min: 0, max: 300, step: 5, def: 80, unit: 'ud' },
    { key: 'objElectronica', label: 'Stock objetivo electrónica', min: 0, max: 100, step: 1, def: 25, unit: 'ud' },
    { key: 'prioridad', label: 'Prioridad de entrega', min: 0, max: 2, step: 1, def: 2, options: ['FIFO', 'Mayor valor', 'Perecederos primero'] },
  ],
  comprador: [
    { key: 'demandaPan', label: 'Pan deseado al día', min: 0, max: 500, step: 10, def: 200, unit: 'ud' },
    { key: 'demandaTextil', label: 'Textil deseado al día', min: 0, max: 150, step: 5, def: 45, unit: 'ud' },
    { key: 'demandaElectronica', label: 'Electrónica deseada al día', min: 0, max: 40, step: 1, def: 12, unit: 'ud' },
    { key: 'presupuesto', label: 'Presupuesto diario', min: 500, max: 10000, step: 100, def: 4000, unit: '€' },
    { key: 'maxPan', label: 'Precio máximo pan', min: 1, max: 6, step: 0.1, def: 3, unit: '€' },
    { key: 'maxTextil', label: 'Precio máximo textil', min: 10, max: 50, step: 1, def: 26, unit: '€' },
    { key: 'maxElectronica', label: 'Precio máximo electrónica', min: 80, max: 300, step: 5, def: 190, unit: '€' },
    { key: 'tolerancia', label: 'Tolerancia a retrasos', min: 0, max: 5, step: 1, def: 1, unit: 'días' },
  ],
};

export function defaultParams(role: SeatRole): Params {
  return Object.fromEntries(PARAM_SPECS[role].map((s) => [s.key, s.def]));
}

/** Valida y ajusta un cambio de parámetros. Devuelve null si alguna clave no existe. */
export function sanitizeParams(role: SeatRole, changes: Params): Params | null {
  const specs = PARAM_SPECS[role];
  const out: Params = {};
  for (const [k, v] of Object.entries(changes)) {
    const s = specs.find((x) => x.key === k);
    if (!s || typeof v !== 'number' || !Number.isFinite(v)) return null;
    const stepped = Math.round((v - s.min) / s.step) * s.step + s.min;
    out[k] = Math.min(s.max, Math.max(s.min, Number(stepped.toFixed(4))));
  }
  return out;
}

export function formatParam(spec: ParamSpec, v: number): string {
  if (spec.options) return spec.options[Math.round(v)] ?? String(v);
  const n = spec.step < 1 ? v.toFixed(2) : String(Math.round(v));
  return spec.unit ? `${n} ${spec.unit}` : n;
}
