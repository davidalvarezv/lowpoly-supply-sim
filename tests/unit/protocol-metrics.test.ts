import { describe, expect, test } from 'vitest';
import { parseClientMsg, makeCode, isValidCode, PROTOCOL_VERSION } from '../../src/net/protocol';
import { toExternal, volatilityFromSeries } from '../../src/metrics/mapping';
import { parseWorldBank, parseEurostatSeries } from '../../src/metrics/fetch';
import { EXTERNAL_DEFAULTS } from '../../src/config/game';

describe('protocolo', () => {
  test('códigos de sala válidos', () => {
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < 50; i++) expect(isValidCode(makeCode(rand))).toBe(true);
    expect(isValidCode('ABC10O')).toBe(false);
  });
  test('rechaza mensajes mal formados o de otra versión', () => {
    expect(parseClientMsg(null)).toBeNull();
    expect(parseClientMsg({ v: 99, type: 'ping', t: 1 })).toBeNull();
    expect(parseClientMsg({ v: PROTOCOL_VERSION, type: 'pickRole', role: 'anfitrion' })).toBeNull();
    expect(parseClientMsg({ v: PROTOCOL_VERSION, type: 'setParams', changes: { a: 'x' } })).toBeNull();
    expect(parseClientMsg({ v: PROTOCOL_VERSION, type: 'hello', alias: '' })).toBeNull();
    expect(parseClientMsg({ v: PROTOCOL_VERSION, type: 'hello', alias: 'x'.repeat(30) })).toBeNull();
  });
  test('acepta mensajes válidos y recorta el chat', () => {
    expect(parseClientMsg({ v: PROTOCOL_VERSION, type: 'pickRole', role: 'distribuidor' })).toEqual({ v: 1, type: 'pickRole', role: 'distribuidor' });
    const m = parseClientMsg({ v: PROTOCOL_VERSION, type: 'chat', text: 'a'.repeat(400) });
    expect(m && m.type === 'chat' && m.text.length).toBe(300);
  });
});

describe('métricas', () => {
  test('Banco Mundial: primer valor no nulo', () => {
    const j = [{ page: 1 }, [{ date: '2025', value: null }, { date: '2024', value: 2.8 }]];
    expect(parseWorldBank(j)).toEqual({ value: 2.8, period: '2024' });
    expect(parseWorldBank({ message: 'error' })).toBeNull();
  });
  test('Eurostat JSON-stat a serie ordenada', () => {
    const j = { value: { '0': 100, '1': 102, '2': 99, '3': 101, '4': 103 }, dimension: { time: { category: { index: { '2025M01': 0, '2025M02': 1, '2025M03': 2, '2025M04': 3, '2025M05': 4 } } } } };
    expect(parseEurostatSeries(j)).toEqual({ series: [100, 102, 99, 101, 103], last: '2025M05' });
  });
  test('volatilidad acotada', () => {
    const v = volatilityFromSeries([100, 102, 99, 101, 103, 98]);
    expect(v).toBeGreaterThanOrEqual(0.03);
    expect(v).toBeLessThanOrEqual(0.25);
    expect(Number.isNaN(volatilityFromSeries([1, 2]))).toBe(true);
  });
  test('toExternal usa defaults y acota valores extremos', () => {
    expect(toExternal({}).inflationPct).toBe(EXTERNAL_DEFAULTS.inflationPct);
    expect(toExternal({ inflationPct: { value: 99, period: 'x', source: 'y' } }).inflationPct).toBe(25);
    expect(toExternal({ lpi: { value: 4.2, period: '2023', source: 'wb' } }).lpi).toBe(4.2);
  });
});
