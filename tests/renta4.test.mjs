import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const R = require('../js/renta4.js');
const H = 'Fecha de Emisión|Tipo de Comprobante|Número|Estado|Tipo Doc. Emisor|Nro. Doc. Emisor|Apellidos y Nombres|Tipo de Renta|Gratuito|Descripción|Observación|Moneda|Renta Bruta|Impuesto a la Renta|Renta Neta|Neto Pendiente de Pago|';
const txt = [H,
 '05/10/2026|RHE|E001-61|NO ANULADO|1|10100000001|PERSONA UNO|Trabajo|NO|Servicio | con palote|-|SOLES|2000.00|160.00|1840.00|0.00|',
 '10/10/2026|RHE|E001-00062|NO ANULADO|1|10100000002|PERSONA DOS|Trabajo|NO|Asesoría|-|SOLES|1500.00|0.00|1500.00|1500.00|',
 '12/10/2026|RHE|E001-63|ANULADO|1|10100000003|PERSONA TRES|Trabajo|NO|x|-|SOLES|3000.00|240.00|2760.00|0.00|',
 '15/10/2026|RHE|E001-64|NO ANULADO|1|10100000004|PERSONA CUATRO|Trabajo|NO|y|-|SOLES|1500.01|0.00|1500.01|1500.01|',
 'basura'].join('\r\n');
test('parse: columnas, palotes en la descripción, doc normalizado y anulados', () => {
  const p = R.parse(txt); assert.equal(p.rows.length, 4); assert.equal(p.bad, 1);
  assert.equal(p.rows[0].desc, 'Servicio | con palote'); assert.equal(p.rows[1].doc, 'E001-62'); assert.equal(p.rows[2].anu, true); assert.equal(p.rows[0].anu, false);
  assert.equal(p.rows[0].bru, 2000); assert.equal(p.rows[0].f, '2026-10-05');
});
test('rechaza otros formatos', () => assert.ok(R.parse('a|b\n1|2').errors.length));
test('umbral: 1,500 exactos no retiene; 1,500.01 sí al 8 %', () => { assert.equal(R.retCalc(1500), 0); assert.equal(R.retCalc(1500.01), 120); assert.equal(R.retCalc(2000), 160); });
test('fusionar actualiza repetidos', () => {
  const a = R.parse(txt).rows, m = R.fusionar(a, a); assert.equal(m.st.iguales, 4);
  const b = a.map((r) => Object.assign({}, r)); b[0].anu = true; assert.equal(R.fusionar(a, b).st.cambiadas, 1);
});
test('sugerido: lo pagado según el TXT; sin pago no sugiere', () => {
  const rows = R.parse(txt).rows; assert.deepEqual(R.sugerido(rows[0]), { imp: 1840, fp: '2026-10-05' }); assert.equal(R.sugerido(rows[1]), null); assert.equal(R.sugerido(rows[2]), null);
});
test('análisis del mes por fecha de pago; diferidos; anulados excluidos', () => {
  const rows = R.parse(txt).rows, pagos = { [rows[0].k]: { fp: '2026-11-03', imp: 1840 }, [rows[3].k]: { fp: '2026-10-20', imp: 500 }, [rows[2].k]: { fp: '2026-11-03', imp: 1 } };
  let a = R.analizar(rows, pagos, '202611'); assert.equal(a.pagados.length, 1); assert.equal(a.retencion, 160); assert.equal(a.retTxt, 160);
  assert.equal(a.diferidos.length, 1); // el de 1,500 sin pago; el anulado no cuenta
  a = R.analizar(rows, pagos, '202610'); assert.equal(a.pagados.length, 1); assert.equal(a.retencion, 120); assert.ok(a.pagados[0].obs.some((o) => /parcial/.test(o)) && a.pagados[0].obs.some((o) => /correspondería/.test(o)));
  assert.deepEqual(R.periodos(rows, pagos), ['202611', '202610']);
});

test('desdePlanillas: recibos de Planillas PRo → filas y pagos de Renta 4.ª (período por fecha de pago)', () => {
  const ps = [{ ruc: '10123456789', nombre: 'PEREZ JUAN', recibos: [
    { tipo: 'R', serie: 'E001', numero: '61', fechaEmision: '2026-10-28', fechaPago: '2026-11-05', bruto: 2000, retencion: 160, neto: 1840, moneda: 'PEN', retIR: '1' },
    { tipo: 'R', serie: 'E001', numero: '62', fechaEmision: '2026-11-02', fechaPago: '2026-11-02', bruto: 1000, retencion: 0, neto: 1000, moneda: 'PEN' },
    { tipo: 'R', serie: 'E001', numero: '63', fechaEmision: '2026-11-03', fechaPago: '2026-11-03', bruto: 3000, retencion: 0, neto: 3000, moneda: 'PEN', retIR: '0' },
  ] }];
  const { rows, pagos } = R.desdePlanillas(ps);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].k, '10123456789|E001-61');
  assert.equal(pagos['10123456789|E001-61'].fp, '2026-11-05');
  const a = R.analizar(rows, pagos, '202611');
  assert.equal(a.pagados.length, 3);
  assert.equal(a.retencion, 160, 'solo el recibo > 1,500 con retención; el marcado sin retención IR no suma');
  assert.equal(R.analizar(rows, pagos, '202610').pagados.length, 0, 'el mes lo da la fecha de pago, no la de emisión');
});
test('desdePlanillas: sin recibos devuelve vacío', () => {
  assert.deepEqual(R.desdePlanillas([]), { rows: [], pagos: {} });
  assert.deepEqual(R.desdePlanillas(null), { rows: [], pagos: {} });
});
