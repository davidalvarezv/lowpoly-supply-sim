// Análisis automático de bitácoras de /logs (CLAUDE.md §11).
// Uso: npm run analyze-logs [-- --all] [-- --out docs/informes/AAAA-MM-DD-informe.md]
// Solo usa sintaxis de tipos borrable (node --experimental-strip-types).
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Ajv from 'ajv';

const ROOT = resolve(import.meta.dirname, '..');
const LOGS = join(ROOT, 'logs');
const args = process.argv.slice(2);
const includeAll = args.includes('--all');
const outIdx = args.indexOf('--out');
const outFile = outIdx >= 0 ? args[outIdx + 1] : null;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const schema = JSON.parse(readFileSync(join(ROOT, 'docs/log-schema.json'), 'utf8'));
delete schema.version;
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
const validate = ajv.compile(schema);

const processed = existsSync(join(LOGS, 'PROCESADOS.md')) ? readFileSync(join(LOGS, 'PROCESADOS.md'), 'utf8') : '';
const files = readdirSync(LOGS)
  .filter((f) => f.endsWith('.json'))
  .filter((f) => includeAll || !processed.includes(f))
  .sort();

const valid: { file: string; log: Json }[] = [];
const invalid: { file: string; reason: string }[] = [];
for (const f of files) {
  try {
    const log = JSON.parse(readFileSync(join(LOGS, f), 'utf8'));
    if (validate(log)) valid.push({ file: f, log });
    else invalid.push({ file: f, reason: ajv.errorsText(validate.errors, { separator: '; ' }).slice(0, 300) });
  } catch (e) {
    invalid.push({ file: f, reason: `JSON no válido: ${(e as Error).message}` });
  }
}

