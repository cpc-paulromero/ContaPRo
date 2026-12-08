import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../js/conciliacion-core.js');
const CS = require('../js/copiar-sire.js');
const RUC = '20607791971';
const HDR = 'RUC|Apellidos Nombres/ Razón Social|Periodo|CAR SUNAT|Fecha de emisión|Fecha Vcto/Pago|Tipo CP/Doc.|Serie del CDP|Año|Nro CP o Doc. Nro Inicial (Rango)|Nro Final (Rango)|Tipo Doc Identidad|Nro Doc Identidad|Apellidos Nombres/ Razón Social|BI Gravado DG|IGV / IPM DG|BI Gravado DGNG|IGV / IPM DGNG|BI Gravado DNG|IGV / IPM DNG|Valor Adq. NG|ISC|ICBPER|Otros Trib/ Cargos|Total CP|Moneda|Tipo de Cambio|Fecha Emisión Doc Modificado|Tipo CP Modificado|Serie CP Modificado|COD. DAM O DSI|Nro CP Modificado|Clasif de Bss y Sss|ID Proyecto Operadores|PORCENTAJE Participacion|IMB|CAR Orig/ Ind E o I|Detracción|Tipo de Nota|Est. Comp.|Incal';
const linea = (ser, nro, ruc, dg, igv, dgng, igvng, tot) => [RUC, 'EMP', '202611', '', '24/11/2026', '', '01', ser, '', nro, '', '6', ruc, 'PROV ' + ruc, dg, igv, dgng, igvng, '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', tot, 'PEN', '1.000', '', '', '', '', '', '', '', '', '', '', '', '', '1', '0'].join('|');
const txt = [HDR, linea('E001', '28', '20616193601', '135.59', '24.41', '0.00', '0.00', '160.00'), linea('F002', '00000015', '20100049181', '100.00', '18.00', '50.00', '9.00', '177.00')].join('\n');

test('copiar compras: conserva DG/DGNG y todos los campos del comprobante', () => {
  const res = C.parseSIRE(txt, 'compras'); assert.equal(res.rows.length, 2);
  const f = CS.filaCompra(res.rows[1], RUC, '202611');
  assert.equal(f['tipo cp/doc.'], '01'); assert.equal(f['serie del cdp'], 'F002'); assert.equal(f['nro cp o doc. nro inicial (rango)'], '00000015');
  assert.equal(f['fecha de emisión'], '24/11/2026'); assert.equal(f['nro doc identidad'], '20100049181');
  assert.equal(f['bi gravado dg'], '100.00'); assert.equal(f['bi gravado dgng'], '50.00'); assert.equal(f['igv / ipm dgng'], '9.00'); assert.equal(f['total cp'], '177.00');
  assert.equal(f.ruc, RUC); assert.equal(f.periodo, '202611');
});
test('copiar sin desglose (cargas antiguas): todo a DG sin perder el total', () => {
  const r = C.mkRec('compras', { tipo: '1', serie: 'F001', numero: '5', ndoc: '20100049181', fecha: '2026-11-03', total: '118', biDG: '100', igvDG: '18' }); delete r.cmp;
  const f = CS.filaCompra(r, RUC, '202611'); assert.equal(f['bi gravado dg'], '100.00'); assert.equal(f['total cp'], '118.00');
});
test('regla de exportación: ContaSis vacío → todos; con registro → solo los que faltan', () => {
  const res = C.parseSIRE(txt, 'compras');
  const comps = res.rows.map((r) => ({ tipo: r.tipo, serie: r.serieRaw, nro: r.numRaw, ruc: r.ndoc }));
  const vacio = CS.erpLlaves([], RUC); assert.equal(vacio, null);
  assert.equal(CS.aExportar(comps, vacio).lista.length, 2);
  // ContaSis ya tiene el comprobante F002-15 (con ceros distintos y otro período)
  const erpRows = [C.mkRec('compras', { tipo: '01', serie: 'F002', numero: '15', ndoc: '20100049181', fecha: '2026-10-30', total: '177' })];
  const set = CS.erpLlaves([{ periodo: '202610', fileName: 'x', loadedAt: 1, rows: erpRows }], RUC);
  const x = CS.aExportar(comps, set);
  assert.equal(x.modo, 'faltantes'); assert.equal(x.lista.length, 1); assert.equal(x.lista[0].serie, 'E001'); assert.equal(x.yaEnErp.length, 1);
});
test('copiar ventas: columnas del Registro de Ventas', () => {
  const r = C.mkRec('ventas', { tipo: '1', serie: 'F001', numero: '1', ndoc: '20100049181', nombre: 'CLI', fecha: '2026-11-05', total: '118', base: '100', igv: '18', moneda: 'PEN' });
  const f = CS.filaVenta(r); assert.equal(f.tipo, '01'); assert.equal(f.bi, '100.00'); assert.equal(f.igv, '18.00'); assert.equal(f.total, '118.00'); assert.equal(f.fecha, '05/11/2026'); assert.equal(f.ruc, '20100049181');
});
test('migrar: lo guardado en el Registro (SIRE) vuelve a ser comprobante normalizado idéntico', () => {
  const res = C.parseSIRE(txt, 'compras');
  for (const r of res.rows) {
    const fila = CS.filaCompra(r, RUC, '202611'), r2 = CS.recDeFila('compras', fila);
    assert.equal(C.keyOf('compras', r2), C.keyOf('compras', r)); assert.equal(r2.total, r.total); assert.equal(r2.base, r.base); assert.equal(r2.igv, r.igv); assert.equal(r2.fecha, r.fecha);
  }
  const v = C.mkRec('ventas', { tipo: '1', serie: 'F001', numero: '1', ndoc: '20100049181', fecha: '2026-11-05', total: '118', base: '100', igv: '18' });
  const v2 = CS.recDeFila('ventas', CS.filaVenta(v)); assert.equal(C.keyOf('ventas', v2), C.keyOf('ventas', v)); assert.equal(v2.total, 118);
});
test('soloSire: solo si todo lo guardado viene del SIRE', () => {
  const b = (f) => ({ compras: [{}], log: f.map((x) => ({ tipo: 'compras', fuente: x })) });
  assert.equal(CS.soloSire(b(['SIRE RCE (libro 080400)']), 'compras'), true);
  assert.equal(CS.soloSire(b(['SIRE RCE (libro 080400)', 'PLE 8.1 (libro 080100)']), 'compras'), false);
  assert.equal(CS.soloSire(null, 'compras'), false);
});

