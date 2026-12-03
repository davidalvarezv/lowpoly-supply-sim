// Único sitio para los números de balance del juego (CLAUDE.md §3, §11.3).
import type { ProductId, RawId } from '../sim/types';

export const GAME_DEFAULTS = {
  days: 30,
  tickMs: 5000,
  monteCarloN: 500,
  minDays: 10,
  maxDays: 120,
  minTickMs: 200,
  maxTickMs: 10000,
  minMonteCarloN: 100,
  maxMonteCarloN: 5000,
  reconnectGraceMs: 10000,
};

export interface ProductSpec {
  id: ProductId;
  name: string;
  raw: RawId;
  rawName: string;
  refPrice: number; // precio de referencia al consumidor (€/ud)
  rawPerUnit: number; // unidades de materia prima por producto
  shelfLife: number | null; // días hasta caducar (null = no caduca)
  laborCostPerShift: number; // € por turno
  maintenanceBase: number; // € por punto de % de mantenimiento al día
  baseBreakdown: number; // prob. diaria de avería con 0 % de mantenimiento
  baseDefect: number; // tasa de defectos con 0 % de mantenimiento
  holdingCost: number; // € por ud y día en almacén
  color: string;
}

export const PRODUCTS: Record<ProductId, ProductSpec> = {
  pan: {
    id: 'pan',
    name: 'Pan',
    raw: 'harina',
    rawName: 'Harina',
    refPrice: 2.6,
    rawPerUnit: 1,
    shelfLife: 2,
    laborCostPerShift: 60,
    maintenanceBase: 4,
    baseBreakdown: 0.06,
    baseDefect: 0.06,
    holdingCost: 0.02,
    color: '#e0a060',
  },
  textil: {
    id: 'textil',
    name: 'Textil',
    raw: 'algodon',
    rawName: 'Algodón',
    refPrice: 22,
    rawPerUnit: 1,
    shelfLife: null,
    laborCostPerShift: 100,
    maintenanceBase: 7,
    baseBreakdown: 0.05,
    baseDefect: 0.05,
    holdingCost: 0.08,
    color: '#b0566b',
  },
  electronica: {
    id: 'electronica',
    name: 'Electrónica',
    raw: 'componentes',
    rawName: 'Componentes',
    refPrice: 160,
    rawPerUnit: 1,
    shelfLife: null,
    laborCostPerShift: 150,
    maintenanceBase: 12,
    baseBreakdown: 0.07,
    baseDefect: 0.08,
    holdingCost: 0.4,
    color: '#4d6fa8',
  },
};

export const PRODUCT_IDS: ProductId[] = ['pan', 'textil', 'electronica'];

export interface SupplierSpec {
  id: string;
  name: string;
  product: ProductId;
  price: number; // € por ud de materia prima
  leadMean: number; // días
  leadSd: number;
  reliability: number; // prob. de entregar en plazo
}

// Dos proveedores por sector (siempre bots).
export const SUPPLIERS: SupplierSpec[] = [
  { id: 'molino-local', name: 'Molino local', product: 'pan', price: 0.55, leadMean: 1, leadSd: 0.3, reliability: 0.95 },
  { id: 'harinera-import', name: 'Harinera importada', product: 'pan', price: 0.42, leadMean: 3, leadSd: 1, reliability: 0.85 },
  { id: 'hilatura-nacional', name: 'Hilatura nacional', product: 'textil', price: 6.5, leadMean: 2, leadSd: 0.5, reliability: 0.93 },
  { id: 'algodon-import', name: 'Algodón importado', product: 'textil', price: 4.8, leadMean: 5, leadSd: 1.5, reliability: 0.82 },
  { id: 'distribuidor-ue', name: 'Distribuidor UE', product: 'electronica', price: 62, leadMean: 3, leadSd: 1, reliability: 0.92 },
  { id: 'fabrica-asia', name: 'Fábrica Asia', product: 'electronica', price: 44, leadMean: 8, leadSd: 3, reliability: 0.78 },
];

export const suppliersFor = (p: ProductId) => SUPPLIERS.filter((s) => s.product === p);

export const LOGISTICS = {
  tripCostPerTruck: 85, // € por camión y viaje
  baseTransitDays: 1,
  distributorHoldingFactor: 1, // multiplicador del coste de almacén del distribuidor
};

// Pesos del índice de salud de la cadena (0–100).
export const HEALTH_WEIGHTS = {
  otif: 0.25,
  oee: 0.2,
  satisfaction: 0.3,
  noStockout: 0.15,
  noWaste: 0.1,
};

// Regla de propuestas Monte Carlo (CLAUDE.md §7).
export const PROPOSAL_RULE = {
  minP50Improvement: 0.03,
  minProbImprove: 0.6,
  botAcceptProb: 0.6,
  screeningFraction: 0.2, // fracción de N usada para filtrar candidatos
  maxCandidatesPerRole: 3,
};

// Bots
export const BOT_RULES = {
  reviewEveryDays: 3,
};

// Valores por defecto de los parámetros externos si no hay datos.
export const EXTERNAL_DEFAULTS = {
  inflationPct: 2.8,
  gdpGrowthPct: 2.5,
  manufacturingPct: 11.3,
  lpi: 3.9,
  volatility: { pan: 0.06, textil: 0.1, electronica: 0.14 } as Record<ProductId, number>,
};
