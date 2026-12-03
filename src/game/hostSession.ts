// Sesión del anfitrión: autoridad de la simulación (CLAUDE.md §4, §5, §7).
import { GAME_DEFAULTS, PROPOSAL_RULE, PRODUCT_IDS } from '../config/game';
import { SEAT_ROLES, ROLE_LABEL } from '../config/roles';
import { applyParams, createState, getParams, qtyOf, setBots, step } from '../sim/engine';
import { allKpis, roleKpisFlat, roleScore, type AllKpis } from '../sim/kpi';
import { toExternal } from '../metrics/mapping';
import type { MetricsResult } from '../metrics/fetch';
import { runMonteCarlo } from '../montecarlo/client';
import type { Proposal } from '../montecarlo/runner';
import { openHost, type HostNet } from '../net/peer';
import {
  PROTOCOL_VERSION as V,
  parseClientMsg,
  type HostMsg,
  type Phase,
  type RankingRow,
  type RoomConfig,
  type Seats,
} from '../net/protocol';
import { GameLog, setCurrentLog } from '../log/logger';
import type { Params, SeatRole, SimState } from '../sim/types';

interface Player {
  id: string;
  token: string;
  alias: string;
  connId: string | null;
  role?: SeatRole;
  disconnectedAt?: number;
}

export interface ProposalEntry {
  proposal: Proposal;
  status: 'candidata' | 'enviada' | 'aceptada' | 'rechazada' | 'sin-respuesta';
  decidedBy?: 'humano' | 'bot';
}

export interface ChatLine {
  from: string;
  text: string;
  t: number;
}

const rid = () => Math.random().toString(36).slice(2, 10);

export class HostSession {
  phase: Phase = 'lobby';
  state: SimState;
  kpis: AllKpis;
  seats: Seats;
  players = new Map<string, Player>();
  private connToPlayer = new Map<string, string>();
  proposals = new Map<string, ProposalEntry>();
  chat: ChatLine[] = [];
  healthHistory: number[] = [];
  scoreHistory: Record<SeatRole, number[]>;
  lastEvents: SimState['events'] = [];
  metrics: MetricsResult | null = null;
  netStatus: 'offline' | 'conectando' | 'abierta' | 'error' = 'offline';
  netError = '';
  mcProgress: { done: number; total: number } | null = null;
  mcLastMs = 0;
  log: GameLog;
  ranking: RankingRow[] = [];
  private net: HostNet | null = null;
  private timer: number | null = null;
  private listeners = new Set<(why: string) => void>();
  private tickListeners = new Set<() => void>();

