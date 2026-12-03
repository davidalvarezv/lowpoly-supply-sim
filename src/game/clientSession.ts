// Sesión de un jugador conectado al anfitrión (CLAUDE.md §4).
import { joinHost, type ClientNet } from '../net/peer';
import { PROTOCOL_VERSION as V, type HostMsg, type Phase, type RankingRow, type RoomConfig, type Seats } from '../net/protocol';
import type { AllKpis } from '../sim/kpi';
import { roleKpisFlat } from '../sim/kpi';
import type { Proposal } from '../montecarlo/runner';
import { GameLog, setCurrentLog } from '../log/logger';
import { getParams } from '../sim/engine';
import type { Params, SeatRole, SimEvent, SimState } from '../sim/types';

export interface ChatLine {
  from: string;
  text: string;
  t: number;
}

export class ClientSession {
  status: 'conectando' | 'conectado' | 'reconectando' | 'desconectado' = 'conectando';
  error = '';
  playerId = '';
  role?: SeatRole;
  seats?: Seats;
  config?: RoomConfig;
  phase: Phase = 'lobby';
  hostAlias = '';
  state?: SimState;
  kpis?: AllKpis;
  events: SimEvent[] = [];
  tickMs = 5000;
  healthHistory: number[] = [];
  proposals: (Proposal & { status: string })[] = [];
  chat: ChatLine[] = [];
  latency = 0;
  ranking: RankingRow[] = [];
  finalHealth = 0;
  pausedReason = '';
  log: GameLog | null = null;
  private net: ClientNet | null = null;
  private attempts = 0;
  private pingTimer: number | null = null;
  private listeners = new Set<(why: string) => void>();
  private tickListeners = new Set<() => void>();
  private lastLoggedDay = -1;

  constructor(
    public code: string,
    public alias: string,
    private quality: 'alta' | 'baja',
  ) {
    this.connect();
  }

