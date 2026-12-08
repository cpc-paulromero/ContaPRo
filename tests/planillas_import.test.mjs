import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const PI = createRequire(import.meta.url)('../js/planillas-import.js');

// Respaldo SINTÉTICO (no contiene datos reales)
const RA = '20111111111', RB = '20222222222';
const respaldo = () => ({
  config: { uit: 5500, rmvHist: [{ desde: '2025-01-01', monto: 1130 }], regimenes: [] }, afps: [{ id: 'a1', nombre: 'AFP X' }], conceptos: [],
  empresas: [
    { id: 'old-a', ruc: RA, razon: 'EMPRESA A SAC', regimenId: 'MICRO', permiso: 'usuario', tipo: 'prueba', rubro: 'x' },
    { id: 'old-b', ruc: RB, razon: 'EMPRESA B EIRL', regimenId: 'PEQUENA', permiso: 'administrador', tipo: 'suscriptor' },
  ],
  trabajadores: [
    { id: 'w1', empresaId: 'old-a', dni: '00000001', nombres: 'UNO', sueldo: 1500 },
    { id: 'w2', empresaId: 'old-a', dni: '00000002', nombres: 'DOS', sueldo: 2000.5 },
    { id: 'w3', empresaId: 'old-b', dni: '00000003', nombres: 'TRES', sueldo: 3000 },
  ],
  periodos: {
    '2026-10': { w1: { gen: { c: { neto: 1300.25 }, w: { sueldo: 1500 } }, horasLab: 240 }, w2: { gen: { c: { neto: 1800.1 } } }, w3: { gen: { c: { neto: 2700 } } } },
    '2026-11': { w1: { gen: { c: { neto: 1301.5 } } } },
  },
});
const nube = [{ id: 'uuid-a', ruc: RA, razon_social: 'EMPRESA A SAC' }];

test('analizar: existente / nueva y resumen por mes', () => {
  const a = PI.analizar(respaldo(), nube);
  assert.equal(a.ok, true);
  assert.equal(a.empresas[0].estado, 'existente'); assert.equal(a.empresas[0].uuid, 'uuid-a');
  assert.equal(a.empresas[1].estado, 'nueva');
  assert.deepEqual(a.empresas[0].meses.map((m) => [m.per, m.n]), [['2026-10', 2], ['2026-11', 1]]);
  assert.equal(a.empresas[0].trabajadores, 2);
});
test('analizar: RUC inválido, repetido y huérfanos se avisan', () => {
  const b = respaldo(); b.empresas[1].ruc = '123'; b.trabajadores.push({ id: 'w9', empresaId: 'zzz' }); b.periodos['2026-10'].w8 = { gen: {} };
  const a = PI.analizar(b, nube);
  assert.equal(a.empresas[1].estado, 'ruc_invalido');
  assert.ok(a.avisos.some((x) => /sin empresa conocida/.test(x)) && a.avisos.some((x) => /sin trabajador/.test(x)));
  const c = respaldo(); c.empresas[1].ruc = RA;
  assert.equal(PI.analizar(c, nube).empresas[1].estado, 'ruc_repetido');
});
test('analizar: archivo ajeno se rechaza', () => {
  assert.equal(PI.analizar({ a: 1 }, nube).ok, false);
  assert.equal(PI.analizar(null, nube).ok, false);
});
test('construir: vincula por RUC (uuid), no migra tipo de cuenta de prueba/suscriptor', () => {
  const b = respaldo(), mapa = { 'old-a': 'uuid-a', 'old-b': 'uuid-b' }, c = PI.construir(b, mapa);
  assert.equal(c.trabajadores.length, 3);
  assert.equal(c.trabajadores.find((t) => t.id === 'w3').empresa_id, 'uuid-b');
  assert.equal(c.trabajadores.find((t) => t.id === 'w3').data.empresaId, 'uuid-b');
  assert.ok(c.cfg.every((x) => x.tipo_cuenta === 'cliente' && x.origen === 'admin'));
  assert.equal(c.cfg.find((x) => x.empresa_id === 'uuid-b').regimen_id, 'PEQUENA');
  assert.equal(c.periodos.length, 3);   // 2026-10 A, 2026-10 B, 2026-11 A
  assert.deepEqual(c.ajustes.map((x) => x.clave).sort(), ['afps', 'conceptos', 'config']);
  assert.equal(b.trabajadores[0].empresaId, 'old-a', 'no modifica el respaldo original');
});
test('construir: empresas no mapeadas se omiten y se cuentan', () => {
  const c = PI.construir(respaldo(), { 'old-a': 'uuid-a' });
  assert.equal(c.trabajadores.length, 2); assert.equal(c.omitidos.trabajadores, 1); assert.equal(c.omitidos.registros, 1);
  assert.equal(c.cfg.length, 1);
});
test('verificar: coincide y detecta alteraciones', () => {
  const b = respaldo(), mapa = { 'old-a': 'uuid-a', 'old-b': 'uuid-b' }, c = PI.construir(b, mapa);
  assert.deepEqual(PI.verificar(b, mapa, c), { ok: true, errores: [] });
  c.periodos[0].data.w1.gen.c.neto += 1;
  const v = PI.verificar(b, mapa, c); assert.equal(v.ok, false); assert.match(v.errores[0], /importes no coinciden/);
  const c2 = PI.construir(b, mapa); c2.trabajadores.pop();
  assert.equal(PI.verificar(b, mapa, c2).ok, false);
});
test('fusionarPeriodos: conserva lo que solo está en la nube; el respaldo gana en repetidos', () => {
  const m = PI.fusionarPeriodos({ w1: { n: 1 }, wSoloNube: { n: 9 } }, { w1: { n: 2 }, w2: { n: 3 } });
  assert.deepEqual(m.data, { w1: { n: 2 }, wSoloNube: { n: 9 }, w2: { n: 3 } }); assert.equal(m.pisados, 1);
  assert.equal(PI.fusionarPeriodos(null, { a: 1 }).pisados, 0);
});
test('idempotencia: construir dos veces da exactamente las mismas filas', () => {
  const mapa = { 'old-a': 'uuid-a', 'old-b': 'uuid-b' };
  assert.deepEqual(PI.construir(respaldo(), mapa), PI.construir(respaldo(), mapa));
});
test('huella suma solo importes numéricos', () => {
  assert.equal(PI.huella({ a: 1.5, b: [2, { c: 3 }], d: 'x', e: null }), 6.5);
});
test('respaldo real (opcional, solo local): se importa sin pérdidas', async (t) => {
  const { existsSync, readFileSync } = await import('node:fs');
  const f = process.env.RESPALDO_PLANILLAS;
  if (!f || !existsSync(f)) return t.skip('define RESPALDO_PLANILLAS para probar con tu archivo (no se sube al repositorio)');
  const b = JSON.parse(readFileSync(f, 'utf8')), a = PI.analizar(b, []);
  assert.equal(a.ok, true);
  const mapa = {}; b.empresas.forEach((e) => { mapa[e.id] = 'u-' + e.id; });
  const c = PI.construir(b, mapa); assert.deepEqual(PI.verificar(b, mapa, c), { ok: true, errores: [] });
  assert.equal(c.trabajadores.length, b.trabajadores.length);
});
