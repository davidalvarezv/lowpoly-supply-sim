// Vista de jugador: productor, distribuidor o comprador (CLAUDE.md §9.2).
import { SEAT_ROLES, ROLE_LABEL } from '../config/roles';
import { ClientSession } from '../game/clientSession';
import { getParams } from '../sim/engine';
import { roleKpisFlat } from '../sim/kpi';
import { chatBox, endScreen, esc, h, kpiTable, paramsForm, proposalCard, tabs, toast, versionText } from './common';
import { makeLayout, viewControls } from './layout';

export function startClient(root: HTMLElement, code: string, alias: string, onExit: () => void) {
  const L = makeLayout(root);
  const c = new ClientSession(code, alias, L.world.quality);
  (window as unknown as { __client: ClientSession }).__client = c;
  let tab = 'params';
  const scoreHistory: number[] = [];
  let lastDay = -1;

  function renderTop() {
    L.topbar.replaceChildren(
      ...([
      h('span', { class: 'brand' }, c.role ? ROLE_LABEL[c.role] : 'Jugador'),
      h('span', { class: 'code' }, code),
      h('span', { class: `net ${c.status}` }, c.status),
      c.state ? h('span', {}, `Día ${c.state.day}/${c.state.days}`) : null,
      c.kpis ? h('span', {}, 'Salud ', h('b', {}, c.kpis.health.toFixed(1))) : null,
      h('span', { title: 'Latencia con el anfitrión' }, `${c.latency.toFixed(0)} ms`),
      c.phase === 'lobby' ? h('span', { class: 'muted' }, 'Esperando a que el anfitrión inicie…') : null,
      c.pausedReason && c.phase === 'paused' ? h('span', { class: 'warn' }, '⏸ Pausada') : null,
      c.role && c.phase !== 'ended' ? h('button', { onclick: () => roleOverlay(true) }, 'Cambiar rol') : null,
      c.log ? h('button', { onclick: () => c.log?.download() }, '⬇ Bitácora') : null,
      viewControls(L.world),
      ].filter(Boolean) as Node[]),
    );
  }

  function roleOverlay(force = false) {
    if ((c.role && !force) || !c.seats || c.phase === 'ended') {
      L.overlay.replaceChildren();
      return;
    }
    const seats = c.seats;
    L.overlay.replaceChildren(
      h(
        'div',
        { class: 'overlay', role: 'dialog', 'aria-label': 'Elegir rol' },
        h(
          'div',
          { class: 'card' },
          h('h2', {}, 'Elige tu rol'),
          h('p', { class: 'muted' }, `Sala ${code} · anfitrión ${c.hostAlias}. Los puestos con 🤖 están libres (los juega un bot).`),
          h(
            'div',
            { class: 'rolegrid' },
            ...SEAT_ROLES.map((r) => {
              const seat = seats[r];
              const taken = seat.controller === 'humano' && seat.playerId !== c.playerId;
              return h(
                'button',
                {
                  class: `rolebtn ${taken ? 'taken' : ''}`,
                  disabled: taken,
                  'data-role': r,
                  onclick: () => {
                    c.pickRole(r);
                    L.overlay.replaceChildren();
                  },
                },
                h('b', {}, ROLE_LABEL[r]),
                h('small', { html: taken ? `👤 ${esc(seat.alias ?? '')}` : '🤖 libre' }),
              );
            }),
          ),
          force ? h('button', { onclick: () => L.overlay.replaceChildren() }, 'Cancelar') : null,
        ),
      ),
    );
  }

  function renderPanel() {
    if (c.status === 'desconectado') {
      L.panelBody.replaceChildren(
        h('section', {}, h('h3', {}, 'Desconectado'), h('p', { class: 'warn' }, `No se pudo contactar con el anfitrión: ${c.error}. Si el anfitrión cerró la sala, la partida está detenida.`), h('button', { onclick: exit }, 'Volver al inicio'), c.log ? h('button', { onclick: () => c.log?.download() }, '⬇ Descargar bitácora') : null),
      );
      return;
    }
    if (!c.role || !c.state || !c.kpis) {
      L.panelBody.replaceChildren(h('p', {}, c.status === 'conectando' ? 'Conectando con el anfitrión…' : 'Elige un rol para empezar.'));
      return;
    }
    const role = c.role;
    const pendingN = c.proposals.filter((p) => p.status === 'pendiente').length;
    let body: HTMLElement;
    if (tab === 'params')
      body = h(
        'section',
        {},
        h('h3', {}, 'Mis parámetros'),
        c.error ? h('p', { class: 'warn' }, c.error) : null,
        paramsForm(role, getParams(c.state, role), (ch) => c.setParams(ch), c.phase === 'ended'),
      );
    else if (tab === 'kpis') body = h('section', {}, h('h3', {}, 'Mis KPIs'), kpiTable(roleKpisFlat(c.kpis, role), scoreHistory));
    else if (tab === 'props')
      body = h(
        'section',
        {},
        h('h3', {}, 'Propuestas del anfitrión'),
        c.proposals.length ? null : h('p', { class: 'muted' }, 'Aún no hay propuestas. El anfitrión las envía tras ejecutar Monte Carlo.'),
        ...[...c.proposals].reverse().map((p) =>
          proposalCard(
            p,
            p.status === 'pendiente'
              ? h(
                  'div',
                  { class: 'row' },
                  h('button', { class: 'primary', onclick: () => c.decide(p.id, true) }, '✔ Aceptar'),
                  h('button', { onclick: () => c.decide(p.id, false) }, '✖ Rechazar'),
                )
              : h('p', { class: 'muted' }, `Estado: ${p.status}`),
          ),
        ),
      );
    else body = chatBox(c.chat, (t) => c.sendChat(t));
    L.panelBody.replaceChildren(
      tabs(
        [
          { id: 'params', label: 'Parámetros' },
          { id: 'kpis', label: 'KPIs' },
          { id: 'props', label: 'Propuestas', badge: pendingN },
          { id: 'chat', label: 'Chat' },
        ],
        tab,
        (t) => {
          tab = t;
          renderPanel();
        },
      ),
      body,
      h('p', { class: 'muted ver' }, versionText()),
    );
  }

  function exit() {
    c.destroy();
    L.world.destroy();
    onExit();
  }

  let endShown = false;
  c.on((why) => {
    renderTop();
    if (c.seats) L.world.setSeats(c.seats, c.role);
    if (why === 'role' || why === 'lobby') roleOverlay();
    if (why === 'proposals') {
      const n = c.proposals.filter((p) => p.status === 'pendiente').length;
      if (n) toast(`💡 Tienes ${n} propuesta(s) de mejora`);
    }
    if (why === 'status' && c.error) toast(c.error, 'error');
    if (why === 'paramsAck') toast('Cambios aplicados: se usarán desde el próximo día');
    // no repintar el formulario en cada tick (el jugador podría estar moviendo un slider)
    if (why !== 'tick' && why !== 'latency') renderPanel();
    else if (why === 'tick' && tab === 'kpis') renderPanel();
    if (c.phase === 'ended' && !endShown) {
      endShown = true;
      L.overlay.replaceChildren(endScreen(c.ranking, c.finalHealth, c.log, exit));
    }
  });
  c.onTick(() => {
    if (!c.state || !c.kpis) return;
    if (c.role && c.state.day !== lastDay) {
      lastDay = c.state.day;
      scoreHistory.push(roleKpisFlat(c.kpis, c.role).score);
    }
    L.world.update(c.state, c.kpis, c.events, c.tickMs);
    L.world.setPendingProposals(c.role && c.proposals.some((p) => p.status === 'pendiente') ? [c.role] : []);
  });
  renderTop();
  renderPanel();
  return c;
}
