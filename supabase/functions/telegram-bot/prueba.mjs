// Prueba local (sin Deno ni red):  node --experimental-strip-types supabase/functions/telegram-bot/prueba.mjs
import { manejar } from './bot.ts';
import * as F from './formato.ts';
import assert from 'node:assert/strict';

const E = [
  { id: 'e1', ruc: '20608485156', razon_social: "ROMA'S GRILL E.I.R.L.", conCredenciales: true, sinLeer: 2 },
  { id: 'e2', ruc: '20100000001', razon_social: 'EMPRESA SIN ALERTAS S.A.', conCredenciales: false, sinLeer: 0 },
];
const mk = (n, o) => ({ id: '00000000-0000-0000-0000-00000000000' + n, empresa_id: 'e1', identificador: 'N-' + n, tipo_documento: '', resumen: '', urgencia: 'Alta', plazo: null,
  fecha_notificacion: '2026-12-02T10:00:00-05:00', creada_en: '2026-12-12T00:00:00Z', leida: false, bandeja: 'Notificaciones', telegram_enviado: false, ...o });
const A = [
  mk(1, { resumen: 'Notificación de Resolución de Ejecución Coactiva N° 063-006-1528099 en Buzón Electrónico SOL', leida: false }),
  mk(2, { resumen: 'Notificación de Orden de Pago N° 063-001-2562649 en Buzón Electrónico SOL' }),
  mk(3, { bandeja: 'Mensajes', resumen: 'COMUNICACIÓN DE DEUDA IGV y/o RENTA MENSUAL', fecha_notificacion: '2026-12-01T09:00:00-05:00' }),
  mk(4, { bandeja: 'Mensajes', urgencia: 'Media', resumen: 'Generación de Registro RVIE Y RCE del período 202611', leida: true }),
  mk(5, { resumen: 'NOTIFICACION DE007301 No: 0630072305275' }),
  mk(6, { bandeja: 'Mensajes', urgencia: 'Alta', resumen: 'Inconsistencias entre la Propuesta de casillas SUNAT versus la declaración Formulario Virtual 621' }),
  mk(7, { bandeja: 'Mensajes', urgencia: 'Media', resumen: 'Constancia de Presentación FV3800 - Beneficiario Final', leida: true }),
];
let out, ed, cb, rev = [];
const deps = () => ({
  empresas: async () => E,
  alertas: async (eid, modo, pag, pp) => { const f = A.filter((a) => a.empresa_id === eid && (modo === 'r' || !a.leida)); return { filas: f.slice(pag * pp, pag * pp + pp), total: f.length }; },
  alerta: async (id) => A.find((a) => a.id === id) ?? null,
  marcarLeida: async (id, v = true) => { A.find((a) => a.id === id).leida = v; },
  revisar: async (ruc) => { rev.push(ruc); return { ok: true, mensaje: 'Revisión en marcha.' }; },
  enviar: async (s) => out.push(s), editar: async (id, s) => ed.push([id, s]), responderCallback: async (id, t) => cb.push([id, t]),
});
const msg = (text, chat = 7) => ({ message: { message_id: 1, chat: { id: chat }, text } });
const clic = (data, chat = 7) => ({ callback_query: { id: 'cb1', data, message: { message_id: 55, chat: { id: chat } } } });
const run = async (u) => { out = []; ed = []; cb = []; const r = await manejar(u, deps(), '7'); return r; };
const botones = (s) => s.teclado.flat().map((b) => b.callback_data).filter(Boolean);
const todos64 = (s) => s.teclado.flat().every((b) => new TextEncoder().encode(b.callback_data).length <= 64 && b.text.length > 0);

