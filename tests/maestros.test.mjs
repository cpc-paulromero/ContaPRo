import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
globalThis.window = globalThis;
require('../js/maestros-semilla.js');
const M = require('../js/maestros.js');
test('semilla: 35 códigos, 16 feriados 2026', () => {
  assert.equal(globalThis.MAESTROS_SEMILLA.tasas.rows.length, 35);
  assert.equal(globalThis.MAESTROS_SEMILLA.feriados['2026'].items.length, 16);
});
test('tasas conocidas y corrección del código 044', () => {
  assert.equal(M.tasa('037'), 12); assert.equal(M.tasa('030'), 4); assert.equal(M.tasa('002'), 3.85); assert.equal(M.tasa('035'), 1.5);
  const r = globalThis.MAESTROS_SEMILLA.tasas.rows.find((x) => x.c === '044');
  assert.equal(r.a, '3'); assert.equal(r.r, 12);
});
test('feriados y quinto día hábil', () => {
  assert.equal(M.esFeriado('2026-12-25'), true); assert.equal(M.esFeriado('2026-12-24'), false);
  // diciembre 2026: 1,2,3,4 y 7 (8 y 9 feriados) → 5.º hábil = 7/12
  assert.equal(M.diaHabil(2026, 12, 5), '2026-12-07');
  // abril 2026: 1 (mié), 2 y 3 feriados, 6, 7, 8, 9 → 5.º hábil = 9/4
  assert.equal(M.diaHabil(2026, 4, 5), '2026-04-09');
});
