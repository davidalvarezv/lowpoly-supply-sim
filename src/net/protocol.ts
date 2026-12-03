// Protocolo de mensajes anfitrión ↔ jugadores (CLAUDE.md §4). Subir PROTOCOL_VERSION ante cambios incompatibles.
import type { SeatRole, SimState, SimEvent, Params } from '../sim/types';
import type { AllKpis } from '../sim/kpi';
import type { Proposal } from '../montecarlo/runner';

export const PROTOCOL_VERSION = 1;
export const PEER_PREFIX = 'lpss-';
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface Seat {
  controller: 'humano' | 'bot';
  playerId?: string;
  alias?: string;
  connected?: boolean;
}
export type Seats = Record<SeatRole, Seat>;

export interface RoomConfig {
  days: number;
  tickMs: number;
  monteCarloN: number;
  seed: number;
}

export interface RankingRow {
  role: SeatRole;
  alias: string;
  bot: boolean;
  score: number;
}

export type ClientMsg =
  | { v: number; type: 'hello'; alias: string; token?: string }
  | { v: number; type: 'pickRole'; role: SeatRole }
  | { v: number; type: 'setParams'; changes: Params }
  | { v: number; type: 'proposalDecision'; id: string; accept: boolean }
  | { v: number; type: 'chat'; text: string }
  | { v: number; type: 'ping'; t: number };

export type HostMsg =
  | { v: number; type: 'welcome'; playerId: string; token: string; role?: SeatRole }
  | { v: number; type: 'lobbyState'; seats: Seats; config: RoomConfig; phase: Phase; hostAlias: string }
  | { v: number; type: 'tick'; state: SimState; kpis: AllKpis; events: SimEvent[]; running: boolean; tickMs: number; healthHistory: number[] }
  | { v: number; type: 'proposal'; proposal: Proposal }
  | { v: number; type: 'proposalClosed'; id: string; decision: string }
  | { v: number; type: 'paramsAck'; changes: Params }
  | { v: number; type: 'paramsReject'; reason: string }
  | { v: number; type: 'chat'; from: string; text: string; t: number }
  | { v: number; type: 'pong'; t: number }
  | { v: number; type: 'gameOver'; ranking: RankingRow[]; health: number }
  | { v: number; type: 'paused'; reason: string }
  | { v: number; type: 'error'; message: string };

export type Phase = 'lobby' | 'running' | 'paused' | 'ended';

export function makeCode(rand: () => number = Math.random): string {
  let c = '';
  for (let i = 0; i < 6; i++) c += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)];
  return c;
}

export const isValidCode = (c: string) => /^[A-HJ-NP-Z2-9]{6}$/.test(c);

const SEAT_SET = new Set(['productor-panaderia', 'productor-textil', 'productor-electronica', 'distribuidor', 'comprador']);

/** Validación estructural de mensajes de cliente (el anfitrión nunca confía en el cliente). */
export function parseClientMsg(raw: unknown): ClientMsg | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.v !== PROTOCOL_VERSION || typeof m.type !== 'string') return null;
  switch (m.type) {
    case 'hello':
      return typeof m.alias === 'string' && m.alias.trim().length > 0 && m.alias.length <= 24
        ? { v: 1, type: 'hello', alias: m.alias.trim(), token: typeof m.token === 'string' ? m.token : undefined }
        : null;
    case 'pickRole':
      return typeof m.role === 'string' && SEAT_SET.has(m.role) ? { v: 1, type: 'pickRole', role: m.role as SeatRole } : null;
    case 'setParams': {
      const ch = m.changes;
      if (!ch || typeof ch !== 'object' || Array.isArray(ch)) return null;
      if (!Object.values(ch).every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
      return { v: 1, type: 'setParams', changes: ch as Params };
    }
    case 'proposalDecision':
      return typeof m.id === 'string' && typeof m.accept === 'boolean' ? { v: 1, type: 'proposalDecision', id: m.id, accept: m.accept } : null;
    case 'chat':
      return typeof m.text === 'string' && m.text.trim() ? { v: 1, type: 'chat', text: m.text.trim().slice(0, 300) } : null;
    case 'ping':
      return typeof m.t === 'number' ? { v: 1, type: 'ping', t: m.t } : null;
    default:
      return null;
  }
}