  constructor(
    public code: string,
    public hostAlias: string,
    public config: RoomConfig,
    online: boolean,
    quality: 'alta' | 'baja',
  ) {
    this.seats = Object.fromEntries(SEAT_ROLES.map((r) => [r, { controller: 'bot' }])) as Seats;
    this.state = createState({ seed: config.seed, days: config.days, bots: [...SEAT_ROLES] });
    this.kpis = allKpis(this.state);
    this.scoreHistory = Object.fromEntries(SEAT_ROLES.map((r) => [r, []])) as never;
    this.log = new GameLog({
      roomCode: code,
      seed: config.seed,
      role: 'anfitrion',
      alias: hostAlias,
      isHostLog: true,
      config: { days: config.days, tickMs: config.tickMs, monteCarloN: config.monteCarloN },
      quality,
    });
    setCurrentLog(this.log);
    if (online) this.openNet();
    setInterval(() => this.checkGrace(), 1000);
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

  // ---------- red ----------
  private openNet() {
    this.netStatus = 'conectando';
    this.net = openHost(this.code, {
      onOpen: () => {
        this.netStatus = 'abierta';
        this.log.event('conexion', 'anfitrion', { peer: 'abierta' });
        this.emit('net');
      },
      onError: (e) => {
        this.netStatus = 'error';
        this.netError = e.message;
        this.log.error(e.message, e.stack, 'red');
        this.emit('net');
      },
      onConnect: () => {},
      onMessage: (connId, data) => this.handle(connId, data),
      onDisconnect: (connId) => this.handleDisconnect(connId),
    });
  }

  private send(p: Player | undefined, msg: HostMsg) {
    if (p?.connId) this.net?.send(p.connId, msg);
  }
  private broadcast(msg: HostMsg) {
    this.net?.broadcast(msg);
  }

  private handle(connId: string, raw: unknown) {
    const m = parseClientMsg(raw);
    if (!m) {
      this.net?.send(connId, { v: V, type: 'error', message: 'Mensaje no válido o versión incompatible' });
      return;
    }
    if (m.type === 'hello') {
      let p = m.token ? [...this.players.values()].find((x) => x.token === m.token) : undefined;
      if (p) {
        p.connId = connId;
        p.disconnectedAt = undefined;
        if (p.role && this.seats[p.role].playerId === p.id) {
          this.seats[p.role] = { controller: 'humano', playerId: p.id, alias: p.alias, connected: true };
          this.syncBots();
        }
        this.log.event('reconexion', p.role, { alias: p.alias });
      } else {
        p = { id: rid(), token: rid() + rid(), alias: m.alias, connId };
        this.players.set(p.id, p);
        this.log.event('conexion', undefined, { alias: p.alias });
      }
      this.connToPlayer.set(connId, p.id);
      this.send(p, { v: V, type: 'welcome', playerId: p.id, token: p.token, role: p.role });
      this.pushLobby();
      this.sendTick(p);
      for (const e of this.proposals.values())
        if (e.status === 'enviada' && e.proposal.targetRole === p.role) this.send(p, { v: V, type: 'proposal', proposal: e.proposal });
      this.emit('players');
      return;
    }
    const p = this.players.get(this.connToPlayer.get(connId) ?? '');
    if (!p) return;
    switch (m.type) {
      case 'pickRole': {
        if (this.phase === 'ended') return;
        const seat = this.seats[m.role];
        if (seat.controller === 'humano' && seat.playerId !== p.id) {
          this.send(p, { v: V, type: 'error', message: 'Ese puesto ya está ocupado' });
          return;
        }
        if (p.role && p.role !== m.role) this.seats[p.role] = { controller: 'bot' };
        p.role = m.role;
        this.seats[m.role] = { controller: 'humano', playerId: p.id, alias: p.alias, connected: true };
        this.syncBots();
        this.log.event('conexion', m.role, { alias: p.alias, accion: 'elige-rol' });
        this.send(p, { v: V, type: 'welcome', playerId: p.id, token: p.token, role: p.role });
        this.pushLobby();
        this.emit('players');
        return;
      }
      case 'setParams': {
        if (!p.role) return;
        const applied = this.setParams(p.role, m.changes, 'humano');
        if (applied) this.send(p, { v: V, type: 'paramsAck', changes: applied });
        else this.send(p, { v: V, type: 'paramsReject', reason: 'Parámetros fuera de rango o desconocidos' });
        return;
      }
      case 'proposalDecision': {
        const e = this.proposals.get(m.id);
        if (!e || e.status !== 'enviada' || e.proposal.targetRole !== p.role) return;
        this.decide(m.id, m.accept, 'humano');
        return;
      }
      case 'chat':
        this.addChat(`${p.alias}${p.role ? ' (' + ROLE_LABEL[p.role] + ')' : ''}`, m.text);
        return;
      case 'ping':
        this.send(p, { v: V, type: 'pong', t: m.t });
        return;
    }
  }

  private handleDisconnect(connId: string) {
    const id = this.connToPlayer.get(connId);
    this.connToPlayer.delete(connId);
    const p = id ? this.players.get(id) : undefined;
    if (!p) return;
    p.connId = null;
    p.disconnectedAt = Date.now();
    this.log.event('desconexion', p.role, { alias: p.alias });
    if (p.role) {
      if (this.phase === 'lobby') {
        this.seats[p.role] = { controller: 'bot' };
        p.role = undefined;
        this.syncBots();
      } else this.seats[p.role].connected = false;
    }
    this.pushLobby();
    this.emit('players');
  }

  /** Tras la gracia, un bot toma el puesto (el jugador puede recuperarlo al volver). */
  private checkGrace() {
    const now = Date.now();
    for (const p of this.players.values()) {
      if (!p.role || p.connId || !p.disconnectedAt) continue;
      const seat = this.seats[p.role];
      if (seat.controller === 'humano' && now - p.disconnectedAt > GAME_DEFAULTS.reconnectGraceMs) {
        this.seats[p.role] = { controller: 'bot', playerId: p.id, alias: p.alias, connected: false };
        this.syncBots();
        this.log.event('bot-toma-puesto', p.role, { alias: p.alias });
        this.pushLobby();
        this.emit('players');
      }
    }
  }

  /** El anfitrión libera un puesto: pasa a bot y el jugador vuelve a elegir rol. */
  freeSeat(role: SeatRole) {
    const seat = this.seats[role];
    const p = seat.playerId ? this.players.get(seat.playerId) : undefined;
    this.seats[role] = { controller: 'bot' };
    if (p) {
      p.role = undefined;
      this.send(p, { v: V, type: 'welcome', playerId: p.id, token: p.token });
    }
    this.syncBots();
    this.log.event('bot-toma-puesto', role, { motivo: 'liberado por el anfitrión' });
    this.pushLobby();
    this.emit('players');
  }

  private syncBots() {
    setBots(
      this.state,
      SEAT_ROLES.filter((r) => this.seats[r].controller === 'bot'),
    );
  }

  pushLobby() {
    this.broadcast({ v: V, type: 'lobbyState', seats: this.seats, config: this.config, phase: this.phase, hostAlias: this.hostAlias });
  }

  private tickMsg(): HostMsg {
    return {
      v: V,
      type: 'tick',
      state: this.state,
      kpis: this.kpis,
      events: this.lastEvents,
      running: this.phase === 'running',
      tickMs: this.config.tickMs,
      healthHistory: this.healthHistory,
    };
  }
  private sendTick(p: Player) {
    this.send(p, this.tickMsg());
  }

  // ---------- métricas ----------
  setMetrics(m: MetricsResult) {
    this.metrics = m;
    this.state.external = toExternal(m.values);
    this.log.metrics(m);
    this.emit('metrics');
  }

  // ---------- control del tiempo ----------
  start() {
    if (this.phase !== 'lobby') return;
    this.phase = 'running';
    this.log.meta.seats = SEAT_ROLES.map((r) => ({ role: r, controller: this.seats[r].controller, alias: this.seats[r].alias }));
    this.syncBots();
    this.pushLobby();
    this.schedule();
    this.emit('phase');
  }
  pause() {
    if (this.phase !== 'running') return;
    this.phase = 'paused';
    this.clear();
    this.pushLobby();
    this.broadcast({ v: V, type: 'paused', reason: 'El anfitrión ha pausado la partida' });
    this.emit('phase');
  }
  resume() {
    if (this.phase !== 'paused') return;
    this.phase = 'running';
    this.pushLobby();
    this.schedule();
    this.emit('phase');
  }
  setTickMs(ms: number) {
    this.config.tickMs = Math.min(GAME_DEFAULTS.maxTickMs, Math.max(GAME_DEFAULTS.minTickMs, ms));
    this.log.meta.config.tickMs = this.config.tickMs;
    if (this.phase === 'running') this.schedule();
    this.pushLobby();
    this.emit('config');
  }
  private clear() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
  private schedule() {
    this.clear();
    this.timer = window.setInterval(() => this.tick(), this.config.tickMs);
  }

  tick() {
    if (this.phase !== 'running') return;
    const t0 = performance.now();
    step(this.state);
    this.kpis = allKpis(this.state);
    this.lastEvents = this.state.events;
    this.healthHistory.push(this.kpis.health);
    for (const r of SEAT_ROLES) this.scoreHistory[r].push(roleScore(this.state, r));
    this.log.tickDuration(performance.now() - t0);
    this.log.tick({
      day: this.state.day,
      kpis: {
        health: this.kpis.health,
        ...Object.fromEntries(SEAT_ROLES.map((r) => [`score:${r}`, roleScore(this.state, r)])),
        otif: this.kpis.distributor.otif,
        satisfaction: this.kpis.buyer.satisfaction,
        wasteRatio: this.state.totals.producedGood > 0 ? this.state.totals.wasted / this.state.totals.producedGood : 0,
        ...Object.fromEntries(PRODUCT_IDS.map((p) => [`stockoutDays:${p}`, this.state.stockoutDays[p]])),
      },
      params: Object.fromEntries(SEAT_ROLES.flatMap((r) => Object.entries(getParams(this.state, r)).map(([k, v]) => [`${r}.${k}`, v]))),
      stock: Object.fromEntries(PRODUCT_IDS.map((p) => [p, qtyOf(this.state.distributor.stock[p])])),
      chainHealth: this.kpis.health,
    });
    this.log.simEvents(this.state.events);
    this.broadcast(this.tickMsg());
    for (const f of this.tickListeners) f();
    if (this.state.day >= this.state.days) this.end('completada');
  }

  end(reason: 'completada' | 'abandonada' = 'completada') {
    if (this.phase === 'ended') return;
    this.clear();
    this.phase = 'ended';
    this.log.meta.endedReason = reason;
    for (const e of this.proposals.values()) {
      if (e.status === 'enviada') {
        e.status = 'sin-respuesta';
        this.log.proposal(e.proposal, 'sin-respuesta');
      }
      if (e.status !== 'candidata') this.log.setActual(e.proposal.id, roleScore(this.state, e.proposal.targetRole));
    }
    this.ranking = SEAT_ROLES.map((r) => ({
      role: r,
      alias: this.seats[r].alias ?? 'Bot',
      bot: this.seats[r].controller === 'bot',
      score: roleScore(this.state, r),
    })).sort((a, b) => b.score - a.score);
    this.broadcast({ v: V, type: 'gameOver', ranking: this.ranking, health: this.kpis.health });
    this.pushLobby();
    this.emit('phase');
  }

  // ---------- parámetros y propuestas ----------
  setParams(role: SeatRole, changes: Params, by: 'humano' | 'bot' | 'propuesta'): Params | null {
    const applied = applyParams(this.state, role, changes);
    if (applied) {
      this.log.event('cambio-parametros', role, { por: by, ...applied });
      this.kpis = allKpis(this.state);
      this.broadcast(this.tickMsg());
      this.emit('params');
    }
    return applied;
  }

  async runMonteCarlo(): Promise<Proposal[]> {
    if (this.mcProgress) return [];
    this.mcProgress = { done: 0, total: 1 };
    this.emit('mc');
    try {
      const res = await runMonteCarlo(this.state, this.config.monteCarloN, (done, total) => {
        this.mcProgress = { done, total };
        this.emit('mc');
      });
      this.mcLastMs = res.ms;
      this.log.monteCarlo(res.ms);
      // descartar candidatas antiguas no enviadas
      for (const [id, e] of this.proposals) if (e.status === 'candidata') this.proposals.delete(id);
      for (const p of res.proposals) {
        const id = `${p.id}-${rid().slice(0, 4)}`;
        this.proposals.set(id, { proposal: { ...p, id }, status: 'candidata' });
      }
      return res.proposals;
    } catch (e) {
      const err = e as Error;
      this.log.error(err.message, err.stack, 'worker');
      throw e;
    } finally {
      this.mcProgress = null;
      this.emit('mc');
    }
  }

  /** El anfitrión envía una propuesta (puede editar los valores destino). */
  sendProposal(id: string, edited?: Record<string, number>) {
    const e = this.proposals.get(id);
    if (!e || e.status !== 'candidata') return;
    if (edited) e.proposal.changes = e.proposal.changes.map((c) => ({ ...c, to: edited[c.param] ?? c.to }));
    e.status = 'enviada';
    this.log.event('otro', e.proposal.targetRole, { propuesta: id, accion: 'enviada' });
    const role = e.proposal.targetRole;
    if (this.seats[role].controller === 'bot') {
      this.decide(id, e.proposal.predicted.probImprove >= PROPOSAL_RULE.botAcceptProb, 'bot');
    } else {
      const p = this.players.get(this.seats[role].playerId ?? '');
      this.send(p, { v: V, type: 'proposal', proposal: e.proposal });
    }
    this.emit('proposals');
  }

  discardProposal(id: string) {
    const e = this.proposals.get(id);
    if (!e || e.status !== 'candidata') return;
    this.log.proposal(e.proposal, 'no-enviada');
    this.proposals.delete(id);
    this.emit('proposals');
  }

  decide(id: string, accept: boolean, by: 'humano' | 'bot') {
    const e = this.proposals.get(id);
    if (!e || e.status !== 'enviada') return;
    e.status = accept ? 'aceptada' : 'rechazada';
    e.decidedBy = by;
    this.log.proposal(e.proposal, accept ? 'aceptada' : 'rechazada', by);
    if (accept) {
      this.setParams(
        e.proposal.targetRole,
        Object.fromEntries(e.proposal.changes.map((c) => [c.param, c.to])),
        'propuesta',
      );
    }
    const p = this.players.get(this.seats[e.proposal.targetRole].playerId ?? '');
    this.send(p, { v: V, type: 'proposalClosed', id, decision: e.status });
    this.addChat('Sistema', `${ROLE_LABEL[e.proposal.targetRole]} ${accept ? 'aceptó' : 'rechazó'} la propuesta (${by}).`);
    this.emit('proposals');
  }

  addChat(from: string, text: string) {
    const line = { from, text, t: Date.now() };
    this.chat.push(line);
    if (this.chat.length > 200) this.chat.shift();
    this.log.event('chat', undefined, { from, text });
    this.broadcast({ v: V, type: 'chat', ...line });
    this.emit('chat');
  }

  roleKpis(role: SeatRole) {
    return roleKpisFlat(this.kpis, role);
  }

  destroy() {
    this.clear();
    this.net?.close();
  }
}
