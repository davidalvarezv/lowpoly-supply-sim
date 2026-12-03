import { GAME_DEFAULTS } from '../config/game';
import { isValidCode } from '../net/protocol';
import { h, versionText } from './common';

export interface HostChoice {
  alias: string;
  days: number;
  tickMs: number;
  seed: number;
  monteCarloN: number;
  online: boolean;
}

export function renderLobby(root: HTMLElement, onHost: (c: HostChoice) => void, onJoin: (code: string, alias: string) => void) {
  const params = new URLSearchParams(location.search);
  const presetCode = (params.get('sala') ?? '').toUpperCase();
  const savedAlias = localStorage.getItem('lpss-alias') ?? '';

  const hAlias = h('input', { id: 'h-alias', maxlength: 24, value: savedAlias || 'Anfitrión', required: true });
  const hDays = h('input', { id: 'h-days', type: 'number', min: GAME_DEFAULTS.minDays, max: GAME_DEFAULTS.maxDays, value: GAME_DEFAULTS.days });
  const hTick = h('input', { id: 'h-tick', type: 'number', min: 0.2, max: 10, step: 0.1, value: GAME_DEFAULTS.tickMs / 1000 });
  const hSeed = h('input', { id: 'h-seed', type: 'number', placeholder: 'aleatoria' });
  const hN = h('input', { id: 'h-n', type: 'number', min: GAME_DEFAULTS.minMonteCarloN, max: GAME_DEFAULTS.maxMonteCarloN, step: 100, value: GAME_DEFAULTS.monteCarloN });
  const hOffline = h('input', { id: 'h-offline', type: 'checkbox', checked: params.has('offline') });

  const jCode = h('input', { id: 'j-code', maxlength: 6, value: presetCode, placeholder: 'ABC234', autocapitalize: 'characters', style: 'text-transform:uppercase' });
  const jAlias = h('input', { id: 'j-alias', maxlength: 24, value: savedAlias, placeholder: 'Tu alias (sin datos personales)' });

  const field = (label: string, input: HTMLElement, hint?: string) =>
    h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', {}, hint) : null);

  root.replaceChildren(
    h(
      'main',
      { class: 'lobby' },
      h(
        'header',
        {},
        h('h1', {}, 'Simulación Low-Poly · Líneas de Producción'),
        h('p', {}, 'Panadería · Textil · Ensamble electrónico — multijugador en tiempo real con Monte Carlo sobre datos de España'),
      ),
      h(
        'div',
        { class: 'cards' },
        h(
          'form',
          {
            class: 'card',
            id: 'form-host',
            onsubmit: (e: Event) => {
              e.preventDefault();
              const alias = hAlias.value.trim() || 'Anfitrión';
              localStorage.setItem('lpss-alias', alias);
              onHost({
                alias,
                days: clampNum(Number(hDays.value), GAME_DEFAULTS.minDays, GAME_DEFAULTS.maxDays, GAME_DEFAULTS.days),
                tickMs: Math.round(clampNum(Number(hTick.value) * 1000, GAME_DEFAULTS.minTickMs, GAME_DEFAULTS.maxTickMs, GAME_DEFAULTS.tickMs)),
                seed: hSeed.value ? Math.abs(Math.floor(Number(hSeed.value))) : Math.floor(Math.random() * 2 ** 31),
                monteCarloN: clampNum(Number(hN.value), GAME_DEFAULTS.minMonteCarloN, GAME_DEFAULTS.maxMonteCarloN, GAME_DEFAULTS.monteCarloN),
                online: !hOffline.checked,
              });
            },
          },
          h('h2', {}, '🗼 Crear sala (Anfitrión)'),
          h('p', { class: 'muted' }, 'Tu navegador será el servidor. Los puestos libres los ocupan bots.'),
          field('Alias', hAlias),
          h('div', { class: 'grid2' }, field('Días', hDays), field('Segundos por día', hTick)),
          h('div', { class: 'grid2' }, field('Semilla', hSeed, 'para reproducir partidas'), field('Simulaciones Monte Carlo (N)', hN)),
          h('label', { class: 'check' }, hOffline, ' Modo sin conexión (solo bots, sin sala en red)'),
          h('button', { class: 'primary', type: 'submit', id: 'btn-host' }, 'Crear sala'),
        ),
        h(
          'form',
          {
            class: 'card',
            id: 'form-join',
            onsubmit: (e: Event) => {
              e.preventDefault();
              const code = jCode.value.trim().toUpperCase();
              const alias = jAlias.value.trim();
              if (!isValidCode(code)) return alert('El código debe tener 6 caracteres (letras y números, sin 0/O/1/I).');
              if (!alias) return alert('Escribe un alias.');
              localStorage.setItem('lpss-alias', alias);
              onJoin(code, alias);
            },
          },
          h('h2', {}, '🎮 Unirse a una sala'),
          h('p', { class: 'muted' }, 'Pide el código al anfitrión y elige un rol libre: productor, distribuidor o comprador.'),
          field('Código de sala', jCode),
          field('Alias', jAlias),
          h('button', { class: 'primary', type: 'submit' }, 'Unirse'),
        ),
      ),
      h(
        'section',
        { class: 'howto' },
        h('h2', {}, 'Cómo se juega'),
        h(
          'ol',
          {},
          h('li', {}, 'El anfitrión crea la sala y comparte el código o el enlace.'),
          h('li', {}, 'Cada jugador elige un rol; los puestos vacíos los juegan bots 🤖.'),
          h('li', {}, 'Cada día simulado los proveedores entregan, los productores fabrican, el distribuidor entrega y el comprador compra.'),
          h('li', {}, 'El anfitrión ejecuta Monte Carlo con datos de España y propone mejoras; tú decides si las aceptas.'),
          h('li', {}, 'Al final, descarga la bitácora y súbela a la carpeta /logs del repositorio.'),
        ),
      ),
      h('footer', {}, versionText(), ' · ', h('a', { href: 'https://github.com/davidalvarezv/lowpoly-supply-sim', target: '_blank', rel: 'noopener' }, 'Repositorio')),
    ),
  );
}

function clampNum(v: number, lo: number, hi: number, def: number) {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;
}
