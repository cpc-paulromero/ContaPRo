/* Plan Contable MAESTRO (global) + personalización independiente por empresa.
   · El maestro es único: vive en lmi_maestros (clave «plan», solo el propietario escribe) y se copia al navegador (DB.planM).
   · Cada empresa conserva su plan ya resuelto en e.plan (lo demás de la app lo sigue leyendo igual) y, aparte, SOLO sus ajustes
     en e.planAj = { own: { código: fila }, off: [códigos] }:  own = cuentas propias o editadas;  off = cuentas del maestro desactivadas.
   · e.plan = derivar(maestro, ajustes). Un cambio en una empresa toca únicamente e.plan y e.planAj de esa empresa.
   · Los cambios posteriores del maestro NO se imponen solos: cada empresa decide «Importar novedades» (suma cuentas nuevas y toma las
     descripciones nuevas de las cuentas que no editó) o «Restablecer» (vuelve al maestro y descarta sus ajustes).
   Fila de cuenta: [código, descripción, col3, col4, col5] (formato del plan cargado). Lógica pura en PlanM.* (probada en Node). */
(function (root) {
  'use strict';
  const PM = {};
  const cmp = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const ajVacio = () => ({ own: {}, off: [] });
  const norm = (aj) => ({ own: (aj && aj.own) || {}, off: (aj && aj.off) || [] });
  PM.ajVacio = ajVacio;

  /* maestro (filas) + ajustes → plan resuelto, ordenado por código */
  PM.derivar = function (maestro, aj) {
    aj = norm(aj); const m = new Map((maestro || []).map((r) => [r[0], r]));
    aj.off.forEach((c) => m.delete(c));
    Object.keys(aj.own).forEach((c) => { if (!aj.off.includes(c)) m.set(c, aj.own[c]); });
    return [...m.values()].sort(cmp);
  };
  /* empresa que ya tenía un plan propio: lo que se aparta del maestro pasa a ser ajuste propio (nada se pierde; no se desactiva nada) */
  PM.diff = function (maestro, plan) {
    const m = new Map((maestro || []).map((r) => [r[0], JSON.stringify(r)])), aj = ajVacio();
    (plan || []).forEach((r) => { if (m.get(r[0]) !== JSON.stringify(r)) aj.own[r[0]] = r; });
    return aj;
  };
  /* lo que cambiaría «Importar novedades»: cuentas nuevas del maestro y descripciones nuevas de cuentas no editadas por la empresa */
  PM.novedades = function (maestro, aj, planActual) {
    const nuevo = PM.derivar(maestro, aj), act = new Map((planActual || []).map((r) => [r[0], JSON.stringify(r)]));
    let nuevas = 0, cambiadas = 0; nuevo.forEach((r) => { const a = act.get(r[0]); if (a === undefined) nuevas++; else if (a !== JSON.stringify(r)) cambiadas++; });
    return { nuevas, cambiadas, plan: nuevo, hay: nuevas + cambiadas > 0 };
  };
  PM.editar = function (maestro, aj, fila) { aj = norm(aj); const o = JSON.parse(JSON.stringify(aj)); o.off = o.off.filter((c) => c !== fila[0]); o.own[fila[0]] = fila;
    const base = (maestro || []).find((r) => r[0] === fila[0]); if (base && JSON.stringify(base) === JSON.stringify(fila)) delete o.own[fila[0]]; return o; };
  PM.desactivar = function (maestro, aj, cod) { aj = norm(aj); const o = JSON.parse(JSON.stringify(aj)); delete o.own[cod];
    if ((maestro || []).some((r) => r[0] === cod) && !o.off.includes(cod)) o.off.push(cod); return o; };
  PM.reactivar = function (aj, cod) { aj = norm(aj); const o = JSON.parse(JSON.stringify(aj)); o.off = o.off.filter((c) => c !== cod); return o; };
  PM.resumen = function (maestro, aj) {
    aj = norm(aj); const m = new Set((maestro || []).map((r) => r[0]));
    const own = Object.keys(aj.own); return { modificadas: own.filter((c) => m.has(c)).length, propias: own.filter((c) => !m.has(c)).length, desactivadas: aj.off.length };
  };
  PM.valCodigo = (c) => /^\d{2,15}$/.test(String(c || '').trim());

  if (typeof module !== 'undefined' && module.exports) { module.exports = PM; return; }
  root.PlanM = PM;

  /* ================= integración con la aplicación ================= */
  const E = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nube = () => root.Cloud && Cloud.enabled && Cloud.logged;
  const maestro = () => (DB.planM && DB.planM.rows) || null;
  const S = { q: '', n: 120, off: false };
  PM.maestro = maestro;

  /* da (o actualiza) el plan de UNA empresa a partir del maestro; idempotente: solo actúa si la empresa aún no está enlazada */
  PM.enlazar = function (e) {
    const m = maestro(); if (!m || e.planV) return false;
    e.planAj = (e.plan && e.plan.length) ? PM.diff(m, e.plan) : ajVacio();
    e.plan = PM.derivar(m, e.planAj); e.planV = DB.planM.ver; return true;
  };
  PM.enlazarTodas = function () {
    let n = 0; Object.values(DB.empresas).forEach((e) => { if (PM.enlazar(e)) n++; });
    if (n) save(); return n;
  };
  /* trae el maestro de la nube si es más nuevo que el local */
  PM.traer = async function () {
    if (!nube()) return;
    try {
      const f = await Cloud.select('lmi_maestros', 'select=clave,valor&clave=eq.plan') || [];
      if (f[0] && f[0].valor && f[0].valor.rows && (!DB.planM || (f[0].valor.ver || 0) > (DB.planM.ver || 0))) { DB.planM = f[0].valor; save(); }
    } catch (e) { console.error('plan maestro', e); }
    if (PM.enlazarTodas() && typeof render === 'function') render();
  };

  /* ---- acciones de la empresa activa ---- */
  const guardaEmp = (e, aj, msg) => { e.planAj = aj; e.plan = PM.derivar(maestro() || [], aj); if (msg) toast(msg); save(); render(); };
  PM.setQ = (v) => { S.q = v; S.n = 120; render(); };
  PM.mas = () => { S.n += 200; render(); };
  PM.verOff = () => { S.off = !S.off; render(); };
  PM.editarDesc = (cod, v) => {
    const e = emp(), fila = e.plan.find((r) => r[0] === cod); if (!fila) return;
    const d = String(v).trim(); if (!d) return toast('La descripción no puede quedar vacía.', 'err');
    if (d === fila[1]) return; guardaEmp(e, PM.editar(maestro() || [], e.planAj, [fila[0], d, ...fila.slice(2)]), 'Cuenta ' + cod + ' modificada solo en ' + e.nombre + '.');
  };
  PM.agregar = () => {
    const e = emp(), c = ($('#pmC').value || '').trim(), d = ($('#pmD').value || '').trim();
    if (!PM.valCodigo(c)) return toast('El código debe ser numérico (2 a 15 dígitos).', 'err'); if (!d) return toast('Escribe la descripción.', 'err');
    if (e.plan.some((r) => r[0] === c)) return toast('Esa cuenta ya existe en el plan de esta empresa.', 'err');
    guardaEmp(e, PM.editar(maestro() || [], e.planAj, [c, d, '', '', '']), 'Cuenta ' + c + ' agregada solo a ' + e.nombre + '.');
  };
  PM.desactivarCuenta = async (cod) => {
    const e = emp(), usos = Object.values(e.reglas).filter((r) => r.cuenta === cod).length + (e.glosas[cod] ? 1 : 0) + (e.cfg.cuentaTotal === cod ? 1 : 0);
    if (!(await ask(`¿Desactivar la cuenta ${cod} en ${e.nombre}? Solo afecta a esta empresa.` + (usos ? ` Hoy la usan ${usos} regla(s), glosa(s) o la configuración; quedarán marcadas como «cuenta fuera del plan».` : ''), 'Desactivar'))) return;
    guardaEmp(e, PM.desactivar(maestro() || [], e.planAj, cod), 'Cuenta ' + cod + ' desactivada en esta empresa.');
  };
  PM.reactivarCuenta = (cod) => { const e = emp(); guardaEmp(e, PM.reactivar(e.planAj, cod), 'Cuenta ' + cod + ' reactivada.'); };
  PM.restablecer = async () => {
    const e = emp(), r = PM.resumen(maestro() || [], e.planAj);
    if (!(await ask(`¿Restablecer el plan de ${e.nombre} al Plan Maestro? Se descartan sus ajustes (${r.modificadas} modificadas, ${r.propias} propias, ${r.desactivadas} desactivadas). Las demás empresas no cambian.`, 'Restablecer'))) return;
    e.planV = DB.planM.ver; guardaEmp(e, ajVacio(), 'Plan restablecido al maestro.');
  };
  PM.importar = () => {
    const e = emp(), n = PM.novedades(maestro() || [], e.planAj, e.plan);
    if (!n.hay) return toast('Esta empresa ya tiene todo lo del maestro.');
    e.planV = DB.planM.ver; guardaEmp(e, e.planAj, `Importado del maestro: ${n.nuevas} cuenta(s) nueva(s) y ${n.cambiadas} descripción(es) actualizada(s). Tus ajustes no se tocaron.`);
  };

  /* ---- tarjeta en «Histórico y reglas» ---- */
  PM.vistaEmpresa = function () {
    const e = emp(), m = maestro();
    if (!m) return `<div class="card"><h2>Plan de cuentas de ${E(e.nombre)}</h2><div class="msg m-warn">Todavía no hay Plan Contable Maestro. El propietario lo carga en <b>Datos maestros → Plan contable</b>; cuando exista, esta empresa lo recibe automáticamente.</div></div>`;
    const aj = Object.assign(ajVacio(), e.planAj || {}), r = PM.resumen(m, aj), nov = PM.novedades(m, aj, e.plan);
    const dist = {}; e.plan.forEach((x) => { dist[x[0].length] = (dist[x[0].length] || 0) + 1; });
    const q = S.q.trim().toLowerCase(), lista = e.plan.filter((x) => !q || x[0].startsWith(q) || x[1].toLowerCase().includes(q));
    const base = new Map(m.map((x) => [x[0], JSON.stringify(x)]));
    const off = aj.off.map((c) => m.find((x) => x[0] === c)).filter(Boolean);
    let h = `<div class="card"><h2>Plan de cuentas de ${E(e.nombre)}</h2>
      <p class="muted small ayuda">Esta empresa parte del <b>Plan Contable Maestro</b> (versión ${DB.planM.ver}${DB.planM.fecha ? ' · ' + new Date(DB.planM.fecha).toLocaleDateString('es-PE') : ''}, ${m.length} cuentas). Lo que edites, agregues o desactives aquí vale <b>solo para esta empresa</b>: no cambia el maestro ni a las demás.</p>
      <div class="msg m-info">${e.plan.length} cuentas activas · ${r.modificadas} modificada(s) · ${r.propias} propia(s) · ${r.desactivadas} desactivada(s)<br>Por número de dígitos: ${Object.keys(dist).sort((a, b) => a - b).map((k) => `${k} dígitos: ${dist[k]}`).join(' · ')}</div>`;
    if (nov.hay) h += `<div class="msg m-warn">El maestro tiene novedades para esta empresa: ${nov.nuevas} cuenta(s) nueva(s) y ${nov.cambiadas} descripción(es) distinta(s). «Importar novedades» las suma sin tocar tus ajustes.</div>`;
    h += `<div class="row" style="gap:8px;margin-bottom:10px"><button class="b p" onclick="PlanM.importar()" ${nov.hay ? '' : 'disabled'}>Importar novedades del maestro</button><button class="b d" onclick="PlanM.restablecer()">Restablecer al maestro</button></div>
      <div class="row"><div><label>Buscar cuenta (código o texto)</label><input value="${E(S.q)}" onchange="PlanM.setQ(this.value)" placeholder="p. ej. 6314 o alquiler"></div>
      <div><label>Agregar cuenta a esta empresa</label><div class="row" style="gap:6px"><input id="pmC" placeholder="Código" style="width:130px"><input id="pmD" placeholder="Descripción" style="min-width:220px"><button class="b" onclick="PlanM.agregar()">Agregar</button></div></div></div>
      <div class="scroll" style="max-height:420px"><table><tr><th>Código</th><th>Descripción (editable)</th><th>Origen</th><th></th></tr>` +
      lista.slice(0, S.n).map((x) => { const o = aj.own[x[0]] ? (base.has(x[0]) ? '<span class="badge b-warn">Modificada</span>' : '<span class="badge b-ok">Propia</span>') : '<span class="badge">Maestro</span>';
        const c = E(x[0]); return `<tr><td>${c}</td><td><input value="${E(x[1])}" onchange="PlanM.editarDesc('${c}',this.value)" style="width:100%;min-width:260px"></td><td>${o}</td><td><button class="b d" onclick="PlanM.desactivarCuenta('${c}')">Desactivar</button></td></tr>`; }).join('') +
      `</table></div>${lista.length > S.n ? `<p class="small muted">Se muestran ${S.n} de ${lista.length}. <button class="b" onclick="PlanM.mas()">Mostrar más</button></p>` : `<p class="small muted">${lista.length} cuenta(s).</p>`}`;
    if (off.length) h += `<details style="margin-top:8px"><summary>Cuentas desactivadas en esta empresa (${off.length})</summary><table>${off.slice(0, 200).map((x) => `<tr><td>${E(x[0])}</td><td>${E(x[1])}</td><td><button class="b" onclick="PlanM.reactivarCuenta('${E(x[0])}')">Reactivar</button></td></tr>`).join('')}</table></details>`;
    return h + '</div>';
  };

  /* ---- Plan maestro: pantalla del propietario (Datos maestros → Plan contable) ---- */
  const esProp = async () => { if (!nube()) return !(root.Cloud && Cloud.enabled); try { return (await Cloud.rpc('lmi_es_propietario')) === true; } catch (e) { return false; } };
  PM.vistaMaestro = function () {
    const m = maestro(), p = DB.planM || {};
    return `<div class="card"><h2>Plan contable maestro</h2>
      <p class="muted small ayuda">Es la estructura base de TODAS las empresas, las actuales y las nuevas. Cada empresa puede personalizar su copia sin afectar al maestro. Al subir una versión nueva, las empresas no se modifican solas: cada una decide si importa las novedades.</p>
      <div class="msg m-info">${m ? `Versión ${p.ver} · ${m.length} cuentas${p.archivo ? ' · ' + E(p.archivo) : ''}${p.fecha ? ' · ' + new Date(p.fecha).toLocaleString('es-PE') : ''}` : 'Todavía no hay plan maestro.'}</div>
      <div class="row"><div><label>Plan de cuentas (.xlsx) — uno o varios</label><input type="file" id="pmF" multiple accept=".xlsx"></div>
      <div><label style="margin-bottom:5px">Al subir una versión nueva</label>
        <label style="display:flex;gap:6px;align-items:center;color:var(--ink);font-size:13px"><input type="radio" name="pmModo" value="actualizar" checked> Actualizar: suma las cuentas nuevas y corrige descripciones, sin borrar</label>
        <label style="display:flex;gap:6px;align-items:center;color:var(--ink);font-size:13px"><input type="radio" name="pmModo" value="reemplazar"> Reemplazar el maestro completo</label></div>
      <button class="b p" onclick="PlanM.cargarMaestro()">Guardar como Plan Maestro</button></div></div>`;
  };
  PM.cargarMaestro = async () => {
    const fs = [...$('#pmF').files]; if (!fs.length) return toast('Elige uno o más archivos del plan de cuentas (.xlsx).', 'err');
    if (!(await esProp())) return toast('Solo el propietario de la aplicación puede cambiar el Plan Maestro.', 'err');
    const modo = (document.querySelector('input[name=pmModo]:checked') || {}).value || 'actualizar';
    try {
      let todas = []; for (const f of fs) { let p; try { p = parsePlan(await leerXlsx(f)); } catch (er) { throw new Error(f.name + ': ' + er.message); } todas = todas.concat(p); }
      const nuevo = acumular([], todas, keyPlan, fusePlan).lista; if (!nuevo.length) throw new Error('Los archivos no tienen cuentas.');
      let rows = nuevo;
      if (modo === 'actualizar' && maestro()) { const mp = new Map(maestro().map((x) => [x[0], x])); nuevo.forEach((x) => mp.set(x[0], x)); rows = [...mp.values()].sort(cmp); }
      else rows = nuevo.slice().sort(cmp);
      const v = { ver: ((DB.planM && DB.planM.ver) || 0) + 1, fecha: new Date().toISOString(), archivo: fs.map((f) => f.name).join(', '), rows };
      if (nube()) await Cloud.insert('lmi_maestros', [{ clave: 'plan', valor: v, updated_by: Cloud.user ? Cloud.user.id : null }], { upsert: true, onConflict: 'clave' });
      DB.planM = v; PM.enlazarTodas(); save(); render(); toast(`Plan Maestro versión ${v.ver} guardado (${rows.length} cuentas). Cada empresa puede importar las novedades.`);
    } catch (err) { console.error(err); toast(err.message, 'err'); }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
