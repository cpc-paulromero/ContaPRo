/* Pestaña «Alertas SUNAT»: muestra las notificaciones del Buzón Electrónico SOL que inserta el agente externo en lmi_alertas_sunat.
   El navegador solo LEE y marca «leída» (único campo que la base le deja cambiar). No guarda ni pide claves SOL. */
(function (root) {
  'use strict';
  const AL = { filas: [], emps: [], cargado: false, cargando: false, error: '', hayMas: false, limite: 200, ya: null, f: { urg: '', soloNo: true }, rev: { enCurso: false, msg: '', ok: true }, dl: {} };
  const esc2 = (s) => (root.esc ? root.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const COL = { Alta: '#b91c1c', Media: '#b45309', Informativa: '#475569' };
  const nombreEmp = (id) => { const e = AL.emps.find((x) => x.id === id); return e ? e.razon_social + ' · RUC ' + e.ruc : 'Empresa'; };
  /* La empresa de esta vista es SIEMPRE la elegida en el menú superior (DB.activa = RUC); aquí no hay selector propio. */
  const rucActivo = () => ((typeof DB !== 'undefined' && DB && DB.activa) ? DB.activa : '');
  const empActiva = () => AL.emps.find((x) => x.ruc === rucActivo()) || null;
  const BANDEJAS = { Notificaciones: 'Notificaciones', Mensajes: 'Mensajes' };
  const rucDe = (id) => { const e = AL.emps.find((x) => x.id === id); return e ? e.ruc : ''; };

  AL.noLeidas = () => AL.filas.filter((a) => !a.leida);
  AL.sinLeer = (b) => AL.filas.filter((a) => !a.leida && (a.bandeja || 'Notificaciones') === b).length;
  AL.badge = () => {
    if (AL.cargado && !AL.cargando && AL.ya !== rucActivo()) setTimeout(() => AL.cargar(true), 0);   // cambió la empresa del menú: recarga
    const n = AL.noLeidas(), alta = n.some((a) => a.urgencia === 'Alta');
    return n.length ? ` <span id="alBadge" style="background:${alta ? '#b91c1c' : '#b45309'};color:#fff;border-radius:10px;padding:0 6px;font-size:11px">${n.length}</span>` : '<span id="alBadge"></span>';
  };
  function pintarBadge() { const b = document.getElementById('alBadge'); if (b) b.outerHTML = AL.badge(); }

  AL.cargar = async function (silencioso) {
    if (!root.Cloud || !Cloud.enabled || !Cloud.logged || AL.cargando) return;
    AL.cargando = true; AL.error = '';
    const ruc = rucActivo();
    if (AL.ya !== ruc) { AL.limite = 200; AL.filas = []; AL.hayMas = false; }
    try {
      AL.emps = (await Cloud.select('lmi_empresas', 'select=id,ruc,razon_social')) || [];
      const e = AL.emps.find((x) => x.ruc === ruc);
      if (e) {
        const fs = await Cloud.select('lmi_alertas_sunat', 'select=*&empresa_id=eq.' + encodeURIComponent(e.id) + '&order=fecha_notificacion.desc.nullslast,creada_en.desc&limit=' + AL.limite);
        AL.filas = fs || []; AL.hayMas = AL.filas.length >= AL.limite;
        try {   // restaura el estado de las descargas vigentes (listas o en preparación)
          const ds = (await Cloud.select('lmi_descargas', 'select=alerta_id,nombre,estado,detalle,expira_en,nombre_original&empresa_id=eq.' + encodeURIComponent(e.id) + '&estado=in.(pendiente,en_proceso,listo,error)')) || [];
          ds.forEach((d) => { const k = d.alerta_id + '|' + d.nombre, a = AL.dl[k]; if (a && a.activo) return;
            if (d.estado === 'listo' && d.expira_en && new Date(d.expira_en) < new Date()) { delete AL.dl[k]; return; }
            AL.dl[k] = { estado: d.estado, detalle: d.detalle, expira: d.expira_en, original: d.nombre_original }; if (d.estado === 'pendiente' || d.estado === 'en_proceso') seguir(d.alerta_id, d.nombre); });
        } catch (_) { /* la tabla de descargas es opcional para ver las alertas */ }
      } else { AL.filas = []; AL.hayMas = false; }
      AL.ya = ruc; AL.cargado = true;
    } catch (e) { AL.error = e.message; }
    AL.cargando = false; pintarBadge();
    if (AL.cargado && AL.ya !== rucActivo()) return AL.cargar(silencioso);          // la empresa cambió mientras cargaba
    if (!silencioso && (typeof TAB !== 'undefined' && /^alertas[NM]$/.test(TAB)) && typeof render === 'function') render();
  };

  async function marcar(q, n) {
    try { await Cloud.actualizar('lmi_alertas_sunat', q, { leida: true }); await AL.cargar(true); if (typeof render === 'function') render(); }
    catch (e) { if (typeof toast === 'function') toast('No se pudo marcar: ' + e.message, 'err'); }
  }
  AL.leer = (id) => marcar('id=eq.' + encodeURIComponent(id));
  AL.leerTodas = (b) => {
    const ids = filtradas(b).filter((a) => !a.leida).map((a) => a.id); if (!ids.length) return;
    marcar('id=in.(' + ids.map(encodeURIComponent).join(',') + ')');
  };
  /* «Cargar más»: amplía el límite de lectura y vuelve a cargar (no borra lo ya cargado). */
  AL.masAlertas = async function () {
    if (AL.cargando) return;
    AL.limite += 200;
    await AL.cargar(false);
  };
  /* ---- descarga de adjuntos bajo demanda (solo desde ContaPRo; el archivo se borra a las 24 h) ---- */
  const kdl = (id, n) => id + '|' + n;
  const etiquetaAdj = (n) => (/^gen\d/i.test(n) ? '📄 Constancia / documento generado' : '📎 Archivo adjunto (notificación)');
  const htmlDl = (a, n, i) => {
    const d = AL.dl[kdl(a.id, n)] || {}, id = 'dl-' + a.id + '-' + i, et = etiquetaAdj(n);
    let btn, nota = '';
    if (d.estado === 'pendiente' || d.estado === 'en_proceso') { btn = '<button class="b" disabled>⏳ Preparando… (1–3 min)</button>'; }
    else if (d.estado === 'listo') { btn = `<button class="b" onclick="AlertasSunat.bajar('${a.id}',${i})">⬇️ Descargar ${esc2(d.original || et.slice(2))}</button>`; nota = ' <span class="muted small">disponible hasta ' + (d.expira ? fmtH(d.expira) : '24 h') + '</span>'; }
    else { btn = `<button class="b" onclick="AlertasSunat.pedir('${a.id}',${i})">${esc2(et)}: pedir descarga</button>`; if (d.estado === 'error') nota = ' <span class="small" style="color:#b91c1c">' + esc2(d.detalle || 'No se pudo descargar. Intenta de nuevo.') + '</span>'; else if (d.msg) nota = ' <span class="small" style="color:#b91c1c">' + esc2(d.msg) + '</span>'; }
    return `<div id="${id}" style="margin-top:6px">${btn}${nota}<div class="muted small" title="${esc2(n)}">${esc2(n)}</div></div>`;
  };
  const pintaDl = (alertaId, n) => {
    const a = AL.filas.find((x) => x.id === alertaId); if (!a) return;
    const i = (a.adjuntos || []).indexOf(n), el = i >= 0 && document.getElementById('dl-' + alertaId + '-' + i);
    if (el) el.outerHTML = htmlDl(a, n, i);
  };
  function seguir(alertaId, n) {
    const k = kdl(alertaId, n), d = AL.dl[k] = AL.dl[k] || {};
    if (d.activo) return; d.activo = true; const t0 = Date.now();
    const paso = async () => {
      try {
        const r = await Cloud.fn('buzon-descargar', { accion: 'estado', alerta_id: alertaId, nombre: n });
        if (r && r.estado === 'listo') { AL.dl[k] = { estado: 'listo', expira: r.expira_en, original: r.nombre_original }; pintaDl(alertaId, n); return; }
        if (r && (r.estado === 'error' || r.estado === 'expirado' || r.estado === 'ninguna')) { AL.dl[k] = { estado: r.estado === 'error' ? 'error' : '', detalle: r.detalle }; pintaDl(alertaId, n); return; }
      } catch (_) { /* reintenta */ }
      if (Date.now() - t0 > 8 * 60 * 1000) { AL.dl[k] = { estado: '', msg: 'Tardó más de lo normal. Vuelve a pedirlo en unos minutos.' }; pintaDl(alertaId, n); return; }
      setTimeout(paso, 10000);
    };
    setTimeout(paso, 8000);
  }
  AL.pedir = async function (alertaId, i) {
    const a = AL.filas.find((x) => x.id === alertaId), n = a && (a.adjuntos || [])[i]; if (!n) return;
    AL.dl[kdl(alertaId, n)] = { estado: 'pendiente' }; pintaDl(alertaId, n);
    try {
      const r = await Cloud.fn('buzon-descargar', { accion: 'solicitar', alerta_id: alertaId, nombre: n });
      if (r && r.estado === 'listo') { const e = await Cloud.fn('buzon-descargar', { accion: 'estado', alerta_id: alertaId, nombre: n }); AL.dl[kdl(alertaId, n)] = { estado: 'listo', expira: e && e.expira_en, original: e && e.nombre_original }; pintaDl(alertaId, n); return; }
      AL.dl[kdl(alertaId, n)] = { estado: 'pendiente' }; seguir(alertaId, n);
    } catch (e) { AL.dl[kdl(alertaId, n)] = { estado: '', msg: e.message || 'No se pudo pedir la descarga.' }; pintaDl(alertaId, n); }
  };
  AL.bajar = async function (alertaId, i) {
    const a = AL.filas.find((x) => x.id === alertaId), n = a && (a.adjuntos || [])[i]; if (!n) return;
    try {
      const r = await Cloud.fn('buzon-descargar', { accion: 'url', alerta_id: alertaId, nombre: n });
      if (r && r.url) { const l = document.createElement('a'); l.href = r.url; l.rel = 'noopener'; document.body.appendChild(l); l.click(); l.remove(); }
    } catch (e) { AL.dl[kdl(alertaId, n)] = { estado: '', msg: 'El archivo ya no está disponible (se borra a las 24 h). Pídelo de nuevo.' }; pintaDl(alertaId, n); }
  };
  AL.filtro = (k, v) => { AL.f[k] = k === 'soloNo' ? !!v : v; if (typeof render === 'function') render(); };

  /* «Revisar buzón ahora»: pide al agente (vía función de Supabase → GitHub) que revise SOLO la empresa elegida. No toca SUNAT desde el navegador. */
  /* Empresa a revisar: la elegida en el menú superior. */
  AL.objetivo = () => { const e = empActiva(); return e ? e.id : ''; };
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

  /* Más recientes primero: por fecha del documento (si no la trae, por la de registro). */
  const tiempo = (a) => { const t = Date.parse(a.fecha_notificacion || a.creada_en || ''); return isNaN(t) ? 0 : t; };
  function filtradas(b) {
    return AL.filas.filter((a) => (a.bandeja || 'Notificaciones') === b && (!AL.f.urg || a.urgencia === AL.f.urg) && (!AL.f.soloNo || !a.leida))
      .sort((x, y) => (tiempo(y) - tiempo(x)) || String(y.creada_en).localeCompare(String(x.creada_en)));
  }
  const fmt = (s) => { if (!s) return ''; const d = new Date(s); return isNaN(d) ? String(s) : d.toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Lima' }); };
  /* Fecha y hora (hora de Lima); si SUNAT solo da la fecha (00:00), se muestra solo la fecha. */
  const fmtH = (s) => {
    if (!s) return ''; const d = new Date(s); if (isNaN(d)) return String(s);
    const h = d.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Lima' });
    return fmt(s) + (/^(24|00):00$/.test(h) ? '' : ' ' + h);
  };

  /* Vista de una bandeja (dos pestañas: Notificaciones y Mensajes). La empresa es la del menú superior. */
  AL.view = function (bandeja) {
    const bj = BANDEJAS[bandeja] || 'Notificaciones';
    if (!root.Cloud || !Cloud.logged) return '<div class="card"><div class="msg m-warn">Inicia sesión en la nube para ver las alertas.</div></div>';
    if ((!AL.cargado || AL.ya !== rucActivo()) && !AL.cargando) AL.cargar(false);
    if (!AL.cargado || AL.ya !== rucActivo()) return '<div class="card">' + (AL.error ? '<div class="msg m-err">' + esc2(AL.error) + '</div>' : 'Cargando alertas…') + '</div>';
    const e = empActiva();
    if (!e) return '<div class="card"><h2>Alertas del Buzón SOL</h2><div class="msg m-warn">' + (rucActivo() ? 'La empresa elegida (RUC ' + esc2(rucActivo()) + ') aún no está registrada en la nube, así que no tiene alertas del Buzón SOL.' : 'Elige una empresa en el menú superior para ver sus alertas.') + '</div></div>';
    const fs = filtradas(bj), n = AL.sinLeer(bj), etiqueta = bj === 'Mensajes' ? '✉️ Mensajes' : '📥 Notificaciones';
    let h = `<div class="card"><h2>${etiqueta} <span class="muted small">· ${n} sin leer</span></h2>
      <div class="muted small" style="margin-bottom:6px">Empresa: <b>${esc2(e.razon_social)}</b> · RUC ${esc2(e.ruc)} · se cambia en el menú superior</div>
      <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">
        <select onchange="AlertasSunat.filtro('urg',this.value)"><option value="">Toda urgencia</option>${['Alta', 'Media', 'Informativa'].map((u) => `<option ${AL.f.urg === u ? 'selected' : ''}>${u}</option>`).join('')}</select>
        <label class="small"><input type="checkbox" ${AL.f.soloNo ? 'checked' : ''} onchange="AlertasSunat.filtro('soloNo',this.checked)"> solo sin leer</label>
        <button class="b" onclick="AlertasSunat.leerTodas('${bj}')" ${fs.some((a) => !a.leida) ? '' : 'disabled'}>Marcar visibles como leídas</button>
        <button class="b" onclick="AlertasSunat.cargar(false)">Actualizar</button>
        <button class="b" id="alRevisar" onclick="AlertasSunat.revisar()" ${AL.objetivo() && !AL.rev.enCurso ? '' : 'disabled'} title="Pide al agente que revise ahora el buzón de: ${esc2(nombreEmp(AL.objetivo()))}">${AL.rev.enCurso ? 'Enviando…' : '🔄 Revisar buzón ahora'}</button></div>
      ${AL.rev.msg ? `<div class="msg ${AL.rev.ok ? 'm-ok' : 'm-warn'}" style="margin-top:8px">${esc2(AL.rev.msg)}</div>` : ''}
      <p class="muted small ayuda">Ordenadas de la más reciente a la más antigua. Las registra el agente del Buzón Electrónico SOL; aquí solo se leen y las claves SOL no se guardan en la app.</p>
      <div class="muted small" title="Versión del módulo cargada en este navegador" style="font-size:10px">módulo v20261213f</div></div>`;
    const pie = AL.hayMas ? `<div class="card" style="text-align:center"><button class="b" onclick="AlertasSunat.masAlertas()" ${AL.cargando ? 'disabled' : ''}>${AL.cargando ? 'Cargando…' : 'Cargar más alertas'}</button> <span class="muted small">· mostrando las ${AL.filas.length} más recientes de esta empresa (entre notificaciones y mensajes)</span></div>` : '';
    if (!fs.length) return h + '<div class="card muted">No hay ' + (bj === 'Mensajes' ? 'mensajes' : 'notificaciones') + ' con este filtro.</div>' + pie;
    h += fs.map((a) => `<div class="card" style="border-left:5px solid ${COL[a.urgencia] || '#475569'};${a.leida ? 'opacity:.6' : ''}">
      <div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start">
        <div style="min-width:0"><b style="color:${COL[a.urgencia]}">${esc2(a.urgencia)}</b>${a.tipo_documento ? ' · ' + esc2(a.tipo_documento) : ''}
          <div class="muted small">${a.fecha_notificacion ? '<b>' + fmtH(a.fecha_notificacion) + '</b> · ' : ''}${a.plazo ? '<b>Plazo ' + fmt(a.plazo) + '</b> · ' : ''}${a.telegram_enviado ? 'Telegram ✔' : 'Telegram pendiente'}</div></div>
        ${a.leida ? '<span class="muted small">leída</span>' : `<button class="b" onclick="AlertasSunat.leer('${a.id}')">Marcar leída</button>`}</div>
      <div style="white-space:pre-wrap;margin-top:6px">${esc2(a.resumen)}</div>
      ${a.extracto ? `<div style="margin-top:6px;white-space:pre-wrap">📝 ${esc2(a.extracto)}</div>` : ''}
      ${a.plazo_texto && !a.plazo ? `<div class="small" style="margin-top:4px">⏰ <b>Plazo: ${esc2(a.plazo_texto)}</b> <span class="muted">(según el mensaje)</span></div>` : ''}
      ${a.texto ? `<details style="margin-top:6px"><summary class="small" style="cursor:pointer">Ver el texto completo del mensaje</summary><div style="white-space:pre-wrap;margin-top:6px;font-size:13px;max-height:320px;overflow:auto;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px">${esc2(a.texto)}</div></details>` : ''}
      ${(a.adjuntos || []).map((n, i) => htmlDl(a, n, i)).join('')}</div>`).join('');
    return h + pie;
  };

  /* aviso en «Inicio» de la empresa activa: alertas de urgencia Alta sin leer */
  AL.avisoEmpresa = function (ruc) {
    if (!AL.cargado || !ruc) return '';
    const n = (AL.ya === ruc) ? AL.filas.filter((a) => !a.leida && a.urgencia === 'Alta').length : 0;
    return n ? `<div class="card"><div class="msg m-err">🔔 ${n} alerta${n > 1 ? 's' : ''} de urgencia <b>Alta</b> sin leer del Buzón SOL para esta empresa. <button class="b" onclick="A.tab('alertasN')">Ver alertas</button></div></div>` : '';
  };

  root.AlertasSunat = AL;
  if (root.Cloud) Cloud.on(() => { if (Cloud.logged) AL.cargar(true).then(() => { if ((typeof TAB !== 'undefined' && TAB === 'inicio') && typeof render === 'function') render(); }); else { AL.filas = []; AL.cargado = false; pintarBadge(); } });
  setInterval(() => { if (!document.hidden) AL.cargar(true); }, 90000);
  setTimeout(() => { if (root.Cloud && Cloud.logged) AL.cargar(true).then(() => { if ((typeof TAB !== 'undefined' && TAB === 'inicio') && typeof render === 'function') render(); }); }, 1500);
})(typeof window !== 'undefined' ? window : globalThis);
