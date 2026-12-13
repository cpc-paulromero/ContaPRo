// Edge Function «buzon-descargar»: descarga bajo demanda de los adjuntos de una alerta del Buzón SOL, SOLO desde ContaPRo.
//
// Acciones (POST, JSON, con la sesión de la persona):
//   solicitar  {alerta_id, nombre}  → valida sesión + permiso de editor sobre la empresa de la alerta, registra la petición y pide al agente
//                                     que baje ESE archivo (el agente es quien entra a SOL; aquí nunca hay claves SOL).
//   estado     {alerta_id, nombre}  → estado de la petición (pendiente / en_proceso / listo / error / expirado).
//   url        {alerta_id, nombre}  → enlace firmado de 10 min para bajar el archivo, solo si está «listo» y vigente.
// Los archivos viven en el bucket PRIVADO «buzon-adjuntos» y se borran a las 24 h (el agente también limpia). Nada de esto va por Telegram.
//
// Secrets (los mismos de «buzon-revisar»): GITHUB_TOKEN_AGENTE; opcionales AGENTE_REPO, AGENTE_WORKFLOW, AGENTE_REF.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });

const URL_SB = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const TOKEN = Deno.env.get('GITHUB_TOKEN_AGENTE') ?? '';
const REPO = Deno.env.get('AGENTE_REPO') ?? 'cpc-paulromero/sunat-buzon-agente';
const WORKFLOW = Deno.env.get('AGENTE_WORKFLOW') ?? 'agente-pruebas.yml';
const REF = Deno.env.get('AGENTE_REF') ?? 'main';
const BUCKET = 'buzon-adjuntos';
const URL_VIGENCIA_S = 600;          // el enlace firmado dura 10 min
const REINTENTO_MS = 10 * 60 * 1000; // una petición «en marcha» no se repite antes de 10 min
const UUID = /^[0-9a-f-]{36}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'Método no permitido' }, 405);
  try {
    const authz = req.headers.get('Authorization');
    if (!authz) return json({ ok: false, error: 'Falta la sesión (Authorization).' }, 401);
    const userDb = createClient(URL_SB, ANON, { global: { headers: { Authorization: authz } }, auth: { persistSession: false } });
    const { data: u, error: eu } = await userDb.auth.getUser(authz.replace(/^Bearer\s+/i, ''));
    if (eu || !u?.user) return json({ ok: false, error: 'Sesión inválida o vencida. Inicia sesión de nuevo.' }, 401);

    const body = await req.json().catch(() => ({}));
    const accion = String(body.accion ?? '');
    const alertaId = String(body.alerta_id ?? '');
    const nombre = String(body.nombre ?? '');
    if (!UUID.test(alertaId)) return json({ ok: false, error: 'alerta_id inválido.' }, 400);
    if (!['solicitar', 'estado', 'url'].includes(accion)) return json({ ok: false, error: 'Acción no válida.' }, 400);

    // La alerta se lee CON LA SESIÓN DE LA PERSONA: la política de seguridad por fila solo la devuelve si es miembro de esa empresa.
    // Así no se puede pedir ni bajar el archivo de una alerta de otra empresa, aunque se conozca su id.
    const { data: al } = await userDb.from('lmi_alertas_sunat').select('id,empresa_id,adjuntos').eq('id', alertaId).maybeSingle();
    if (!al) return json({ ok: false, error: 'Alerta no encontrada o sin acceso.' }, 403);
    const adjuntos: string[] = Array.isArray(al.adjuntos) ? al.adjuntos : [];
    if (!nombre || !adjuntos.includes(nombre)) return json({ ok: false, error: 'Ese archivo no figura entre los adjuntos de la alerta.' }, 400);

    const admin = createClient(URL_SB, SERVICE, { auth: { persistSession: false } });
    await limpiarExpiradas(admin);

    const { data: fila } = await admin.from('lmi_descargas').select('*').eq('alerta_id', alertaId).eq('nombre', nombre).maybeSingle();
    const vigente = (f: any) => f?.estado === 'listo' && f.ruta && f.expira_en && new Date(f.expira_en).getTime() > Date.now();

    if (accion === 'estado') {
      if (!fila) return json({ ok: true, estado: 'ninguna' });
      return json({ ok: true, estado: vigente(fila) || fila.estado !== 'listo' ? fila.estado : 'expirado', detalle: fila.detalle ?? null, expira_en: fila.expira_en ?? null, nombre_original: fila.nombre_original ?? null });
    }

    if (accion === 'url') {
      if (!vigente(fila)) return json({ ok: false, codigo: 'no_disponible', error: 'El archivo ya no está disponible (se borra a las 24 h). Vuelve a pedirlo.' }, 404);
      const { data, error } = await admin.storage.from(BUCKET).createSignedUrl(fila.ruta, URL_VIGENCIA_S, { download: fila.nombre_original || nombre });
      if (error || !data) return json({ ok: false, error: 'No se pudo firmar la descarga.' }, 500);
      return json({ ok: true, url: data.signedUrl, vigencia_s: URL_VIGENCIA_S });
    }

    // ---- solicitar: pide al agente que baje ESE archivo ----
    const { data: puede, error: ep } = await userDb.rpc('lmi_puede_editar', { p_empresa: al.empresa_id });
    if (ep) return json({ ok: false, error: 'No se pudo validar el permiso.' }, 500);
    if (!puede) return json({ ok: false, error: 'No tienes permiso de editor sobre esta empresa.' }, 403);
    if (vigente(fila)) return json({ ok: true, estado: 'listo', mensaje: 'El archivo ya está listo.' });
    const enMarcha = fila && ['pendiente', 'en_proceso'].includes(fila.estado) && Date.now() - new Date(fila.actualizada_en).getTime() < REINTENTO_MS;
    if (enMarcha) return json({ ok: true, estado: fila.estado, mensaje: 'Ya se está preparando. Tarda de 1 a 3 minutos.' });

    if (!TOKEN) return json({ ok: false, codigo: 'sin_configurar', error: 'Falta configurar el token de GitHub (GITHUB_TOKEN_AGENTE) en esta función.' }, 503);
    const { data: cr } = await admin.from('lmi_credenciales').select('ruc').eq('empresa_id', al.empresa_id).maybeSingle();
    if (!cr?.ruc) return json({ ok: false, error: 'Esta empresa no tiene credenciales SOL registradas en ContaPRo.' }, 409);
    const ruc = String(cr.ruc);
    const { data: est } = await admin.from('lmi_agente_estado').select('estado,motivo').eq('ruc', ruc).maybeSingle();
    if (est?.estado === 'pausada') return json({ ok: false, codigo: 'pausada', error: `La empresa está pausada (${est.motivo ?? 'acceso fallido'}). Corrige las credenciales y reactívala.` }, 409);

    const ahora = new Date().toISOString();
    const { error: ei } = await admin.from('lmi_descargas').upsert(
      { alerta_id: alertaId, empresa_id: al.empresa_id, nombre, estado: 'pendiente', detalle: null, ruta: null, bytes: null, nombre_original: null, actualizada_en: ahora, expira_en: null },
      { onConflict: 'alerta_id,nombre' });
    if (ei) return json({ ok: false, error: 'No se pudo registrar la petición.' }, 500);

    const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'contapro-buzon-descargar', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: REF, inputs: { accion: 'descargar', ruc } }),
    });
    if (r.status !== 204) {
      await admin.from('lmi_descargas').update({ estado: 'error', detalle: `GitHub no aceptó la orden (HTTP ${r.status}).`, actualizada_en: new Date().toISOString() }).eq('alerta_id', alertaId).eq('nombre', nombre);
      return json({ ok: false, codigo: 'github', error: `GitHub no aceptó la orden (HTTP ${r.status}). Revisa el token y el nombre del flujo.` }, 502);
    }
    return json({ ok: true, estado: 'pendiente', mensaje: 'Preparando el archivo. Tarda de 1 a 3 minutos.' });
  } catch (e) {
    return json({ ok: false, error: (e as Error)?.message ?? String(e) }, 500);
  }
});

/** Borra del bucket lo vencido (24 h) y marca la fila; también da por fallidas las peticiones que llevan más de 30 min sin resolverse. */
async function limpiarExpiradas(admin: ReturnType<typeof createClient>) {
  const ahora = new Date().toISOString();
  const { data: venc } = await admin.from('lmi_descargas').select('id,ruta').eq('estado', 'listo').lt('expira_en', ahora).limit(200);
  if (venc?.length) {
    const rutas = venc.map((f: any) => f.ruta).filter(Boolean);
    if (rutas.length) await admin.storage.from(BUCKET).remove(rutas);
    await admin.from('lmi_descargas').update({ estado: 'expirado', ruta: null, actualizada_en: ahora }).in('id', venc.map((f: any) => f.id));
  }
  const corte = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  await admin.from('lmi_descargas').update({ estado: 'error', detalle: 'La petición no se completó a tiempo.', actualizada_en: ahora }).in('estado', ['pendiente', 'en_proceso']).lt('actualizada_en', corte);
}
