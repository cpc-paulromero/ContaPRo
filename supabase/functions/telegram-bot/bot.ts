// Lógica del bot: recibe una actualización de Telegram y decide qué responder. No toca red ni base de datos directamente:
// todo pasa por `Deps`, de modo que se puede probar completa con datos simulados.
import * as F from './formato.ts';

export interface Deps {
  empresas(): Promise<F.Empresa[]>;
  alertas(empresaId: string, modo: 'r' | 'n', pag: number, porPagina: number): Promise<{ filas: F.Alerta[]; total: number }>;
  alerta(id: string): Promise<F.Alerta | null>;
  marcarLeida(id: string, leida?: boolean): Promise<void>;
  revisar(ruc: string): Promise<{ ok: boolean; mensaje: string }>;
  enviar(s: F.Salida): Promise<void>;
  editar(mensajeId: number, s: F.Salida): Promise<void>;
  responderCallback(id: string, texto?: string): Promise<void>;
}

const RE_RUC = /^\d{11}$/;

async function menu(d: Deps, edit?: number) {
  const s = F.menuEmpresas(await d.empresas());
  edit ? await d.editar(edit, s) : await d.enviar(s);
}

async function empresaPorRuc(d: Deps, ruc: string) {
  return (await d.empresas()).find((e) => e.ruc === ruc);
}

async function verEmpresa(d: Deps, ruc: string, modo: 'r' | 'n', pag: number, edit?: number) {
  const emp = await empresaPorRuc(d, ruc);
  if (!emp) {
    await d.enviar({ texto: `No encontré el RUC <code>${F.esc(ruc)}</code> entre tus empresas de ContaPRo.`, teclado: [[{ text: '🏢 Ver empresas', callback_data: 'm' }]] });
    return;
  }
  const { filas, total } = await d.alertas(emp.id, modo, pag, F.POR_PAGINA);
  const s = F.listaEmpresa(emp, filas, total, modo, pag);
  edit ? await d.editar(edit, s) : await d.enviar(s);
}

async function todas(d: Deps, modo: 'r' | 'n') {
  const emps = await d.empresas();
  const con: string[] = [], sin: string[] = [];
  for (const e of emps) {
    const { filas, total } = await d.alertas(e.id, modo, 0, 3);
    if (!total) { sin.push(e.razon_social); continue; }
    con.push(e.razon_social);
    await d.enviar(F.bloqueTodas(e, filas, total, modo));
  }
  const resumen = `<b>Resumen</b> · ${modo === 'n' ? 'alertas sin leer' : 'alertas recientes'}\n${con.length} empresa(s) con alertas.` + (sin.length ? `\nSin ${modo === 'n' ? 'alertas sin leer' : 'alertas'}: ${sin.map(F.esc).join(', ')}.` : '');
  await d.enviar({ texto: resumen, teclado: [[{ text: '🏢 Empresas', callback_data: 'm' }, { text: modo === 'n' ? '📚 Ver recientes' : '🆕 Solo sin leer', callback_data: modo === 'n' ? 't:r' : 't:n' }]] });
}

export async function manejar(upd: any, d: Deps, chatPermitido: string): Promise<string> {
  const cb = upd?.callback_query;
  const msg = cb ? cb.message : upd?.message;
  if (!msg || String(msg.chat?.id ?? '') !== String(chatPermitido)) return 'ignorado';   // solo responde a TU chat

  if (cb) {
    const [k, a, b, c] = String(cb.data ?? '').split(':');
    const mid: number = msg.message_id;
    try {
      if (k === 'm') await menu(d, mid);
      else if (k === 'e') await verEmpresa(d, a, b === 'n' ? 'n' : 'r', Math.max(0, parseInt(c ?? '0', 10) || 0), mid);
      else if (k === 't') await todas(d, a === 'n' ? 'n' : 'r');
      else if (k === 'd' || k === 'l' || k === 'u') {
        if (k === 'l') await d.marcarLeida(a, true);
        if (k === 'u') await d.marcarLeida(a, false);
        const al = await d.alerta(a);
        if (!al) await d.editar(mid, { texto: 'Esa alerta ya no existe.', teclado: [[{ text: '🏢 Empresas', callback_data: 'm' }]] });
        else {
          const emp = (await d.empresas()).find((e) => e.id === al.empresa_id);
          await d.editar(mid, F.detalle(al, emp));
        }
        if (k === 'l' || k === 'u') { await d.responderCallback(cb.id, k === 'l' ? 'Marcada como leída' : 'Marcada como no leída'); return k === 'l' ? 'leida' : 'no-leida'; }
      } else if (k === 'rv') {
        const r = await d.revisar(a);
        await d.responderCallback(cb.id, r.ok ? 'Revisión en marcha' : 'No se pudo iniciar');
        await d.enviar({ texto: (r.ok ? '🔄 ' : '⚠️ ') + F.esc(r.mensaje), teclado: r.ok ? [[{ text: '↻ Ver sin leer', callback_data: `e:${a}:n:0` }, { text: '🏢 Empresas', callback_data: 'm' }]] : [] });
        return 'revisar';
      }
    } catch (e) {
      await d.enviar({ texto: '⚠️ No pude completar la consulta. Inténtalo de nuevo en un momento.', teclado: [[{ text: '🏢 Empresas', callback_data: 'm' }]] });
      console.error('callback', String((e as Error)?.message ?? e));
      return 'error';
    } finally { if (k !== 'l' && k !== 'u' && k !== 'rv') await d.responderCallback(cb.id).catch(() => {}); }
    return 'callback:' + k;
  }

  const texto = String(msg.text ?? '').trim();
  try {
    const m = texto.match(/^\/(\w+)(?:@\w+)?\s*(.*)$/s);
    const cmd = m ? m[1].toLowerCase() : '';
    const arg = (m ? m[2] : texto).trim();
    if (cmd === 'start' || cmd === 'ayuda' || cmd === 'help') { await d.enviar(F.ayuda()); return 'ayuda'; }
    if (cmd === 'empresas' || cmd === 'menu') { await menu(d); return 'empresas'; }
    if (cmd === 'todas') { await todas(d, 'r'); return 'todas'; }
    if (cmd === 'ruc') {
      if (!RE_RUC.test(arg)) { await d.enviar({ texto: 'Escribe el RUC completo (11 dígitos), por ejemplo: <code>/ruc 20123456789</code>', teclado: [[{ text: '🏢 Ver empresas', callback_data: 'm' }]] }); return 'ruc-invalido'; }
      await verEmpresa(d, arg, 'r', 0); return 'ruc';
    }
    if (!cmd && RE_RUC.test(texto)) { await verEmpresa(d, texto, 'r', 0); return 'ruc'; }
    await d.enviar({ texto: 'No entendí. Usa /empresas, /todas o escribe un RUC de 11 dígitos. /ayuda muestra todo.', teclado: [[{ text: '🏢 Empresas', callback_data: 'm' }]] });
    return 'no-entendido';
  } catch (e) {
    await d.enviar({ texto: '⚠️ No pude completar la consulta. Inténtalo de nuevo en un momento.', teclado: [] });
    console.error('mensaje', String((e as Error)?.message ?? e));
    return 'error';
  }
}
