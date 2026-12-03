// Prueba de humo E2E (CLAUDE.md §12). Usa el Chromium/Playwright preinstalado.
// 1) Anfitrión sin conexión + 5 bots, Monte Carlo y bitácora válida.
// 2) Anfitrión + jugador en dos pestañas por WebRTC con un PeerServer local.
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import express from 'express';
import { ExpressPeerServer } from 'peer';
import Ajv from 'ajv';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:4173/lowpoly-supply-sim/';
const OUT = 'test-results';
mkdirSync(OUT, { recursive: true });

const schema = JSON.parse(readFileSync('docs/log-schema.json', 'utf8'));
delete schema.version;
const validate = new Ajv({ strict: false, allErrors: true, validateFormats: false }).compile(schema);

const IGNORED = [/GPU stall/, /GL Driver Message/, /WebGL/, /favicon/, /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_TUNNEL|net::ERR/, /Failed to load resource/];
const errorsOf = (page, list) => {
  page.on('console', (m) => m.type() === 'error' && !IGNORED.some((r) => r.test(m.text())) && list.push(m.text()));
  page.on('pageerror', (e) => list.push(String(e)));
};
const assert = (c, msg) => {
  if (!c) throw new Error(`FALLO: ${msg}`);
  console.log(`  ✔ ${msg}`);
};

const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], { stdio: 'pipe', detached: true });
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => /4173/.test(String(d)) && res());
  server.on('exit', (c) => rej(new Error(`preview terminó: ${c}`)));
  setTimeout(() => rej(new Error('preview no arrancó')), 20000);
});
const app = express();
const peerHttp = createServer(app);
app.use('/', ExpressPeerServer(peerHttp, { path: '/' }));
await new Promise((r) => peerHttp.listen(9000, '127.0.0.1', r));
const peerServer = { close: () => peerHttp.close() };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = false;

