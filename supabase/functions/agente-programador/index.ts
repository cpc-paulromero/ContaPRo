// Programador del agente SUNAT. El cron de GitHub no se dispara en este repositorio, así que lo llama pg_cron (Supabase) a la hora exacta y esta función
// lanza el flujo de GitHub Actions por API (workflow_dispatch). Secrets: GITHUB_TOKEN_AGENTE; opcionales AGENTE_REPO, AGENTE_WORKFLOW, AGENTE_REF.
// Protección: la llamada lleva la clave pública (anon) y por eso la función NO obedece la hora de quien llama: solo lanza si el reloj de Lima cae
// dentro de la ventana de esa tarea y solo UNA vez por tarea y franja (tabla agente_programador_log). Sin esto, cualquiera con la clave pública podría lanzar ciclos.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const URL_SB = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const TOKEN = Deno.env.get('GITHUB_TOKEN_AGENTE') ?? '';
const REPO = Deno.env.get('AGENTE_REPO') ?? 'cpc-paulromero/sunat-buzon-agente';
const WORKFLOW = Deno.env.get('AGENTE_WORKFLOW_PROGRAMADOR') ?? 'agente-produccion.yml';   // producción: siempre el flujo de producción, salvo que se indique otro expresamente
const REF = Deno.env.get('AGENTE_REF') ?? 'main';

const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });

type Lima = { dia: number; h: number; m: number; fecha: string };
function ahoraLima(): Lima {
  const d = new Date(Date.now() - 5 * 3600 * 1000);            // Lima = UTC-5 todo el año (sin horario de verano)
  return { dia: d.getUTCDay(), h: d.getUTCHours(), m: d.getUTCMinutes(), fecha: d.toISOString().slice(0, 10) };
}
const LV = (t: Lima) => t.dia >= 1 && t.dia <= 5;

/** Tareas permitidas: acción del flujo, ¿corresponde ahora?, y la franja única (para no repetir). */
const TAREAS: Record<string, { accion: string; ahora: (t: Lima) => boolean; franja: (t: Lima) => string }> = {
  ciclo:                { accion: 'ciclo',               ahora: (t) => LV(t) && [10, 14, 18].includes(t.h) && t.m <= 14,           franja: (t) => `${t.fecha} ${t.h}` },
  'reintentar-fallidas': { accion: 'reintentar-fallidas', ahora: (t) => LV(t) && ((t.h >= 10 && t.h <= 19) && t.m >= 25 && t.m <= 44), franja: (t) => `${t.fecha} ${t.h}:30` },
  limpiar:              { accion: 'limpiar',             ahora: (t) => t.h === 3 && t.m >= 30 && t.m <= 50,                          franja: (t) => `${t.fecha}` },
  probar:               { accion: 'probar-config',       ahora: () => true,                                                            franja: (t) => `${t.fecha} ${t.h}:${Math.floor(t.m / 10)}` },   // solo para verificar el token y el flujo
};

Deno.serve(async (req) => {
  try {
    if (req.method !== 'POST') return json({ ok: false, error: 'POST' }, 405);
    const cuerpo = await req.json().catch(() => ({}));
    const nombre = String(cuerpo?.tarea ?? '');
    const t = TAREAS[nombre];
    if (!t) return json({ ok: false, error: 'tarea desconocida' }, 400);
    if (!TOKEN) return json({ ok: false, codigo: 'sin_configurar', error: 'Falta el secreto GITHUB_TOKEN_AGENTE.' }, 503);
    const lima = ahoraLima();
    if (!t.ahora(lima)) return json({ ok: true, lanzado: false, motivo: 'fuera de horario', lima: `${lima.fecha} ${lima.h}:${String(lima.m).padStart(2, '0')}` });

    const admin = createClient(URL_SB, SERVICE, { auth: { persistSession: false } });
    const franja = t.franja(lima);
    const { error: ei } = await admin.from('agente_programador_log').insert({ tarea: nombre, franja });
    if (ei) return json({ ok: true, lanzado: false, motivo: ei.code === '23505' ? 'ya lanzado en esta franja' : `registro: ${ei.message}` });

    const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'contapro-agente-programador', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: REF, inputs: { accion: t.accion } }),
    });
    if (r.status !== 204) {
      await admin.from('agente_programador_log').delete().eq('tarea', nombre).eq('franja', franja);   // permite reintentar en esta misma franja
      return json({ ok: false, lanzado: false, codigo: 'github', error: `GitHub no aceptó la orden (HTTP ${r.status}).` }, 502);
    }
    return json({ ok: true, lanzado: true, tarea: nombre, franja });
  } catch (e) {
    return json({ ok: false, error: (e as Error)?.message ?? String(e) }, 500);
  }
});
