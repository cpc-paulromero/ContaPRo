import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const FV = require('../js/formato-ventas.js');
const K = require('../js/conciliacion-core.js');
const rec = (n, extra) => K.mkRec('ventas', Object.assign({ tipo: '01', serie: 'F001', numero: String(n), tdoc: '6', ndoc: '20555555551', nombre: 'CLIENTE SAC', fecha: '05/10/2026', base: 100, igv: 18, total: 118, moneda: 'PEN' }, extra || {}));
test('44 columnas A–AR en orden', () => { assert.equal(FV.COLS.length, 44); assert.deepEqual(FV.COLS.map((c) => c[0]), Array.from({ length: 44 }, (_, i) => i + 1)); });
test('fila: formatos de la plantilla', () => {
  const f = FV.fila(rec(7));
  assert.equal(f[3], '01'); assert.equal(f[4], '00F001'); assert.equal(f[5], '0000000000007'); assert.equal(f[10], 100); assert.equal(f[14], 18); assert.equal(f[16], 118);
  assert.equal(f[22], 'S'); assert.equal(f[17], 1); assert.deepEqual(f[1], { d: '2026-10-05' }); assert.equal(f[38], 18);
});
test('fila en dólares: moneda D, tipo de cambio y equivalente', () => {
  const f = FV.fila(rec(8, { moneda: 'USD', tc: 3.5, total: 118 }));
  assert.equal(f[22], 'D'); assert.equal(f[17], 3.5); assert.equal(f[23], 33.71);
});
test('regla: sin ContaSis → todos; con ContaSis real → solo faltantes; la copia del RVIE no cuenta', () => {
  const sire = [rec(1), rec(2), rec(3)];
  assert.equal(FV.faltantes(sire, FV.llaves([], K.keyOf), K.keyOf).lista.length, 3);
  assert.equal(FV.llaves([{ fileName: 'X (copia del RVIE)', rows: [rec(1)] }], K.keyOf), null);
  const s = FV.llaves([{ fileName: 'ContaSis.xlsx', rows: [rec(2)] }], K.keyOf), r = FV.faltantes(sire, s, K.keyOf);
  assert.equal(r.lista.length, 2); assert.equal(r.yaEnErp.length, 1); assert.equal(r.modo, 'faltantes');
});
