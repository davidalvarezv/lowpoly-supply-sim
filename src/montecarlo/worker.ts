/// <reference lib="webworker" />
import { evaluate } from './runner';
import type { SimState, SeatRole } from '../sim/types';

interface Req {
  id: number;
  state: SimState;
  n: number;
  roles?: SeatRole[];
}

self.onmessage = (e: MessageEvent<Req>) => {
  const { id, state, n, roles } = e.data;
  const t0 = performance.now();
  try {
    let last = 0;
    const proposals = evaluate(state, {
      n,
      roles,
      onProgress: (done, total) => {
        const now = performance.now();
        if (now - last > 150) {
          last = now;
          self.postMessage({ id, type: 'progress', done, total });
        }
      },
    });
    self.postMessage({ id, type: 'done', proposals, ms: performance.now() - t0 });
  } catch (err) {
    self.postMessage({ id, type: 'error', message: String((err as Error)?.message ?? err), stack: (err as Error)?.stack });
  }
};