// seguridad
assert.equal(await run(msg('/empresas', 999)), 'ignorado'); assert.equal(out.length, 0);
assert.equal(await run(clic('m', 999)), 'ignorado');
// /empresas
assert.equal(await run(msg('/empresas')), 'empresas');
assert.ok(out[0].texto.includes("ROMA'S GRILL") && out[0].texto.includes('20608485156') && out[0].texto.includes('🆕 2'));
assert.ok(botones(out[0]).includes('e:20608485156:r:0') && botones(out[0]).includes('t:r') && botones(out[0]).includes('t:n') && todos64(out[0]));
// /empresas@MiBot y /start
assert.equal(await run(msg('/empresas@MiBot_bot')), 'empresas'); assert.equal(await run(msg('/start')), 'ayuda');
// RUC directo y /ruc
assert.equal(await run(msg('20608485156')), 'ruc'); const lista = out[0];
assert.equal(await run(msg('/ruc 20608485156')), 'ruc');
console.log('--- LISTA ---\n' + lista.texto.replace(/<[^>]+>/g, '') + '\nBOTONES: ' + JSON.stringify(lista.teclado.map((f) => f.map((b) => b.text))));
assert.ok(lista.texto.includes('Cobranza coactiva') && lista.texto.includes('Orden de pago') && lista.texto.includes('1–5 de 7'));
assert.ok(botones(lista).includes('e:20608485156:r:1') && botones(lista).filter((x) => x.startsWith('d:')).length === 5 && todos64(lista));
assert.equal(await run(msg('/ruc 123')), 'ruc-invalido');
await run(msg('20999999999')); assert.ok(out[0].texto.includes('No encontré'));
await run(msg('hola')); assert.ok(out[0].texto.includes('No entendí'));
// página 2, sin leer, sin alertas, sin credenciales
await run(clic('e:20608485156:r:1')); assert.equal(ed[0][0], 55); assert.ok(ed[0][1].texto.includes('6–7 de 7'));
await run(clic('e:20608485156:n:0')); assert.ok(ed[0][1].texto.includes('1–5 de 5'));
await run(clic('e:20100000001:r:0')); assert.ok(ed[0][1].texto.includes('no tiene credenciales') && !botones(ed[0][1]).some((x) => x.startsWith('rv:')));
// detalle
await run(clic('d:' + A[0].id)); const det = ed[0][1];
console.log('--- DETALLE ---\n' + det.texto.replace(/<[^>]+>/g, '') + '\nBOTONES: ' + JSON.stringify(det.teclado.map((f) => f.map((b) => b.text))));
assert.ok(det.texto.includes('063-006-1528099') && det.texto.includes('Buzón SOL') && !det.texto.includes('\n\n\n') && botones(det).includes('l:' + A[0].id));
// marcar leída
assert.equal(await run(clic('l:' + A[0].id)), 'leida'); assert.equal(A[0].leida, true); assert.ok(!botones(ed[0][1]).some((x) => x.startsWith('l:'))); assert.equal(cb[0][1], 'Marcada como leída');
// con texto: Telegram NUNCA muestra el texto completo, el extracto del cuerpo ni nombres de adjuntos; solo título, resumen por reglas y el plazo
A[2].texto = 'Estimada/o Contribuyente, le comunicamos que tiene una deuda. Debe pagar hasta el 20/12/2026 <urgente> & ya. CONTENIDO-SECRETO'; A[2].extracto = 'EXTRACTO-SECRETO del cuerpo.'; A[2].plazo = '2026-12-20'; A[2].adjuntos = ['Reporte-secreto.pdf'];
await run(clic('d:' + A[2].id)); const detTg = ed[0][1].texto;
assert.ok(detTg.includes('20/12/2026') && detTg.includes('no se envían por Telegram') && detTg.length < 4096);
for (const prohibido of ['CONTENIDO-SECRETO', 'EXTRACTO-SECRETO', 'Reporte-secreto', 'Texto del mensaje', 'Adjuntos', '<blockquote']) assert.ok(!detTg.includes(prohibido), 'no debe aparecer: ' + prohibido);
assert.ok(ed[0][1].teclado.flat().some((b) => b.url && b.url.includes('sunat.gob.pe')));
await run(clic('e:' + E[0].ruc + ':r:0')); for (const prohibido of ['CONTENIDO-SECRETO', 'EXTRACTO-SECRETO', 'Reporte-secreto']) assert.ok(!ed[0][1].texto.includes(prohibido), 'la lista no debe mostrar: ' + prohibido);
A[2].adjuntos = null;
A[2].texto = null; A[2].extracto = null; A[2].plazo = null;
assert.equal(await run(clic('l:' + A[2].id)), 'leida'); assert.equal(A[2].leida, true); assert.ok(botones(ed[0][1]).includes('u:' + A[2].id));
assert.equal(await run(clic('u:' + A[2].id)), 'no-leida'); assert.equal(A[2].leida, false); assert.equal(cb[0][1], 'Marcada como no leída'); assert.ok(botones(ed[0][1]).includes('l:' + A[2].id));
A[0].leida = false;
// notificación sólo con código y mensaje con periodo/tributo
await run(clic('d:' + A[4].id)); assert.ok(ed[0][1].texto.includes('solo trae su código'));
await run(clic('d:' + A[3].id)); assert.ok(ed[0][1].texto.includes('Nov 2026'));
await run(clic('d:' + A[2].id)); assert.ok(ed[0][1].texto.includes('IGV · Renta'));
// todas
assert.equal(await run(msg('/todas')), 'todas'); assert.ok(out.length === 2 && out[0].texto.includes("ROMA'S") && out[1].texto.includes('EMPRESA SIN ALERTAS'));
await run(clic('t:n')); assert.ok(out.at(-1).texto.includes('alertas sin leer'));
// revisar
assert.equal(await run(clic('rv:20608485156')), 'revisar'); assert.deepEqual(rev, ['20608485156']);
// callback con datos corruptos no rompe
await run(clic('d:xx')); assert.ok(ed[0][1].texto.includes('ya no existe'));
await run(clic('zzz')); assert.equal(cb.length, 1);
// errores internos → aviso, sin excepción
const mal = { ...deps(), empresas: async () => { throw new Error('boom'); } }; out = []; ed = [];
assert.equal(await manejar(msg('/empresas'), mal, '7'), 'error'); assert.ok(out[0].texto.includes('No pude completar'));
// todos los textos ≤ 4096
for (const t of [lista, det]) assert.ok(t.texto.length < 4096);
// resumen en alertas reales
for (const a of A) { const e = F.ejecutivo(a); console.log(a.bandeja.padEnd(14), '|', e.tipo.padEnd(30), '|', e.tributo ?? '-', '|', e.periodo ?? '-'); }
console.log('\nTODO OK');