const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)} %` : 'n/d');
const num = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : 'n/d');

interface Signal {
  name: string;
  value: string;
  threshold: string;
  flag: boolean;
  area: string;
  severity: 'Alta' | 'Media' | 'Baja';
  evidence: string[];
}
const signals: Signal[] = [];

// 1. Errores repetidos
const errCount = new Map<string, Set<string>>();
const fatal: string[] = [];
for (const { file, log } of valid) {
  for (const e of log.errors) {
    const key = String(e.message).slice(0, 120);
    if (!errCount.has(key)) errCount.set(key, new Set());
    errCount.get(key)!.add(file);
  }
  if (log.meta.endedReason === 'error') fatal.push(file);
}
const repeated = [...errCount.entries()].filter(([, s]) => s.size >= 2);
signals.push({
  name: 'Errores JS repetidos / partidas detenidas por error',
  value: `${repeated.length} repetidos, ${fatal.length} fatales`,
  threshold: '≥1 en ≥2 bitácoras, o cualquier fatal',
  flag: repeated.length > 0 || fatal.length > 0,
  area: 'Fiabilidad',
  severity: 'Alta',
  evidence: [...repeated.map(([m, s]) => `"${m}" en ${[...s].join(', ')}`), ...fatal.map((f) => `fatal: ${f}`)],
});

// 2. Red
const reconnects = valid.map(({ file, log }) => ({ file, n: (log.perf.reconnects ?? 0) + log.events.filter((e: Json) => e.type === 'desincronizacion').length }));
const badNet = reconnects.filter((r) => r.n > 2);
signals.push({ name: 'Reconexiones / desincronizaciones por partida', value: `máx ${Math.max(0, ...reconnects.map((r) => r.n))}`, threshold: '> 2', flag: badNet.length > 0, area: 'Red', severity: 'Alta', evidence: badNet.map((r) => `${r.file}: ${r.n}`) });
const lat = valid.filter(({ log }) => !log.meta.isHostLog && log.perf.latencyP95Ms > 0).map(({ file, log }) => ({ file, v: log.perf.latencyP95Ms }));
const badLat = lat.filter((l) => l.v > 300);
signals.push({ name: 'Latencia p95', value: lat.length ? `media ${num(avg(lat.map((l) => l.v)), 0)} ms` : 'n/d', threshold: '> 300 ms', flag: badLat.length > 0, area: 'Red', severity: 'Media', evidence: badLat.map((l) => `${l.file}: ${l.v} ms`) });

// 3. Render
const fps = valid.filter(({ log }) => log.perf.fpsAvg > 0).map(({ file, log }) => ({ file, v: log.perf.fpsAvg, mobile: log.meta.client.device !== 'escritorio' }));
const badFps = fps.filter((f) => f.v < (f.mobile ? 25 : 30));
signals.push({ name: 'FPS medio', value: fps.length ? num(avg(fps.map((f) => f.v))) : 'n/d', threshold: '< 30 escritorio / < 25 móvil', flag: badFps.length > 0, area: 'Render', severity: 'Media', evidence: badFps.map((f) => `${f.file}: ${f.v} fps (${f.mobile ? 'móvil' : 'escritorio'})`) });

// 4. Propuestas (usar bitácoras del anfitrión para no duplicar)
const hostLogs = valid.filter(({ log }) => log.meta.isHostLog);
const props = hostLogs.flatMap(({ file, log }) => log.proposals.map((p: Json) => ({ ...p, file })));
const decided = props.filter((p) => p.decision === 'aceptada' || p.decision === 'rechazada');
const acceptance = decided.length ? decided.filter((p) => p.decision === 'aceptada').length / decided.length : NaN;
signals.push({ name: 'Aceptación de propuestas', value: `${pct(acceptance)} de ${decided.length}`, threshold: '< 20 % o > 95 % (con ≥ 5 decisiones)', flag: decided.length >= 5 && (acceptance < 0.2 || acceptance > 0.95), area: 'Diseño de propuestas', severity: 'Media', evidence: [] });
const mcErr = props.filter((p) => p.decision === 'aceptada' && typeof p.actual === 'number' && p.predicted.p50 > 0).map((p) => ({ file: p.file, id: p.id, e: Math.abs(p.actual - p.predicted.p50) / p.predicted.p50 }));
const mcAvg = avg(mcErr.map((x) => x.e));
signals.push({ name: 'Error Monte Carlo (P50 predicho vs real)', value: pct(mcAvg), threshold: '> 25 %', flag: mcAvg > 0.25, area: 'Modelo', severity: 'Media', evidence: mcErr.filter((x) => x.e > 0.25).map((x) => `${x.file} ${x.id}: ${pct(x.e)}`) });

// 5. Balance (bitácoras del anfitrión)
const ROLES = ['productor-panaderia', 'productor-textil', 'productor-electronica', 'distribuidor', 'comprador'];
const finals = hostLogs
  .filter(({ log }) => log.ticks.length)
  .map(({ file, log }) => {
    const last = log.ticks[log.ticks.length - 1];
    const scores = Object.fromEntries(ROLES.map((r) => [r, last.kpis[`score:${r}`] as number]));
    return { file, log, last, scores };
  });
const wins = new Map<string, number>();
for (const f of finals) {
  const w = ROLES.reduce((a, r) => (f.scores[r] > f.scores[a] ? r : a), ROLES[0]);
  wins.set(w, (wins.get(w) ?? 0) + 1);
}
const dominant = [...wins.entries()].filter(([, n]) => finals.length >= 3 && n / finals.length > 0.8);
const weak = ROLES.filter((r) => finals.length && avg(finals.map((f) => f.scores[r])) < 30);
signals.push({
  name: 'Desequilibrio de roles',
  value: ROLES.map((r) => `${r.replace('productor-', 'P.')}: ${num(avg(finals.map((f) => f.scores[r])))}`).join(' · ') || 'n/d',
  threshold: 'un rol gana > 80 % (≥3 partidas) o media < 30',
  flag: dominant.length > 0 || weak.length > 0,
  area: 'Balance',
  severity: 'Media',
  evidence: [...dominant.map(([r, n]) => `${r} gana ${n}/${finals.length}`), ...weak.map((r) => `${r} media < 30`)],
});
const stockoutEv: string[] = [];
for (const f of finals) {
  const days = Math.max(1, f.last.day);
  for (const p of ['pan', 'textil', 'electronica']) {
    const d = f.last.kpis[`stockoutDays:${p}`];
    if (typeof d === 'number' && d / days > 0.3) stockoutEv.push(`${f.file}: ${p} ${pct(d / days)} de los días`);
  }
}
signals.push({ name: 'Roturas de stock', value: `${stockoutEv.length} casos`, threshold: '> 30 % de los días', flag: stockoutEv.length > 0, area: 'Balance', severity: 'Media', evidence: stockoutEv });
const waste = finals.map((f) => ({ file: f.file, w: f.last.kpis.wasteRatio as number })).filter((x) => typeof x.w === 'number');
signals.push({ name: 'Desperdicio (caducidad)', value: pct(avg(waste.map((x) => x.w))), threshold: '> 25 % de lo producido', flag: waste.some((x) => x.w > 0.25), area: 'Balance', severity: 'Baja', evidence: waste.filter((x) => x.w > 0.25).map((x) => `${x.file}: ${pct(x.w)}`) });
const botVsHuman = finals
  .map((f) => {
    const seats = (f.log.meta.seats ?? []) as Json[];
    const bots = seats.filter((s) => s.controller === 'bot').map((s) => f.scores[s.role]);
    const humans = seats.filter((s) => s.controller === 'humano').map((s) => f.scores[s.role]);
    return bots.length && humans.length ? avg(bots) > avg(humans) : null;
  })
  .filter((x) => x !== null) as boolean[];
const botWinRate = botVsHuman.length ? botVsHuman.filter(Boolean).length / botVsHuman.length : NaN;
signals.push({ name: 'Bots superan a humanos', value: `${pct(botWinRate)} de ${botVsHuman.length} partidas mixtas`, threshold: '> 70 %', flag: botWinRate > 0.7 && botVsHuman.length >= 3, area: 'IA de bots', severity: 'Baja', evidence: [] });

// 6. API de métricas
const fallbackUse = hostLogs.length ? hostLogs.filter(({ log }) => log.metricsSource.origin === 'fallback').length / hostLogs.length : NaN;
signals.push({ name: 'Uso de datos de respaldo (sin API)', value: pct(fallbackUse), threshold: '> 50 % de partidas', flag: fallbackUse > 0.5, area: 'Integración API', severity: 'Baja', evidence: hostLogs.filter(({ log }) => log.metricsSource.origin === 'fallback').map(({ file, log }) => `${file}: ${(log.metricsSource.failures ?? []).slice(0, 3).join(' | ')}`) });

// 7. Comentarios
const feedback = valid.filter(({ log }) => log.feedback).map(({ file, log }) => `${file} (${log.meta.role}): ${String(log.feedback).replace(/\s+/g, ' ')}`);

// ---------- informe ----------
const flagged = signals.filter((s) => s.flag);
const today = new Date().toISOString().slice(0, 10);
const lines: string[] = [];
lines.push(`# Informe de bitácoras — ${today}`, '');
lines.push(`Bitácoras analizadas: **${valid.length}** válidas, **${invalid.length}** inválidas (${includeAll ? 'todas' : 'solo no procesadas'}).`, '');
for (const { file, log } of valid) lines.push(`- \`${file}\` — ${log.meta.role}${log.meta.isHostLog ? ' (anfitrión)' : ''}, sala ${log.meta.roomCode}, semilla ${log.meta.seed}, ${log.ticks.length} días, v${log.meta.appVersion} (${log.meta.commit})`);
for (const i of invalid) lines.push(`- ⚠️ \`${i.file}\` — inválida: ${i.reason}`);
lines.push('', '## Señales (CLAUDE.md §11.2)', '', '| Señal | Valor | Umbral | ¿Requiere mejora? | Área | Severidad |', '|---|---|---|---|---|---|');
for (const s of signals) lines.push(`| ${s.name} | ${s.value} | ${s.threshold} | ${s.flag ? '**Sí**' : 'No'} | ${s.area} | ${s.severity} |`);
lines.push('', '## Evidencia', '');
for (const s of flagged) {
  lines.push(`### ${s.name} (${s.severity})`);
  for (const e of s.evidence.slice(0, 20)) lines.push(`- ${e}`);
  lines.push('');
}
if (!flagged.length) lines.push('Sin señales por encima de umbral.', '');
lines.push('## Comentarios de jugadores', '', ...(feedback.length ? feedback.map((f) => `- ${f}`) : ['(ninguno)']), '');
lines.push('## Decisión', '', flagged.length ? `**La simulación requiere mejora** en: ${[...new Set(flagged.map((s) => s.area))].join(', ')}.` : 'No se requiere mejora con los datos actuales.', '');
lines.push('_Completar a mano: hallazgos revisados, cambios propuestos y tests de regresión (CLAUDE.md §11.1)._', '');

const report = lines.join('\n');
if (outFile) writeFileSync(resolve(ROOT, outFile), report);
console.log(report);
process.exitCode = 0;