try {
  console.log('Prueba 1: anfitrión sin conexión con bots');
  const errs = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
  errorsOf(page, errs);
  await page.goto(`${BASE}?offline=1`);
  await page.fill('#h-days', '30');
  await page.fill('#h-tick', '0.4');
  await page.fill('#h-seed', '12345');
  await page.fill('#h-n', '100');
  await page.click('#btn-host');
  await page.waitForSelector('#btn-start');
  await page.waitForFunction(() => window.__host?.metrics, null, { timeout: 30000 });
  assert(true, 'métricas cargadas (API o respaldo)');
  await page.click('button[role=tab]:has-text("Monte Carlo")');
  await page.click('#btn-start');
  await page.click('#btn-mc');
  await page.waitForFunction(() => window.__host && !window.__host.mcProgress && window.__host.mcLastMs > 0, null, { timeout: 120000 });
  const cands = await page.evaluate(() => [...window.__host.proposals.keys()]);
  console.log(`  · ${cands.length} propuesta(s) candidatas`);
  if (cands.length) {
    await page.click('.proposal button.primary');
    const st = await page.evaluate(() => [...window.__host.proposals.values()].map((e) => e.status));
    assert(st.some((s) => s === 'aceptada' || s === 'rechazada'), 'el bot decide la propuesta enviada');
  }
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/partida.png` });
  await page.waitForFunction(() => window.__host?.phase === 'ended', null, { timeout: 60000 });
  assert(true, 'la partida de 30 días termina');
  await page.waitForSelector('.end');
  await page.screenshot({ path: `${OUT}/final.png` });
  const log = await page.evaluate(() => JSON.parse(JSON.stringify(window.__host.log.toJSON())));
  const ok = validate(log);
  if (!ok) console.log(validate.errors);
  assert(ok, 'la bitácora del anfitrión valida contra docs/log-schema.json');
  assert(log.ticks.length === 30, '30 días registrados en la bitácora');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=⬇ Descargar bitácora')]);
  await dl.saveAs(`${OUT}/${dl.suggestedFilename()}`);
  assert(/_anfitrion_[A-Z2-9]{6}\.json$/.test(dl.suggestedFilename()), `nombre de bitácora correcto (${dl.suggestedFilename()})`);
  assert(errs.length === 0, `sin errores de consola${errs.length ? ': ' + errs.join(' | ') : ''}`);
  await page.close();

  console.log('Prueba 2: anfitrión + jugador por WebRTC (PeerServer local)');
  const errs2 = [];
  const host = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const player = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  errorsOf(host, errs2);
  errorsOf(player, errs2);
  const q = '?peer=127.0.0.1:9000/';
  await host.goto(BASE + q);
  await host.fill('#h-tick', '0.5');
  await host.fill('#h-days', '12');
  await host.fill('#h-n', '100');
  await host.click('#btn-host');
  await host.waitForFunction(() => window.__host?.netStatus === 'abierta', null, { timeout: 20000 });
  const code = await host.evaluate(() => window.__host.code);
  assert(true, `sala abierta ${code}`);
  await player.goto(`${BASE}${q}&sala=${code}`);
  await player.fill('#j-alias', 'Prueba');
  await player.click('#form-join button[type=submit]');
  await player.waitForSelector('.rolebtn[data-role="productor-textil"]', { timeout: 20000 });
  await player.click('.rolebtn[data-role="productor-textil"]');
  await host.waitForFunction(() => window.__host.seats['productor-textil'].controller === 'humano', null, { timeout: 10000 });
  assert(true, 'el jugador ocupa el puesto de Productor Textil');
  await host.click('#btn-start');
  await player.waitForFunction(() => (window.__client?.state?.day ?? 0) >= 2, null, { timeout: 20000 });
  assert(true, 'el jugador recibe ticks en tiempo real');
  await player.evaluate(() => window.__client.setParams({ turnos: 3 }));
  await host.waitForFunction(() => window.__host.state.producers['productor-textil'].params.turnos === 3, null, { timeout: 10000 });
  assert(true, 'el cambio de parámetros del jugador llega al anfitrión');
  await player.evaluate(() => window.__client.setParams({ turnos: 99 }));
  await host.waitForTimeout(800);
  assert((await host.evaluate(() => window.__host.state.producers['productor-textil'].params.turnos)) === 3, 'el anfitrión acota valores fuera de rango');
  // propuesta dirigida al jugador
  await host.evaluate(() => {
    const s = window.__host;
    const p = { id: 'TEST-1', day: s.state.day, targetRole: 'productor-textil', changes: [{ param: 'mantenimiento', from: 5, to: 8 }], predicted: { kpi: 'score', p5: 70, p50: 80, p95: 90, probImprove: 0.8, n: 100, baseP5: 65, baseP50: 75, baseP95: 85, healthP50: 90, baseHealthP50: 89, hist: [1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1, 0], baseHist: [2, 3, 4, 5, 6, 5, 4, 3, 2, 1, 0, 0], histMin: 60, histMax: 95 } };
    s.proposals.set('TEST-1', { proposal: p, status: 'candidata' });
    s.sendProposal('TEST-1');
  });
  await player.click('button[role=tab]:has-text("Propuestas")');
  await player.waitForSelector('.proposal button.primary', { timeout: 10000 });
  await player.screenshot({ path: `${OUT}/movil-propuesta.png` });
  await player.click('.proposal button.primary');
  await host.waitForFunction(() => window.__host.proposals.get('TEST-1').status === 'aceptada', null, { timeout: 10000 });
  assert((await host.evaluate(() => window.__host.state.producers['productor-textil'].params.mantenimiento)) === 8, 'propuesta aceptada aplica el cambio');
  await player.waitForFunction(() => window.__client.phase === 'ended', null, { timeout: 30000 });
  const plog = await player.evaluate(() => JSON.parse(JSON.stringify(window.__client.log.toJSON())));
  const ok2 = validate(plog);
  if (!ok2) console.log(validate.errors);
  assert(ok2, 'la bitácora del jugador valida contra el esquema');
  assert(plog.perf.latencyAvgMs > 0, `latencia registrada (${plog.perf.latencyAvgMs} ms)`);
  await host.screenshot({ path: `${OUT}/anfitrion-red.png` });
  assert(errs2.length === 0, `sin errores de consola${errs2.length ? ': ' + errs2.join(' | ') : ''}`);
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await browser.close();
  peerServer.close?.();
  try {
    process.kill(-server.pid);
  } catch {
    server.kill();
  }
}
console.log(failed ? '\nE2E: FALLÓ' : '\nE2E: OK');
process.exit(failed ? 1 : 0);
