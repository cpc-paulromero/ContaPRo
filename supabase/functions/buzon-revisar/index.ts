// Edge Function «buzon-revisar»: botón «Revisar buzón ahora» de ContaPRo.
//
// Pide a GitHub que ejecute el agente SUNAT (flujo «ciclo») solo para UNA empresa. No toca SUNAT ni lee credenciales:
// solo valida permisos, aplica un enfriamiento y dispara el flujo. El token de GitHub vive únicamente en los Secrets de esta función.
//
// Secrets de la función (los crea la persona en el panel de Supabase, nunca en el chat):
//   GITHUB_TOKEN_AGENTE  token con permiso SOLO de «Actions: write» sobre el repositorio del agente
// Opcionales: AGENTE_REPO (def. cpc-paulromero/sunat-buzon-agente), AGENTE_WORKFLOW (def. agente-pruebas.yml), AGENTE_REF (def. main),
//             ENFRIAMIENTO_MIN (def. 10)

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
const ENFRIAMIENTO_MS = Number(Deno.env.get('ENFRIAMIENTO_MIN') ?? '10') * 60 * 1000;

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
    const empresaId = String(body.empresa_id ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(empresaId)) return json({ ok: false, error: 'empresa_id inválido.' }, 400);

    // 1) permiso: solo editores/admin de la empresa
    const { data: puede, error: ep } = await userDb.rpc('lmi_puede_editar', { p_empresa: empresaId });
    if (ep) return json({ ok: false, error: 'No se pudo validar el permiso.' }, 500);
    if (!puede) return json({ ok: false, error: 'No tienes permiso de editor sobre esta empresa.' }, 403);

    if (!TOKEN) return json({ ok: false, codigo: 'sin_configurar', error: 'Falta configurar el token de GitHub (GITHUB_TOKEN_AGENTE) en esta función.' }, 503);

    const admin = createClient(URL_SB, SERVICE, { auth: { persistSession: false } });

    // 2) la empresa debe tener credenciales SOL registradas (solo se lee el RUC; nunca la clave)
    const { data: cr } = await admin.from('lmi_credenciales').select('ruc').eq('empresa_id', empresaId).maybeSingle();
    if (!cr?.ruc) return json({ ok: false, error: 'Esta empresa no tiene credenciales SOL registradas en ContaPRo.' }, 409);
    const ruc = String(cr.ruc);

    // 3) estado del agente para ese RUC: pausada o en enfriamiento
    const { data: est } = await admin.from('lmi_agente_estado').select('estado,motivo,ultima_manual').eq('ruc', ruc).maybeSingle();
    if (est?.estado === 'pausada') return json({ ok: false, codigo: 'pausada', error: `La empresa está pausada (${est.motivo ?? 'acceso fallido'}). Corrige las credenciales y reactívala.` }, 409);
    if (est?.ultima_manual) {
      const falta = ENFRIAMIENTO_MS - (Date.now() - new Date(est.ultima_manual).getTime());
      if (falta > 0) return json({ ok: false, codigo: 'enfriamiento', espera_s: Math.ceil(falta / 1000), error: `Espera ${Math.ceil(falta / 60000)} min antes de volver a revisar esta empresa (evita inicios de sesión seguidos en SUNAT).` }, 429);
    }

    // 4) dispara el flujo de GitHub solo para ese RUC
    const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'contapro-buzon-revisar', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: REF, inputs: { accion: 'ciclo', ruc } }),
    });
    if (r.status !== 204) {
      const detalle = (await r.text().catch(() => '')).slice(0, 160);
      return json({ ok: false, codigo: 'github', error: `GitHub no aceptó la orden (HTTP ${r.status}). Revisa el token y el nombre del flujo.`, detalle }, 502);
    }
    await admin.from('lmi_agente_estado').upsert({ ruc, ultima_manual: new Date().toISOString() }, { onConflict: 'ruc' });
    return json({ ok: true, mensaje: 'Revisión en marcha. Las novedades aparecerán aquí en 1 a 3 minutos.' });
  } catch (e) {
    return json({ ok: false, error: (e as Error)?.message ?? String(e) }, 500);
  }
});
