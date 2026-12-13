/* Pestaña «Conciliación SIRE»: Fuentes, Conciliación, Acumulados y Correlativos.
   Código nuevo e independiente: no cambia funciones de index.html (ni la exportación a Contasis).
   Guardado por empresa: IndexedDB local (base 'lmi_cruce') + espejo en lmi_datos con las claves
   cx|AAAAMM|<compras|ventas>.<erp|sire>, cxo (opciones) y nt (notas), usando el mismo empresa_id. */
(function () {
  'use strict';
  const C = window.Concil;
  const Cr = window.Cruce = {};
  const SUB = [['cruce', 'Conciliación'], ['acum', 'Acumulados']];
  const MODS = { compras: 'Compras (ERP vs. RCE SIRE)', ventas: 'Ventas (ERP vs. RVIE SIRE)' };
  const ORIG = { erp: 'ERP (PLE de Contasis)', sire: 'SIRE (SUNAT)' };
  const ST = { ok: ['Coincide', 'b-ok'], dif: ['Con diferencias', 'b-warn'], sys: ['Solo en ERP', 'b-err'], sire: ['Solo en SIRE', 'b-err'], nc: ['NC del SIRE sin ERP (alerta)', 'b-err'], ncsin: ['NC sin alerta', 'b-warn'] };
  const S = { fijo: false, sub: 'cruce', mod: 'compras', per: '', filtro: 'todos', cargados: {}, cargando: {} };
  const OPT0 = { tol: 0.01, tolIgv: 0.05, absNC: true };

  /* ---------- almacenamiento local ---------- */
  let idb = null;
  function abrir() {
    return new Promise((res, rej) => {
      if (idb) return res(idb);
      if (!window.indexedDB) return rej(new Error('IndexedDB no disponible'));
      const r = indexedDB.open('lmi_cruce', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { idb = r.result; res(idb); };
      r.onerror = () => rej(r.error);
    });
  }
  const rq = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function leerLocal(ruc) {
    const d = await abrir(), s = d.transaction('kv').objectStore('kv'), rg = IDBKeyRange.bound(ruc + '|', ruc + '|￿');
    const [ks, vs] = await Promise.all([rq(s.getAllKeys(range(rg))), rq(s.getAll(rg))]);
    const o = {}; ks.forEach((k, i) => { o[String(k).slice(ruc.length + 1)] = vs[i]; }); return o;
  }
  const range = (r) => r;
  async function escribir(ruc, clave, valor) {
    const d = await abrir(), s = d.transaction('kv', 'readwrite');
    await new Promise((res, rej) => {
      valor === undefined ? s.objectStore('kv').delete(ruc + '|' + clave) : s.objectStore('kv').put(valor, ruc + '|' + clave);
      s.oncomplete = res; s.onerror = s.onabort = () => rej(s.error);
    });
    (S.cargados[ruc] = S.cargados[ruc] || {});
    if (valor === undefined) delete S.cargados[ruc][clave]; else S.cargados[ruc][clave] = valor;
    espejo(ruc, clave, valor);
  }
  /* ---------- espejo en la nube (misma tabla y empresa_id de siempre) ---------- */
  const cloudEmp = (ruc) => (window.SireSync && SireSync.cloudEmp ? SireSync.cloudEmp(ruc) : null);
  async function espejo(ruc, clave, valor) {
    if (!window.Cloud || !Cloud.enabled || !Cloud.logged) return;
    const c = cloudEmp(ruc); if (!c) return;
    try {
      if (valor === undefined) await Cloud.borrar('lmi_datos', `empresa_id=eq.${c.id}&clave=eq.${encodeURIComponent(clave)}`);
      else await Cloud.insert('lmi_datos', [{ empresa_id: c.id, clave, valor }], { upsert: true, onConflict: 'empresa_id,clave' });
    } catch (e) { toast('No se pudo guardar en la nube (' + clave + '): ' + e.message, 'err'); }
  }
  /* respaldo .json: conciliación y detracciones de todas las empresas (solo local; no toca la nube) */
  Cr.respaldo = async (rucs) => {
    const out = {}; for (const r of rucs) { const d = await leerLocal(r); if (Object.keys(d).length) out[r] = d; } return out;
  };
  Cr.restaurar = async (obj) => {
    const d = await abrir(), t = d.transaction('kv', 'readwrite'), st = t.objectStore('kv');
    await new Promise((res, rej) => {
      st.clear();
      Object.keys(obj).forEach((r) => Object.keys(obj[r]).forEach((k) => st.put(obj[r][k], r + '|' + k)));
      t.oncomplete = res; t.onerror = t.onabort = () => rej(t.error);
    });
    S.cargados = {}; S.cargando = {};
  };
  Cr.traer = async () => {
    const e = emp(), c = e && cloudEmp(e.ruc); if (!c) return toast('Esta empresa aún no está en la nube.', 'err');
    try {
      const f = await Cloud.select('lmi_datos', `select=clave,valor&empresa_id=eq.${c.id}&or=(clave.like.cx%7C*,clave.like.dc%7C*,clave.like.r4%7C*,clave.eq.dtc,clave.eq.cxo,clave.eq.nt)`) || [];
      for (const x of f) { const d = await abrir(); await new Promise((res) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(x.valor, e.ruc + '|' + x.clave); t.oncomplete = res; }); }
      S.cargados[e.ruc] = await leerLocal(e.ruc); toast(`Traídos de la nube: ${f.length} elemento(s).`); render();
    } catch (er) { toast(er.message, 'err'); }
  };
  Cr.subir = async () => {
    const e = emp(); if (!e) return; const d = S.cargados[e.ruc] || {};
    for (const k of Object.keys(d)) await espejo(e.ruc, k, d[k]);
    toast('Conciliación subida a la nube.');
  };


  /* ---------- utilidades ---------- */
  const n2 = (n) => (Number(n) || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const perTxt = (p) => p.slice(4) + '/' + p.slice(0, 4);
  const datos = () => { const e = emp(); return e ? (S.cargados[e.ruc] || null) : null; };
  const cargas = (mod, orig) => { const d = datos() || {}, out = []; Object.keys(d).forEach((k) => { const m = /^cx\|(\d{6})\|(compras|ventas)\.(erp|sire)$/.exec(k); if (m && m[2] === mod && m[3] === orig) out.push({ periodo: m[1], clave: k, fileName: d[k].fileName, loadedAt: d[k].loadedAt, rows: d[k].rows }); }); return out.sort((a, b) => a.periodo < b.periodo ? -1 : 1); };
  const periodos = (mod) => { const s = new Set(); ['erp', 'sire'].forEach((o) => cargas(mod, o).forEach((c) => s.add(c.periodo))); return [...s].sort().reverse(); };
  /* almacén compartido con otros módulos (p. ej. Detracciones): mismo IndexedDB y mismo espejo en lmi_datos */
  /* sincronización automática (la usa SireSync): lectura y escritura locales SIN espejo, para no devolver a la nube lo recién traído */
  Cr.nube = {
    local: (ruc) => leerLocal(ruc),
    poner: async (ruc, clave, valor) => {
      const d = await abrir(), s = d.transaction('kv', 'readwrite');
      await new Promise((res, rej) => { s.objectStore('kv').put(valor, ruc + '|' + clave); s.oncomplete = res; s.onerror = s.onabort = () => rej(s.error); });
      if (S.cargados[ruc]) S.cargados[ruc][clave] = valor;
    },
    clave: /^(cx\|\d{6}\|(compras|ventas)\.(erp|sire)|dc\|\d{4}|r4\|\d{4}|dtc|cxo|nt)$/,
  };
  Cr.almacen = { asegurar: () => ensure(), datos: () => datos(), escribir: (clave, valor) => escribir(emp().ruc, clave, valor), cargas, periodos, xlsx: (h) => xlsx(h), notas: () => notas(), nota: (k, v) => Cr.nota(k, v) };
  const opciones = () => Object.assign({}, OPT0, (datos() || {}).cxo || {});
  const notas = () => (datos() || {}).nt || {};
  async function leerTexto(f) {
    if (typeof leerTextoSire === 'function') return leerTextoSire(f);
    return f.text();
  }
  function ensure() {
    const e = emp(); if (!e) return false;
    if (S.cargados[e.ruc]) return true;
    if (!S.cargando[e.ruc]) { S.cargando[e.ruc] = 1; leerLocal(e.ruc).then((d) => { S.cargados[e.ruc] = d; delete S.cargando[e.ruc]; render(); }).catch((er) => { S.cargados[e.ruc] = {}; delete S.cargando[e.ruc]; toast('No se pudo abrir el almacenamiento local: ' + er.message, 'err'); render(); }); }
    return false;
  }

  /* ---------- carga de fuentes ---------- */
  Cr.cargar = async (mod, orig) => {
    const inp = document.getElementById(`cx_${mod}_${orig}`), f = inp && inp.files[0];
    if (!f) return toast('Elige un archivo.', 'err');
    return Cr.cargarArchivo(mod, orig, f, false);
  };
  /* carga un archivo (SIRE o ContaSis) a su fuente; silent=true (sincronización API) reemplaza sin preguntar y no abre pantallas */
  Cr.cargarArchivo = async (mod, orig, f, silent) => {
    const e = emp();
    try {
      const tabular = orig === 'erp' && /\.(xlsx|csv)$/i.test(f.name);
      let text = tabular ? '' : await leerTexto(f); let res, per, rucs;
      if (orig === 'sire' && mod === 'compras' && /^\d{8,11}\|/.test(text) && typeof SIRE_HEAD !== 'undefined') text = SIRE_HEAD.join('|') + '\n' + text;   /* propuesta sin cabecera */
      if (tabular) {
        /* registro del sistema contable en Excel/CSV: cabeceras alternativas (solo aquí, no en el SIRE) */
        let aoa;
        if (/\.xlsx$/i.test(f.name)) aoa = await leerXlsx(f);
        else { const tx = await leerTexto(f); const d = [';', ',', '\t', '|'].map((x) => [x, (tx.split(/\r?\n/, 1)[0] || '').split(x).length]).sort((a, b) => b[1] - a[1])[0][0]; aoa = tx.split(/\r?\n/).map((l) => l.split(d).map((c) => c.replace(/^"|"$/g, ''))); }
        res = C.parseTabular(aoa, mod); if (res.errors.length) return toast(res.errors[0], 'err');
        per = Object.keys(res.periodo).sort((a, b) => res.periodo[b] - res.periodo[a])[0]; rucs = Object.keys(res.ruc);
      } else if (orig === 'sire') {
        res = C.parseSIRE(text, mod); if (res.errors.length) return toast(res.errors[0], 'err');
        per = Object.keys(res.periodo).sort((a, b) => res.periodo[b] - res.periodo[a])[0]; rucs = Object.keys(res.ruc);
      } else {
        const nm = C.parsePLEName(f.name); res = C.parsePLE(text, mod);
        if (nm && nm.libro !== C.MOD[mod].libro) return toast(`El archivo es del libro ${nm.libro}; en ${mod} se espera ${C.MOD[mod].libro}.`, 'err');
        per = nm ? nm.periodo : Object.keys(res.periodos).sort((a, b) => res.periodos[b] - res.periodos[a])[0]; rucs = nm ? [nm.ruc] : [];
      }
      if (rucs.length && rucs.some((r) => r !== e.ruc)) return toast(`El archivo es del RUC ${rucs.join(', ')} y la empresa activa es ${e.ruc}. No se cargó.`, 'err');
      if (!per) { per = (window.perGlobal ? perGlobal() : ''); per = per ? per.replace('-', '') : ''; }
      if (!/^\d{6}$/.test(per)) return toast('No pude detectar el período del archivo.', 'err');
      if (!res.rows.length) return toast('El archivo no tiene comprobantes (' + res.bad + ' filas descartadas).', 'err');
      const clave = `cx|${per}|${mod}.${orig}`, previo = (datos() || {})[clave];
      if (previo && !silent) {
        const p = C.previewDiff(mod, previo.rows, res.rows);
        if (!(await ask(`Ya hay una carga de ${perTxt(per)} (${previo.fileName}). Al reemplazarla: ${p.nuevos} nuevos, ${p.cambios} cambiados, ${p.iguales} iguales y ${p.ausentes} que ya no estarían.`, 'Reemplazar'))) return;
      }
      await escribir(e.ruc, clave, { fileName: f.name, loadedAt: Date.now(), n: res.rows.length, rows: res.rows });
      if (!silent) { toast(`${ORIG[orig]}: ${res.rows.length} comprobantes de ${perTxt(per)} cargados` + (res.bad ? ` (${res.bad} filas descartadas)` : '') + '.'); S.per = per; render(); }
    } catch (er) { console.error(er); if (!silent) toast('No se pudo cargar: ' + er.message, 'err'); else throw er; }
  };
  Cr.migrar = async (mod) => {
    const e = emp(), pg = perGlobal().replace('-', ''), b = baseDe(e, +pg.slice(0, 4), +pg.slice(4));
    if (!window.CopSire || !CopSire.soloSire(b, mod)) return toast('Ese período no se puede migrar automáticamente.', 'err');
    const rows = b[mod].map((o) => CopSire.recDeFila(mod, o));
    await escribir(e.ruc, `cx|${pg}|${mod}.sire`, { fileName: 'Registro de la app (migrado del SIRE)', loadedAt: Date.now(), n: rows.length, rows });
    toast(`${rows.length} comprobantes guardados como fuente SIRE de ${perTxt(pg)}.`); render();
  };
  Cr.vistaFuentes = () => { const e = emp(); if (!e) return sinEmpresa(); if (!ensure()) return '<div class="card muted">Cargando fuentes…</div>'; return vFuentes(e); };
  Cr.quitar = async (clave) => { const e = emp(); if (await ask('¿Quitar esta carga de la conciliación?')) { await escribir(e.ruc, clave, undefined); render(); } };

  /* ---------- vistas ---------- */
  function modSel() { if (S.fijo) return ''; return `<div class="row"><div><label>Registro</label><select onchange="Cruce.setMod(this.value)">${Object.keys(MODS).map((m) => `<option value="${m}" ${S.mod === m ? 'selected' : ''}>${MODS[m]}</option>`).join('')}</select></div></div>`; }
  Cr.setMod = (m) => { S.mod = m; S.per = ''; S.filtro = 'todos'; render(); };
  Cr.setSub = (s) => { if (s === 'fuentes') { A.tab('fuentes'); return; } S.sub = s; render(); };
  Cr.setPer = (p) => { if (typeof A !== 'undefined' && A.setPer && /^\d{6}$/.test(p)) A.setPer(p.slice(0, 4) + '-' + p.slice(4)); else { S.per = p; render(); } };   /* un solo período para toda la suite */
  Cr.setFiltro = (f) => { S.filtro = f; render(); };

  Cr.resumen = (mod, per) => { const e = emp(); if (!e || !ensure()) return null; const r = correr(e, mod, per); return r ? r : null; };
  /* vista fijada a un registro (Compras o Ventas) para las pestañas Compras/Ventas */
  Cr.viewMod = function (mod) { const g = window.perGlobal ? perGlobal() : ''; if (S.mod !== mod || S.gper !== g) { S.mod = mod; S.gper = g; S.per = ''; S.filtro = 'todos'; } S.fijo = true; try { return Cr.view(); } finally { S.fijo = false; } };
  /* pestaña propia «3 · Correlativos» de Compras / Ventas */
  Cr.viewCorr = function (mod) {
    const e = emp(); if (!e) return sinEmpresa();
    if (!ensure()) return '<div class="card muted">Cargando correlativos…</div>';
    if (S.mod !== mod) { S.mod = mod; S.per = ''; S.filtro = 'todos'; }
    S.fijo = true; try { return vCorr(e); } finally { S.fijo = false; }
  };
  Cr.view = function () {
    const e = emp(); if (!e) return sinEmpresa();
    if (!ensure()) return '<div class="card muted">Cargando conciliación…</div>';
    const sub = `<div class="row" style="gap:6px;margin-bottom:10px">${SUB.map(([k, l]) => `<button class="b ${S.sub === k ? 'p' : ''}" onclick="Cruce.setSub('${k}')">${l}</button>`).join('')}
      <span style="flex:1"></span><button class="b" onclick="Cruce.traer()">Traer de la nube</button><button class="b" onclick="Cruce.subir()">Subir a la nube</button></div>`;
    return sub + ({ fuentes: vFuentes, cruce: vCruce, acum: vAcum, corr: vCorr }[S.sub])(e);
  };

  function vFuentes(e) {
    const pg = (window.perGlobal ? perGlobal() : '').replace('-', ''), a = +pg.slice(0, 4), m = +pg.slice(4);
    let h = `<div class="card"><h2>Fuentes — ${esc(e.nombre)} · ${perTxt(pg)}</h2>
      <p class="muted small ayuda">Todas las cargas en un solo lugar y cada fuente se guarda <b>por separado</b>: el <b>SIRE</b> (sincronizado con SUNAT o desde archivo RCE/RVIE) y el registro exportado de <b>ContaSis</b> (PLE 8.1 / 14.1 en .txt o .zip, o Excel/CSV; en Excel/CSV las cabeceras pueden variar y se reconocen por su nombre). El período se toma del archivo; si no lo trae, se usa el período de trabajo del encabezado. El cruce de ambas fuentes se hace en <b>Conciliación SIRE</b> y no cambia.</p></div><div class="grid2">`;
    for (const mod of ['compras', 'ventas']) for (const o of ['sire', 'erp']) {
      const c = cargas(mod, o).find((x) => x.periodo === pg), T = mod === 'compras' ? 'Compras' : 'Ventas';
      h += `<div class="card"><h2>${o === 'sire' ? 'SIRE' : 'ContaSis'} · ${T}</h2>` +
        (c ? `<div class="msg m-ok">✔ ${c.rows.length} comprobantes de ${perTxt(pg)}<div class="small">${esc(c.fileName)} · ${new Date(c.loadedAt).toLocaleString('es-PE')}</div></div>` : `<div class="msg m-warn">Sin cargar para ${perTxt(pg)}</div>`) +
        `<div class="row"><div style="min-width:0"><label>${o === 'sire' ? (mod === 'compras' ? 'Archivo SIRE RCE' : 'Archivo SIRE RVIE') + ' (.txt, .csv o .zip)' : 'Registro de ContaSis (.txt, .zip, .xlsx o .csv)'}</label><input type="file" id="cx_${mod}_${o}" accept="${o === 'erp' ? '.txt,.zip,.xlsx,.csv' : '.txt,.csv,.zip'}"></div><button class="b p" onclick="Cruce.cargar('${mod}','${o}')">Cargar archivo</button></div>` +
        (o === 'sire' ? `<div class="row" style="margin-top:6px"><button class="b" onclick="A.tab('sire')">Sincronizar con SUNAT (API SIRE)</button></div>` : '') +
        (o === 'sire' && !c && window.CopSire && CopSire.soloSire(baseDe(e, a, m), mod) ? `<div class="row" style="margin-top:6px"><button class="b" onclick="Cruce.migrar('${mod}')">Usar como fuente SIRE lo ya guardado en el Registro de ${T}</button></div><p class="muted small">Ese período ya tiene ${baseDe(e, a, m)[mod].length} comprobantes del SIRE en el Registro; esto los guarda también como fuente SIRE para el cruce (no borra nada).</p>` : '') +
        `</div>`;
    }
    h += `</div>`;
    const all = ['compras', 'ventas'].flatMap((mod) => ['erp', 'sire'].flatMap((o) => cargas(mod, o).map((c) => Object.assign(c, { o, mod }))));
    h += `<div class="card"><h2>Cargas guardadas</h2>` + (all.length ? `<div class="scroll"><table><tr><th>Período</th><th>Registro</th><th>Origen</th><th>Archivo</th><th class="n">Comprobantes</th><th>Cargado</th><th></th></tr>` + all.sort((x, y) => x.periodo < y.periodo ? 1 : -1).map((c) => `<tr><td>${perTxt(c.periodo)}</td><td>${MODS[c.mod]}</td><td>${ORIG[c.o]}</td><td>${esc(c.fileName)}</td><td class="n">${c.rows.length}</td><td class="small">${new Date(c.loadedAt).toLocaleString('es-PE')}</td><td><button class="b d" style="padding:2px 8px" onclick="Cruce.quitar('${c.clave}')">Quitar</button></td></tr>`).join('') + `</table></div>` : '<p class="muted small">Todavía no hay cargas.</p>') + `</div>`;
    const o = opciones();
    h += `<div class="card"><h2>Opciones del cruce</h2><div class="row"><div><label>Tolerancia (S/)</label><input id="cxTol" value="${o.tol}" style="width:80px"></div><div><label>Tolerancia IGV/total en Compras (S/)</label><input id="cxTolI" value="${o.tolIgv}" style="width:80px"></div>
      <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="cxAbs" ${o.absNC ? 'checked' : ''}> Comparar notas de crédito en valor absoluto</label><button class="b" onclick="Cruce.guardarOpc()">Guardar</button></div></div>`;
    return h;
  }
  Cr.guardarOpc = async () => {
    const v = (id) => parseFloat(String(document.getElementById(id).value).replace(',', '.'));
    const o = { tol: v('cxTol'), tolIgv: v('cxTolI'), absNC: document.getElementById('cxAbs').checked };
    if (!(o.tol >= 0) || !(o.tolIgv >= 0)) return toast('Las tolerancias deben ser números ≥ 0.', 'err');
    await escribir(emp().ruc, 'cxo', o); toast('Opciones guardadas.');
  };

  function datasetsDe(mod, orig) { return cargas(mod, orig).map((c) => ({ periodo: c.periodo, fileName: c.fileName, loadedAt: c.loadedAt, rows: c.rows })); }
  function correr(e, mod, per) {
    const E = cargas(mod, 'erp').find((c) => c.periodo === per), R = cargas(mod, 'sire').find((c) => c.periodo === per);
    if (!E || !R) return null;
    const o = opciones(), erpAcum = C.acumular(mod, datasetsDe(mod, 'erp'), e.ruc).rows;
    const histSire = C.acumular(mod, datasetsDe(mod, 'sire').filter((d) => d.periodo !== per), e.ruc).rows;
    const clone = (rows) => rows.map((r) => Object.assign({}, r));
    return C.cross(mod, clone(E.rows), clone(R.rows), { empRuc: e.ruc, tol: o.tol, tolIgv: o.tolIgv, absNC: o.absNC, periodo: per, histSire, erpAcum });
  }
  const FL = { base: 'Base', igv: 'IGV', noGrav: 'No grav.', otros: 'Otros', total: 'Total', moneda: 'Moneda', tc: 'T.C.', estado: 'Estado', fecha: 'Fecha', ndoc: 'Doc.' };
  const difTxt = (x) => x.difs.map((d) => typeof d.a === 'number' ? `${FL[d.f] || d.f}: ${n2(d.a)} vs ${n2(d.b)}` : `${FL[d.f] || d.f}: ${d.a} vs ${d.b}`).join(' · ');
  function vCruce(e) {
    const ps = periodos(S.mod).filter((p) => cargas(S.mod, 'erp').some((c) => c.periodo === p) && cargas(S.mod, 'sire').some((c) => c.periodo === p));
    let h = `<div class="card"><h2>Conciliación ${esc(MODS[S.mod])}</h2>${modSel().replace('</div></div>', `</div><div><label>Período (con ERP y SIRE cargados)</label><select onchange="Cruce.setPer(this.value)">${ps.map((p) => `<option value="${p}" ${p === S.per ? 'selected' : ''}>${perTxt(p)}</option>`).join('')}</select></div></div>`)}`;
    if (!ps.length) return h + `<div class="msg m-warn">Carga en <b>Fuentes</b> el ERP y el SIRE del mismo período.</div></div>`;
    if (!ps.includes(S.per)) { const g = (window.perGlobal ? perGlobal() : '').replace('-', ''); S.per = ps.includes(g) ? g : ps[0]; }
    if (S.fijo) { const g = (window.perGlobal ? perGlobal() : '').replace('-', ''); if (g && !ps.includes(g)) return h.replace(/<select onchange="Cruce.setPer[\s\S]*?<\/select>/, `<select onchange="Cruce.setPer(this.value)"><option selected>${perTxt(g)} · sin ERP y SIRE</option>${ps.map((p) => `<option value="${p}">${perTxt(p)}</option>`).join('')}</select>`) + `<div class="msg m-warn">El período <b>${perTxt(g)}</b> no tiene el ERP y el SIRE cargados: cárgalos en <b>Fuentes</b> o cambia el período arriba.</div></div>`; }
    const r = correr(e, S.mod, S.per), s = r.stats, nt = notas();
    h += `<div class="row" style="gap:8px;margin:8px 0">` + [['todos', 'Todos (' + s.n + ')'], ...Object.keys(ST).filter((k) => s[k]).map((k) => [k, ST[k][0] + ' (' + s[k] + ')'])].map(([k, l]) => `<button class="b ${S.filtro === k ? 'p' : ''}" onclick="Cruce.setFiltro('${k}')">${esc(l)}</button>`).join('') + `<span style="flex:1"></span><button class="b p" onclick="Cruce.exportar()">Exportar a Excel</button></div>
      <p class="small muted">ERP S/ ${n2(s.tSys)} · SIRE S/ ${n2(s.tSire)} · diferencia S/ ${n2(s.tSys - s.tSire)}${s.hist ? ` · ${s.hist} cruzados con otro período` : ''}${s.car ? ` · ${s.car} por clave CAR` : ''}</p>`;
    const items = r.items.filter((x) => S.filtro === 'todos' || x.st === S.filtro);
    h += `<div class="scroll"><table><tr><th>Estado</th><th>Comprobante</th><th>${S.mod === 'compras' ? 'Proveedor' : 'Cliente'}</th><th class="n">ERP</th><th class="n">SIRE</th><th>Detalle</th><th>Nota</th></tr>` + items.slice(0, 500).map((x) => {
      const q = x.sys || x.sire, k = S.per + '|' + S.mod + '|' + x.key, [l, c] = ST[x.st];
      return `<tr><td><span class="badge ${c}">${l}</span>${x.via === 'hist' ? ' <span class="badge b-gray">otro período</span>' : ''}</td><td>${esc(q.tipo)} ${esc(q.serieRaw || q.serie)}-${esc(q.numRaw || q.num)}<div class="small muted">${esc(q.fecha)}</div></td><td>${esc(q.nombre)}<div class="small muted">${esc(q.ndoc)}</div></td><td class="n">${x.sys ? n2(x.sys.total) : '—'}</td><td class="n">${x.sire ? n2(x.sire.total) : '—'}</td><td class="small">${esc(difTxt(x) || x.nota || '')}</td><td><input value="${esc(nt[k] || '')}" style="width:150px" onchange="Cruce.nota(${esc(JSON.stringify(k)).replace(/"/g, '&quot;')},this.value)"></td></tr>`;
    }).join('') + `</table></div>${items.length > 500 ? `<p class="small muted">Se muestran 500 de ${items.length}; el Excel incluye todos.</p>` : ''}</div>`;
    return h;
  }
  Cr.nota = async (k, v) => { const n = Object.assign({}, notas()); v.trim() ? n[k] = v.trim() : delete n[k]; await escribir(emp().ruc, 'nt', n); };

  function vAcum(e) {
    let h = `<div class="card"><h2>Acumulados por empresa</h2>${modSel()}<p class="muted small ayuda">Une las cargas de todos los períodos: si un comprobante aparece en varias, vale la última información cargada (no es un duplicado).</p></div>`;
    for (const o of ['erp', 'sire']) {
      const ds = datasetsDe(S.mod, o); h += `<div class="card"><h2>${ORIG[o]}</h2>`;
      if (!ds.length) { h += '<p class="muted small">Sin cargas.</p></div>'; continue; }
      const a = C.acumular(S.mod, ds, e.ruc), dup = ds.map((d) => ({ d, r: C.dupDetect(S.mod, d.rows.map((x) => Object.assign({}, x)), { empRuc: e.ruc }) }));
      h += `<p class="small">${a.rows.length} comprobantes únicos · S/ ${n2(a.rows.reduce((t, x) => t + x.total, 0))}</p><table><tr><th>Período de carga</th><th>Archivo</th><th class="n">Filas</th><th class="n">Nuevos</th><th class="n">Actualizados</th><th class="n">Duplicados</th><th class="n">Posibles</th></tr>` +
        a.cargas.map((c, i) => { const q = dup.find((x) => x.d.periodo === c.periodo).r; return `<tr><td>${perTxt(c.periodo)}</td><td>${esc(c.fileName)}</td><td class="n">${c.filas}</td><td class="n">${c.nuevos}</td><td class="n">${c.actualizados}</td><td class="n">${q.dups.length ? `<b style="color:var(--err)">${q.dups.length}</b>` : 0}</td><td class="n">${q.posibles.length}</td></tr>`; }).join('') + `</table>`;
      const lst = dup.flatMap((x) => x.r.dups.concat(x.r.posibles).map((g) => Object.assign({ per: x.d.periodo }, g)));
      if (lst.length) h += `<details><summary>Ver duplicados y posibles (${lst.length})</summary><table>` + lst.slice(0, 100).map((g) => `<tr><td>${perTxt(g.per)}</td><td><span class="badge ${g.kind === 'dup' ? 'b-err' : 'b-warn'}">${g.kind === 'dup' ? 'Duplicado' : 'Posible'}</span></td><td>${esc(g.rows[0].tipo)} ${esc(g.rows[0].serieRaw || g.rows[0].serie)}-${esc(g.rows[0].numRaw || g.rows[0].num)}</td><td class="small">${esc(g.motivo)}</td></tr>`).join('') + `</table></details>`;
      h += `</div>`;
    }
    return h;
  }

  function vCorr(e) {
    let h = `<div class="card"><h2>Correlativos</h2>${modSel()}<p class="muted small ayuda">Se analiza el ERP acumulado por tipo y serie; cada salto se contrasta con el SIRE y con otros períodos antes de darlo por faltante.</p></div>`;
    const A1 = C.acumular(S.mod, datasetsDe(S.mod, 'erp'), e.ruc).rows;
    if (!A1.length) return h + `<div class="card"><div class="msg m-warn">Carga el ERP en <b>Fuentes</b>.</div></div>`;
    const sr = datasetsDe(S.mod, 'sire'), B = sr.length ? C.acumular(S.mod, sr, e.ruc).rows : null, res = C.corrAnalizar(A1, B);
    h += `<div class="card"><p class="small muted">${res.noNum ? res.noNum + ' comprobantes con número no numérico quedaron fuera. ' : ''}${res.sinFecha ? res.sinFecha + ' sin fecha (se ubican por su carga).' : ''}</p>`;
    const EST = { ok: 'b-ok', inicio: 'b-ok', cubierto: 'b-ok', sinhist: 'b-gray', incierto: 'b-warn', salto: 'b-err', repite: 'b-err' };
    res.series.forEach((s) => {
      h += `<h3 style="margin:12px 0 4px">Tipo ${esc(s.tipo)} · Serie ${esc(s.serie)}</h3><table><tr><th>Período</th><th class="n">Comprob.</th><th class="n">Anulados</th><th>Rango</th><th>Saltos internos</th><th>Continuidad</th></tr>` + s.periodos.map((p) => {
        const hz = p.huecos.map((x) => `${x.a}–${x.b} ${x.falta.length ? '<b style="color:var(--err)">faltan ' + x.falta.map((f) => f[0] + (f[1] > f[0] ? '–' + f[1] : '')).join(', ') + '</b>' : '(cubierto)'}`).join('<br>') || '—';
        return `<tr><td>${perTxt(p.per)}</td><td class="n">${p.n}</td><td class="n">${p.anul}</td><td>${p.min}–${p.max}</td><td class="small">${hz}</td><td><span class="badge ${EST[p.cont.estado] || ''}">${esc(p.cont.estado)}</span> <span class="small">${esc(p.cont.detalle)}</span></td></tr>`;
      }).join('') + `</table>`;
    });
    return h + `</div>`;
  }

  /* ---------- exportación a Excel (xlsx mínimo con JSZip) ---------- */
  const col = (i) => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  const xe = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  async function xlsx(hojas) {
    const z = new JSZip();
    z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + hojas.map((h, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>');
    z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    z.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + hojas.map((h, i) => `<sheet name="${xe(h.nombre).slice(0, 31)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>');
    z.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + hojas.map((h, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + '</Relationships>');
    hojas.forEach((h, i) => z.file(`xl/worksheets/sheet${i + 1}.xml`, '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + h.filas.map((f, r) => `<row r="${r + 1}">` + f.map((v, c) => v === '' || v == null ? '' : (typeof v === 'number' ? `<c r="${col(c)}${r + 1}"><v>${v}</v></c>` : `<c r="${col(c)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${xe(v)}</t></is></c>`)).join('') + '</row>').join('') + '</sheetData></worksheet>'));
    return z.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  Cr.exportar = async () => {
    const e = emp(), r = correr(e, S.mod, S.per); if (!r) return;
    const nt = notas(), s = r.stats;
    const res = [['Conciliación ' + MODS[S.mod]], ['Empresa', e.nombre + ' (' + e.ruc + ')'], ['Período', perTxt(S.per)], [], ['Estado', 'Cantidad']].concat(Object.keys(ST).map((k) => [ST[k][0], s[k] || 0])).concat([[], ['Total ERP', Math.round(s.tSys * 100) / 100], ['Total SIRE', Math.round(s.tSire * 100) / 100], ['Diferencia', Math.round((s.tSys - s.tSire) * 100) / 100]]);
    const det = [['Estado', 'Tipo', 'Serie', 'Número', 'Fecha', 'Doc. contraparte', 'Nombre', 'Total ERP', 'Total SIRE', 'Detalle', 'Nota']].concat(r.items.map((x) => { const q = x.sys || x.sire; return [ST[x.st][0] + (x.via === 'hist' ? ' (otro período)' : ''), q.tipo, q.serieRaw || q.serie, q.numRaw || q.num, q.fecha, q.ndoc, q.nombre, x.sys ? x.sys.total : '', x.sire ? x.sire.total : '', difTxt(x) || x.nota || '', nt[S.per + '|' + S.mod + '|' + x.key] || '']; }));
    download(await xlsx([{ nombre: 'Resumen', filas: res }, { nombre: 'Detalle', filas: det }]), `Conciliacion_${S.mod}_${e.ruc}_${S.per}.xlsx`);
  };
})();
