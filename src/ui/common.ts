// Componentes de interfaz compartidos (DOM plano).
import { PARAM_SPECS, ROLE_LABEL, formatParam } from '../config/roles';
import { KPI_LABELS, fmtKpi } from '../sim/kpi';
import type { Proposal } from '../montecarlo/runner';
import type { Params, SeatRole } from '../sim/types';
import type { RankingRow } from '../net/protocol';
import { UPLOAD_URL, type GameLog } from '../log/logger';

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, unknown> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'html') el.innerHTML = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c as Node | string);
  return el;
}

export function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function toast(msg: string, kind: 'info' | 'error' = 'info') {
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, msg);
  document.body.append(el);
  setTimeout(() => el.remove(), 4000);
}

/** Formulario de parámetros con sliders. Envía solo lo que cambia. */
export function paramsForm(role: SeatRole, current: Params, onApply: (changes: Params) => void, disabled = false) {
  const draft: Params = { ...current };
  const wrap = h('form', { class: 'params', onsubmit: (e: Event) => e.preventDefault() });
  for (const spec of PARAM_SPECS[role]) {
    const id = `p-${role}-${spec.key}`;
    const val = h('output', { for: id }, formatParam(spec, current[spec.key]));
    let input: HTMLInputElement | HTMLSelectElement;
    if (spec.options) {
      input = h('select', { id, disabled }, ...spec.options.map((o, i) => h('option', { value: i, selected: i === Math.round(current[spec.key]) }, o)));
    } else {
      input = h('input', { id, type: 'range', min: spec.min, max: spec.max, step: spec.step, value: current[spec.key], disabled });
    }
    input.addEventListener('input', () => {
      draft[spec.key] = Number(input.value);
      val.textContent = formatParam(spec, draft[spec.key]);
      row.classList.toggle('changed', draft[spec.key] !== current[spec.key]);
    });
    const row = h(
      'div',
      { class: 'param' },
      h('label', { for: id, title: spec.help ?? '' }, spec.label),
      input,
      val,
    );
    wrap.append(row);
  }
  wrap.append(
    h(
      'button',
      {
        class: 'primary',
        type: 'submit',
        disabled,
        onclick: () => {
          const changes = Object.fromEntries(Object.entries(draft).filter(([k, v]) => v !== current[k]));
          if (Object.keys(changes).length) onApply(changes);
          else toast('No hay cambios');
        },
      },
      'Aplicar cambios (desde el próximo día)',
    ),
  );
  return wrap;
}

export function kpiTable(kpis: Record<string, number>, history?: number[]) {
  const t = h('table', { class: 'kpis' });
  for (const [k, v] of Object.entries(kpis)) {
    if (!KPI_LABELS[k]) continue;
    t.append(h('tr', {}, h('th', {}, KPI_LABELS[k].label), h('td', {}, fmtKpi(k, v))));
  }
  const box = h('div', {});
  if (history?.length) box.append(sparkline(history, 'Evolución de la puntuación'));
  box.append(t);
  return box;
}

