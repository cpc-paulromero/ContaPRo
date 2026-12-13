// Edge Function «telegram-bot»: comandos interactivos del bot de Telegram para consultar las alertas del Buzón SOL guardadas en ContaPRo.
//
// Lee SOLO la base de datos de ContaPRo (alertas ya registradas por el agente): no entra a SUNAT ni toca credenciales.
// El botón «🔄 Revisar ahora» pide al agente (GitHub Actions) que revise esa empresa, igual que el botón de ContaPRo.
//
// Seguridad:
//  - Telegram firma cada llamada con el encabezado X-Telegram-Bot-Api-Secret-Token; aquí se valida (derivado del token del bot, sin secreto extra).
//  - Solo se atiende al chat TELEGRAM_CHAT_ID; cualquier otro chat se ignora en silencio.
//  - verify_jwt=false porque Telegram no envía JWT de Supabase; la validación anterior lo reemplaza.
//
// Secrets de la función (los crea la persona en el panel de Supabase, nunca en el chat):
//   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID           (obligatorios)
//   GITHUB_TOKEN_AGENTE                            (solo para «Revisar ahora»; el mismo de buzon-revisar)
// Opcionales: AGENTE_REPO, AGENTE_WORKFLOW, AGENTE_REF, ENFRIAMIENTO_MIN (como en buzon-revisar)

import { createClient } from 'npm:@supabase/supabase-js@2';
import { manejar, type Deps } from './bot.ts';
import type { Alerta, Empresa, Salida } from './formato.ts';

const URL_SB = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const BOT = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';
// quita espacios, saltos de línea y comillas que a veces se pegan junto con el valor
const CHAT = (Deno.env.get('TELEGRAM_CHAT_ID') ?? '').trim().replace(/^["']+|["']+$/g, '').trim();
const masc = (v: string) => (v.length <= 4 ? '*'.repeat(v.length) : v.slice(0, 2) + '*'.repeat(v.length - 4) + v.slice(-2)) + ` (${v.length} caracteres)`;
const GH = Deno.env.get('GITHUB_TOKEN_AGENTE') ?? '';
const REPO = Deno.env.get('AGENTE_REPO') ?? 'cpc-paulromero/sunat-buzon-agente';
const WORKFLOW = Deno.env.get('AGENTE_WORKFLOW') ?? 'agente-pruebas.yml';
const REF = Deno.env.get('AGENTE_REF') ?? 'main';
const ENFRIAMIENTO_MS = Number(Deno.env.get('ENFRIAMIENTO_MIN') ?? '10') * 60 * 1000;

const admin = createClient(URL_SB, SERVICE, { auth: { persistSession: false } });
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const secretoWebhook = async () => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('webhook:' + BOT)));

