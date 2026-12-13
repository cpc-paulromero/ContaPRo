/* ContaPRo · importador del respaldo de PlanillaPRo (.json).
   Vincula cada trabajador y cada planilla histórica con su empresa por RUC; no toca datos tributarios.
   Funciones puras (analizar / construir / fusionarPeriodos / huella / verificar) + una pequeña interfaz.
   Idempotente: trabajadores por id, planillas por (empresa, mes); repetir la importación no duplica nada. */
(function (root) {
  'use strict';
  const RUC_OK = /^(10|15|16|17|20)\d{9}$/;
  const PERMISOS = ['usuario', 'administrador'];

  /** Suma de todas las hojas numéricas de un valor (huella de control: detecta cualquier cambio de importes). */
  function huella(x) {
    if (typeof x === 'number') return Number.isFinite(x) ? x : 0;
    if (Array.isArray(x)) return x.reduce((a, v) => a + huella(v), 0);
    if (x && typeof x === 'object') return Object.keys(x).reduce((a, k) => a + huella(x[k]), 0);
    return 0;
  }
  const r2 = (n) => Math.round(n * 100) / 100;
  const copia = (x) => JSON.parse(JSON.stringify(x));

  /** Análisis sin escribir nada (vista previa). nube: filas de lmi_empresas {id, ruc, razon_social}. */
  function analizar(b, nube) {
    const av = [];
    if (!b || typeof b !== 'object') return { ok: false, error: 'El archivo no es un respaldo de PlanillaPRo.', empresas: [], avisos: av };
    if (!Array.isArray(b.empresas) || !Array.isArray(b.trabajadores) || typeof b.periodos !== 'object' || !b.periodos) {
      return { ok: false, error: 'El archivo no tiene la estructura de un respaldo de PlanillaPRo (empresas, trabajadores, periodos).', empresas: [], avisos: av };
    }
    const porRuc = {}; (nube || []).forEach((n) => { porRuc[String(n.ruc)] = n; });
    const vistos = {}, ids = new Set(b.empresas.map((e) => e.id));
    const empresas = b.empresas.map((e) => {
      const ruc = String(e.ruc || '').trim();
      let estado = !RUC_OK.test(ruc) ? 'ruc_invalido' : porRuc[ruc] ? 'existente' : 'nueva';
      if (ruc && vistos[ruc]) { estado = 'ruc_repetido'; av.push('RUC repetido en el respaldo: ' + ruc); }
      vistos[ruc] = true;
      const ts = b.trabajadores.filter((w) => w.empresaId === e.id);
      const wids = new Set(ts.map((w) => w.id));
      const meses = Object.keys(b.periodos).sort().map((per) => {
        const rec = Object.keys(b.periodos[per] || {}).filter((w) => wids.has(w));
        return { per, n: rec.length, huella: r2(rec.reduce((a, w) => a + huella(b.periodos[per][w]), 0)) };
      }).filter((m) => m.n > 0);
      return { oldId: e.id, ruc, razon: e.razon || '', regimenId: e.regimenId || '', estado, uuid: porRuc[ruc] ? porRuc[ruc].id : null, trabajadores: ts.length, meses };
    });
    const sinEmpresa = b.trabajadores.filter((w) => !ids.has(w.empresaId));
    if (sinEmpresa.length) av.push(sinEmpresa.length + ' trabajador(es) sin empresa conocida: no se importarán.');
    const wid = new Set(b.trabajadores.map((w) => w.id));
    let huerfanos = 0; Object.keys(b.periodos).forEach((per) => Object.keys(b.periodos[per] || {}).forEach((w) => { if (!wid.has(w)) huerfanos++; }));
    if (huerfanos) av.push(huerfanos + ' registro(s) de planilla sin trabajador: no se importarán.');
    if (empresas.some((e) => e.estado === 'ruc_invalido')) av.push('Hay empresas con RUC inválido o vacío: corrígelas en el respaldo; no se importarán.');
    return { ok: true, empresas, avisos: av, trabajadores: b.trabajadores.length, parametros: ['config', 'afps', 'conceptos'].filter((k) => b[k] !== undefined) };
  }

  /** Construye las filas a guardar. mapa: id antiguo de empresa → uuid de lmi_empresas (solo las que se importan). */
  function construir(b, mapa) {
    const cfg = [], trabajadores = [], periodos = [], omitidos = { trabajadores: 0, registros: 0 };
    const empresas = b.empresas.filter((e) => mapa[e.id]);
    empresas.forEach((e) => cfg.push({
      empresa_id: mapa[e.id], regimen_id: e.regimenId || 'MICRO', permiso: PERMISOS.includes(e.permiso) ? e.permiso : 'usuario',
      tipo_cuenta: 'cliente', origen: 'admin', direccion: e.direccion || '', rubro: e.rubro || '', ciudad: e.ciudad || '',
      departamento: e.departamento || '', provincia: e.provincia || '', distrito: e.distrito || '', correo: e.correo || ''
    }));
    const dueño = {};
    b.trabajadores.forEach((w) => {
      const u = mapa[w.empresaId];
      if (!u || !w.id) { omitidos.trabajadores++; return; }
      dueño[w.id] = u;
      trabajadores.push({ id: w.id, empresa_id: u, data: Object.assign(copia(w), { empresaId: u }) });
    });
    Object.keys(b.periodos).sort().forEach((per) => {
      const por = {};
      Object.keys(b.periodos[per] || {}).forEach((w) => {
        const u = dueño[w]; if (!u) { omitidos.registros++; return; }
        (por[u] = por[u] || {})[w] = copia(b.periodos[per][w]);
      });
      Object.keys(por).forEach((u) => periodos.push({ empresa_id: u, periodo: per, data: por[u] }));
    });
    const ajustes = ['config', 'afps', 'conceptos'].filter((k) => b[k] !== undefined).map((k) => ({ clave: k, data: copia(b[k]) }));
    return { cfg, trabajadores, periodos, ajustes, omitidos };
  }

  /** Une la planilla guardada con la importada sin perder trabajadores que solo existen en la nube (el respaldo gana en los repetidos). */
  function fusionarPeriodos(existente, nuevo) {
    const out = Object.assign({}, existente || {}); let pisados = 0;
    Object.keys(nuevo).forEach((w) => { if (out[w] !== undefined && JSON.stringify(out[w]) !== JSON.stringify(nuevo[w])) pisados++; out[w] = nuevo[w]; });
    return { data: out, pisados };
  }

  /** Comprueba que lo construido coincide con el respaldo (cantidades y huellas por empresa y mes). */
  function verificar(b, mapa, c) {
    const errores = [];
    const esperados = b.trabajadores.filter((w) => mapa[w.empresaId] && w.id).length;
    if (c.trabajadores.length !== esperados) errores.push('Trabajadores: se esperaban ' + esperados + ' y hay ' + c.trabajadores.length);
    const dup = new Set(); c.trabajadores.forEach((t) => { if (dup.has(t.id)) errores.push('Id de trabajador repetido: ' + t.id); dup.add(t.id); });
    const orig = {}; b.trabajadores.forEach((w) => { orig[w.id] = w; });
    c.trabajadores.forEach((t) => {
      const o = orig[t.id]; if (!o) return;
      if (r2(huella(o)) !== r2(huella(t.data))) errores.push('Importes del trabajador ' + t.id + ' no coinciden');
    });
    const pend = {};
    Object.keys(b.periodos).forEach((per) => Object.keys(b.periodos[per] || {}).forEach((w) => { if (orig[w] && mapa[orig[w].empresaId]) { const k = mapa[orig[w].empresaId] + '|' + per; (pend[k] = pend[k] || []).push(w); } }));
    c.periodos.forEach((p) => {
      const k = p.empresa_id + '|' + p.periodo, ws = pend[k] || [];
      if (Object.keys(p.data).length !== ws.length) errores.push('Planilla ' + p.periodo + ': cantidad distinta');
      const h0 = r2(ws.reduce((a, w) => a + huella(b.periodos[p.periodo][w]), 0)), h1 = r2(huella(p.data));
      if (h0 !== h1) errores.push('Planilla ' + p.periodo + ': los importes no coinciden (' + h0 + ' vs ' + h1 + ')');
      delete pend[k];
    });
    Object.keys(pend).forEach((k) => errores.push('Planilla sin importar: ' + k));
    return { ok: errores.length === 0, errores };
  }

  /* ---------------- interfaz (Ajustes → Respaldo) ---------------- */
  const E = { b: null, nombre: '', an: null, msg: '', informe: null, ocupado: false, sobreParam: false, crear: true };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const refrescar = () => { try { if (typeof render === 'function') render(); } catch (e) { /* ok */ } };
  const num = (n) => Number(n).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ETQ = { existente: ['Ya existe en ContaPRo', 'ok'], nueva: ['Se creará', 'warn'], ruc_invalido: ['RUC inválido: no se importa', 'err'], ruc_repetido: ['RUC repetido: no se importa', 'err'] };

  async function cargar(file) {
    E.informe = null; E.msg = '';
    if (!file) return;
    try {
      E.b = JSON.parse(await file.text()); E.nombre = file.name;
      const nube = await Cloud.select('lmi_empresas', 'select=id,ruc,razon_social');
      E.an = analizar(E.b, nube || []);
      if (!E.an.ok) E.msg = E.an.error;
    } catch (e) { E.an = null; E.b = null; E.msg = 'No se pudo leer el archivo: ' + e.message; }
    refrescar();
  }
  function vista() {
    const nube = root.Cloud && Cloud.logged;
    let h = '<div class="card" id="plImp"><h2>Importar respaldo de PlanillaPRo</h2>' +
      '<p class="muted small ayuda">Carga el <b>.json</b> que exportó tu app anterior. Cada trabajador y cada planilla se vinculan a su empresa por <b>RUC</b>. Primero ves una vista previa; no se guarda nada hasta que confirmes. Repetir la importación no duplica datos y no toca la información tributaria.</p>';
    if (!nube) return h + '<div class="msg m-warn">Inicia sesión en la nube para importar.</div></div>';
    h += '<div class="row"><div><label>Respaldo de PlanillaPRo (.json)</label><input type="file" id="plFile" accept=".json" onchange="PlImport.cargar(this.files[0])"></div></div>';
    if (E.msg) h += '<div class="msg m-err">' + esc(E.msg) + '</div>';
    const a = E.an;
    if (a && a.ok) {
      h += '<h3 style="margin:14px 0 6px">Vista previa · ' + esc(E.nombre) + '</h3><div class="tw"><table><thead><tr><th>RUC</th><th>Empresa</th><th>Situación</th><th>Trabajadores</th><th>Planillas guardadas (mes · registros)</th></tr></thead><tbody>' +
        a.empresas.map((e) => { const t = ETQ[e.estado]; return '<tr><td>' + esc(e.ruc || '—') + '</td><td>' + esc(e.razon) + '</td><td><span class="tag ' + t[1] + '">' + t[0] + '</span></td><td>' + e.trabajadores + '</td><td>' + (e.meses.map((m) => esc(m.per) + ' · ' + m.n).join('<br>') || '—') + '</td></tr>'; }).join('') + '</tbody></table></div>';
      h += '<div class="small muted" style="margin:6px 0">Parámetros del respaldo: ' + (a.parametros.join(', ') || 'ninguno') + '.</div>';
      if (a.avisos.length) h += '<div class="msg m-warn">' + a.avisos.map(esc).join('<br>') + '</div>';
      const importables = a.empresas.filter((e) => e.estado === 'existente' || e.estado === 'nueva').length;
      h += '<label class="small" style="display:block;margin:6px 0"><input type="checkbox" ' + (E.crear ? 'checked' : '') + ' onchange="PlImport.opt(\'crear\',this.checked)"> Crear en ContaPRo las empresas que aún no existen</label>' +
        '<label class="small" style="display:block;margin:6px 0"><input type="checkbox" ' + (E.sobreParam ? 'checked' : '') + ' onchange="PlImport.opt(\'sobreParam\',this.checked)"> Reemplazar los parámetros ya guardados (RMV, tasas, AFP, conceptos) por los del respaldo. Si no lo marcas, solo se cargan los que falten.</label>' +
        '<button class="b p" ' + (E.ocupado || !importables ? 'disabled' : '') + ' onclick="PlImport.aplicar()">' + (E.ocupado ? 'Importando…' : 'Importar ahora') + '</button>';
    }
    if (E.informe) h += '<div class="msg ' + (E.informe.ok ? 'm-ok' : 'm-err') + '" style="margin-top:10px">' + E.informe.lineas.map(esc).join('<br>') + '</div>';
    return h + '</div>';
  }
  function opt(k, v) { E[k] = !!v; refrescar(); }

  async function aplicar() {
    if (E.ocupado || !E.an || !E.an.ok) return;
    E.ocupado = true; E.informe = null; refrescar();
    const L = [];
    try {
      const b = E.b, mapa = {};
      let nube = await Cloud.select('lmi_empresas', 'select=id,ruc,razon_social');
      for (const e of E.an.empresas) {
        if (e.estado !== 'existente' && !(e.estado === 'nueva' && E.crear)) continue;
        let f = (nube || []).find((n) => n.ruc === e.ruc);
        if (!f) { await Cloud.insert('lmi_empresas', { ruc: e.ruc, razon_social: e.razon || e.ruc }); nube = await Cloud.select('lmi_empresas', 'select=id,ruc,razon_social'); f = nube.find((n) => n.ruc === e.ruc); L.push('Empresa creada: ' + e.ruc + ' ' + e.razon); }
        if (f) mapa[e.oldId] = f.id;
      }
      const c = construir(b, mapa);
      const v = verificar(b, mapa, c);
      if (!v.ok) throw new Error('La verificación previa falló, no se guardó nada: ' + v.errores.slice(0, 3).join('; '));
      // parámetros generales
      const ya = await Cloud.select('pl_ajustes', 'select=clave');
      const hay = new Set((ya || []).map((x) => x.clave)), aj = c.ajustes.filter((x) => E.sobreParam || !hay.has(x.clave));
      if (aj.length) await Cloud.insert('pl_ajustes', aj, { upsert: true, onConflict: 'clave' });
      L.push('Parámetros importados: ' + (aj.map((x) => x.clave).join(', ') || 'ninguno (se conservaron los existentes)'));
      await Cloud.insert('pl_empresa_cfg', c.cfg, { upsert: true, onConflict: 'empresa_id' });
      for (let i = 0; i < c.trabajadores.length; i += 200) await Cloud.insert('pl_trabajadores', c.trabajadores.slice(i, i + 200), { upsert: true, onConflict: 'id' });
      let pisados = 0;
      for (const p of c.periodos) {
        const ex = await Cloud.select('pl_periodos', 'select=data&empresa_id=eq.' + p.empresa_id + '&periodo=eq.' + p.periodo);
        const m = fusionarPeriodos(ex && ex[0] && ex[0].data, p.data); pisados += m.pisados;
        await Cloud.insert('pl_periodos', [{ empresa_id: p.empresa_id, periodo: p.periodo, data: m.data }], { upsert: true, onConflict: 'empresa_id,periodo' });
      }
      // verificación contra la nube (lectura de vuelta)
      let fallos = 0;
      for (const p of c.periodos) {
        const r = await Cloud.select('pl_periodos', 'select=data&empresa_id=eq.' + p.empresa_id + '&periodo=eq.' + p.periodo);
        const d = r && r[0] && r[0].data || {};
        if (Object.keys(p.data).some((w) => r2(huella(d[w])) !== r2(huella(p.data[w])))) fallos++;
      }
      const nt = await Cloud.select('pl_trabajadores', 'select=id&empresa_id=in.(' + Object.values(mapa).join(',') + ')');
      L.push('Trabajadores guardados: ' + c.trabajadores.length + ' · en la nube ahora (de estas empresas): ' + (nt || []).length);
      L.push('Planillas mensuales guardadas: ' + c.periodos.length + (pisados ? ' (' + pisados + ' registro(s) ya existentes se actualizaron con el respaldo)' : ''));
      if (c.omitidos.trabajadores || c.omitidos.registros) L.push('Omitidos: ' + c.omitidos.trabajadores + ' trabajador(es) y ' + c.omitidos.registros + ' registro(s) sin empresa.');
      L.push(fallos ? '⚠ Verificación posterior: ' + fallos + ' mes(es) con importes distintos a los del respaldo. Revisa antes de usar.' : '✔ Verificación posterior: los importes leídos de la nube coinciden con el respaldo en todas las empresas y meses.');
      E.informe = { ok: !fallos, lineas: L };
      if (root.Planillas && root.Planillas.recargar) root.Planillas.recargar();
    } catch (e) { L.push('No se pudo importar: ' + e.message); E.informe = { ok: false, lineas: L }; }
    E.ocupado = false; refrescar();
  }

  root.PlImport = { analizar, construir, fusionarPeriodos, verificar, huella, vista, cargar, opt, aplicar };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PlImport;
})(typeof window !== 'undefined' ? window : globalThis);
