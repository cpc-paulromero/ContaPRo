// Prueba del módulo Alertas SUNAT: orden descendente, dos bandejas, empresa amarrada al menú superior.
import assert from 'node:assert/strict';
const EMPS = [{ id: 'e1', ruc: '20111111111', razon_social: 'EMPRESA UNO' }, { id: 'e2', ruc: '20222222222', razon_social: 'EMPRESA DOS' }];
const ALERTAS = [
  { id: 'a1', empresa_id: 'e1', bandeja: 'Notificaciones', fecha_notificacion: '2026-01-05T15:00:00Z', creada_en: '2026-12-13T10:00:00Z', urgencia: 'Informativa', leida: false, resumen: 'NOT-ANTIGUA' },
  { id: 'a2', empresa_id: 'e1', bandeja: 'Notificaciones', fecha_notificacion: '2026-12-02T05:00:00Z', creada_en: '2026-12-13T10:00:01Z', urgencia: 'Alta', leida: true, resumen: 'NOT-RECIENTE' },
  { id: 'a3', empresa_id: 'e1', bandeja: 'Notificaciones', fecha_notificacion: '2026-06-01T15:00:00Z', creada_en: '2026-12-13T10:00:02Z', urgencia: 'Media', leida: false, resumen: 'NOT-MEDIA' },
  { id: 'a4', empresa_id: 'e1', bandeja: 'Mensajes', fecha_notificacion: '2026-12-08T20:10:33Z', creada_en: '2026-12-13T10:00:03Z', urgencia: 'Informativa', leida: false, resumen: 'MSG-UNO' },
  { id: 'a5', empresa_id: 'e2', bandeja: 'Notificaciones', fecha_notificacion: '2026-12-10T15:00:00Z', creada_en: '2026-12-13T10:00:04Z', urgencia: 'Alta', leida: false, resumen: 'OTRA-EMPRESA' },
];
globalThis.document = { hidden: true, getElementById: () => null };
globalThis.DB = { activa: '20111111111' };
globalThis.TAB = 'alertasN';
globalThis.render = () => {};
globalThis.Cloud = { enabled: true, logged: true, on() {},
  async select(tabla, q) {
    if (tabla === 'lmi_empresas') return EMPS;
    const m = /empresa_id=eq\.([^&]+)/.exec(q); assert.ok(m, 'la consulta debe filtrar por empresa en el servidor');
    assert.match(q, /order=fecha_notificacion\.desc\.nullslast/, 'orden por fecha del documento, descendente');
    return ALERTAS.filter((a) => a.empresa_id === m[1]);
  } };
await import(new URL('../js/alertas-sunat.js', import.meta.url).href);
const AL = globalThis.AlertasSunat;
const orden = (html) => [...html.matchAll(/(NOT-[A-Z]+|MSG-[A-Z]+|OTRA-EMPRESA)/g)].map((x) => x[1]);
AL.f.soloNo = false;
await AL.cargar(true);
let v = AL.view('Notificaciones');
assert.deepEqual(orden(v), ['NOT-RECIENTE', 'NOT-MEDIA', 'NOT-ANTIGUA'], 'orden descendente por fecha');
assert.ok(!v.includes('OTRA-EMPRESA'), 'no mezcla empresas');
assert.ok(!v.includes('Todas las empresas'), 'sin selector de empresa propio');
assert.ok(v.includes('EMPRESA UNO'), 'muestra la empresa activa');
v = AL.view('Mensajes'); assert.deepEqual(orden(v), ['MSG-UNO']);
assert.equal(AL.sinLeer('Notificaciones'), 2); assert.equal(AL.sinLeer('Mensajes'), 1);
AL.f.soloNo = true; assert.deepEqual(orden(AL.view('Notificaciones')), ['NOT-MEDIA', 'NOT-ANTIGUA']); AL.f.soloNo = false;
DB.activa = '20222222222';
AL.badge();
await new Promise((r) => setTimeout(r, 30));
v = AL.view('Notificaciones');
assert.deepEqual(orden(v), ['OTRA-EMPRESA']); assert.ok(v.includes('EMPRESA DOS'));
assert.equal(AL.objetivo(), 'e2', '«Revisar ahora» apunta a la empresa del menú');
DB.activa = '20999999999'; await AL.cargar(true);
assert.ok(AL.view('Notificaciones').includes('no está registrada'));
console.log('OK alertas: orden, bandejas, empresa amarrada');
process.exit(0);
