import type { SimState, SeatRole } from '../sim/types';
import type { Proposal } from './runner';

export interface McResult {
  proposals: Proposal[];
  ms: number;
}

let worker: Worker | null = null;
let seq = 0;

export function runMonteCarlo(
  state: SimState,
  n: number,
  onProgress?: (done: number, total: number) => void,
  roles?: SeatRole[],
): Promise<McResult> {
  worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const id = ++seq;
  const w = worker;
  return new Promise((resolve, reject) => {
    const onMsg = (e: MessageEvent) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'progress') onProgress?.(m.done, m.total);
      else {
        w.removeEventListener('message', onMsg);
        if (m.type === 'done') resolve({ proposals: m.proposals, ms: m.ms });
        else reject(Object.assign(new Error(m.message), { stack: m.stack, source: 'worker' }));
      }
    };
    w.addEventListener('message', onMsg);
    w.postMessage({ id, state: structuredClone(state), n, roles });
  });
}
