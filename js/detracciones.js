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
  const digs = (s) => String(s == null ? '' : s).replace(/\D/g, '');
  const sinCeros = (s) => digs(s).replace(/^0+/, '');
  const rec = (mod, x) => C.mkRec(mod, { tipo: x.tc, serie: x.s, numero: x.n, ndoc: x.rp });
  const dist1 = (a, b) => { // ¿difieren en a lo más un carácter (sustitución, inserción o supresión)?
    if (a === b) return true; if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
  };
  const BAND_MIN = 0.51; // SUNAT redondea al sol: la banda nunca baja de ±0.51

  /* constancias: del lado `mod`; reg: filas del ERP (Concil.mkRec); opt: { tasaDe(codigo)→%|null, minDe(codigo)→{v}, hab, tol, tcdef, max:{AAAAMM:ISO} }.
     Una fila por comprobante con depósito (varias constancias del mismo comprobante se suman y se marcan «duplicada»). */
  D.cruzar = function (mod, constancias, reg, ruc, tasaDe, hab, opt) {
    opt = opt || {}; const tol = Math.max(opt.tol == null ? 1 : +opt.tol, BAND_MIN), tcdef = +opt.tcdef > 0 ? +opt.tcdef : 0, minDe = opt.minDe || null, maxD = opt.max || {};
    const mine = constancias.filter((r) => D.lado(r, ruc) === mod);
    const idx = new Map(); reg.forEach((r) => { const k = C.keyOf(mod, r); (idx.get(k) || idx.set(k, []).get(k)).push(r); });
    const grupos = new Map();
    mine.forEach((r) => { const k = C.keyOf(mod, rec(mod, r)); (grupos.get(k) || grupos.set(k, []).get(k)).push(r); });
    const usadas = new Set(), items = [];
    const plazoDe = (g) => (mod === 'compras' ? (maxD[g.pc] || (hab ? D.plazo(g.pc, hab) : '')) : '');
    grupos.forEach((cs, k) => {
      const c = cs[0], cand = idx.get(k), g = cand && cand[0];
      if (!g) { items.push({ st: 'sinreg', c, cs }); return; }
      usadas.add(g);
      const mdep = cs.reduce((t, x) => t + x.m, 0), codes = [...new Set(cs.map((x) => x.tb))];
      const tasas = codes.map((x) => (tasaDe ? tasaDe(x) : null)), conTasa = tasas.filter((t) => t != null);
      const sinTasa = !tasaDe || conTasa.length !== codes.length;
      let total = Math.abs(g.total), usd = g.moneda === 'USD';
      if (usd) { const tc = g.tc > 0 ? g.tc : tcdef; if (tc > 0) { total = total * tc; usd = false; } }
      let st = 'ok', nota = '', esperado = null;
      if (usd) { st = 'usd'; nota = 'Comprobante en dólares sin tipo de cambio: indícalo en Opciones para validar el importe.'; }
      else if (sinTasa) { st = 'sintasa'; nota = 'Algún código de bien no tiene tasa en los datos maestros.'; }
      else {
        const lo = Math.min(...conTasa), hi = Math.max(...conTasa), rawLo = total * lo / 100, rawHi = total * hi / 100;
        esperado = Math.round(rawLo); const espHi = Math.round(rawHi);
        if (mdep < rawLo - tol - 1e-9 || mdep > rawHi + tol + 1e-9) {
          st = 'dif'; const dev = mdep < rawLo ? mdep - rawLo : mdep - rawHi;
          nota = `Se esperaba ${lo === hi ? esperado : esperado + ' a ' + espHi} (${lo === hi ? lo : lo + ' a ' + hi} % de ${total.toFixed(2)}) y se depositó ${mdep} (diferencia ${dev.toFixed(2)}).`;
        }
        const mins = minDe ? codes.map((x) => minDe(x).v).filter((v) => v != null) : [];
        if (st === 'ok' && mins.length && total <= Math.min(...mins) && Math.min(...mins) > 0) { st = 'sinoblig'; nota = `El comprobante (${total.toFixed(2)}) no supera el mínimo de ${Math.min(...mins)}: hay depósito sin obligación aparente. Revisa si varias facturas forman una misma operación.`; }
      }
      const rc = String(g.detr || '').trim();
      if (st === 'ok' && /\d/.test(rc) && !cs.some((x) => sinCeros(x.c) === sinCeros(rc))) { st = 'constdif'; nota = `El registro anota la constancia ${rc} y SUNAT informa ${cs.map((x) => x.c).join(', ')}.`; }
      const plazo = plazoDe(g), ult = cs.map((x) => x.fp).sort().pop();
      const emi = String(g.fecha || '').slice(0, 7).replace('-', '');
      items.push({ st, c, cs, reg: g, esperado, nota, plazo, tarde: !!plazo && ult > plazo, dup: cs.length > 1, mdep,
        periodoDistinto: !!(emi && c.pt && /^\d{6}$/.test(c.pt) && c.pt !== emi), sinConstRegistro: !/\d/.test(rc) });
    });
    /* comprobantes del registro que el ERP marca con constancia y no tienen depósito: pendientes de pago */
    const cuenta = new Set(mine.map((r) => sinCeros(r.c)));
    const pend = reg.filter((r) => /\d/.test(String(r.detr || '')) && !usadas.has(r)).map((g) => {
      const rc = sinCeros(g.detr), enOtro = cuenta.has(rc);
      return { g, plazo: plazoDe(g), nota: enOtro ? 'La constancia anotada existe en el archivo de SUNAT pero con otro comprobante.' : '' };
    });
    /* observaciones por parecido: constancia sin comprobante ↔ comprobante pendiente del mismo RUC con serie o número casi iguales */
    const similares = [];
    items.filter((x) => x.st === 'sinreg').forEach((x) => {
      const c = x.c, n = sinCeros(c.n);
      pend.forEach((p) => {
        const g = p.g; if (mod === 'compras' && g.ndoc !== digs(c.rp)) return;
        const n2 = sinCeros(g.numRaw || g.num); if (!n || !n2) return;
        const misma = String(c.s).toUpperCase() === String(g.serieRaw || g.serie).toUpperCase();
        if ((n === n2 && !misma) || (misma && n !== n2 && dist1(n, n2))) similares.push({ c, g, motivo: n === n2 ? 'Mismo número y distinta serie' : 'Número casi igual (un dígito de diferencia)' });
      });
    });
    const n = (f) => items.filter(f).length, st = (s) => n((x) => x.st === s);
    return { items, pend, similares, conDetrSinConst: pend, stats: { n: items.length, ok: st('ok'), dif: st('dif'), sinreg: st('sinreg'), usd: st('usd'), sintasa: st('sintasa'), constdif: st('constdif'), sinoblig: st('sinoblig'), pend: pend.length,
      tarde: n((x) => x.tarde), dup: n((x) => x.dup), periodoDistinto: n((x) => x.periodoDistinto), similares: similares.length,
      sinConstRegistro: n((x) => x.reg && x.sinConstRegistro), conDetrSinConst: pend.length } };
  };

  if (typeof module !== 'undefined' && module.exports) { module.exports = D; return; }
  root.Detr = D;

  /* ---------- pestaña ---------- */
  const ST = { ok: ['Coincide', 'b-ok'], dif: ['Monto distinto', 'b-err'], sinreg: ['Sin comprobante en el registro', 'b-err'], usd: ['En dólares', 'b-warn'], sintasa: ['Sin tasa', 'b-warn'], constdif: ['Constancia distinta', 'b-warn'], sinoblig: ['Depósito sin obligación aparente', 'b-warn'] };
  const S = { sub: 'const', lado: 'compras', filtro: 'todos', mes: '' };
  const cfgDtc = () => Object.assign({ tol: 1, tcdef: 0 }, ((root.Cruce.almacen.datos() || {}).cfg || {}).dtc || {});
  D.setCfg = async (k, v) => { const d = root.Cruce.almacen.datos() || {}, c = Object.assign({}, d.cfg || {}); c.dtc = Object.assign(cfgDtc(), { [k]: parseFloat(v) || 0 }); await Cruce.almacen.escribir('cfg', c); render(); };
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
    const r = D.cruzar(S.lado, rows, reg, e.ruc, tasaDe, root.Maestros ? Maestros.diaHabil : null, { tol: cfgDtc().tol, tcdef: cfgDtc().tcdef, minDe: root.Maestros ? Maestros.minimo : null }), s = r.stats, nt = Cruce.almacen.notas();
    h += `<p class="small muted">Registro ERP acumulado de ${cs.length} período(s): ${reg.length} comprobantes. Importe esperado = tasa del bien × total del comprobante, redondeado al sol (tolerancia configurable, nunca menor a ±0,51). El mínimo para detraer se aplica por operación, no por factura: varias facturas pueden formar una sola operación. El plazo es referencial: 5.º día hábil del mes siguiente a la anotación en el registro (con feriados de Datos maestros); no considera la fecha de pago al proveedor, que puede adelantarlo.</p>
      <div class="row" style="margin-bottom:8px"><div><label>Tolerancia (S/)</label><input type="number" step="0.01" min="0.51" value="${cfgDtc().tol}" onchange="Detr.setCfg('tol',this.value)" style="width:90px"></div><div><label>Tipo de cambio si el registro no lo trae</label><input type="number" step="0.001" min="0" value="${cfgDtc().tcdef || ''}" onchange="Detr.setCfg('tcdef',this.value)" style="width:110px"></div></div>
      <div class="row" style="gap:8px">` + [['todos', 'Todos (' + s.n + ')']].concat(Object.keys(ST).filter((k) => s[k]).map((k) => [k, ST[k][0] + ' (' + s[k] + ')']).concat(s.tarde ? [['tarde', 'Fuera de plazo (' + s.tarde + ')']] : [])).map(([k, l]) => `<button class="b ${S.filtro === k ? 'p' : ''}" onclick="Detr.setFiltro('${k}')">${E(l)}</button>`).join('') + `</div>`;
    if (s.sinConstRegistro) h += `<div class="msg m-warn">${s.sinConstRegistro} comprobante(s) del registro tienen constancia en SUNAT pero no la tienen anotada en el campo de detracción del ERP.</div>`;
    const it = r.items.filter((x) => S.filtro === 'todos' || x.st === S.filtro || (S.filtro === 'tarde' && x.tarde));
    D._ult = { r, it, e };
    h += `<div class="scroll"><table><tr><th>Estado</th><th>Constancia</th><th>Comprobante</th><th>${S.lado === 'compras' ? 'Proveedor' : 'Adquirente'}</th><th>Fecha pago</th><th class="n">Depósito</th><th class="n">Esperado</th><th>Plazo</th><th>Detalle</th><th>Nota</th></tr>` + it.slice(0, 400).map((x) => `<tr><td><span class="badge ${ST[x.st][1]}">${ST[x.st][0]}</span></td><td>${E(x.c.c)}</td><td>${E(x.c.tc)} ${E(x.c.s)}-${E(x.c.n)}</td><td>${E(S.lado === 'compras' ? x.c.np : x.c.na)}</td><td>${dmy(x.c.fp)}</td><td class="n">${n2(x.c.m)}</td><td class="n">${x.esperado == null ? '—' : n2(x.esperado)}</td><td>${x.plazo ? (x.tarde ? '<span class="badge b-warn">' + dmy(x.plazo) + ' · tarde</span>' : dmy(x.plazo)) : '—'}</td><td class="small">${E(x.nota || '')}</td><td><input value="${E(nt['D|' + x.c.c] || '')}" onchange="Detr.nota('${E(x.c.c)}',this.value)" style="min-width:160px"></td></tr>`).join('') + `</table></div>${it.length > 400 ? `<p class="small muted">Se muestran 400 de ${it.length}.</p>` : ''}`;
    if (s.dup) h += `<div class="msg m-warn">${s.dup} comprobante(s) tienen más de una constancia (se suman los depósitos).</div>`;
    if (s.periodoDistinto) h += `<div class="msg">${s.periodoDistinto} constancia(s) con período tributario distinto al mes de emisión del comprobante (informativo).</div>`;
    if (r.similares.length) h += `<details><summary>Posibles coincidencias por parecido (${r.similares.length})</summary><table>` + r.similares.slice(0, 100).map((x) => `<tr><td>Constancia ${E(x.c.c)}: ${E(x.c.s)}-${E(x.c.n)}</td><td>Registro: ${E(x.g.serieRaw || x.g.serie)}-${E(x.g.numRaw || x.g.num)}</td><td>${E(x.motivo)}</td></tr>`).join('') + '</table></details>';
    if (r.pend.length) h += `<details><summary>Comprobantes del registro con constancia anotada que no está en el CSV (${r.pend.length})</summary><table>` + r.pend.slice(0, 100).map(({ g }) => `<tr><td>${E(g.tipo)} ${E(g.serieRaw || g.serie)}-${E(g.numRaw || g.num)}</td><td>${E(g.nombre)}</td><td>${E(g.detr)}</td></tr>`).join('') + '</table></details>';
    return h + '<div style="margin-top:10px"><button class="b" onclick="Detr.exportar()">Exportar a Excel</button></div></div>';
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
