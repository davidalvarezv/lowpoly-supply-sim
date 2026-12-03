// Envoltorio de PeerJS. El anfitrión abre `lpss-<CODIGO>`; los jugadores se conectan a él.
import Peer, { type DataConnection, type PeerOptions } from 'peerjs';
import { PEER_PREFIX, type ClientMsg, type HostMsg } from './protocol';

function peerOptions(): PeerOptions {
  const opts: PeerOptions = {
    debug: 0,
    config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] },
  };
  // ?peer=host:port[/path] para usar otro servidor PeerJS (redes que bloqueen el público)
  const custom = new URLSearchParams(location.search).get('peer');
  if (custom) {
    const m = custom.match(/^([^:/]+)(?::(\d+))?(\/.*)?$/);
    if (m) {
      opts.host = m[1];
      opts.port = m[2] ? Number(m[2]) : 443;
      opts.path = m[3] ?? '/';
      opts.secure = opts.port === 443;
    }
  }
  return opts;
}

export interface HostNet {
  broadcast(msg: HostMsg): void;
  send(connId: string, msg: HostMsg): void;
  close(): void;
}

export function openHost(
  code: string,
  handlers: {
    onOpen: () => void;
    onError: (e: Error) => void;
    onConnect: (connId: string) => void;
    onMessage: (connId: string, data: unknown) => void;
    onDisconnect: (connId: string) => void;
  },
): HostNet {
  const peer = new Peer(PEER_PREFIX + code, peerOptions());
  const conns = new Map<string, DataConnection>();
  peer.on('open', handlers.onOpen);
  peer.on('error', (e) => handlers.onError(e as Error));
  peer.on('disconnected', () => {
    // pierde el broker pero mantiene conexiones WebRTC; intentar reconectar al broker
    if (!peer.destroyed) peer.reconnect();
  });
  peer.on('connection', (c) => {
    c.on('open', () => {
      conns.set(c.connectionId, c);
      handlers.onConnect(c.connectionId);
    });
    c.on('data', (d) => handlers.onMessage(c.connectionId, d));
    const gone = () => {
      if (conns.delete(c.connectionId)) handlers.onDisconnect(c.connectionId);
    };
    c.on('close', gone);
    c.on('error', gone);
  });
  return {
    broadcast(msg) {
      for (const c of conns.values()) if (c.open) c.send(msg);
    },
    send(id, msg) {
      const c = conns.get(id);
      if (c?.open) c.send(msg);
    },
    close() {
      peer.destroy();
    },
  };
}

export interface ClientNet {
  send(msg: ClientMsg): void;
  close(): void;
}

export function joinHost(
  code: string,
  handlers: {
    onOpen: () => void;
    onMessage: (msg: HostMsg) => void;
    onClose: () => void;
    onError: (e: Error) => void;
  },
): ClientNet {
  const peer = new Peer(peerOptions());
  let conn: DataConnection | null = null;
  let closed = false;
  peer.on('open', () => {
    conn = peer.connect(PEER_PREFIX + code, { reliable: true, serialization: 'json' });
    conn.on('open', handlers.onOpen);
    conn.on('data', (d) => handlers.onMessage(d as HostMsg));
    conn.on('close', () => !closed && handlers.onClose());
    conn.on('error', (e) => handlers.onError(e as Error));
  });
  peer.on('error', (e) => handlers.onError(e as Error));
  return {
    send(msg) {
      if (conn?.open) conn.send(msg);
    },
    close() {
      closed = true;
      peer.destroy();
    },
  };
}
