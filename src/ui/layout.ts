import { World } from '../render/world';
import { currentLog } from '../log/logger';
import { h } from './common';

export interface GameLayout {
  root: HTMLElement;
  stage: HTMLElement;
  topbar: HTMLElement;
  panel: HTMLElement;
  panelBody: HTMLElement;
  world: World;
  overlay: HTMLElement;
}

export function preferredQuality(): 'alta' | 'baja' {
  const saved = localStorage.getItem('lpss-quality');
  if (saved === 'alta' || saved === 'baja') return saved;
  return /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'baja' : 'alta';
}

export function makeLayout(root: HTMLElement): GameLayout {
  const stage = h('div', { class: 'stage' });
  const topbar = h('header', { class: 'topbar' });
  const panelBody = h('div', { class: 'panelbody' });
  const toggle = h(
    'button',
    {
      class: 'paneltoggle',
      'aria-label': 'Mostrar u ocultar panel',
      onclick: () => panel.classList.toggle('collapsed'),
    },
    '☰',
  );
  const panel = h('aside', { class: 'panel', 'aria-label': 'Panel de control' }, panelBody);
  const overlay = h('div', { class: 'overlay-host' });
  const app = h('div', { class: 'game' }, topbar, stage, panel, toggle, overlay);
  root.replaceChildren(app);
  const world = new World(stage, preferredQuality());
  world.onFps = (fps) => currentLog()?.frame(fps);
  return { root: app, stage, topbar, panel, panelBody, world, overlay };
}

export function viewControls(world: World) {
  const q = h('button', {
    title: 'Calidad gráfica',
    onclick: () => {
      const nq = world.quality === 'alta' ? 'baja' : 'alta';
      world.setQuality(nq);
      localStorage.setItem('lpss-quality', nq);
      q.textContent = `Calidad: ${nq}`;
      const l = currentLog();
      if (l) l.meta.client.quality = nq;
    },
  }, `Calidad: ${world.quality}`);
  world.onAutoLowQuality = () => {
    q.textContent = 'Calidad: baja';
    const l = currentLog();
    if (l) l.meta.client.quality = 'baja';
  };
  return h('span', { class: 'viewctl' }, q, h('button', { title: 'Vista inicial', onclick: () => world.resetView() }, '⌖ Vista'));
}
