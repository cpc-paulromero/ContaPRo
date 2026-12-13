/* Pestaña «Alertas SUNAT»: muestra las notificaciones del Buzón Electrónico SOL que inserta el agente externo en lmi_alertas_sunat.
   El navegador solo LEE y marca «leída» (único campo que la base le deja cambiar). No guarda ni pide claves SOL. */
(function (root) {
  'use strict';
  const AL = { filas: [], emps: [], cargado: false, cargando: false, error: '', hayMas: false, limite: 200, f: { emp: '', urg: '', band: '', soloNo: true }, rev: { enCurso: false, msg: '', ok: true } };
  const esc2 = (s) => (root.esc ? root.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const COL = { Alta: '#b91c1c', Media: '#b45309', Informativa: '#475569' };
  const nombreEmp = (id) => { const e = AL.emps.find((x) => x.id === id); return e ? e.razon_social + ' · RUC ' + e.ruc : 'Empresa'; };
  const rucDe = (id) => { const e = AL.emps.find((x) => x.id === id); return e ? e.ruc : ''; };

  AL.noLeidas = () => AL.filas.filter((a) => !a.leida);
  AL.badge = () => {
    const n = AL.noLeidas(), alta = n.some((a) => a.urgencia === 'Alta');
    return n.length ? ` <span id="alBadge" style="background:${alta ? '#b91c1c' : '#b45309'};color:#fff;border-radius:10px;padding:0 6px;font-size:11px">${n.length}</span>` : '<span id="alBadge"></span>';
  };
  function pintarBadge() { const b = document.getElementById('alBadge'); if (b) b.outerHTML = AL.badge(); }

  AL.cargar = async function (silencioso) {
    if (!root.Cloud || !Cloud.enabled || !Cloud.logged || AL.cargando) return;
    AL.cargando = true; AL.error = '';
    try {
      const [fs, es] = await Promise.all([
        Cloud.select('lmi_alertas_sunat', 'select=*&order=creada_en.desc&limit=' + AL.limite),
        Cloud.select('lmi_empresas', 'select=id,ruc,razon_social')]);
      AL.filas = fs || []; AL.emps = es || []; AL.cargado = true;
      AL.hayMas = AL.filas.length >= AL.limite;
    } catch (e) { AL.error = e.message; }
    AL.cargando = false; pintarBadge();
    if (!silencioso && (typeof TAB !== 'undefined' && TAB === 'alertas') && typeof render === 'function') render();
  };

  async function marcar(q, n) {
    try { await Cloud.actualizar('lmi_alertas_sunat', q, { leida: true }); await AL.cargar(true); if (typeof render === 'function') render(); }
    catch (e) { if (typeof toast === 'function') toast('No se pudo marcar: ' + e.message, 'err'); }
  }
  AL.leer = (id) => marcar('id=eq.' + encodeURIComponent(id));
  AL.leerTodas = () => {
    const ids = filtradas().filter((a) => !a.leida).map((a) => a.id); if (!ids.length) return;
    marcar('id=in.(' + ids.map(encodeURIComponent).join(',') + ')');
  };
  /* «Cargar más»: amplía el límite de lectura y vuelve a cargar (no borra lo ya cargado). */
  AL.masAlertas = async function () {
    if (AL.cargando) return;
    AL.limite += 200;
    await AL.cargar(false);
  };
  AL.filtro = (k, v) => { AL.f[k] = k === 'soloNo' ? !!v : v; if (typeof render === 'function') render(); };

  /* «Revisar buzón ahora»: pide al agente (vía función de Supabase → GitHub) que revise SOLO la empresa elegida. No toca SUNAT desde el navegador. */
  /* Empresa a revisar: la elegida en el filtro de esta pestaña o, si no hay, la empresa activa de la app (se busca por RUC). */
  AL.objetivo = () => {
    if (AL.f.emp) return AL.f.emp;
    const ruc = (typeof DB !== 'undefined' && DB && DB.activa) ? DB.activa : '';
    const e = AL.emps.find((x) => x.ruc === ruc);
    return e ? e.id : '';
  };
  AL.revisar = async function () {
    const id = AL.objetivo(); if (!id || AL.rev.enCurso) return;
    AL.rev = { enCurso: true, msg: 'Enviando la orden…', ok: true }; if (typeof render === 'function') render();
    try {
      const r = await Cloud.fn('buzon-revisar', { empresa_id: id });
      AL.rev = { enCurso: false, ok: true, msg: (r && r.mensaje) || 'Revisión en marcha. Las novedades aparecerán aquí en 1 a 3 minutos.' };
      [45, 90, 150, 210].forEach((s) => setTimeout(() => AL.cargar(false), s * 1000));
    } catch (e) { AL.rev = { enCurso: false, ok: false, msg: e.message || 'No se pudo enviar la orden.' }; }
    if (typeof render === 'function') render();
  };

  const ordUrg = { Alta: 0, Media: 1, Informativa: 2 };
  function filtradas() {
    return AL.filas.filter((a) => (!AL.f.emp || a.empresa_id === AL.f.emp) && (!AL.f.urg || a.urgencia === AL.f.urg) && (!AL.f.band || (a.bandeja || 'Notificaciones') === AL.f.band) && (!AL.f.soloNo || !a.leida))
      .sort((a, b) => (a.leida - b.leida) || (ordUrg[a.urgencia] - ordUrg[b.urgencia]) || String(b.creada_en).localeCompare(String(a.creada_en)));
  }
  const fmt = (s) => { if (!s) return ''; const d = new Date(s); return isNaN(d) ? String(s) : d.toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric' }); };

  AL.view = function () {
    if (!root.Cloud || !Cloud.logged) return '<div class="card"><div class="msg m-warn">Inicia sesión en la nube para ver las alertas.</div></div>';
    if (!AL.cargado && !AL.cargando) AL.cargar(false);
    if (!AL.cargado) return '<div class="card">' + (AL.error ? '<div class="msg m-err">' + esc2(AL.error) + '</div>' : 'Cargando alertas…') + '</div>';
    const fs = filtradas(), n = AL.noLeidas().length;
    const opE = AL.emps.filter((e) => AL.filas.some((a) => a.empresa_id === e.id)).map((e) => `<option value="${e.id}" ${AL.f.emp === e.id ? 'selected' : ''}>${esc2(e.razon_social)}</option>`).join('');
    let h = `<div class="card"><h2>Alertas del Buzón SOL <span class="muted small">· ${n} sin leer</span></h2>
      <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">
        <select onchange="AlertasSunat.filtro('emp',this.value)"><option value="">Todas las empresas</option>${opE}</select>
        <select onchange="AlertasSunat.filtro('band',this.value)"><option value="">Notificaciones y Mensajes</option>${['Notificaciones', 'Mensajes'].map((b) => `<option ${AL.f.band === b ? 'selected' : ''}>${b}</option>`).join('')}</select>
        <select onchange="AlertasSunat.filtro('urg',this.value)"><option value="">Toda urgencia</option>${['Alta', 'Media', 'Informativa'].map((u) => `<option ${AL.f.urg === u ? 'selected' : ''}>${u}</option>`).join('')}</select>
        <label class="small"><input type="checkbox" ${AL.f.soloNo ? 'checked' : ''} onchange="AlertasSunat.filtro('soloNo',this.checked)"> solo sin leer</label>
        <button class="b" onclick="AlertasSunat.leerTodas()" ${fs.some((a) => !a.leida) ? '' : 'disabled'}>Marcar visibles como leídas</button>
        <button class="b" onclick="AlertasSunat.cargar(false)">Actualizar</button>
        <button class="b" id="alRevisar" onclick="AlertasSunat.revisar()" ${AL.objetivo() && !AL.rev.enCurso ? '' : 'disabled'} title="${AL.objetivo() ? 'Pide al agente que revise ahora el buzón de: ' + esc2(nombreEmp(AL.objetivo())) : 'Elige una empresa (arriba o en el filtro)'}">${AL.rev.enCurso ? 'Enviando…' : '🔄 Revisar buzón ahora'}</button></div>
      ${AL.rev.msg ? `<div class="msg ${AL.rev.ok ? 'm-ok' : 'm-warn'}" style="margin-top:8px">${esc2(AL.rev.msg)}</div>` : ''}
      <p class="muted small">Las alertas las registra el agente del Buzón Electrónico SOL. Aquí solo se leen; las claves SOL no se guardan en la app. <span title="Versión del módulo cargada en este navegador">· módulo v20261213b</span></p></div>`;
    const pie = AL.hayMas ? `<div class="card" style="text-align:center"><button class="b" onclick="AlertasSunat.masAlertas()" ${AL.cargando ? 'disabled' : ''}>${AL.cargando ? 'Cargando…' : 'Cargar más alertas'}</button> <span class="muted small">· mostrando ${AL.filas.length} alertas</span></div>` : '';
    if (!fs.length) return h + '<div class="card muted">No hay alertas con este filtro.</div>' + pie;
    h += fs.map((a) => `<div class="card" style="border-left:5px solid ${COL[a.urgencia] || '#475569'};${a.leida ? 'opacity:.6' : ''}">
      <div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start">
        <div style="min-width:0"><b style="color:${COL[a.urgencia]}">${esc2(a.urgencia)}</b> · <span class="muted small" style="border:1px solid #cbd5e1;border-radius:6px;padding:0 5px">${a.bandeja === 'Mensajes' ? '✉️ Mensaje' : '📥 Notificación'}</span> ${esc2(nombreEmp(a.empresa_id))}${a.tipo_documento ? ' · ' + esc2(a.tipo_documento) : ''}
          <div class="muted small">${a.fecha_notificacion ? 'Notificada ' + fmt(a.fecha_notificacion) + ' · ' : ''}${a.plazo ? '<b>Plazo ' + fmt(a.plazo) + '</b> · ' : ''}${a.telegram_enviado ? 'Telegram ✔' : 'Telegram pendiente'}</div></div>
        ${a.leida ? '<span class="muted small">leída</span>' : `<button class="b" onclick="AlertasSunat.leer('${a.id}')">Marcar leída</button>`}</div>
      <div style="white-space:pre-wrap;margin-top:6px">${esc2(a.resumen)}</div>
      ${a.extracto ? `<div style="margin-top:6px;white-space:pre-wrap">📝 ${esc2(a.extracto)}</div>` : ''}
      ${a.plazo_texto && !a.plazo ? `<div class="small" style="margin-top:4px">⏰ <b>Plazo: ${esc2(a.plazo_texto)}</b> <span class="muted">(según el mensaje)</span></div>` : ''}
      ${a.texto ? `<details style="margin-top:6px"><summary class="small" style="cursor:pointer">Ver el texto completo del mensaje</summary><div style="white-space:pre-wrap;margin-top:6px;font-size:13px;max-height:320px;overflow:auto;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px">${esc2(a.texto)}</div>${(a.adjuntos || []).length ? `<div class="muted small" style="margin-top:4px">📎 ${esc2(a.adjuntos.join(', '))} (ábrelos en el Buzón SOL)</div>` : ''}</details>` : ''}</div>`).join('');
    return h + pie;
  };

  /* aviso en «Inicio» de la empresa activa: alertas de urgencia Alta sin leer */
  AL.avisoEmpresa = function (ruc) {
    if (!AL.cargado || !ruc) return '';
    const n = AL.filas.filter((a) => !a.leida && a.urgencia === 'Alta' && rucDe(a.empresa_id) === ruc).length;
    return n ? `<div class="card"><div class="msg m-err">🔔 ${n} alerta${n > 1 ? 's' : ''} de urgencia <b>Alta</b> sin leer del Buzón SOL para esta empresa. <button class="b" onclick="A.tab('alertas')">Ver alertas</button></div></div>` : '';
  };

  root.AlertasSunat = AL;
  if (root.Cloud) Cloud.on(() => { if (Cloud.logged) AL.cargar(true).then(() => { if ((typeof TAB !== 'undefined' && TAB === 'inicio') && typeof render === 'function') render(); }); else { AL.filas = []; AL.cargado = false; pintarBadge(); } });
  setInterval(() => { if (!document.hidden) AL.cargar(true); }, 90000);
  setTimeout(() => { if (root.Cloud && Cloud.logged) AL.cargar(true).then(() => { if ((typeof TAB !== 'undefined' && TAB === 'inicio') && typeof render === 'function') render(); }); }, 1500);
})(typeof window !== 'undefined' ? window : globalThis);
