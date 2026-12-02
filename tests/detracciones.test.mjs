import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const D = require('../js/detracciones.js');
const C = require('../js/conciliacion-core.js');
const H = 'Tipo de Cuenta,Numero de Cuenta,Numero Constancia,Periodo Tributario,RUC Proveedor,Nombre Proveedor,Tipo de Documento Adquiriente,Numero de Documento Adquiriente,Nombre/Razon Social del Adquiriente,Fecha Pago,Monto Deposito,Tipo Bien,Tipo Operacion,Tipo de Comprobante,Serie de Comprobante,Numero de Comprobante,Numero de pago de Detracciones,';
const csv = [H,
 '01,0001,111,202610,20100000001,PROVEEDOR UNO,6,20999999991,EMPRESA DEMO,05/10/2026,177.00,014,01,01,F001,00000010, ,',
 '01,0001,112,202610,20999999991,EMPRESA DEMO,6,20200000002,CLIENTE DOS,06/10/2026,100.00,037,01,01,E001,00000005, ,',
 'x,,,,,,,,,,,,,,,,,'].join('\r\n');
const RUC = '20999999991';
test('parse', () => { const p = D.parse(csv); assert.equal(p.rows.length, 2); assert.equal(p.bad, 1); assert.equal(p.rows[0].fp, '2026-10-05'); assert.equal(p.rows[0].m, 177); });
test('rechaza otros formatos', () => assert.ok(D.parse('a,b\n1,2').errors.length));
test('lado y fusión', () => { const r = D.parse(csv).rows; assert.equal(D.lado(r[0], RUC), 'compras'); assert.equal(D.lado(r[1], RUC), 'ventas'); const m = D.fusionar(r, r); assert.equal(m.st.iguales, 2); assert.equal(m.rows.length, 2); });
test('cruce compras: coincide, dif, sin registro', () => {
  const tasa = (c) => ({ '014': 10, '037': 12 }[c] ?? null);
  const cons = D.parse(csv).rows;
  const mk = (t) => C.mkRec('compras', { tipo: '01', serie: 'F001', numero: '10', ndoc: '20100000001', total: t, moneda: 'PEN', detr: '111' });
  let r = D.cruzar('compras', cons, [mk(1770)], RUC, tasa); assert.equal(r.items[0].st, 'ok');
  r = D.cruzar('compras', cons, [mk(2000)], RUC, tasa); assert.equal(r.items[0].st, 'dif');
  r = D.cruzar('compras', cons, [], RUC, tasa); assert.equal(r.items[0].st, 'sinreg');
});
test('plazo: 5.º día hábil del mes siguiente', () => {
  globalThis.window = globalThis; require('../js/maestros-semilla.js');
  const M = require('../js/maestros.js');
  assert.equal(D.plazo('202603', (a, m, n) => M.diaHabil(a, m, n)), '2026-04-09'); // 1-abr lun…, Jueves y Viernes Santo 2-3 abr
  assert.equal(D.plazo('202612', (a, m, n) => M.diaHabil(a, m, n)).slice(0, 7), '2027-01');
  assert.equal(D.plazo('', () => 'x'), '');
});
test('cruce ampliado: sin obligación, duplicadas, USD y similares', () => {
  const tasa = (c) => ({ '014': 10, '037': 12 }[c] ?? null), minDe = () => ({ v: 2000 });
  const cons = D.parse(csv).rows;
  const mk = (t, o) => C.mkRec('compras', Object.assign({ tipo: '01', serie: 'F001', numero: '10', ndoc: '20100000001', total: t, moneda: 'PEN', detr: '111' }, o || {}));
  let r = D.cruzar('compras', cons, [mk(1770)], RUC, tasa, null, { minDe }); assert.equal(r.items[0].st, 'sinoblig');
  r = D.cruzar('compras', cons, [mk(1772)], RUC, tasa, null, { tol: 0 }); assert.equal(r.items[0].st, 'ok'); // banda mínima ±0,51
  r = D.cruzar('compras', cons, [mk(100, { moneda: 'USD' })], RUC, tasa); assert.equal(r.items[0].st, 'usd');
  r = D.cruzar('compras', cons, [mk(100, { moneda: 'USD' })], RUC, tasa, null, { tcdef: 3.5 }); assert.equal(r.items[0].st, 'dif');
  const dup = cons.concat([Object.assign({}, cons[0], { c: '999', m: 0 })]);
  r = D.cruzar('compras', dup, [mk(1770)], RUC, tasa); assert.equal(r.items[0].dup, true); assert.equal(r.stats.dup, 1);
  const g = mk(1770, { numero: '11', detr: '555' });
  r = D.cruzar('compras', cons, [g], RUC, tasa); assert.equal(r.stats.sinreg, 1); assert.equal(r.pend.length, 1); assert.equal(r.similares.length, 1);
});
