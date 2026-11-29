/* Detracciones (SPOT): constancias de depósito de SUNAT por empresa y cruce con el registro del ERP.
   Lógica pura en Detr.* (probada en Node); la pestaña usa el almacén de Cruce (IndexedDB + lmi_datos, clave dc|AAAA). */
(function (root) {
  'use strict';
  const D = {};
  const C = typeof require === 'function' && typeof module !== 'undefined' ? require('./conciliacion-core.js') : root.Concil;

  /* ---------- lectura del CSV de constancias (portal SOL) ---------- */
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  function split(line) {
    const o = []; let c = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"') { if (line[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { o.push(c); c = ''; } else c += ch;
    }
    o.push(c); return o;
  }
  const iso = (s) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s).trim()); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
  const COLS = { c: 'numeroconstancia', pt: 'periodotributario', rp: 'rucproveedor', np: 'nombreproveedor', ta: 'tipodedocumentoadquiriente', ra: 'numerodedocumentoadquiriente', na: 'nombrerazonsocialdeladquiriente', fp: 'fechapago', m: 'montodeposito', tb: 'tipobien', to: 'tipooperacion', tc: 'tipodecomprobante', s: 'seriedecomprobante', n: 'numerodecomprobante', cta: 'numerodecuenta' };
  D.parse = function (text) {
    const out = { rows: [], bad: 0, errors: [] };
    const L = String(text).replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
    if (!L.length) { out.errors.push('El archivo está vacío.'); return out; }
    const h = split(L[0]).map(norm), ix = {};
    Object.keys(COLS).forEach((k) => { ix[k] = h.indexOf(COLS[k]); });
    const falta = ['c', 'rp', 'ra', 'fp', 'm', 'tb', 's', 'n'].filter((k) => ix[k] < 0);
    if (falta.length) { out.errors.push('No es un archivo de constancias de detracción: faltan columnas (' + falta.map((k) => COLS[k]).join(', ') + ').'); return out; }
    for (let i = 1; i < L.length; i++) {
      const f = split(L[i]), g = (k) => (ix[k] >= 0 ? String(f[ix[k]] == null ? '' : f[ix[k]]).trim() : '');
      const m = parseFloat(g('m')), fp = iso(g('fp'));
      if (!g('c') || !(m >= 0) || !fp) { out.bad++; continue; }
      out.rows.push({ c: g('c'), cta: g('cta'), pt: g('pt'), rp: g('rp'), np: g('np'), ra: g('ra'), na: g('na'), fp, m, tb: g('tb').padStart(3, '0'), to: g('to'), tc: g('tc'), s: g('s'), n: g('n') });
    }
    return out;
  };

  /* ---------- acumulado por empresa (la constancia es la clave) ---------- */
  D.fusionar = function (exist, nuevas) {
    const map = new Map(exist.map((r) => [r.c, r])), st = { nuevas: 0, iguales: 0, cambiadas: 0 };
    nuevas.forEach((r) => {
      const p = map.get(r.c);
      if (!p) st.nuevas++; else if (JSON.stringify(p) === JSON.stringify(r)) st.iguales++; else st.cambiadas++;
      map.set(r.c, r);
    });
    return { rows: [...map.values()], st };
  };
  D.lado = (r, ruc) => (r.rp === ruc ? 'ventas' : (r.ra === ruc ? 'compras' : ''));
  D.porAnio = (rows) => rows.reduce((o, r) => { (o[r.fp.slice(0, 4)] = o[r.fp.slice(0, 4)] || []).push(r); return o; }, {});

  /* ---------- resumen ---------- */
  D.resumen = function (rows, ruc, tasaDe) {
    const o = { compras: {}, ventas: {}, ajenas: 0 };
    rows.forEach((r) => {
      const l = D.lado(r, ruc); if (!l) { o.ajenas++; return; }
      const x = o[l][r.tb] = o[l][r.tb] || { n: 0, monto: 0, tasa: tasaDe ? tasaDe(r.tb) : null };
      x.n++; x.monto += r.m;
    });
    return o;
  };

  /* plazo referencial del depósito del adquirente: 5.º día hábil del mes siguiente a la anotación en el Registro de Compras.
     No considera la fecha de pago al proveedor, que puede adelantar el plazo. pc = período de anotación AAAAMM; hab(anio,mes,n) → ISO */
  D.plazo = function (pc, hab) {
    const m = /^(\d{4})(\d{2})$/.exec(String(pc || '')); if (!m) return '';
    let a = +m[1], me = +m[2] + 1; if (me > 12) { me = 1; a++; }
    return hab(a, me, 5) || '';
  };

  /* ---------- cruce con el registro del ERP ---------- */
  const rec = (mod, x) => C.mkRec(mod, { tipo: x.tc, serie: x.s, numero: x.n, ndoc: x.rp });
  /* constancias: del lado `mod`; reg: filas normalizadas del ERP (Concil.mkRec); tasaDe(codigo) → % o null */
  D.cruzar = function (mod, constancias, reg, ruc, tasaDe, hab) {
    const mine = constancias.filter((r) => D.lado(r, ruc) === mod);
    const idx = new Map();
    reg.forEach((r) => { const k = C.keyOf(mod, r); (idx.get(k) || idx.set(k, []).get(k)).push(r); });
    const usadas = new Set(), items = [];
    mine.forEach((r) => {
      const k = C.keyOf(mod, rec(mod, r)), cand = idx.get(k), g = cand && cand[0];
      const t = tasaDe ? tasaDe(r.tb) : null;
      if (!g) { items.push({ st: 'sinreg', c: r }); return; }
      usadas.add(g);
      const esp = t == null ? null : Math.round(Math.abs(g.total) * t / 100);
      let st = 'ok', nota = '';
      if (g.moneda === 'USD') { st = 'usd'; nota = 'Comprobante en dólares: revisar manualmente el importe.'; }
      else if (t == null) { st = 'sintasa'; nota = 'Código de bien sin tasa en los datos maestros.'; }
      else if (Math.abs(esp - r.m) > 1) { st = 'dif'; nota = `Se esperaba ${esp} (${t} % de ${Math.abs(g.total).toFixed(2)}) y se depositó ${r.m}.`; }
      const rc = String(g.detr || '').trim();
      if (st === 'ok' && /\d/.test(rc) && rc.replace(/^0+/, '') !== r.c.replace(/^0+/, '')) { st = 'constdif'; nota = `El registro anota la constancia ${rc} y SUNAT informa ${r.c}.`; }
      const plazo = mod === 'compras' && hab ? D.plazo(g.pc, hab) : '';
      items.push({ st, c: r, reg: g, esperado: esp, nota, plazo, tarde: !!plazo && r.fp > plazo, sinConstRegistro: !/\d/.test(rc) });
    });
    const cs = new Set(mine.map((r) => r.c.replace(/^0+/, '')));
    const conDetrSinConst = reg.filter((r) => /\d/.test(String(r.detr || '')) && !usadas.has(r) && !cs.has(String(r.detr).trim().replace(/^0+/, '')));
    const cuenta = (s) => items.filter((x) => x.st === s).length, cuenta2 = (f) => items.filter((x) => x[f]).length;
    return { items, conDetrSinConst, stats: { n: items.length, ok: cuenta('ok'), dif: cuenta('dif'), sinreg: cuenta('sinreg'), usd: cuenta('usd'), sintasa: cuenta('sintasa'), constdif: cuenta('constdif'), tarde: cuenta2('tarde'), sinConstRegistro: items.filter((x) => x.reg && x.sinConstRegistro).length, conDetrSinConst: conDetrSinConst.length } };
  };

  if (typeof module !== 'undefined' && module.exports) { module.exports = D; return; }
  root.Detr = D;

  /* ---------- pestaña ---------- */
  const ST = { ok: ['Coincide', 'b-ok'], dif: ['Monto distinto', 'b-err'], sinreg: ['Sin comprobante en el registro', 'b-err'], usd: ['En dólares', 'b-warn'], sintasa: ['Sin tasa', 'b-warn'], constdif: ['Constancia distinta', 'b-warn'] };
  const S = { sub: 'const', lado: 'compras', filtro: 'todos', mes: '' };
  const E = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n2 = (n) => (Number(n) || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dmy = (s) => s.split('-').reverse().join('/');
  const tasaDe = (c) => (root.Maestros ? Maestros.tasa(c) : null);
  const todas = () => { const d = (root.Cruce.almacen.datos() || {}); return Object.keys(d).filter((k) => /^dc\|\d{4}$/.test(k)).flatMap((k) => d[k].rows); };
  D.setSub = (s) => { S.sub = s; render(); };
  D.setLado = (l) => { S.lado = l; S.filtro = 'todos'; render(); };
  D.setMes = (m) => { S.mes = m; render(); };
  D.setFiltro = (f) => { S.filtro = f; render(); };

  D.nota = async (c, v) => { await Cruce.almacen.nota('D|' + c, v); };
  D.exportar = async () => {
    const u = D._ult; if (!u) return toast('Abre primero el cruce.', 'err');
    const { r, it, e } = u, nt = Cruce.almacen.notas(), s = r.stats;
    const res = [['Cruce de detracciones (' + S.lado + ')'], ['Empresa', e.nombre + ' (' + e.ruc + ')'], [], ['Estado', 'Cantidad']].concat(Object.keys(ST).map((k) => [ST[k][0], s[k] || 0])).concat([['Fuera de plazo (referencial)', s.tarde || 0]]);
    const det = [['Estado', 'Constancia', 'Tipo', 'Serie', 'Número', 'Contraparte', 'Fecha de pago', 'Tipo de bien', 'Depósito', 'Esperado', 'Plazo referencial', 'Fuera de plazo', 'Detalle', 'Nota']].concat(it.map((x) => [ST[x.st][0], x.c.c, x.c.tc, x.c.s, x.c.n, S.lado === 'compras' ? x.c.np : x.c.na, dmy(x.c.fp), x.c.tb, x.c.m, x.esperado == null ? '' : x.esperado, x.plazo ? dmy(x.plazo) : '', x.tarde ? 'Sí' : '', x.nota || '', nt['D|' + x.c.c] || '']));
    download(await Cruce.almacen.xlsx([{ nombre: 'Resumen', filas: res }, { nombre: 'Detalle', filas: det }]), `Detracciones_${S.lado}_${e.ruc}.xlsx`);
  };

  D.view = function () {
    const e = emp(); if (!e) return sinEmpresa();
    if (!root.Cruce || !Cruce.almacen.asegurar()) return '<div class="card muted">Cargando detracciones…</div>';
    const sub = `<div class="row" style="gap:6px;margin-bottom:10px">${[['const', 'Constancias'], ['cruce', 'Cruce con el registro']].map(([k, l]) => `<button class="b ${S.sub === k ? 'p' : ''}" onclick="Detr.setSub('${k}')">${l}</button>`).join('')}</div>`;
    return sub + (S.sub === 'const' ? vConst(e) : vCruce(e));
  };
  function vConst(e) {
    const rows = todas(), r = D.resumen(rows, e.ruc, tasaDe);
    let h = `<div class="card"><h2>Constancias de detracción — ${E(e.nombre)}</h2><p class="muted small">Carga el CSV de constancias de depósito descargado del portal de SUNAT (todas las columnas del formato original). Las constancias se acumulan por empresa; una constancia repetida se actualiza y no se duplica. Los datos quedan en tu navegador y en tu nube, no en el repositorio.</p>
      <div class="row"><div><label>Constancias (.csv) — uno o varios</label><input type="file" id="dtF" multiple accept=".csv,.txt"></div><button class="b p" onclick="Detr.cargar()">Cargar</button></div></div>`;
    if (!rows.length) return h + '<div class="card"><p class="muted">Todavía no hay constancias cargadas.</p></div>';
    const tabla = (lado, tit) => { const k = Object.keys(r[lado]).sort(); return `<div class="card"><h2>${tit}</h2>` + (k.length ? `<table><tr><th>Tipo de bien o servicio</th><th class="n">Tasa</th><th class="n">Constancias</th><th class="n">Depósitos S/</th></tr>` + k.map((c) => `<tr><td>${c}</td><td class="n">${r[lado][c].tasa == null ? '—' : r[lado][c].tasa + ' %'}</td><td class="n">${r[lado][c].n}</td><td class="n">${n2(r[lado][c].monto)}</td></tr>`).join('') + `<tr><td><b>Total</b></td><td></td><td class="n"><b>${k.reduce((t, c) => t + r[lado][c].n, 0)}</b></td><td class="n"><b>${n2(k.reduce((t, c) => t + r[lado][c].monto, 0))}</b></td></tr></table>` : '<p class="muted small">Sin constancias.</p>') + '</div>'; };
    h += tabla('compras', 'Depósitos que hizo la empresa (compras: es la adquirente)') + tabla('ventas', 'Depósitos que recibió la empresa (ventas: es la proveedora)');
    if (r.ajenas) h += `<div class="msg m-warn">${r.ajenas} constancia(s) no corresponden al RUC de la empresa activa (ni como proveedor ni como adquirente).</div>`;
    const fechas = rows.map((x) => x.fp).sort(); h += `<p class="small muted">${rows.length} constancias · fechas de pago del ${dmy(fechas[0])} al ${dmy(fechas[fechas.length - 1])}.</p>`;
    return h;
  }
  D.cargar = async () => {
    const e = emp(), fs = [...document.getElementById('dtF').files]; if (!fs.length) return toast('Elige uno o más archivos.', 'err');
    try {
      let nuevas = [];
      for (const f of fs) {
        const p = D.parse(typeof leerTextoSire === 'function' ? await leerTextoSire(f) : await f.text());
        if (p.errors.length) return toast(`${f.name}: ${p.errors[0]}`, 'err');
        const aj = p.rows.filter((r) => !D.lado(r, e.ruc)).length;
        if (aj === p.rows.length) return toast(`${f.name}: ninguna constancia corresponde al RUC ${e.ruc}. No se cargó.`, 'err');
        nuevas = nuevas.concat(p.rows);
      }
      const por = D.porAnio(nuevas), d = Cruce.almacen.datos() || {}; let t = { nuevas: 0, iguales: 0, cambiadas: 0 };
      for (const y of Object.keys(por)) {
        const prev = (d['dc|' + y] || { rows: [] }).rows, m = D.fusionar(prev, por[y]);
        t.nuevas += m.st.nuevas; t.iguales += m.st.iguales; t.cambiadas += m.st.cambiadas;
        await Cruce.almacen.escribir('dc|' + y, { actualizado: Date.now(), rows: m.rows });
      }
      toast(`Constancias: ${t.nuevas} nuevas, ${t.cambiadas} actualizadas, ${t.iguales} ya estaban.`); render();
    } catch (er) { console.error(er); toast('No se pudo cargar: ' + er.message, 'err'); }
  };
  function vCruce(e) {
    const rows = todas(); let h = `<div class="card"><h2>Cruce de constancias con el registro</h2><div class="row"><div><label>Registro</label><select onchange="Detr.setLado(this.value)"><option value="compras" ${S.lado === 'compras' ? 'selected' : ''}>Compras (depósitos hechos)</option><option value="ventas" ${S.lado === 'ventas' ? 'selected' : ''}>Ventas (depósitos recibidos)</option></select></div></div>`;
    const cs = Cruce.almacen.cargas(S.lado, 'erp');
    if (!rows.length || !cs.length) return h + `<div class="msg m-warn">Necesitas constancias cargadas y el registro del ERP (PLE) cargado en <b>Conciliación SIRE → Fuentes</b>.</div></div>`;
    const reg = Concil.acumular(S.lado, cs.map((c) => ({ periodo: c.periodo, fileName: c.fileName, loadedAt: c.loadedAt, rows: c.rows })), e.ruc).rows;
    const r = D.cruzar(S.lado, rows, reg, e.ruc, tasaDe, root.Maestros ? Maestros.diaHabil : null), s = r.stats, nt = Cruce.almacen.notas();
    h += `<p class="small muted">Registro ERP acumulado de ${cs.length} período(s): ${reg.length} comprobantes. Importe esperado = tasa del bien × total del comprobante, redondeado al sol (tolerancia de 1 sol). El plazo es referencial: 5.º día hábil del mes siguiente a la anotación en el registro (con feriados de Datos maestros); no considera la fecha de pago al proveedor, que puede adelantarlo.</p>
      <div class="row" style="gap:8px">` + [['todos', 'Todos (' + s.n + ')']].concat(Object.keys(ST).filter((k) => s[k]).map((k) => [k, ST[k][0] + ' (' + s[k] + ')']).concat(s.tarde ? [['tarde', 'Fuera de plazo (' + s.tarde + ')']] : [])).map(([k, l]) => `<button class="b ${S.filtro === k ? 'p' : ''}" onclick="Detr.setFiltro('${k}')">${E(l)}</button>`).join('') + `</div>`;
    if (s.sinConstRegistro) h += `<div class="msg m-warn">${s.sinConstRegistro} comprobante(s) del registro tienen constancia en SUNAT pero no la tienen anotada en el campo de detracción del ERP.</div>`;
    const it = r.items.filter((x) => S.filtro === 'todos' || x.st === S.filtro || (S.filtro === 'tarde' && x.tarde));
    D._ult = { r, it, e };
    h += `<div class="scroll"><table><tr><th>Estado</th><th>Constancia</th><th>Comprobante</th><th>${S.lado === 'compras' ? 'Proveedor' : 'Adquirente'}</th><th>Fecha pago</th><th class="n">Depósito</th><th class="n">Esperado</th><th>Plazo</th><th>Detalle</th><th>Nota</th></tr>` + it.slice(0, 400).map((x) => `<tr><td><span class="badge ${ST[x.st][1]}">${ST[x.st][0]}</span></td><td>${E(x.c.c)}</td><td>${E(x.c.tc)} ${E(x.c.s)}-${E(x.c.n)}</td><td>${E(S.lado === 'compras' ? x.c.np : x.c.na)}</td><td>${dmy(x.c.fp)}</td><td class="n">${n2(x.c.m)}</td><td class="n">${x.esperado == null ? '—' : n2(x.esperado)}</td><td>${x.plazo ? (x.tarde ? '<span class="badge b-warn">' + dmy(x.plazo) + ' · tarde</span>' : dmy(x.plazo)) : '—'}</td><td class="small">${E(x.nota || '')}</td><td><input value="${E(nt['D|' + x.c.c] || '')}" onchange="Detr.nota('${E(x.c.c)}',this.value)" style="min-width:160px"></td></tr>`).join('') + `</table></div>${it.length > 400 ? `<p class="small muted">Se muestran 400 de ${it.length}.</p>` : ''}`;
    if (r.conDetrSinConst.length) h += `<details><summary>Comprobantes del registro con constancia anotada que no está en el CSV (${r.conDetrSinConst.length})</summary><table>` + r.conDetrSinConst.slice(0, 100).map((g) => `<tr><td>${E(g.tipo)} ${E(g.serieRaw || g.serie)}-${E(g.numRaw || g.num)}</td><td>${E(g.nombre)}</td><td>${E(g.detr)}</td></tr>`).join('') + '</table></details>';
    return h + '<div style="margin-top:10px"><button class="b" onclick="Detr.exportar()">Exportar a Excel</button></div></div>';
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
