// Formato de los mensajes del bot de Telegram. Funciones puras (sin red ni base de datos) para poder probarlas.
// El «resumen ejecutivo» sale de REGLAS sobre el título del buzón: el agente nunca abre los mensajes, así que no se inventa
// contenido, plazos ni montos. Lo que no figura en el título se dice como tal.

export type Alerta = {
  id: string; empresa_id: string; identificador: string; tipo_documento: string | null; resumen: string | null; urgencia: string;
  plazo: string | null; fecha_notificacion: string | null; creada_en: string; leida: boolean; bandeja: string | null; telegram_enviado: boolean;
  texto?: string | null; extracto?: string | null; plazo_texto?: string | null; adjuntos?: string[] | null;
};
export type Empresa = { id: string; ruc: string; razon_social: string; conCredenciales: boolean; sinLeer: number };
export type Boton = { text: string; callback_data: string };
export type Teclado = Boton[][];
export type Salida = { texto: string; teclado: Teclado };

export const POR_PAGINA = 5;
export const URL_BUZON = 'https://e-menu.sunat.gob.pe/cl-ti-itmenu/MenuInternet.htm';

export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const corta = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function fechaLima(iso: string | null, conHora = false): string {
  if (!iso) return 'sin fecha';
  const d = new Date(iso); if (isNaN(d.getTime())) return 'sin fecha';
  const o: Intl.DateTimeFormatOptions = { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', year: 'numeric', ...(conHora ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}) };
  return new Intl.DateTimeFormat('es-PE', o).format(d).replace(',', '');
}

const MES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Set', 'Oct', 'Nov', 'Dic'];
export function periodo(t: string): string | null {
  let m = t.match(/\b(20\d{2})(0[1-9]|1[0-2])\b/);
  if (m) return `${MES[+m[2] - 1]} ${m[1]}`;
  m = t.match(/\b(0[1-9]|1[0-2])\s*[\/-]\s*(20\d{2})\b/);
  if (m) return `${MES[+m[1] - 1]} ${m[2]}`;
  return null;
}

export function numeroDocumento(t: string): string | null {
  const m = t.match(/N[°º]\s*:?\s*([\d-]{6,})/i) || t.match(/\bNo\.?\s*:?\s*([\d-]{6,})/i);
  return m ? m[1] : null;
}

// [patrón del título, tipo corto, de qué trata, qué conviene hacer]. El orden importa: gana la primera regla que coincide.
const REGLAS: [RegExp, string, string, string][] = [
  [/coactiv/i, 'Cobranza coactiva', 'Acto del procedimiento de cobranza coactiva: cobro forzoso de una deuda tributaria.', 'Revisarla con prioridad en el Buzón SOL; puede implicar medidas de cobranza.'],
  [/orden de pago/i, 'Orden de pago', 'SUNAT exige el pago de una deuda tributaria determinada.', 'Verificar la deuda y el plazo que indica el documento, y pagarla o impugnarla.'],
  [/multa|sanci[oó]n|resoluci[oó]n de multa/i, 'Multa / sanción', 'Sanción por una infracción tributaria.', 'Revisar la infracción, el monto y los plazos en el documento.'],
  [/determinaci[oó]n/i, 'Resolución de determinación', 'SUNAT determina una deuda o diferencia tributaria.', 'Revisar el documento y los plazos para reclamar o pagar.'],
  [/fiscaliz|carta inductiva|requerimiento/i, 'Fiscalización / requerimiento', 'SUNAT solicita información o documentos, o comunica una acción de control.', 'Abrirlo y atender lo solicitado: el plazo figura en el propio documento.'],
  [/inconsisten/i, 'Inconsistencias detectadas', 'SUNAT detectó diferencias entre su propuesta y lo declarado.', 'Comparar con lo declarado y sustentar o rectificar si corresponde.'],
  [/comunicaci[oó]n de deuda/i, 'Comunicación de deuda', 'SUNAT comunica una deuda registrada.', 'Revisar el detalle en el Buzón SOL y regularizar o sustentar.'],
  [/embargo|cobranza|baja de oficio/i, 'Acción de cobranza o baja', 'Comunicación sobre cobranza, embargo o baja de oficio.', 'Revisarla con prioridad en el Buzón SOL.'],
  [/esquela/i, 'Esquela', 'Comunicación formal de SUNAT.', 'Abrirla para ver su alcance y plazo.'],
  [/constancia de presentaci[oó]n/i, 'Constancia de presentación', 'SUNAT confirma que se presentó una declaración o formulario.', 'Guardar la constancia; no requiere acción si lo presentaste.'],
  [/\brvie\b|\brce\b/i, 'Registros RVIE / RCE', 'Aviso sobre la generación de los registros de ventas y compras.', 'Informativo; puede servir para revisar el periodo en el SIRE.'],
  [/propuesta del registro|propuesta.*(compras|ventas)/i, 'Propuesta de registros', 'SUNAT dejó a disposición su propuesta de compras y ventas.', 'Contrastarla con la contabilidad del periodo.'],
  [/subsidio|beneficio/i, 'Beneficio / subsidio', 'Comunicación sobre un beneficio o subsidio.', 'Informativo; verificar si aplica a la empresa.'],
  [/\bCCI\b|cuenta interbancari/i, 'Registro de CCI', 'SUNAT pide registrar o actualizar la cuenta interbancaria.', 'Informativo; actualizarla si corresponde.'],
  [/certificado digital|sistema de emisi|emisi[oó]n (de )?factura/i, 'Aviso de emisión electrónica', 'Aviso sobre comprobantes de pago electrónicos o certificado digital.', 'Informativo.'],
];

export function tributo(t: string): string | null {
  const v: string[] = [];
  if (/\bIGV\b/i.test(t)) v.push('IGV');
  if (/\bRENTA\b/i.test(t)) v.push('Renta');
  if (/\bONP\b/i.test(t)) v.push('ONP');
  if (/ess?alud/i.test(t)) v.push('EsSalud');
  if (/\b621\b/.test(t)) v.push('Formulario 621');
  if (/3800|beneficiario final/i.test(t)) v.push('Beneficiario final (FV3800)');
  if (/\brvie\b|\brce\b|registro de compras|registro de ventas/i.test(t)) v.push('Registros de compras y ventas');
  if (/detracc/i.test(t)) v.push('Detracciones');
  if (/percepci/i.test(t)) v.push('Percepciones');
  if (/retenci/i.test(t)) v.push('Retenciones');
  return v.length ? v.join(' · ') : null;
}

export type Ejecutivo = { tipo: string; trata: string; accion: string; tributo: string | null; periodo: string | null; numero: string | null };
export function ejecutivo(a: Alerta): Ejecutivo {
  const t = (a.resumen || a.tipo_documento || '').trim();
  const regla = REGLAS.find(([re]) => re.test(t));
  const codigoSolo = /^NOTIFICACION\s+DE\w+\s+No/i.test(t);
  return {
    tipo: regla ? regla[1] : codigoSolo ? 'Notificación (solo código)' : corta(a.tipo_documento || t || 'Mensaje', 70),
    trata: a.extracto ? a.extracto : regla ? regla[2] : codigoSolo ? 'SUNAT depositó un documento; el título solo trae su código y no dice de qué trata.' : a.bandeja === 'Notificaciones' ? 'Notificación de SUNAT con efecto legal desde su depósito.' : 'Mensaje de SUNAT; solo se conoce el título.',
    accion: regla ? regla[3] : a.bandeja === 'Notificaciones' ? 'Abrirla en el Buzón SOL: las notificaciones surten efecto desde su depósito.' : 'Abrirlo en el Buzón SOL para ver el contenido.',
    tributo: tributo(t), periodo: periodo(t), numero: numeroDocumento(t),
  };
}

const ICO_URG: Record<string, string> = { Alta: '🔴', Media: '🟠', Informativa: '🔵' };
const ICO_BAN = (b: string | null) => (b === 'Mensajes' ? '✉️ Mensaje' : '📥 Notificación');

const plazoLinea = (a: Alerta) => (a.plazo ? `\n   ⏰ <b>Plazo ${fechaLima(a.plazo)}</b>` : a.plazo_texto ? `\n   ⏰ <b>Plazo: ${esc(a.plazo_texto)}</b> (según el mensaje)` : '');

function lineaAlerta(a: Alerta, n: number): string {
  const e = ejecutivo(a);
  const meta = [e.tributo && `Tributo: ${esc(e.tributo)}`, e.periodo && `Periodo: ${esc(e.periodo)}`, e.numero && `N° ${esc(e.numero)}`].filter(Boolean).join(' · ');
  return `<b>${n}.</b> ${ICO_URG[a.urgencia] || '⚪'} <b>${esc(a.urgencia)}</b> · ${ICO_BAN(a.bandeja)} · ${fechaLima(a.fecha_notificacion)}${a.leida ? '' : ' 🆕'}\n`
    + `   <b>${esc(e.tipo)}</b>${meta ? '\n   ' + meta : ''}\n   ${esc(corta(e.trata, 230))}${plazoLinea(a)}${a.texto ? '' : '\n   <i>(texto aún sin leer)</i>'}`;
}

const nombreCorto = (e: Empresa, n = 28) => corta(e.razon_social, n);

export function menuEmpresas(emps: Empresa[]): Salida {
  if (!emps.length) return { texto: 'No hay empresas registradas en ContaPRo.', teclado: [] };
  const lineas = emps.map((e) => `• <b>${esc(e.razon_social)}</b> — RUC <code>${esc(e.ruc)}</code>${e.sinLeer ? ` · 🆕 ${e.sinLeer} sin leer` : ''}${e.conCredenciales ? '' : ' · ⚪ sin credenciales SOL'}`);
  const botones: Teclado = emps.map((e) => [{ text: `🏢 ${nombreCorto(e)} · ${e.ruc}${e.sinLeer ? ` (🆕${e.sinLeer})` : ''}`, callback_data: `e:${e.ruc}:r:0` }]);
  botones.push([{ text: '📚 Todas (recientes)', callback_data: 't:r' }, { text: '🆕 Todas (sin leer)', callback_data: 't:n' }]);
  return { texto: `<b>Tus empresas</b> (${emps.length})\nElige una para ver su buzón, o escribe un RUC.\n\n${lineas.join('\n')}`, teclado: botones };
}

export function listaEmpresa(emp: Empresa, filas: Alerta[], total: number, modo: 'r' | 'n', pag: number): Salida {
  const cab = `<b>${esc(emp.razon_social)}</b>\nRUC <code>${esc(emp.ruc)}</code> · ${modo === 'n' ? '🆕 Solo sin leer' : '🕒 Más recientes'}`;
  const tec: Teclado = [];
  if (!filas.length) {
    tec.push([{ text: modo === 'n' ? '🕒 Ver recientes' : '🆕 Ver sin leer', callback_data: `e:${emp.ruc}:${modo === 'n' ? 'r' : 'n'}:0` }]);
    if (emp.conCredenciales) tec.push([{ text: '🔄 Revisar el buzón ahora', callback_data: `rv:${emp.ruc}` }]);
    tec.push([{ text: '🏢 Empresas', callback_data: 'm' }]);
    const vacio = modo === 'n' ? 'No hay alertas sin leer.' : emp.conCredenciales ? 'Aún no hay alertas registradas para esta empresa.' : 'Esta empresa no tiene credenciales SOL en ContaPRo, así que el agente no revisa su buzón.';
    return { texto: `${cab}\n\n${vacio}`, teclado: tec };
  }
  const ini = pag * POR_PAGINA;
  const cuerpo = filas.map((a, i) => lineaAlerta(a, ini + i + 1)).join('\n\n');
  tec.push(filas.map((a, i) => ({ text: `🔎 ${ini + i + 1}`, callback_data: `d:${a.id}` })));
  const nav: Boton[] = [];
  if (pag > 0) nav.push({ text: '⬅ Anteriores', callback_data: `e:${emp.ruc}:${modo}:${pag - 1}` });
  if (ini + filas.length < total) nav.push({ text: 'Más ➡', callback_data: `e:${emp.ruc}:${modo}:${pag + 1}` });
  if (nav.length) tec.push(nav);
  const fila3: Boton[] = [{ text: modo === 'n' ? '🕒 Recientes' : '🆕 Sin leer', callback_data: `e:${emp.ruc}:${modo === 'n' ? 'r' : 'n'}:0` }];
  if (emp.conCredenciales) fila3.push({ text: '🔄 Revisar ahora', callback_data: `rv:${emp.ruc}` });
  tec.push(fila3, [{ text: '🏢 Empresas', callback_data: 'm' }]);
  return { texto: `${cab} · ${ini + 1}–${ini + filas.length} de ${total}\n\n${cuerpo}\n\nToca 🔎 para ver el detalle de un mensaje.`, teclado: tec };
}

export function detalle(a: Alerta, emp: Empresa | undefined): Salida {
  const e = ejecutivo(a);
  const f = [
    `${ICO_URG[a.urgencia] || '⚪'} <b>${esc(a.urgencia)}</b> · ${ICO_BAN(a.bandeja)}`,
    emp ? `<b>${esc(emp.razon_social)}</b> · RUC <code>${esc(emp.ruc)}</code>` : null,
    '',
    `<b>${esc(e.tipo)}</b>`,
    `<b>Título en SUNAT:</b> ${esc(a.resumen || a.tipo_documento || '(sin título)')}`,
    `<b>De qué trata:</b> ${esc(e.trata)}`,
    e.tributo ? `<b>Tributo:</b> ${esc(e.tributo)}` : null,
    e.periodo ? `<b>Periodo:</b> ${esc(e.periodo)}` : null,
    e.numero ? `<b>N° de documento:</b> <code>${esc(e.numero)}</code>` : null,
    `<b>Fecha de la notificación:</b> ${fechaLima(a.fecha_notificacion, true)} (hora de Lima)`,
    `<b>Plazo:</b> ${a.plazo ? fechaLima(a.plazo) : a.plazo_texto ? esc(a.plazo_texto) + ' (según el mensaje)' : a.texto ? 'el mensaje no indica un plazo' : 'no figura en el título; revisarlo en el documento'}`,
    a.adjuntos && a.adjuntos.length ? `<b>Adjuntos:</b> 📎 ${esc(a.adjuntos.slice(0, 4).join(', '))} (solo el nombre; ábrelos en el Buzón SOL)` : null,
    `<b>Qué conviene hacer:</b> ${esc(e.accion)}`,
    '',
    a.texto ? `<b>Texto del mensaje:</b>\n<blockquote expandable>${esc(corta(a.texto, 2300))}${a.texto.length > 2300 ? '\n(continúa en el Buzón SOL)' : ''}</blockquote>` : '<i>El texto de este mensaje aún no se ha leído; se completa con la acción «cargar-textos» del agente.</i>',
    '',
    `<b>Estado en ContaPRo:</b> ${a.leida ? 'leída' : '🆕 sin leer'} · Telegram ${a.telegram_enviado ? 'enviado' : 'pendiente'}`,
    `<b>Código interno:</b> <code>${esc(a.identificador)}</code>`,
    '',
    `<i>El resumen se arma con reglas sobre el título y el texto (no es un resumen de IA). Para ver adjuntos y el documento original, ábrelo en el <a href="${URL_BUZON}">Buzón SOL</a>.</i>`,
  ].filter((x) => x !== null) as string[];
  const tec: Teclado = [];
  tec.push([a.leida ? { text: '↩ Marcar como no leída', callback_data: `u:${a.id}` } : { text: '✅ Marcar como leída', callback_data: `l:${a.id}` }]);
  tec.push([{ text: '⬅ Volver a la lista', callback_data: emp ? `e:${emp.ruc}:r:0` : 'm' }, { text: '🏢 Empresas', callback_data: 'm' }]);
  return { texto: f.join('\n'), teclado: tec };
}

/** Una empresa dentro de «Todas»: cabecera + hasta 3 alertas + botones de detalle. */
export function bloqueTodas(emp: Empresa, filas: Alerta[], total: number, modo: 'r' | 'n'): Salida {
  const cab = `<b>${esc(emp.razon_social)}</b> · RUC <code>${esc(emp.ruc)}</code> · ${total} ${modo === 'n' ? 'sin leer' : 'alertas'}`;
  const cuerpo = filas.map((a, i) => lineaAlerta(a, i + 1)).join('\n\n');
  const tec: Teclado = [filas.map((a, i) => ({ text: `🔎 ${i + 1}`, callback_data: `d:${a.id}` }))];
  tec.push([{ text: total > filas.length ? `Ver las ${total} ➡` : 'Abrir empresa ➡', callback_data: `e:${emp.ruc}:${modo}:0` }]);
  return { texto: `${cab}\n\n${cuerpo}`, teclado: tec };
}

export function ayuda(): Salida {
  return {
    texto: '<b>Comandos</b>\n/empresas — lista tus empresas y elige una\n/todas — alertas de todas las empresas, agrupadas por RUC\n/ruc 20123456789 — alertas de una empresa (o escribe el RUC solo)\n/ayuda — esta ayuda\n\nCada mensaje trae un resumen y un botón 🔎 para ver el detalle.',
    teclado: [[{ text: '🏢 Empresas', callback_data: 'm' }, { text: '📚 Todas', callback_data: 't:r' }]],
  };
}
