import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const C = createRequire(import.meta.url)('../js/conciliacion-core.js');

const rec = (o) => C.mkRec('compras', Object.assign({tipo:'01',serie:'F001',numero:'1',fecha:'05/10/2026',ndoc:'20100000001',base:100,igv:18,total:118}, o));

test('parseNum y toISO', () => {
  assert.equal(C.parseNum('1.234,56'), 1234.56);
  assert.equal(C.parseNum('(10,50)'), -10.5);
  assert.equal(C.toISO('05/10/2026'), '2026-10-05');
});
test('validRUC con dígito verificador', () => {
  assert.equal(C.validRUC('20545047641'), true);
  assert.equal(C.validRUC('20545047642'), false);
});
test('cruce: coincide, diferencia y solo en un lado', () => {
  const erp = [rec({numero:'1'}), rec({numero:'2'}), rec({numero:'3'})];
  const sire = [rec({numero:'1'}), rec({numero:'2', base:90, igv:16.2, total:106.2}), rec({numero:'4'})];
  const r = C.cross('compras', erp, sire, {empRuc:'20999999991', periodo:'202610'});
  assert.equal(r.stats.ok, 1); assert.equal(r.stats.dif, 1);
  assert.equal(r.stats.sys, 1); assert.equal(r.stats.sire, 1);
});
test('cruce alternativo por clave CAR (serie sin ceros)', () => {
  const r = C.cross('compras', [rec({serie:'F1'})], [rec({serie:'F001'})], {empRuc:'20999999991'});
  assert.equal(r.stats.ok + r.stats.dif, 1); assert.equal(r.stats.car, 1);
});
test('duplicados exactos y posibles', () => {
  const d = C.dupDetect('compras', [rec({}), rec({}), rec({numero:'9'}), rec({numero:'9', total:50, base:42.37, igv:7.63})]);
  assert.equal(d.dups.length, 1); assert.ok(d.posibles.length >= 1);
});
test('acumulado: la última carga prevalece, sin duplicar', () => {
  const a = C.acumular('compras', [
    {periodo:'202609', rows:[rec({numero:'1'})]},
    {periodo:'202610', rows:[rec({numero:'1', base:200, igv:36, total:236}), rec({numero:'2'})]}]);
  assert.equal(a.rows.length, 2);
  assert.equal(a.rows.find(x => x.num === '1').total, 236);
});
test('correlativos: detecta salto dentro del periodo', () => {
  const rows = [1,2,5].map(n => rec({numero:String(n)}));
  const c = C.corrAnalizar(rows, null);
  assert.equal(c.series[0].periodos[0].huecos[0].n, 2);
});
test('previewDiff cuenta nuevos, cambios e iguales', () => {
  const p = C.previewDiff('compras', [rec({numero:'1'}), rec({numero:'2'})], [rec({numero:'1'}), rec({numero:'2', total:1}), rec({numero:'3'})]);
  assert.deepEqual([p.nuevos, p.cambios, p.iguales, p.ausentes], [1,1,1,0]);
});
test('parseSIRE rechaza cabecera desconocida', () => {
  assert.ok(C.parseSIRE('a,b,c\n1,2,3', 'compras').errors.length > 0);
});
test('SIRE: sin cabecera oficial se rechaza (no hay lectura flexible)', () => {
  const t = 'Fecha Emision;Tipo Comprobante;Serie;Numero;RUC Proveedor;Razon Social;Base Imponible;IGV;Total;Moneda\n05/10/2026;01;F001;123;20100049181;PROVEEDOR SAC;100.00;18.00;118.00;PEN\n';
  assert.ok(C.parseSIRE(t, 'compras').errors.length);
});
test('Registro del sistema contable (Excel/CSV): cabeceras alternativas', () => {
  const aoa = [['REGISTRO DE COMPRAS'], ['RUC: 20603019343'], [], ['Fecha Emision', 'Tipo Comprobante', 'Serie', 'Numero', 'RUC Proveedor', 'Razon Social', 'Base Imponible', 'IGV', 'Total', 'Moneda'],
    [46300, '01', 'F001', 123, '20100049181', 'PROVEEDOR SAC', 100, 18, 118, 'PEN'], ['', '', '', '', '', '', '', '', '', '']];
  const r = C.parseTabular(aoa, 'compras');
  assert.equal(r.errors.length, 0); assert.equal(r.rows.length, 1); assert.equal(r.rows[0].total, 118); assert.equal(r.rows[0].ndoc, '20100049181');
  assert.equal(r.rows[0].serie, 'F001'); assert.ok(r.ruc['20603019343']); assert.equal(Object.keys(r.periodo).length, 1);
  const aoa2 = [['Fecha', 'Serie', 'Numero', 'Total', 'a', 'b']];
  assert.ok(C.parseTabular(aoa2, 'compras').errors.length);
});