export function sparkline(values: number[], label: string, w = 280, hgt = 56) {
  const c = h('canvas', { width: w * 2, height: hgt * 2, class: 'spark', role: 'img', 'aria-label': label });
  c.style.width = `${w}px`;
  c.style.height = `${hgt}px`;
  const g = c.getContext('2d');
  if (g && values.length) {
    g.scale(2, 2);
    const min = Math.min(...values, 0);
    const max = Math.max(...values, 100);
    g.strokeStyle = '#2f7fd8';
    g.lineWidth = 2;
    g.beginPath();
    values.forEach((v, i) => {
      const x = (i / Math.max(1, values.length - 1)) * (w - 4) + 2;
      const y = hgt - 4 - ((v - min) / (max - min || 1)) * (hgt - 8);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.stroke();
    g.fillStyle = '#3b2a1a';
    g.font = '10px sans-serif';
    g.fillText(`${values[values.length - 1].toFixed(1)}`, w - 34, 12);
  }
  return h('figure', { class: 'sparkfig' }, c, h('figcaption', {}, label));
}

export function histogramCanvas(p: Proposal, w = 260, hgt = 70) {
  const c = h('canvas', { width: w * 2, height: hgt * 2, class: 'hist', role: 'img', 'aria-label': 'Histograma Monte Carlo: actual (gris) frente a propuesta (azul)' });
  c.style.width = `${w}px`;
  c.style.height = `${hgt}px`;
  const g = c.getContext('2d');
  const { hist, baseHist } = p.predicted;
  if (g) {
    g.scale(2, 2);
    const max = Math.max(1, ...hist, ...baseHist);
    const bw = (w - 4) / hist.length;
    baseHist.forEach((v, i) => {
      g.fillStyle = 'rgba(120,130,145,.55)';
      const hh = (v / max) * (hgt - 14);
      g.fillRect(2 + i * bw, hgt - 12 - hh, bw * 0.5, hh);
    });
    hist.forEach((v, i) => {
      g.fillStyle = '#2f7fd8';
      const hh = (v / max) * (hgt - 14);
      g.fillRect(2 + i * bw + bw * 0.5, hgt - 12 - hh, bw * 0.45, hh);
    });
    g.fillStyle = '#3b2a1a';
    g.font = '9px sans-serif';
    g.fillText(p.predicted.histMin.toFixed(0), 2, hgt - 2);
    g.fillText(p.predicted.histMax.toFixed(0), w - 20, hgt - 2);
  }
  return c;
}

export function proposalCard(
  p: Proposal,
  actions: HTMLElement | null,
  editable?: Record<string, HTMLInputElement>,
) {
  const specs = PARAM_SPECS[p.targetRole];
  const pr = p.predicted;
  const changes = h('ul', { class: 'changes' });
  for (const c of p.changes) {
    const spec = specs.find((s) => s.key === c.param)!;
    const li = h('li', {}, h('b', {}, spec.label), `: ${formatParam(spec, c.from)} → `);
    if (editable && !spec.options) {
      const inp = h('input', { type: 'number', min: spec.min, max: spec.max, step: spec.step, value: c.to, 'aria-label': `Nuevo valor de ${spec.label}` });
      editable[c.param] = inp;
      li.append(inp);
    } else li.append(h('b', {}, formatParam(spec, c.to)));
    changes.append(li);
  }
  const gain = pr.baseP50 > 0 ? ((pr.p50 - pr.baseP50) / pr.baseP50) * 100 : 0;
  return h(
    'div',
    { class: 'proposal' },
    h('div', { class: 'ptitle' }, `💡 ${ROLE_LABEL[p.targetRole]} · día ${p.day}`),
    changes,
    h(
      'p',
      { class: 'pred' },
      `Puntuación esperada P50 ${pr.p50.toFixed(1)} (actual ${pr.baseP50.toFixed(1)}, ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} %). ` +
        `Rango P5–P95: ${pr.p5.toFixed(1)}–${pr.p95.toFixed(1)}. Probabilidad de mejorar: ${(pr.probImprove * 100).toFixed(0)} % (N=${pr.n}). ` +
        `Salud de la cadena P50: ${pr.healthP50.toFixed(1)} (actual ${pr.baseHealthP50.toFixed(1)}).`,
    ),
    histogramCanvas(p),
    actions,
  );
}

export function chatBox(lines: { from: string; text: string; t: number }[], onSend: (t: string) => void) {
  const list = h('div', { class: 'chatlist', 'aria-live': 'polite' });
  for (const l of lines.slice(-60))
    list.append(h('div', { class: 'chatline' }, h('b', {}, `${l.from}: `), l.text));
  const input = h('input', { type: 'text', maxlength: 300, placeholder: 'Escribe un mensaje…', 'aria-label': 'Mensaje de chat' });
  const form = h(
    'form',
    {
      class: 'chatform',
      onsubmit: (e: Event) => {
        e.preventDefault();
        if (input.value.trim()) onSend(input.value.trim());
        input.value = '';
      },
    },
    input,
    h('button', { type: 'submit' }, 'Enviar'),
  );
  setTimeout(() => (list.scrollTop = list.scrollHeight));
  return h('div', { class: 'chat' }, list, form);
}

export function endScreen(ranking: RankingRow[], health: number, log: GameLog | null, onNew: () => void) {
  const fb = h('textarea', { maxlength: 1000, rows: 3, placeholder: 'Comentarios opcionales para mejorar la simulación (sin datos personales)', 'aria-label': 'Comentarios' });
  const save = () => {
    if (log) log.feedback = fb.value;
  };
  return h(
    'div',
    { class: 'overlay', role: 'dialog', 'aria-label': 'Fin de la partida' },
    h(
      'div',
      { class: 'card end' },
      h('h2', {}, 'Fin de la partida'),
      h('p', {}, `Índice de salud de la cadena: `, h('b', {}, health.toFixed(1)), ' / 100'),
      h(
        'ol',
        { class: 'ranking' },
        ...ranking.map((r) => h('li', {}, h('b', {}, ROLE_LABEL[r.role]), ` — ${r.bot ? '🤖 bot' : '👤 ' + r.alias}: `, h('b', {}, r.score.toFixed(1)), ' pts')),
      ),
      fb,
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'primary', onclick: () => (save(), log?.download()) }, '⬇ Descargar bitácora'),
        h(
          'button',
          {
            onclick: () => {
              save();
              log?.download();
              window.open(UPLOAD_URL, '_blank', 'noopener');
              toast('Arrastra el archivo descargado a la página de GitHub y pulsa «Commit changes».');
            },
          },
          '⬆ Subir a GitHub (/logs)',
        ),
        h('button', { onclick: onNew }, 'Nueva partida'),
      ),
      h('p', { class: 'muted' }, 'Subir requiere cuenta de GitHub con permiso en el repositorio; si no lo tienes, envía el archivo al anfitrión.'),
    ),
  );
}

export function tabs(names: { id: string; label: string; badge?: number }[], active: string, onPick: (id: string) => void) {
  return h(
    'div',
    { class: 'tabs', role: 'tablist' },
    ...names.map((n) =>
      h(
        'button',
        { role: 'tab', 'aria-selected': n.id === active, class: n.id === active ? 'active' : '', onclick: () => onPick(n.id) },
        n.label,
        n.badge ? h('span', { class: 'badge' }, String(n.badge)) : null,
      ),
    ),
  );
}

export const versionText = () => `v${__APP_VERSION__} · ${__APP_COMMIT__}`;
