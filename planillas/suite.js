/* Planillas PRo dentro de ContaPRo («modo suite»).
   La lógica de planillas (index.html) es la de la app original, sin cambios de cálculo. Este archivo solo:
   · sustituye el cliente de Supabase por un adaptador sobre window.parent.Cloud (misma sesión de ContaPRo);
   · guarda en las tablas pl_* (vinculadas solo por empresa_id) y usa lmi_empresas como maestro de empresas;
   · hace que la empresa activa siga a la de la suite y oculta lo que ya no aplica (crear/eliminar empresas, cuentas de terceros). */
(function () {
  'use strict';
  var Cloud = null;
  try { if (window.parent !== window && window.parent.Cloud && window.parent.Cloud.logged) Cloud = window.parent.Cloud; } catch (e) { Cloud = null; }
  window.SUITE = !!Cloud;
  if (!Cloud) {
    document.getElementById('boot').innerHTML = '<div class="note" style="margin:30px">Planillas PRo se abre desde ContaPRo (pestaña «Planillas»). Inicia sesión allí.</div>';
    return;
  }
  document.body.classList.add('suite');
  var st = document.createElement('style');
  st.textContent = 'body.suite header .row:last-child{display:none}body.suite .hbrand+#hdr{margin-left:auto}';
  document.head.appendChild(st);

  var T = { ajustes: 'pl_ajustes', trabajadores: 'pl_trabajadores', periodos: 'pl_periodos', prestadores4ta: 'pl_prestadores4ta' };
  var CONFLICTO = { pl_ajustes: 'clave', pl_trabajadores: 'id', pl_periodos: 'empresa_id,periodo', pl_prestadores4ta: 'id', pl_empresa_cfg: 'empresa_id' };
  var ORDEN = { pl_ajustes: 'clave.asc', pl_trabajadores: 'id.asc', pl_periodos: 'empresa_id.asc,periodo.asc', pl_prestadores4ta: 'id.asc' };
  var CFG_COLS = ['regimen_id', 'permiso', 'tipo_cuenta', 'origen', 'direccion', 'rubro', 'ciudad', 'departamento', 'provincia', 'distrito', 'correo'];
  var enc = encodeURIComponent;

  function QB(t) { this.t = t; this.f = []; this.op = 'select'; this.r = null; this.one = false; }
  QB.prototype.select = function () { this.op = this.op === 'select' ? 'select' : this.op; return this; };
  QB.prototype.eq = function (c, v) { this.f.push([c, v]); return this; };
  QB.prototype.range = function (a, b) { this.r = [a, b]; return this; };
  QB.prototype.maybeSingle = function () { this.one = true; return this; };
  QB.prototype.upsert = function (rows) { this.op = 'upsert'; this.rows = Array.isArray(rows) ? rows : [rows]; return this; };
  QB.prototype.delete = function () { this.op = 'delete'; return this; };
  QB.prototype.then = function (ok, ko) { return this.run().then(ok, ko); };
  QB.prototype.filtro = function () { return this.f.map(function (x) { return enc(x[0]) + '=eq.' + enc(x[1]); }); };
  QB.prototype.run = async function () {
    try {
      var t = this.t;
      if (t === 'profiles') {
        if (this.one) return { data: { id: Cloud.user && Cloud.user.id, role: 'admin', empresa_id: null }, error: null };
        return { data: [], error: null };
      }
      if (t === 'empresas') return await this.empresas();
      var tabla = T[t]; if (!tabla) return { data: null, error: { message: 'Tabla no disponible en ContaPRo: ' + t } };
      if (this.op === 'select') {
        var q = ['select=*'].concat(this.filtro(), ['order=' + ORDEN[tabla]]);
        var a = this.r ? this.r[0] : 0, n = this.r ? this.r[1] - this.r[0] + 1 : 1000;
        q.push('limit=' + n, 'offset=' + a);
        return { data: await Cloud.select(tabla, q.join('&')), error: null };
      }
      if (this.op === 'upsert') { await this.guardar(tabla, this.rows); return { error: null }; }
      if (this.op === 'delete') { await Cloud.borrar(tabla, this.filtro().join('&')); return { error: null }; }
    } catch (e) { return { data: null, error: { message: e.message || String(e) } }; }
    return { data: null, error: { message: 'Operación no soportada' } };
  };
  QB.prototype.guardar = async function (tabla, rows) {
    for (var i = 0; i < rows.length; i += 400) await Cloud.insert(tabla, rows.slice(i, i + 400), { upsert: true, onConflict: CONFLICTO[tabla] });
  };
  /* empresas = lmi_empresas (RUC y razón social, maestro de ContaPRo) + pl_empresa_cfg (datos propios de planillas) */
  QB.prototype.empresas = async function () {
    if (this.op === 'delete') return { error: { message: 'Las empresas se administran en ContaPRo.' } };
    if (this.op === 'upsert') {
      var filas = this.rows.map(function (e) {
        var o = { empresa_id: e.id, tipo_cuenta: 'cliente', origen: 'admin' };
        CFG_COLS.forEach(function (c) { if (e[c] !== undefined && e[c] !== null && c !== 'tipo_cuenta' && c !== 'origen') o[c] = e[c]; });
        o.updated_at = new Date().toISOString(); return o;
      });
      try { await this.guardar('pl_empresa_cfg', filas); return { error: null }; } catch (e) { return { error: { message: e.message } }; }
    }
    var base = await Cloud.select('lmi_empresas', 'select=id,ruc,razon_social&order=created_at.asc');
    var cfg = await Cloud.select('pl_empresa_cfg', 'select=*');
    var m = {}; (cfg || []).forEach(function (c) { m[c.empresa_id] = c; });
    return { data: (base || []).map(function (b) { var c = m[b.id] || {}; return Object.assign({ regimen_id: 'MICRO', permiso: 'usuario', tipo_cuenta: 'cliente', origen: 'admin' }, c, { id: b.id, ruc: b.ruc, razon: b.razon_social }); }), error: null };
  };
  var sb = {
    from: function (t) { return new QB(t); },
    rpc: async function () { return { data: null, error: { message: 'No disponible en ContaPRo (las cuentas se administran en la suite).' } }; },
    auth: { getSession: async function () { return { data: { session: null } }; }, signOut: async function () {}, signInWithPassword: async function () { return { error: { message: 'No disponible' } }; }, updateUser: async function () { return { error: { message: 'No disponible' } }; } }
  };

  /* ---- arranque ---- */
  /* «DB» es una variable de script de la suite (no cuelga de window): se lee con eval en su ámbito global */
  function rucActivo() { try { return window.parent.eval('DB.activa') || null; } catch (e) { return null; } }
  window.PL_sync = function () {          /* la suite lo llama al abrir la pestaña o cambiar de empresa */
    if (typeof S === 'undefined' || !S || !S.empresas) return;
    var r = rucActivo(), e = S.empresas.find(function (x) { return x.ruc === r; }), cambio = false;
    if (e) { if (e.id !== empSel) { empSel = e.id; cambio = true; } }
    else if (empSel) { empSel = ''; cambio = true; }          /* la empresa activa no está en Planillas: no se deja la anterior */
    if (cambio) {                                              /* sin datos residuales de la empresa anterior */
      try { benW = ''; } catch (x) { /* sin variable */ }
      try { if (typeof closeDlg === 'function') closeDlg(); } catch (x) { /* sin diálogo */ }
      try { localStorage.setItem(LS + '-emp', empSel); } catch (x) { /* sin almacenamiento */ }
    }
    if (aplicarPer()) cambio = true;
    if (cambio) { try { render(); } catch (x) { /* aún no listo */ } }
  };
  /* Período: el de ContaPRo (encabezado) es el único; Planillas lo sigue y, si se cambia aquí, se cambia en la suite */
  function perGlobal() { try { return window.parent.eval('A.per()') || null; } catch (e) { return null; } }
  window.PL_per = function (v) { if (!/^\d{4}-\d{2}$/.test(v || '')) return; try { window.parent.eval('A.setPer(' + JSON.stringify(v) + ')'); } catch (e) { perSel = v; render(); } };
  function aplicarPer() {
    var g = perGlobal(); if (!g || g === perSel) return false;
    perSel = g; return true;
  }
  window.PL_estado = function () { return { ruc: rucActivo(), empresa: typeof empSel !== 'undefined' ? empSel : null, enNube: !!(typeof S !== 'undefined' && S && S.empresas && S.empresas.some(function (x) { return x.ruc === rucActivo(); })) }; };

  /* Empresas: el alta/baja y los accesos son de la suite; aquí solo se edita régimen y datos de planillas */
  var vEmp0 = vEmp;
  vEmp = function () {
    vEmp0();
    var m = document.getElementById('main');
    m.querySelectorAll('button.pri').forEach(function (b) { if (/formEmp\(\)/.test(b.getAttribute('onclick') || '')) b.remove(); });
    m.querySelectorAll('button.bad').forEach(function (b) { b.remove(); });
    var tb = m.querySelector('table'); if (tb) tb.querySelectorAll('tr').forEach(function (tr) { var c = tr.children; if (c.length >= 8) { c[6].remove(); c[5].remove(); } });
    var h = m.querySelector('.hint'); if (h) h.innerHTML = 'Las empresas se registran en ContaPRo (mismo RUC y razón social para impuestos y planillas). Aquí defines el <b>régimen laboral</b> y los datos propios de planillas.';
  };
  var formEmp0 = formEmp;
  formEmp = function (id) {
    if (!id) return;
    formEmp0(id);
    var f = document.getElementById('fe'); if (!f) return;
    ['ruc', 'razon'].forEach(function (n) { if (f[n]) f[n].disabled = true; });
    ['permiso', 'tipo'].forEach(function (n) { var l = f[n] && f[n].closest('label'); if (l) l.remove(); });
  };
  saveEmp = async function (id) {
    var f = document.getElementById('fe'), e = emp(id); if (!e) return;
    var o = { rubro: f.rubro.value.trim(), direccion: f.direccion.value.trim(), ciudad: f.ciudad.value.trim() || f.provincia.value, correo: f.correo.value.trim().toLowerCase(), regimenId: f.regimenId.value };
    if (o.correo && !correoOk(o.correo)) { document.getElementById('eerr').textContent = 'El correo de la empresa no es válido.'; return; }
    Object.assign(e, o, ubiVals(f)); persist('empresas'); closeDlg(); render(); toast('Empresa guardada');
  };
  renderHdr = function () {
    var r = rmvAt(), nx = S.config.rmvHist.filter(function (h) { return h.desde > isoD(new Date()); }).sort(function (a, b) { return a.desde.localeCompare(b.desde); })[0], e = emp(empSel);
    document.getElementById('hdr').innerHTML = '<span class="pill" title="Empresa activa de ContaPRo">' + (e ? esc(e.razon) + ' – ' + esc(e.ruc) : 'Sin empresa') + '</span>' +
      '<button class="pill" title="Editar RMV" onclick="go(\'parametros\')">RMV ' + S_(r) + (nx ? ' → ' + S_(nx.monto) + ' desde ' + nx.desde : '') + '</button>';
  };
  needEmp = function () {
    if (S.empresas.length && emp(empSel)) return false;
    document.getElementById('main').innerHTML = '<div class="card"><div class="empty">La empresa activa de ContaPRo (RUC ' + esc(rucActivo() || '—') + ') aún no está registrada en la nube.<br>Selecciónala en ContaPRo y vuelve a abrir esta pestaña, o regístrala en <b>Fuentes → Sincronizar con SUNAT</b>.</div></div>';
    return true;
  };
  var i = TABS.findIndex(function (t) { return t[0] === 'cuenta'; }); if (i >= 0) TABS.splice(i, 1);
  setEmp = function (id) { empSel = id; render(); };
  /* el respaldo de la app original trae ids de empresa antiguos: se importa con el importador de ContaPRo (vincula por RUC) */
  restaurar = function () { try { window.parent.eval("A.tab('resp')"); setTimeout(function () { var c = window.parent.document.getElementById('plImp'); if (c) c.scrollIntoView(); }, 200); } catch (e) { toast('Usa ContaPRo → Ajustes → Respaldo → «Importar respaldo de PlanillaPRo».'); } };

  (async function () {
    try {
      sb2(sb);
      await enter(Cloud.user || { id: '', email: '' });
      var r = rucActivo(), e = S.empresas.find(function (x) { return x.ruc === r; });
      aplicarPer();
      empSel = e ? e.id : '';          /* nunca la última empresa guardada en este navegador */
      render();
      if (tab === 'empresas' && S.empresas.length) { /* respeta la pestaña */ }
    } catch (e) { document.getElementById('boot').innerHTML = '<div class="note" style="margin:30px">No se pudo iniciar Planillas PRo: ' + (e.message || e) + '</div>'; }
  })();
  function sb2(x) { window.__sbSuite = x; sbAsignar(x); }
  function sbAsignar(x) { /* «sb» es una variable de script (let): se asigna con una función definida en el mismo ámbito global */ window.PL_setSb(x); }
})();