async function tg(metodo: string, cuerpo: Record<string, unknown>) {
  const r = await fetch(`https://api.telegram.org/bot${BOT}/${metodo}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) console.error('telegram', metodo, j.description ?? r.status);
  return j;
}
// Marca visible en cada mensaje cuando la función apunta al proyecto de PRUEBAS (ycmvobhbnfrzofezteha), para no confundirlo con producción.
const ES_PRUEBAS = URL_SB.includes('ycmvobhbnfrzofezteha');
// Botón «Abrir en ContaPRo» en el detalle de cada alerta (solo producción, salvo que se defina CONTAPRO_URL).
const URL_APP = (Deno.env.get('CONTAPRO_URL') ?? (ES_PRUEBAS ? '' : 'https://cpc-paulromero.github.io/ContaPRo/')).trim();
const conteclado = (s: Salida) => (URL_APP && s.texto.includes('Código interno') ? [[{ text: '🖥 Abrir en ContaPRo', url: URL_APP }], ...s.teclado] : s.teclado);
const marcado = (s: Salida) => ({ text: (ES_PRUEBAS ? '<b>🧪 PRUEBAS</b>\n' : '') + s.texto, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: conteclado(s) } });

const COLS = 'id,empresa_id,identificador,tipo_documento,resumen,urgencia,plazo,fecha_notificacion,creada_en,leida,bandeja,telegram_enviado,texto,plazo_texto';

const deps: Deps = {
  async empresas() {
    const { data: es, error } = await admin.from('lmi_empresas').select('id,ruc,razon_social').order('razon_social');
    if (error) throw error;
    const { data: cr } = await admin.from('lmi_credenciales').select('empresa_id');
    const { data: nl } = await admin.from('lmi_alertas_sunat').select('empresa_id').eq('leida', false).limit(5000);
    const conCred = new Set((cr ?? []).map((x: any) => x.empresa_id));
    const sin = new Map<string, number>();
    for (const r of nl ?? []) sin.set((r as any).empresa_id, (sin.get((r as any).empresa_id) ?? 0) + 1);
    return (es ?? []).map((e: any): Empresa => ({ id: e.id, ruc: e.ruc, razon_social: e.razon_social, conCredenciales: conCred.has(e.id), sinLeer: sin.get(e.id) ?? 0 }));
  },
  async alertas(empresaId, modo, pag, porPagina) {
    let q = admin.from('lmi_alertas_sunat').select(COLS, { count: 'exact' }).eq('empresa_id', empresaId);
    if (modo === 'n') q = q.eq('leida', false);
    const { data, count, error } = await q.order('fecha_notificacion', { ascending: false, nullsFirst: false }).order('creada_en', { ascending: false }).range(pag * porPagina, pag * porPagina + porPagina - 1);
    if (error) throw error;
    return { filas: (data ?? []) as Alerta[], total: count ?? 0 };
  },
  async alerta(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { data } = await admin.from('lmi_alertas_sunat').select(COLS).eq('id', id).maybeSingle();
    return (data as Alerta) ?? null;
  },
  async marcarLeida(id, leida = true) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return;
    await admin.from('lmi_alertas_sunat').update({ leida }).eq('id', id);
  },
  async revisar(ruc) {
    if (!GH) return { ok: false, mensaje: 'Falta configurar GITHUB_TOKEN_AGENTE en esta función.' };
    const { data: cr } = await admin.from('lmi_credenciales').select('ruc').eq('ruc', ruc).limit(1).maybeSingle();
    if (!cr?.ruc) return { ok: false, mensaje: 'Esta empresa no tiene credenciales SOL registradas en ContaPRo.' };
    const { data: est } = await admin.from('lmi_agente_estado').select('estado,motivo,ultima_manual').eq('ruc', ruc).maybeSingle();
    if (est?.estado === 'pausada') return { ok: false, mensaje: `La empresa está pausada (${est.motivo ?? 'acceso fallido'}). Corrige las credenciales en ContaPRo y reactívala.` };
    if (est?.ultima_manual) {
      const falta = ENFRIAMIENTO_MS - (Date.now() - new Date(est.ultima_manual).getTime());
      if (falta > 0) return { ok: false, mensaje: `Espera ${Math.ceil(falta / 60000)} min antes de volver a revisar esta empresa.` };
    }
    const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${GH}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'contapro-telegram-bot', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: REF, inputs: { accion: 'ciclo', ruc } }),
    });
    if (r.status !== 204) return { ok: false, mensaje: `GitHub no aceptó la orden (HTTP ${r.status}).` };
    await admin.from('lmi_agente_estado').upsert({ ruc, ultima_manual: new Date().toISOString() }, { onConflict: 'ruc' });
    return { ok: true, mensaje: 'Revisión en marcha. Tarda de 1 a 3 minutos; luego toca «Ver sin leer».' };
  },
  async enviar() {}, async editar() {}, async responderCallback() {},   // se reemplazan por solicitud (abajo)
};

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  if (!BOT || !CHAT) return new Response('sin configurar', { status: 503 });
  if (req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== await secretoWebhook()) return new Response('no autorizado', { status: 401 });
  let upd: any = null;
  try { upd = await req.json(); } catch { return new Response('ok'); }
  const msg = upd?.callback_query?.message ?? upd?.message;
  const chatId = msg?.chat?.id;
  if (String(chatId ?? '') !== CHAT) console.log('chat ignorado: llegó', String(chatId), '· configurado', masc(CHAT));   // el id de un chat no es secreto; el configurado va enmascarado
  const d: Deps = {
    ...deps,
    enviar: async (s) => { await tg('sendMessage', { chat_id: chatId, ...marcado(s) }); },
    editar: async (id, s) => {
      const j = await tg('editMessageText', { chat_id: chatId, message_id: id, ...marcado(s) });
      if (!j.ok && !/not modified/i.test(j.description ?? '')) await tg('sendMessage', { chat_id: chatId, ...marcado(s) });
    },
    responderCallback: async (id, texto) => { await tg('answerCallbackQuery', { callback_query_id: id, ...(texto ? { text: texto } : {}) }); },
  };
  try { await manejar(upd, d, CHAT); } catch (e) { console.error('webhook', String((e as Error)?.message ?? e)); }
  return new Response('ok');   // siempre 200: si no, Telegram reintenta el mismo mensaje una y otra vez
});