test('Ventas: la copia del RVIE vale como un registro de ContaSis (ida y vuelta del Excel y edición de correlativo)', () => {
  const K = require('../js/conciliacion-core.js');
  const rvie = ['RUC', 'x'].length && K.mkRec('ventas', { tipo: '01', serie: 'F001', numero: '7', fecha: '05/10/2026', tdoc: '6', ndoc: '20555555551', nombre: 'CLIENTE SAC', base: '100.00', igv: '18.00', total: '118.00', moneda: 'PEN', tc: '1.000' });
  const erp = CopSire.erpDesdeSire([rvie]);
  assert.equal(erp.rows.length, 1); assert.notEqual(erp.rows[0], rvie);
  const x = CopSire.editarCorrelativo(erp.rows[0], null, '0008');
  assert.equal(x.num, '8'); assert.equal(x.numRaw, '0008'); assert.equal(x.serie, 'F001');
  assert.throws(() => CopSire.editarCorrelativo(erp.rows[0], '', '1'));
  const aoa = CopSire.filasVentas([x]);
  const res = K.parseTabular(aoa, 'ventas');
  assert.equal(res.errors.length, 0);
  const y = res.rows[0];
  assert.deepEqual([y.tipo, y.serie, y.num, y.ndoc, y.base, y.igv, y.total, y.fecha], ['01', 'F001', '8', '20555555551', 100, 18, 118, '2026-10-05']);
});

test('Vista SUNAT: orden de columnas y totales sin error de coma flotante', () => {
  const V = require('../js/vista-sunat.js');
  const mk = (n, b, i) => C.mkRec('ventas', { tipo: '01', serie: 'F001', numero: String(n), fecha: '05/10/2026', tdoc: '6', ndoc: '20555555551', nombre: 'CLI', base: b, igv: i, total: (+b + +i).toFixed(2), moneda: 'PEN' });
  const recs = [mk(1, '0.10', '0.02'), mk(2, '0.20', '0.04'), mk(3, '100.10', '18.02')];
  const f = V.filas('ventas', recs, '202610');
  const cab = V.COLS.ventas.map((c) => c[1]);
  assert.ok(cab.indexOf('Fecha emisión') < cab.indexOf('Tipo CP') && cab.indexOf('Tipo CP') < cab.indexOf('Base imponible gravada') && cab.indexOf('Base imponible gravada') < cab.indexOf('Total CP'));
  assert.deepEqual(V.COLS.ventas.map((c) => c[0]), [...V.COLS.ventas.map((c) => c[0])].sort((a, b) => a - b));
  assert.deepEqual(V.COLS.compras.map((c) => c[0]), [...V.COLS.compras.map((c) => c[0])].sort((a, b) => a - b));
  const t = V.totales('ventas', f), j = (k) => V.COLS.ventas.findIndex((c) => c[2] === k);
  assert.equal(t[j('base')], 100.4); assert.equal(t[j('igv')], 18.08); assert.equal(t[j('total')], 118.48);
  assert.equal(t[0], null);
});
