/* Renta de 4.ª categoría: recibos por honorarios recibidos (TXT de SUNAT) y retención del 8 %.
   El ERP no emite este reporte: la fuente es el TXT de SUNAT. La fecha y el importe de pago se ingresan a mano
   (se sugiere lo que informa el TXT). El mes de declaración es el de la fecha de pago.
   Lógica pura en R4.* (probada en Node); la pestaña usa el almacén de Cruce (IndexedDB + lmi_datos, clave r4|AAAA por año de emisión). */
(function (root) {
  'use strict';
  const R4 = {};
  const TASA = 0.08, UMBRAL = 1500;
  R4.TASA = TASA; R4.UMBRAL = UMBRAL;
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const digs = (s) => String(s == null ? '' : s).replace(/\D/g, '');
  const r2 = (n) => Math.round((Number(n) || 0) * 100 + (n < 0 ? -1e-9 : 1e-9)) / 100;
  const num = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isNaN(x) ? 0 : x; };
  const dmy = (s) => { const m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(String(s == null ? '' : s).trim()); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
  /* «RHO E001-61», «RH E001-00061» y «E001-61» son el mismo recibo */
  R4.normDoc = (s) => { s = String(s == null ? '' : s).toUpperCase().replace(/^\s*RHO?\s+/, '').replace(/\s+/g, ''); const m = /^([A-Z0-9]+)-0*(\d+)$/.exec(s); return m ? m[1] + '-' + m[2] : s; };
  R4.clave = (ruc, doc) => ruc + '|' + doc;

  /* TXT de SUNAT (palotes). Columnas: 0 fecha, 1 tipo, 2 número, 3 estado, 4 tipo doc. emisor, 5 n.º emisor, 6 nombre, 7 tipo de renta, 8 gratuito,
     9 descripción, 10 observación, 11 moneda, 12 renta bruta, 13 impuesto a la renta, 14 renta neta, 15 pendiente de pago.
     Descripción y observación son texto libre y pueden traer palotes: se leen 9 campos desde la izquierda y 5 desde la derecha. */
  R4.parse = function (text) {
    const o = { rows: [], errors: [], warns: [], bad: 0, dup: 0 }, seen = new Set();
    const L = String(text).replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
    if (!L.length) { o.errors.push('El archivo está vacío.'); return o; }
    if (!norm(L[0].split('|')[0]).startsWith('fechadeemision')) { o.errors.push('No se reconoce el TXT. Se esperaba la relación de recibos por honorarios recibidos descargada de SUNAT (primera columna «Fecha de Emisión», separada por palotes).'); return o; }
    for (let i = 1; i < L.length; i++) {
      const f = L[i].split('|'); if (f.length && f[f.length - 1].trim() === '') f.pop();
      if (f.length < 16) { o.bad++; continue; }
      const a = f.slice(0, 9), z = f.slice(f.length - 5), mid = f.slice(9, f.length - 5), fe = dmy(a[0]);
      const esNum = (v) => /^-?[\d,]*\.?\d+$/.test(String(v).trim());
      if (!fe || !esNum(z[1]) || !esNum(z[2])) { o.bad++; continue; }
      const desc = mid.length <= 2 ? (mid[0] || '').trim() : mid.slice(0, -1).map((v) => v.trim()).join(' | ');
      const ruc = digs(a[5]), doc = R4.normDoc(a[2]), est = a[3].trim(), mon = z[0].trim();
      const x = { k: R4.clave(ruc, doc), f: fe, td: a[1].trim(), doc, est, anu: /ANULADO/i.test(est) && !/^\s*NO\s+ANULADO/i.test(est), ruc, rs: a[6].trim(), tr: a[7].trim(), desc,
        mon, usd: /D[OÓ]L|USD|US\$/i.test(mon), bru: r2(num(z[1])), ret: r2(num(z[2])), net: r2(num(z[3])), pen: r2(num(z[4])) };
      if (seen.has(x.k)) { o.dup++; continue; } seen.add(x.k); o.rows.push(x);
    }
    if (!o.rows.length) o.errors.push('El TXT no trae recibos con la estructura esperada (16 columnas separadas por palotes).');
    if (o.bad) o.warns.push(o.bad + ' línea(s) no tienen la estructura esperada y se omitieron.');
    if (o.dup) o.warns.push(o.dup + ' recibo(s) repetidos dentro del TXT: se tomó uno solo.');
    return o;
  };

  R4.porAnio = (rows) => rows.reduce((o, r) => { (o[r.f.slice(0, 4)] = o[r.f.slice(0, 4)] || []).push(r); return o; }, {});
  /* la clave es RUC + serie-número; un recibo repetido en otro TXT se actualiza (p. ej. si se anuló) */
  R4.fusionar = function (exist, nuevas) {
    const m = new Map(exist.map((r) => [r.k, r])), st = { nuevas: 0, cambiadas: 0, iguales: 0 };
    nuevas.forEach((r) => { const p = m.get(r.k); if (!p) { st.nuevas++; m.set(r.k, r); } else if (JSON.stringify(p) !== JSON.stringify(r)) { st.cambiadas++; m.set(r.k, r); } else st.iguales++; });
    return { rows: [...m.values()].sort((a, b) => (a.f < b.f ? -1 : a.f > b.f ? 1 : a.k < b.k ? -1 : 1)), st };
  };

  /* retención: 8 % de la renta bruta solo si el recibo supera S/ 1,500 (con S/ 1,500 exactos no hay retención) */
  R4.retCalc = (bru) => (bru > UMBRAL ? r2(bru * TASA) : 0);
  /* pago sugerido según el TXT: lo ya pagado = neta − pendiente de pago; sin fecha de pago en el TXT se sugiere la de emisión */
  R4.sugerido = function (r) {
    if (r.anu) return null;
    const pagado = r2(r.net - r.pen);
    return pagado > 0 ? { imp: pagado, fp: r.f } : null;
  };
  /* Recibos de Planillas PRo (pl_prestadores4ta) → filas y pagos de R4. Planillas es la fuente: allí se importan los recibos,
     se fija la fecha de pago y el indicador de retención del IR (el mismo que alimenta el PLAME). */
  R4.desdePlanillas = function (prestadores) {
    const rows = [], pagos = {};
    (prestadores || []).forEach((p) => (p.recibos || []).forEach((r) => {
      const doc = R4.normDoc((r.serie || '') + '-' + (r.numero || '')), ruc = digs(p.ruc), k = R4.clave(ruc, doc);
      const fe = r.fechaEmision || '', fp = r.fechaPago || fe, mon = r.moneda || 'PEN';
      const ind = r.retIR === '1' || r.retIR === '0' ? r.retIR : (num(r.retencion) > 0 ? '1' : '0');
      rows.push({ k, f: fe, td: r.tipo === 'N' ? 'NC' : 'RHE', doc, est: 'EMITIDO', anu: false, ruc, rs: p.nombre || '', tr: '', desc: r.descripcion || '', mon, usd: /USD|D[OÓ]L/i.test(mon),
        bru: r2(num(r.bruto)), ret: r2(num(r.retencion)), net: r2(num(r.neto)), pen: 0, sinRet: ind === '0', origenPl: true });
      if (fp) pagos[k] = { fp, imp: r2(num(r.neto)), manual: false };
    }));
    rows.sort((a, b) => (a.f < b.f ? -1 : a.f > b.f ? 1 : a.k < b.k ? -1 : 1));
    return { rows, pagos };
  };
  R4.perDe = (iso) => (iso ? iso.slice(0, 4) + iso.slice(5, 7) : '');

  /* análisis de un mes de declaración. pagos: { clave: { fp, imp } } */
  R4.analizar = function (rows, pagos, per) {
    const pag = []; const dif = []; let ret = 0, bruto = 0, retTxt = 0;
    rows.forEach((r) => {
      if (r.anu) return;
      const p = pagos[r.k], fp = p && /^\d{4}-\d{2}-\d{2}$/.test(p.fp || '') ? p.fp : '';
      const rc = r.sinRet ? 0 : R4.retCalc(r.bru), obs = [];
      if (!r.sinRet && rc !== r.ret) obs.push(rc > r.ret ? `SUNAT informa retención ${r.ret.toFixed(2)} y correspondería ${rc.toFixed(2)}.` : `SUNAT informa retención ${r.ret.toFixed(2)} y no correspondería (bruto ≤ ${UMBRAL}).`);
      if (r.usd) obs.push('Recibo en moneda extranjera: la retención se calcula sobre el importe en soles; convierte con el tipo de cambio que corresponda.');
      const item = { r, p: p || null, fp, rc, obs, perPago: fp ? R4.perDe(fp) : '' };
      if (fp && p && p.imp > 0 && p.imp < r.net - 0.01) item.obs.push('Pago parcial: el importe pagado es menor a la renta neta; revisa la retención.');
      if (fp && R4.perDe(fp) === per) { pag.push(item); ret += rc; bruto += r.bru; retTxt += r.ret; }
      else if (!fp && r.f.slice(0, 7).replace('-', '') <= per) dif.push(item);
    });
    return { pagados: pag, diferidos: dif, retencion: r2(ret), bruto: r2(bruto), retTxt: r2(retTxt) };
  };
  R4.periodos = (rows, pagos) => { const s = new Set(); rows.forEach((r) => { const p = pagos[r.k]; if (!r.anu && p && p.fp) s.add(R4.perDe(p.fp)); }); return [...s].sort().reverse(); };

  if (typeof module !== 'undefined' && module.exports) { module.exports = R4; return; }
  root.Renta4 = R4;

  /* ---------- pestaña ---------- */
  const E = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n2 = (n) => (Number(n) || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dm = (s) => (s ? s.split('-').reverse().join('/') : '');
  const MES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Setiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const perTxt = (p) => (p ? MES[+p.slice(4) - 1] + ' ' + p.slice(0, 4) : '—');
  const S = { per: '', vista: 'pagados', q: '' };
  const PLC = {};          /* caché por RUC de los recibos de Planillas PRo */
  const hash = (o) => JSON.stringify(o).length + ':' + R4.huellaTxt(o);
  R4.huellaTxt = (o) => { let h = 0; const t = JSON.stringify(o); for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h; };
  async function leerPlanillas(e) {
    if (!root.Cloud || !Cloud.logged || !e) return;
    const c = PLC[e.ruc] || (PLC[e.ruc] = { ts: 0, data: null, cargando: false });
    if (c.cargando || Date.now() - c.ts < 4000) return;
    c.cargando = true;
    try {
      const em = await Cloud.select('lmi_empresas', 'select=id&ruc=eq.' + encodeURIComponent(e.ruc));
      let data = { rows: [], pagos: {} };
      if (em && em.length) {
        const ps = await Cloud.select('pl_prestadores4ta', 'select=id,ruc,data&empresa_id=eq.' + em[0].id);
        data = R4.desdePlanillas((ps || []).map((x) => Object.assign({}, x.data, { ruc: x.ruc })));
      }
      const cambio = !c.data || hash(c.data) !== hash(data);
      c.data = data; c.ts = Date.now();
      if (cambio) render();
    } catch (er) { c.ts = Date.now(); console.warn('Renta 4.ª: no se pudo leer Planillas PRo', er); }
    finally { c.cargando = false; }
  }
  const desdePl = () => { const e = typeof emp === 'function' ? emp() : null; const c = e && PLC[e.ruc]; return c && c.data && c.data.rows.length ? c.data : null; };
  const lee0 = () => { const d = (root.Cruce.almacen.datos() || {}), rows = [], pagos = {}; Object.keys(d).filter((k) => /^r4\|\d{4}$/.test(k)).forEach((k) => { (d[k].rows || []).forEach((r) => rows.push(r)); Object.assign(pagos, d[k].pagos || {}); }); return { rows, pagos, d }; };
  const lee = () => { const pl = desdePl(); if (!pl) return lee0(); const l = lee0(); return { rows: pl.rows, pagos: pl.pagos, d: l.d, pl: true }; };
  const anioDe = (k, rows) => { const r = rows.find((x) => x.k === k); return r ? r.f.slice(0, 4) : ''; };
  R4.setPer = (v) => { S.per = v; render(); };
  R4.setVista = (v) => { S.vista = v; render(); };
  R4.setQ = (v) => { S.q = v; render(); };
  async function guardarPago(k, nuevo) {
    const { rows, d } = lee(), y = anioDe(k, rows); if (!y) return;
    const cur = d['r4|' + y] || { rows: [], pagos: {} }, pagos = Object.assign({}, cur.pagos || {});
    if (nuevo) pagos[k] = nuevo; else delete pagos[k];
    await Cruce.almacen.escribir('r4|' + y, Object.assign({}, cur, { actualizado: Date.now(), pagos }));
  }
  R4.pago = async (k, campo, v) => {
    const p = Object.assign({ fp: '', imp: 0 }, lee().pagos[k] || {});
    if (campo === 'fp') p.fp = v; else p.imp = r2(num(v));
    p.manual = true; await guardarPago(k, p.fp || p.imp ? p : null); render();
  };
  R4.usarSugerido = async (k) => { const r = lee().rows.find((x) => x.k === k), s = r && R4.sugerido(r); if (!s) return toast('El TXT no informa pagos para este recibo.', 'err'); const cur = lee().pagos[k] || {}; await guardarPago(k, { fp: cur.fp || s.fp, imp: s.imp, manual: true }); render(); };
  R4.nota = async (k, v) => { await Cruce.almacen.nota('R|' + k, v); };
  R4.cargar = async () => {
    const e = emp(), fs = [...document.getElementById('r4F').files]; if (!fs.length) return toast('Elige uno o más archivos TXT.', 'err');
    try {
      let nuevas = [];
      for (const f of fs) {
        const p = R4.parse(typeof leerTextoSire === 'function' ? await leerTextoSire(f) : await f.text());
        if (p.errors.length) return toast(`${f.name}: ${p.errors[0]}`, 'err');
        if (p.warns.length) toast(`${f.name}: ${p.warns.join(' ')}`);
        nuevas = nuevas.concat(p.rows);
      }
      const por = R4.porAnio(nuevas), d = Cruce.almacen.datos() || {}, t = { nuevas: 0, cambiadas: 0, iguales: 0 };
      for (const y of Object.keys(por)) {
        const cur = d['r4|' + y] || { rows: [], pagos: {} }, m = R4.fusionar(cur.rows || [], por[y]);
        t.nuevas += m.st.nuevas; t.cambiadas += m.st.cambiadas; t.iguales += m.st.iguales;
        await Cruce.almacen.escribir('r4|' + y, { actualizado: Date.now(), rows: m.rows, pagos: cur.pagos || {} });
      }
      toast(`Recibos: ${t.nuevas} nuevos, ${t.cambiadas} actualizados, ${t.iguales} ya estaban.`); render();
    } catch (er) { console.error(er); toast('No se pudo cargar: ' + er.message, 'err'); }
  };
  R4.exportar = async () => {
    const u = R4._ult; if (!u) return toast('Abre primero la pestaña con datos.', 'err');
    const { a, e, per } = u, nt = Cruce.almacen.notas(), sit = (i) => i.map((x) => [x.r.doc, x.r.rs, x.r.ruc, dm(x.r.f), x.r.bru, x.r.ret, x.rc, x.r.net, x.r.pen, dm(x.fp), x.p ? x.p.imp : '', x.obs.join(' '), nt['R|' + x.r.k] || '']);
    const cab = ['Recibo', 'Emisor', 'RUC', 'Emisión', 'Renta bruta', 'Retención SUNAT', 'Retención calculada (8 % si bruto > 1,500)', 'Renta neta', 'Pendiente (SUNAT)', 'Fecha de pago', 'Importe pagado', 'Observaciones', 'Nota'];
    const res = [['Renta de 4.ª categoría — ' + perTxt(per)], ['Empresa', e.nombre + ' (' + e.ruc + ')'], [], ['Recibos pagados en el mes', a.pagados.length], ['Renta bruta', a.bruto], ['Retención del mes (calculada)', a.retencion], ['Retención informada por SUNAT', a.retTxt], ['Diferidos (sin pago registrado)', a.diferidos.length]];
    download(await Cruce.almacen.xlsx([{ nombre: 'Resumen', filas: res }, { nombre: 'Pagados', filas: [cab].concat(sit(a.pagados)) }, { nombre: 'Diferidos', filas: [cab].concat(sit(a.diferidos)) }]), `Renta4_${e.ruc}_${per}.xlsx`);
  };

  R4.view = function () {
    const e = emp(); if (!e) return sinEmpresa();
    if (!root.Cruce || !Cruce.almacen.asegurar()) return '<div class="card muted">Cargando renta de 4.ª categoría…</div>';
    leerPlanillas(e);
    const { rows, pagos, pl } = lee();
    let h = pl ? `<div class="card"><h2>Renta de 4.ª categoría — ${E(e.nombre)}</h2><p class="muted small ayuda">Los recibos por honorarios vienen de <b>Planillas PRo</b> (la misma información que alimenta el PLAME). Aquí se calcula y revisa la retención del mes; la fecha de pago y el indicador de retención del IR se corrigen en Planillas PRo → Honorarios 4ta.</p><div class="row"><button class="b" onclick="A.tab('plan')">Abrir Planillas PRo</button></div></div>` : `<div class="card"><h2>Renta de 4.ª categoría — ${E(e.nombre)}</h2><p class="muted small">Carga el TXT de recibos por honorarios recibidos descargado de SUNAT. Los recibos se acumulan por empresa y una repetición se actualiza. La retención del 8 % se calcula solo si la renta bruta del recibo supera S/ ${UMBRAL.toLocaleString('es-PE')}. El mes de declaración es el de la <b>fecha de pago</b>, que ingresas a mano (el sistema sugiere lo que informa el TXT). Los datos quedan en tu navegador y en tu nube, no en el repositorio.</p>
      <div class="row"><div><label>Recibos por honorarios (.txt) — uno o varios</label><input type="file" id="r4F" multiple accept=".txt,.csv"></div><button class="b p" onclick="Renta4.cargar()">Cargar</button></div></div>`;
    if (!rows.length) return h + '<div class="card"><p class="muted">Todavía no hay recibos cargados.</p></div>';
    S.per = (typeof perAM === 'function' ? perAM() : [0, 0]).map((x, i) => (i ? String(x).padStart(2, '0') : String(x))).join('');   /* período único de ContaPRo (encabezado) */
    const optPer = [S.per];
    const a = S.per ? R4.analizar(rows, pagos, S.per) : { pagados: [], diferidos: [], retencion: 0, bruto: 0, retTxt: 0 };
    h += `<div class="card"><div class="row"><div><label>Mes de declaración (por fecha de pago)</label><div style="padding:8px 0"><b>${perTxt(S.per)}</b> <span class="small muted">(se cambia arriba, en el encabezado)</span></div></div>
      <div><label>Mostrar</label><select onchange="Renta4.setVista(this.value)"><option value="pagados" ${S.vista === 'pagados' ? 'selected' : ''}>Pagados en el mes (${a.pagados.length})</option><option value="diferidos" ${S.vista === 'diferidos' ? 'selected' : ''}>Sin pago registrado (${a.diferidos.length})</option><option value="todos" ${S.vista === 'todos' ? 'selected' : ''}>Todos los recibos (${rows.length})</option></select></div>
      <div><label>Buscar</label><input value="${E(S.q)}" onchange="Renta4.setQ(this.value)" placeholder="emisor, RUC o recibo"></div></div>`;
    h += `<p><b>Retención del mes: S/ ${n2(a.retencion)}</b> · renta bruta pagada S/ ${n2(a.bruto)} · retención informada por SUNAT S/ ${n2(a.retTxt)}</p>`;
    if (Math.abs(a.retencion - a.retTxt) > 0.05) h += `<div class="msg m-warn">La retención calculada difiere de la que informa el TXT en S/ ${n2(a.retencion - a.retTxt)}. Revisa las observaciones por recibo.</div>`;
    const anul = rows.filter((r) => r.anu).length; if (anul) h += `<p class="small muted">${anul} recibo(s) anulado(s) se excluyen del cálculo.</p>`;
    const todos = rows.map((r) => ({ r, p: pagos[r.k] || null, fp: (pagos[r.k] || {}).fp || '', rc: r.sinRet ? 0 : R4.retCalc(r.bru), obs: [] }));
    const lista = (S.vista === 'pagados' ? a.pagados : S.vista === 'diferidos' ? a.diferidos : todos).filter((x) => !S.q || (x.r.rs + ' ' + x.r.ruc + ' ' + x.r.doc).toLowerCase().includes(S.q.toLowerCase()));
    const nt = Cruce.almacen.notas(); R4._ult = { a, e, per: S.per };
    h += `<div class="scroll"><table><tr><th>Recibo</th><th>Emisor</th><th>Emisión</th><th class="n">Renta bruta</th><th class="n">Ret. SUNAT</th><th class="n">Ret. calculada</th><th class="n">Neta</th><th class="n">Pendiente</th><th>Fecha de pago</th><th class="n">Importe pagado</th><th>Observaciones</th><th>Nota</th></tr>` +
      lista.slice(0, 400).map((x) => { const s = R4.sugerido(x.r), k = E(x.r.k).replace(/'/g, '&#39;'); return `<tr${x.r.anu ? ' style="opacity:.55"' : ''}><td>${E(x.r.doc)}${x.r.anu ? ' <span class="badge b-err">Anulado</span>' : ''}</td><td>${E(x.r.rs)}<div class="small muted">${E(x.r.ruc)}</div></td><td>${dm(x.r.f)}</td><td class="n">${n2(x.r.bru)}</td><td class="n">${n2(x.r.ret)}</td><td class="n">${n2(x.rc)}</td><td class="n">${n2(x.r.net)}</td><td class="n">${n2(x.r.pen)}</td>` +
        (x.r.anu ? '<td></td><td></td>' : `<td><input type="date" value="${E(x.fp)}" onchange="Renta4.pago('${k}','fp',this.value)">${s && !x.fp ? `<div class="small muted">Sugerido: ${dm(s.fp)}</div>` : ''}</td><td class="n"><input type="number" step="0.01" min="0" value="${x.p && x.p.imp ? x.p.imp : ''}" placeholder="${s ? s.imp.toFixed(2) : ''}" onchange="Renta4.pago('${k}','imp',this.value)" style="width:100px">${s ? `<div><button class="b" onclick="Renta4.usarSugerido('${k}')">Usar sugerido</button></div>` : ''}</td>`) +
        `<td class="small">${E(x.obs.join(' '))}</td><td><input value="${E(nt['R|' + x.r.k] || '')}" onchange="Renta4.nota('${k}',this.value)" style="min-width:140px"></td></tr>`; }).join('') + `</table></div>${lista.length > 400 ? `<p class="small muted">Se muestran 400 de ${lista.length}.</p>` : ''}`;
    if (pl) h = h.replace(/<input type="date"/g, '<input disabled type="date"').replace(/<input type="number"/g, '<input disabled type="number"');
    return h + '<div style="margin-top:10px"><button class="b" onclick="Renta4.exportar()">Exportar a Excel</button></div></div>';
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
