// Bitácora de partida (CLAUDE.md §10). Debe validar contra docs/log-schema.json.
import type { Proposal } from '../montecarlo/runner';
import type { MetricsResult } from '../metrics/fetch';
import type { SimEvent } from '../sim/types';

export const LOG_SCHEMA_VERSION = '1.0.0';
export const UPLOAD_URL = 'https://github.com/davidalvarezv/lowpoly-supply-sim/upload/main/logs';
const MAX_EVENTS = 6000;
const MAX_ERRORS = 200;

export type LogRole =
  | 'anfitrion'
  | 'productor-panaderia'
  | 'productor-textil'
  | 'productor-electronica'
  | 'distribuidor'
  | 'comprador';

export interface LogMeta {
  appVersion: string;
  commit: string;
  createdAt: string;
  roomCode: string;
  seed: number;
  role: LogRole;
  alias: string;
  isHostLog: boolean;
  config: { days: number; tickMs: number; monteCarloN: number };
  seats?: { role: string; controller: 'humano' | 'bot'; alias?: string }[];
  client: { userAgent: string; device: 'escritorio' | 'movil' | 'tablet'; quality: 'alta' | 'baja' };
  endedReason?: 'completada' | 'abandonada' | 'anfitrion-desconectado' | 'error';
}

interface LoggedProposal {
  id: string;
  day: number;
  targetRole: string;
  changes: { param: string; from: number; to: number }[];
  predicted: { kpi: string; p5: number; p50: number; p95: number; probImprove: number; n: number };
  decision: 'aceptada' | 'rechazada' | 'sin-respuesta' | 'no-enviada';
  decidedBy?: 'humano' | 'bot';
  actual: number | null;
}

export function deviceType(): 'escritorio' | 'movil' | 'tablet' {
  const ua = navigator.userAgent;
  if (/iPad|Tablet/i.test(ua)) return 'tablet';
  if (/Mobi|Android|iPhone/i.test(ua)) return 'movil';
  return 'escritorio';
}

export class GameLog {
  meta: LogMeta;
  ticks: { day: number; kpis: Record<string, number>; params?: Record<string, number>; stock?: Record<string, number>; chainHealth?: number }[] = [];
  events: { day: number; t: number; type: string; role?: string; data?: Record<string, unknown> }[] = [];
  proposals = new Map<string, LoggedProposal>();
  metricsSource: { origin: 'api' | 'cache-local' | 'fallback'; fetchedAt?: string; values: Record<string, unknown>; failures?: string[] } = {
    origin: 'fallback',
    values: {},
  };
  errors: { t: number; day?: number; message: string; stack?: string; source: string }[] = [];
  feedback = '';
  private t0 = performance.now();
  private fps = { sum: 0, n: 0, min: Infinity };
  private lat: number[] = [];
  private tickMs: number[] = [];
  private mcMs: number[] = [];
  reconnects = 0;
  day = 0;

  constructor(meta: Omit<LogMeta, 'createdAt' | 'appVersion' | 'commit' | 'client'> & { quality: 'alta' | 'baja' }) {
    const { quality, ...rest } = meta;
    this.meta = {
      ...rest,
      appVersion: __APP_VERSION__,
      commit: __APP_COMMIT__,
      createdAt: new Date().toISOString(),
      client: { userAgent: navigator.userAgent.slice(0, 300), device: deviceType(), quality },
    };
  }

  now() {
    return Math.round(performance.now() - this.t0);
  }

  tick(entry: GameLog['ticks'][number]) {
    this.day = entry.day;
    this.ticks.push(entry);
  }

  event(type: string, role: string | undefined, data?: Record<string, unknown>, day = this.day) {
    if (this.events.length >= MAX_EVENTS) return;
    this.events.push({ day, t: this.now(), type, role, data });
  }

  simEvents(evs: SimEvent[]) {
    for (const e of evs) if (e.type !== 'pago') this.event(e.type, e.role, e.data, e.day);
  }

  proposal(p: Proposal, decision: LoggedProposal['decision'], decidedBy?: 'humano' | 'bot') {
    const prev = this.proposals.get(p.id);
    this.proposals.set(p.id, {
      id: p.id,
      day: p.day,
      targetRole: p.targetRole,
      changes: p.changes,
      predicted: {
        kpi: p.predicted.kpi,
        p5: p.predicted.p5,
        p50: p.predicted.p50,
        p95: p.predicted.p95,
        probImprove: p.predicted.probImprove,
        n: p.predicted.n,
      },
      decision,
      decidedBy,
      actual: prev?.actual ?? null,
    });
  }

  setActual(id: string, v: number) {
    const p = this.proposals.get(id);
    if (p) p.actual = v;
  }

  metrics(m: MetricsResult) {
    this.metricsSource = { origin: m.origin, fetchedAt: m.fetchedAt, values: m.values, failures: m.failures };
  }

  frame(fps: number) {
    this.fps.sum += fps;
    this.fps.n++;
    this.fps.min = Math.min(this.fps.min, fps);
  }
  latency(ms: number) {
    this.lat.push(ms);
    if (this.lat.length > 2000) this.lat.shift();
  }
  tickDuration(ms: number) {
    this.tickMs.push(ms);
  }
  monteCarlo(ms: number) {
    this.mcMs.push(ms);
  }

  error(message: string, stack: string | undefined, source: string) {
    if (this.errors.length >= MAX_ERRORS) return;
    this.errors.push({ t: this.now(), day: this.day, message: message.slice(0, 500), stack: stack?.slice(0, 2000), source });
  }

  toJSON() {
    const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
    const sorted = [...this.lat].sort((a, b) => a - b);
    const r1 = (x: number) => Math.round(x * 10) / 10;
    return {
      schemaVersion: LOG_SCHEMA_VERSION,
      meta: this.meta,
      ticks: this.ticks,
      events: this.events,
      proposals: [...this.proposals.values()],
      metricsSource: this.metricsSource,
      perf: {
        fpsAvg: r1(this.fps.n ? this.fps.sum / this.fps.n : 0),
        fpsMin: r1(Number.isFinite(this.fps.min) ? this.fps.min : 0),
        latencyAvgMs: r1(avg(this.lat)),
        latencyP95Ms: r1(sorted.length ? sorted[Math.floor((sorted.length - 1) * 0.95)] : 0),
        tickDurationAvgMs: r1(avg(this.tickMs)),
        monteCarloAvgMs: r1(avg(this.mcMs)),
        reconnects: this.reconnects,
      },
      errors: this.errors,
      ...(this.feedback ? { feedback: this.feedback.slice(0, 1000) } : {}),
    };
  }

  fileName() {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}_${this.meta.role}_${this.meta.roomCode}.json`;
  }

  download() {
    const blob = new Blob([JSON.stringify(this.toJSON(), null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = this.fileName();
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
  }
}

let current: GameLog | null = null;
let bufferedErrors: { message: string; stack?: string; source: string }[] = [];

export function setCurrentLog(l: GameLog | null) {
  current = l;
  if (l) {
    for (const e of bufferedErrors) l.error(e.message, e.stack, e.source);
    bufferedErrors = [];
  }
}
export const currentLog = () => current;

export function reportError(message: string, stack: string | undefined, source: string) {
  if (current) current.error(message, stack, source);
  else if (bufferedErrors.length < 50) bufferedErrors.push({ message, stack, source });
}

export function installGlobalErrorCapture() {
  window.addEventListener('error', (e) => reportError(e.message || String(e.error), e.error?.stack, 'window'));
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as Error | undefined;
    reportError(r?.message ?? String(e.reason), r?.stack, 'promise');
  });
}
