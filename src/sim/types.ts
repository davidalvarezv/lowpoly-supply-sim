export type ProductId = 'pan' | 'textil' | 'electronica';
export type RawId = 'harina' | 'algodon' | 'componentes';
export type ProducerRole = 'productor-panaderia' | 'productor-textil' | 'productor-electronica';
export type SeatRole = ProducerRole | 'distribuidor' | 'comprador';
export type Role = SeatRole | 'anfitrion';

export type Params = Record<string, number>;

export interface Batch {
  qty: number;
  madeDay: number;
}

export interface RawOrder {
  qty: number;
  arriveDay: number;
  supplierId: string;
  unitCost: number;
}

export interface ProducerState {
  role: ProducerRole;
  product: ProductId;
  params: Params;
  rawStock: number;
  rawPipeline: RawOrder[];
  finished: Batch[];
  brokenToday: boolean;
  cash: number;
  revenue: number;
  costs: number;
  // acumulados para OEE / servicio
  plannedCap: number;
  availCap: number;
  produced: number;
  good: number;
  requested: number;
  shipped: number;
  wasted: number;
  todayProduced: number;
  todayUtil: number;
}

export interface BuyerOrder {
  product: ProductId;
  qty: number;
  day: number;
  price: number;
}

export interface Transit {
  product: ProductId;
  qty: number;
  orderDay: number;
  arriveDay: number;
  price: number;
}

export interface DistributorState {
  params: Params;
  stock: Record<ProductId, Batch[]>;
  backlog: BuyerOrder[];
  inTransit: Transit[];
  incoming: Record<ProductId, { qty: number; arriveDay: number; unitCost: number; madeDay: number }[]>;
  cash: number;
  revenue: number;
  costs: number;
  delivered: number;
  deliveredOnTime: number;
  ordersClosed: number;
  wasted: number;
  trucksOut: number;
  logisticsCosts: number;
}

export interface BuyerState {
  params: Params;
  desired: number;
  received: number;
  spent: number;
  refValue: number; // valor a precio de referencia de lo recibido
  lostByPrice: number;
  lostByBudget: number;
}

export interface External {
  inflationPct: number;
  gdpGrowthPct: number;
  manufacturingPct: number;
  lpi: number;
  volatility: Record<ProductId, number>;
}

export type SimEventType =
  | 'pedido'
  | 'entrega'
  | 'entrega-tardia'
  | 'rotura-stock'
  | 'averia'
  | 'caducidad'
  | 'pago'
  | 'cambio-parametros';

export interface SimEvent {
  day: number;
  type: SimEventType;
  role: string;
  data: Record<string, unknown>;
}

export interface DayStats {
  stockoutProducts: ProductId[];
}

export interface SimState {
  day: number;
  days: number;
  seed: number;
  rng: { s: number };
  external: External;
  producers: Record<ProducerRole, ProducerState>;
  distributor: DistributorState;
  buyer: BuyerState;
  events: SimEvent[]; // eventos del último día
  stockoutDays: Record<ProductId, number>;
  totals: { producedGood: number; wasted: number };
  bots: SeatRole[]; // puestos controlados por bots
}

export interface Kpis {
  [key: string]: number;
}