  on(fn: (why: string) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  onTick(fn: () => void) {
    this.tickListeners.add(fn);
    return () => this.tickListeners.delete(fn);
  }
  private emit(why: string) {
    for (const f of this.listeners) f(why);
  }

  private tokenKey() {
    return `lpss-token-${this.code}`;
  }

  private connect() {
    this.net?.close();
    this.net = joinHost(this.code, {
      onOpen: () => {
        this.status = 'conectado';
        this.attempts = 0;
        this.error = '';
        this.net!.send({ v: V, type: 'hello', alias: this.alias, token: sessionStorage.getItem(this.tokenKey()) ?? undefined });
        this.startPing();
        this.emit('status');
      },
      onMessage: (m) => this.handle(m),
      onClose: () => this.retry('Conexión con el anfitrión perdida'),
      onError: (e) => {
        this.error = e.message;
        this.log?.error(e.message, e.stack, 'red');
        this.retry(e.message);
      },
    });
  }

  private retry(reason: string) {
    this.stopPing();
    if (this.status === 'desconectado') return;
    if (this.attempts >= 5) {
      this.status = 'desconectado';
      this.error = reason;
      this.log?.event('desconexion', this.role, { motivo: reason });
      this.emit('status');
      return;
    }
    this.attempts++;
    this.status = 'reconectando';
    if (this.log) {
      this.log.reconnects++;
      this.log.event('reconexion', this.role, { intento: this.attempts });
    }
    this.emit('status');
    setTimeout(() => this.connect(), 1000 * 2 ** (this.attempts - 1));
  }

  private startPing() {
    this.stopPing();
    this.pingTimer = window.setInterval(() => this.net?.send({ v: V, type: 'ping', t: performance.now() }), 2000);
  }
  private stopPing() {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private ensureLog() {
    if (this.log || !this.role || !this.config) return;
    this.log = new GameLog({
      roomCode: this.code,
      seed: this.config.seed,
      role: this.role,
      alias: this.alias,
      isHostLog: false,
      config: { days: this.config.days, tickMs: this.config.tickMs, monteCarloN: this.config.monteCarloN },
      quality: this.quality,
    });
    setCurrentLog(this.log);
  }

  private handle(m: HostMsg) {
    if (!m || m.v !== V) {
      this.error = 'Versión de protocolo incompatible con el anfitrión. Recarga la página.';
      this.emit('status');
      return;
    }
    switch (m.type) {
      case 'welcome':
        this.playerId = m.playerId;
        sessionStorage.setItem(this.tokenKey(), m.token);
        if (m.role) this.role = m.role;
        this.ensureLog();
        this.emit('role');
        break;
      case 'lobbyState':
        this.seats = m.seats;
        this.config = m.config;
        this.phase = m.phase;
        this.hostAlias = m.hostAlias;
        if (m.phase === 'running') this.pausedReason = '';
        this.ensureLog();
        this.emit('lobby');
        break;
      case 'tick':
        this.state = m.state;
        this.kpis = m.kpis;
        this.events = m.events;
        this.tickMs = m.tickMs;
        this.healthHistory = m.healthHistory;
        if (this.log && this.role && m.state.day !== this.lastLoggedDay) {
          this.lastLoggedDay = m.state.day;
          this.log.tick({
            day: m.state.day,
            kpis: roleKpisFlat(m.kpis, this.role),
            params: { ...getParams(m.state, this.role) },
            chainHealth: m.kpis.health,
          });
          this.log.simEvents(m.events.filter((e) => e.role === this.role));
        }
        for (const f of this.tickListeners) f();
        this.emit('tick');
        break;
      case 'proposal':
        if (!this.proposals.some((p) => p.id === m.proposal.id)) this.proposals.push({ ...m.proposal, status: 'pendiente' });
        this.log?.event('otro', this.role, { propuesta: m.proposal.id, accion: 'recibida' });
        this.emit('proposals');
        break;
      case 'proposalClosed': {
        const p = this.proposals.find((x) => x.id === m.id);
        if (p) {
          p.status = m.decision;
          this.log?.proposal(p, m.decision === 'aceptada' ? 'aceptada' : m.decision === 'rechazada' ? 'rechazada' : 'sin-respuesta', 'humano');
        }
        this.emit('proposals');
        break;
      }
      case 'paramsAck':
        this.emit('paramsAck');
        break;
      case 'paramsReject':
        this.error = m.reason;
        this.emit('status');
        break;
      case 'chat':
        this.chat.push({ from: m.from, text: m.text, t: m.t });
        if (this.chat.length > 200) this.chat.shift();
        this.emit('chat');
        break;
      case 'pong':
        this.latency = performance.now() - m.t;
        this.log?.latency(this.latency);
        this.emit('latency');
        break;
      case 'gameOver':
        this.phase = 'ended';
        this.ranking = m.ranking;
        this.finalHealth = m.health;
        if (this.log) this.log.meta.endedReason = 'completada';
        for (const p of this.proposals) if (this.role && this.kpis) this.log?.setActual(p.id, roleKpisFlat(this.kpis, this.role).score);
        this.emit('phase');
        break;
      case 'paused':
        this.pausedReason = m.reason;
        this.emit('phase');
        break;
      case 'error':
        this.error = m.message;
        this.emit('status');
        break;
    }
  }

  pickRole(role: SeatRole) {
    this.net?.send({ v: V, type: 'pickRole', role });
  }
  setParams(changes: Params) {
    this.error = '';
    this.net?.send({ v: V, type: 'setParams', changes });
  }
  decide(id: string, accept: boolean) {
    this.net?.send({ v: V, type: 'proposalDecision', id, accept });
  }
  sendChat(text: string) {
    this.net?.send({ v: V, type: 'chat', text });
  }
  destroy() {
    this.status = 'desconectado';
    this.stopPing();
    this.net?.close();
  }
}
