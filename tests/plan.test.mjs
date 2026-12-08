import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const P = require('../js/plan-maestro.js');
const M = [['10', 'EFECTIVO', '', '', ''], ['101', 'CAJA', '', '', ''], ['6314', 'ALIMENTACION', '', '', ''], ['70', 'VENTAS', '', '', '']];
test('derivar: sin ajustes es el maestro; los ajustes son solo de la empresa', () => {
  assert.deepEqual(P.derivar(M, P.ajVacio()), M);
  let aj = P.editar(M, P.ajVacio(), ['101', 'CAJA SOLES', '', '', '']);
  aj = P.editar(M, aj, ['9999', 'CUENTA PROPIA', '', '', '']);
  aj = P.desactivar(M, aj, '70');
  const plan = P.derivar(M, aj);
  assert.deepEqual(plan.map((r) => r[0]), ['10', '101', '6314', '9999']);
  assert.equal(plan.find((r) => r[0] === '101')[1], 'CAJA SOLES');
  assert.equal(M[1][1], 'CAJA', 'el maestro no se altera');
  assert.deepEqual(P.resumen(M, aj), { modificadas: 1, propias: 1, desactivadas: 1 });
});
test('editar de vuelta al valor del maestro elimina el ajuste; reactivar', () => {
  let aj = P.editar(M, P.ajVacio(), ['101', 'OTRA', '', '', '']); aj = P.editar(M, aj, M[1]);
  assert.deepEqual(aj.own, {});
  aj = P.desactivar(M, P.ajVacio(), '10'); assert.deepEqual(aj.off, ['10']); assert.deepEqual(P.reactivar(aj, '10').off, []);
  assert.deepEqual(P.desactivar(M, P.ajVacio(), 'XX').off, [], 'desactivar una propia solo la quita');
});
test('diff: una empresa con plan propio conserva lo suyo como ajuste y no se desactiva nada', () => {
  const plan = [['10', 'EFECTIVO', '', '', ''], ['101', 'CAJA Y BANCOS', '', '', ''], ['777', 'PROPIA', '', '', '']];
  const aj = P.diff(M, plan); assert.deepEqual(Object.keys(aj.own).sort(), ['101', '777']); assert.deepEqual(aj.off, []);
  assert.equal(P.derivar(M, aj).find((r) => r[0] === '101')[1], 'CAJA Y BANCOS');
  assert.deepEqual(P.diff(M, M), P.ajVacio());
});
test('novedades: suma cuentas nuevas y descripciones nuevas sin pisar lo editado ni lo desactivado', () => {
  let aj = P.editar(M, P.ajVacio(), ['101', 'MI CAJA', '', '', '']); aj = P.desactivar(M, aj, '70');
  const actual = P.derivar(M, aj);
  const M2 = [['10', 'EFECTIVO Y EQUIVALENTES', '', '', ''], ['101', 'CAJA NUEVA', '', '', ''], ['6314', 'ALIMENTACION', '', '', ''], ['70', 'VENTAS', '', '', ''], ['75', 'OTROS INGRESOS', '', '', '']];
  const n = P.novedades(M2, aj, actual);
  assert.equal(n.nuevas, 1); assert.equal(n.cambiadas, 1); assert.ok(n.hay);
  const d = Object.fromEntries(n.plan.map((r) => [r[0], r[1]]));
  assert.equal(d['101'], 'MI CAJA'); assert.equal(d['10'], 'EFECTIVO Y EQUIVALENTES'); assert.equal(d['75'], 'OTROS INGRESOS'); assert.ok(!('70' in d));
  assert.equal(P.novedades(M, P.ajVacio(), M).hay, false);
});
test('código válido', () => { assert.ok(P.valCodigo('6314095')); assert.ok(!P.valCodigo('6')); assert.ok(!P.valCodigo('63A')); });
