// Vista del anfitrión (CLAUDE.md §9.3).
import { SEAT_ROLES, ROLE_LABEL, PARAM_SPECS, formatParam } from '../config/roles';
import { fetchMetrics } from '../metrics/fetch';
import { METRIC_INFO, type MetricKey } from '../metrics/mapping';
import { HostSession } from '../game/hostSession';
import { transportDelayProb, getParams } from '../sim/engine';
import { fmtKpi } from '../sim/kpi';
import { chatBox, endScreen, esc, h, kpiTable, proposalCard, sparkline, tabs, toast, versionText } from './common';
import { makeLayout, viewControls } from './layout';
import type { HostChoice } from './lobby';
import { makeCode } from '../net/protocol';
import type { SeatRole } from '../sim/types';

export function startHost(root: HTMLElement, choice: HostChoice, onExit: () => void) {
  const code = makeCode();
  const L = makeLayout(root);
  const s = new HostSession(
    code,
    choice.alias,
    { days: choice.days, tickMs: choice.tickMs, monteCarloN: choice.monteCarloN, seed: choice.seed },
    choice.online,
    L.world.quality,
  );
  (window as unknown as { __host: HostSession }).__host = s; // para pruebas E2E
  let tab = 'sala';
  let selectedRole: SeatRole = 'productor-panaderia';

  fetchMetrics()
    .then((m) => {
      s.setMetrics(m);
      if (m.origin === 'fallback') toast(`Métricas de España: usando datos en caché del ${m.fetchedAt}`, 'error');
    })
    .catch((e) => s.log.error(String(e), (e as Error).stack, 'red'));

  const shareLink = () => `${location.origin}${location.pathname}?sala=${code}`;

  function renderTop() {
    const st = s.state;
    const phaseCtl =
      s.phase === 'lobby'
        ? h('button', { class: 'primary', id: 'btn-start', onclick: () => s.start() }, '▶ Iniciar')
        : s.phase === 'running'
          ? h('button', { id: 'btn-pause', onclick: () => s.pause() }, '⏸ Pausar')
          : s.phase === 'paused'
            ? h('button', { class: 'primary', onclick: () => s.resume() }, '▶ Reanudar')
            : null;
    const speed = h(
      'select',
      { 'aria-label': 'Segundos por día', onchange: (e: Event) => s.setTickMs(Number((e.target as HTMLSelectElement).value)) },
      ...[200, 500, 1000, 2000, 5000, 10000].map((ms) => h('option', { value: ms, selected: ms === s.config.tickMs }, `${ms / 1000} s/día`)),
    );
    if (![200, 500, 1000, 2000, 5000, 10000].includes(s.config.tickMs))
      speed.prepend(h('option', { value: s.config.tickMs, selected: true }, `${s.config.tickMs / 1000} s/día`));
    L.topbar.replaceChildren(
      ...([
      h('span', { class: 'brand' }, '🗼 Anfitrión'),
      h('span', { class: 'code', title: 'Código de sala' }, code),
      h('span', { class: `net ${s.netStatus}` }, s.netStatus === 'offline' ? 'sin conexión' : `red: ${s.netStatus}`),
      h('span', { id: 'day' }, `Día ${st.day}/${st.days}`),
      h('span', {}, 'Salud ', h('b', { id: 'health' }, s.kpis.health.toFixed(1))),
      phaseCtl,
      speed,
      s.phase !== 'ended' && s.phase !== 'lobby' ? h('button', { onclick: () => confirm('¿Terminar la partida ahora?') && s.end('abandonada') }, '⏹ Terminar') : null,
      h('button', { onclick: () => s.log.download(), title: 'Descargar bitácora completa' }, '⬇ Bitácora'),
      viewControls(L.world),
      ].filter(Boolean) as Node[]),
    );
  }

  function renderPanel() {
    const pending = [...s.proposals.values()].filter((e) => e.status === 'candidata').length;
    const body: HTMLElement[] = [];
    if (tab === 'sala') body.push(salaTab());
    else if (tab === 'metricas') body.push(metricsTab());
    else if (tab === 'mc') body.push(mcTab());
    else if (tab === 'kpis') body.push(kpisTab());
    else if (tab === 'params') body.push(paramsTab());
    else body.push(chatBox(s.chat, (t) => s.addChat(`${s.hostAlias} (Anfitrión)`, t)));
    L.panelBody.replaceChildren(
      tabs(
        [
          { id: 'sala', label: 'Sala' },
          { id: 'metricas', label: 'Métricas ES' },
          { id: 'mc', label: 'Monte Carlo', badge: pending },
          { id: 'kpis', label: 'KPIs' },
          { id: 'params', label: 'Parámetros' },
          { id: 'chat', label: 'Chat' },
        ],
        tab,
        (t) => {
          tab = t;
          renderPanel();
        },
      ),
      ...body,
      h('p', { class: 'muted ver' }, versionText()),
    );
  }

  function salaTab() {
    const link = shareLink();
    const rows = SEAT_ROLES.map((r) => {
      const seat = s.seats[r];
      const who = seat.controller === 'humano' ? `👤 ${esc(seat.alias ?? '')}${seat.connected === false ? ' (desconectado)' : ''}` : seat.alias ? `🤖 bot (reservado para ${esc(seat.alias)})` : '🤖 bot';
      return h(
        'tr',
        {},
        h('th', {}, ROLE_LABEL[r]),
        h('td', { html: who }),
        h('td', {}, seat.controller === 'humano' ? h('button', { onclick: () => confirm(`¿Liberar el puesto ${ROLE_LABEL[r]}? Lo ocupará un bot.`) && s.freeSeat(r) }, 'Pasar a bot') : ''),
      );
    });
    return h(
      'section',
      {},
      h('h3', {}, 'Sala'),
      s.netStatus === 'offline'
        ? h('p', { class: 'warn' }, 'Modo sin conexión: solo juegan bots.')
        : h(
            'div',
            {},
            h('p', {}, 'Código: ', h('b', { class: 'bigcode' }, code)),
            h('p', {}, h('input', { readonly: true, value: link, 'aria-label': 'Enlace de invitación', onclick: (e: Event) => (e.target as HTMLInputElement).select() })),
            h('button', { onclick: () => navigator.clipboard?.writeText(link).then(() => toast('Enlace copiado')) }, '📋 Copiar enlace'),
            s.netStatus === 'error' ? h('p', { class: 'warn' }, `Error de red: ${s.netError}. Prueba a recargar o usa ?peer=host:puerto.`) : null,
          ),
      h('table', { class: 'seats' }, ...rows),
      h('p', { class: 'muted' }, `Jugadores conectados: ${[...s.players.values()].filter((p) => p.connId).length}. Duración ${s.config.days} días · semilla ${s.config.seed}.`),
    );
  }

  function metricsTab() {
    const m = s.metrics;
    const ext = s.state.external;
    if (!m) return h('p', {}, 'Descargando métricas de España…');
    const origin = m.origin === 'api' ? '🟢 API en vivo' : m.origin === 'cache-local' ? '🟡 Caché local (24 h)' : `🟠 Datos de respaldo del ${m.fetchedAt}`;
    return h(
      'section',
      {},
      h('h3', {}, 'Métricas de España'),
      h('p', {}, origin, ' ', h('button', { onclick: () => fetchMetrics(true).then((r) => (s.setMetrics(r), toast('Métricas actualizadas'))) }, '↻ Actualizar')),
      h(
        'table',
        { class: 'metrics' },
        h('tr', {}, h('th', {}, 'Indicador'), h('th', {}, 'Valor'), h('th', {}, 'Periodo / fuente'), h('th', {}, 'Efecto en la simulación')),
        ...(Object.keys(METRIC_INFO) as MetricKey[]).map((k) => {
          const v = m.values[k];
          return h(
            'tr',
            {},
            h('td', {}, METRIC_INFO[k].label),
            h('td', {}, v ? `${v.value}${METRIC_INFO[k].unit === '%' ? ' %' : ''}` : '—'),
            h('td', {}, v ? `${v.period} · ${v.source}` : '—'),
            h('td', {}, METRIC_INFO[k].effect),
          );
        }),
      ),
      h(
        'p',
        { class: 'muted' },
        `Modelo: costes ×${(1 + ext.inflationPct / 100).toFixed(3)}, demanda ×${(1 + ext.gdpGrowthPct / 100).toFixed(3)}, ` +
          `retraso de transporte ${(transportDelayProb(s.state) * 100).toFixed(1)} %, volatilidad pan ${ext.volatility.pan}, textil ${ext.volatility.textil}, electrónica ${ext.volatility.electronica}.`,
      ),
      m.failures.length ? h('details', {}, h('summary', {}, `Fallos (${m.failures.length})`), h('ul', {}, ...m.failures.map((f) => h('li', {}, f)))) : null,
    );
  }

  function mcTab() {
    const list = [...s.proposals.entries()];
    const cands = list.filter(([, e]) => e.status === 'candidata');
    const done = list.filter(([, e]) => e.status !== 'candidata');
    const prog = s.mcProgress;
    return h(
      'section',
      {},
      h('h3', {}, 'Monte Carlo y propuestas'),
      h(
        'p',
        {},
        h(
          'button',
          {
            class: 'primary',
            id: 'btn-mc',
            disabled: !!prog || s.phase === 'ended',
            onclick: () =>
              s
                .runMonteCarlo()
                .then((ps) => {
                  toast(ps.length ? `${ps.length} propuesta(s) de mejora encontradas` : 'Ninguna mejora cumple la regla (P50 ≥ +3 % y prob. ≥ 60 %)');
                  if (ps[0]) L.world.setHistogram(ps[0].predicted.hist);
                })
                .catch((e) => toast(`Error en Monte Carlo: ${e.message}`, 'error')),
          },
          `Ejecutar Monte Carlo (N=${s.config.monteCarloN})`,
        ),
        prog ? h('progress', { max: prog.total, value: prog.done }) : s.mcLastMs ? h('small', {}, ` última ejecución ${(s.mcLastMs / 1000).toFixed(1)} s`) : null,
      ),
      h('p', { class: 'muted' }, 'Simula el resto de la partida N veces por candidato y propone el cambio que mejora la puntuación del rol sin empeorar la salud de la cadena.'),
      ...cands.map(([id, e]) => {
        const edits: Record<string, HTMLInputElement> = {};
        const actions = h(
          'div',
          { class: 'row' },
          h(
            'button',
            {
              class: 'primary',
              onclick: () => {
                const edited = Object.fromEntries(Object.entries(edits).map(([k, i]) => [k, Number(i.value)]));
                s.sendProposal(id, edited);
              },
            },
            s.seats[e.proposal.targetRole].controller === 'bot' ? 'Enviar (decide el bot)' : 'Enviar al jugador',
          ),
          h('button', { onclick: () => s.discardProposal(id) }, 'Descartar'),
        );
        return proposalCard(e.proposal, actions, edits);
      }),
      done.length
        ? h(
            'details',
            { open: true },
            h('summary', {}, 'Historial'),
            h('ul', {}, ...done.map(([, e]) => h('li', {}, `${ROLE_LABEL[e.proposal.targetRole]} (día ${e.proposal.day}): ${e.status}${e.decidedBy ? ' por ' + e.decidedBy : ''}`))),
          )
        : null,
    );
  }

  function kpisTab() {
    const k = s.kpis;
    return h(
      'section',
      {},
      h('h3', {}, 'KPIs globales'),
      sparkline(s.healthHistory, 'Salud de la cadena'),
      h(
        'table',
        { class: 'kpis' },
        ...SEAT_ROLES.map((r) =>
          h(
            'tr',
            {},
            h('th', {}, ROLE_LABEL[r]),
            h('td', {}, s.seats[r].controller === 'bot' ? '🤖' : '👤'),
            h('td', {}, `${(r === 'distribuidor' ? k.distributor.score : r === 'comprador' ? k.buyer.score : k.producers[r].score).toFixed(1)} pts`),
            h(
              'td',
              {},
              r === 'distribuidor'
                ? `OTIF ${fmtKpi('otif', k.distributor.otif)}`
                : r === 'comprador'
                  ? `Satisfacción ${fmtKpi('satisfaction', k.buyer.satisfaction)}`
                  : `OEE ${fmtKpi('oee', k.producers[r].oee)}`,
            ),
          ),
        ),
      ),
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'Detalle del rol'),
        h(
          'select',
          { onchange: (e: Event) => ((selectedRole = (e.target as HTMLSelectElement).value as SeatRole), renderPanel()) },
          ...SEAT_ROLES.map((r) => h('option', { value: r, selected: r === selectedRole }, ROLE_LABEL[r])),
        ),
      ),
      kpiTable(s.roleKpis(selectedRole), s.scoreHistory[selectedRole]),
    );
  }

  function paramsTab() {
    return h(
      'section',
      {},
      h('h3', {}, 'Parámetros actuales'),
      ...SEAT_ROLES.map((r) =>
        h(
          'details',
          {},
          h('summary', {}, `${ROLE_LABEL[r]} ${s.seats[r].controller === 'bot' ? '🤖' : '👤'}`),
          h('table', { class: 'kpis' }, ...PARAM_SPECS[r].map((sp) => h('tr', {}, h('th', {}, sp.label), h('td', {}, formatParam(sp, getParams(s.state, r)[sp.key]))))),
        ),
      ),
    );
  }

  let endShown = false;
  function refresh(why: string) {
    renderTop();
    L.world.setSeats(s.seats);
    L.world.setPendingProposals([...s.proposals.values()].filter((e) => e.status === 'enviada').map((e) => e.proposal.targetRole));
    // en cada tick solo se repinta la pestaña de KPIs (no interrumpir clics ni formularios)
    if (why !== 'tick' || tab === 'kpis') renderPanel();
    if (s.phase === 'ended' && !endShown) {
      endShown = true;
      L.overlay.replaceChildren(
        endScreen(s.ranking, s.kpis.health, s.log, () => {
          s.destroy();
          L.world.destroy();
          onExit();
        }),
      );
    }
  }
  s.on(refresh);
  s.onTick(() => {
    L.world.update(s.state, s.kpis, s.lastEvents, s.config.tickMs);
    refresh('tick');
  });
  L.world.update(s.state, s.kpis, [], s.config.tickMs);
  refresh('init');
  return s;
}
