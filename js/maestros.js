/* Datos maestros GLOBALES (tasas de detracción y feriados). Se leen de lmi_maestros (cualquier usuario autenticado)
   y solo los edita el propietario (RLS). Sin conexión se usa la semilla verificada, en solo lectura.
   Funciones puras para otros módulos: Maestros.tasa(codigo), Maestros.esFeriado(iso), Maestros.diaHabil(anio, mes, n). */
(function (root) {
  'use strict';
  const M = {};
  const st = { tasas: null, fer: {}, origen: 'semilla', propietario: false, cargado: false, cargando: false, err: '', anio: new Date().getFullYear(), sub: 'tasas' };
  const SEM = () => root.MAESTROS_SEMILLA || { tasas: { rows: [] }, feriados: {} };

  /* ---------- lógica pura ---------- */
  const p2 = (n) => (n < 10 ? '0' : '') + n;
  M.tasa = (codigo) => { const r = ((st.tasas || SEM().tasas).rows || []).find((x) => x.c === String(codigo).padStart(3, '0')); return r ? r.r : null; };
  /* Mínimo de la operación para que aplique la detracción, por código de bien o servicio (R.S. 183-2004/SUNAT, verificado 12/2026):
     Anexo 2 y Anexo 3: mayor a S/ 700; transporte de bienes por vía terrestre: mayor a S/ 400; Anexo 1: mayor a media UIT.
     Sin mínimo aplicable: residuos (num. 6), oro gravado (num. 16) y oro/minerales metálicos exonerados (num. 21) del Anexo 2.
     El numeral 19 del Anexo 2 también está exceptuado, pero su correspondencia con un código no está verificada. Un campo `min` de la fila manda sobre esta regla.
     Devuelve { v: número | null, txt } — v = null cuando no hay monto fijo (Anexo 1, pasajeros, arroz, inmuebles) o el código no existe. */
  const SIN_MIN = new Set(['010', '031', '036']);
  M.minimo = (codigo) => {
    const c = String(codigo).padStart(3, '0'), r = ((st.tasas || SEM().tasas).rows || []).find((x) => x.c === c);
    if (!r) return { v: null, txt: 'Código sin tasa' };
    if (r.min != null && r.min !== '') return { v: +r.min, txt: 'S/ ' + r.min };
    if (SIN_MIN.has(c)) return { v: 0, txt: 'Sin mínimo' };
    if (c === '027') return { v: 400, txt: 'Mayor a S/ 400' };
    if (c === '026') return { v: null, txt: 'Por eje (no por porcentaje)' };
    if (r.a === '1') return { v: null, txt: 'Mayor a ½ UIT' };
    if (r.a === '2' || r.a === '3') return { v: 700, txt: 'Mayor a S/ 700' };
    return { v: null, txt: 'Sin mínimo en S/' };
  };
  const ferSet = (y) => new Set((((st.fer[y]) || (SEM().feriados[y] || {})).items || []).map((x) => x.d));
  M.esFeriado = (iso) => ferSet(String(iso).slice(0, 4)).has(iso);
  M.diaHabil = (anio, mes, n, feriados) => {   // n-ésimo día hábil (lun–vie, sin feriados) del mes; `feriados` (Set de ISO) opcional
    let c = 0;
    for (let d = 1; d <= 31; d++) {
      const f = new Date(Date.UTC(anio, mes - 1, d)); if (f.getUTCMonth() !== mes - 1) break;
      const iso = `${anio}-${p2(mes)}-${p2(d)}`, w = f.getUTCDay();
      if (w === 0 || w === 6 || (feriados ? feriados.has(iso) : M.esFeriado(iso))) continue;
      if (++c === n) return iso;
    }
    return null;
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = M; return; }
  root.Maestros = M;

  /* ---------- carga y guardado ---------- */
  const nube = () => root.Cloud && Cloud.enabled && Cloud.logged;
  M.cargar = async function (forzar) {
    if (st.cargando || (st.cargado && !forzar)) return;
    st.cargando = true; st.err = '';
    await Promise.resolve();   // no redibujar dentro del render que nos llamó
    try {
      if (nube()) {
        const f = await Cloud.select('lmi_maestros', 'select=clave,valor&clave=neq.plan') || [];
        const t = f.find((x) => x.clave === 'tasas'); if (t) { st.tasas = t.valor; st.origen = 'nube'; }
        f.filter((x) => /^fer\|/.test(x.clave)).forEach((x) => { st.fer[x.clave.slice(4)] = x.valor; });
        try { st.propietario = (await Cloud.rpc('lmi_es_propietario')) === true; } catch (e) { st.propietario = false; }
      }
    } catch (e) { st.err = 'No se pudieron leer los datos maestros de la nube (' + e.message + '). Se muestra la semilla verificada.'; }
    st.cargado = true; st.cargando = false; if (typeof render === 'function') render();
  };
  async function guardar(clave, valor) {
    if (!st.propietario) throw new Error('Solo el propietario puede editar los datos maestros.');
    await Cloud.insert('lmi_maestros', [{ clave, valor, updated_by: Cloud.user ? Cloud.user.id : null }], { upsert: true, onConflict: 'clave' });
  }
  const datosTasas = () => st.tasas || SEM().tasas;
  const datosFer = (y) => st.fer[y] || SEM().feriados[y] || { items: [] };

  /* ---------- vistas ---------- */
  const E = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  M.setSub = (s) => { st.sub = s; render(); };
  M.setAnio = (y) => { st.anio = +y; render(); };
  M.view = function () {
    if (!st.cargado) { M.cargar(); return '<div class="card muted">Cargando datos maestros…</div>'; }
    const ed = st.propietario, t = datosTasas();
    let h = `<div class="row" style="gap:6px;margin-bottom:10px">${[['tasas', 'Tasas de detracción'], ['fer', 'Feriados'], ['plan', 'Plan contable']].map(([k, l]) => `<button class="b ${st.sub === k ? 'p' : ''}" onclick="Maestros.setSub('${k}')">${l}</button>`).join('')}</div>`;
    h += `<div class="msg ${ed ? 'm-ok' : 'm-info'}">${ed ? 'Eres el propietario: puedes editar estos datos (valen para todas las empresas).' : 'Solo lectura: únicamente el propietario edita los datos maestros.'} Origen: ${st.origen === 'nube' ? 'tabla de la nube' : 'semilla verificada incluida en la app (aún no guardada en la nube)'}.</div>${st.err ? `<div class="msg m-warn">${E(st.err)}</div>` : ''}`;
    if (st.sub === 'plan') return h + (root.PlanM ? PlanM.vistaMaestro() : '');
    if (st.sub === 'tasas') {
      h += `<div class="card"><h2>Tasas de detracción (SPOT)</h2><p class="muted small">Verificado el ${E(t.verificado || '—')}. ${E((t.fuentes || []).join(' · '))}${t.nota ? '<br>' + E(t.nota) : ''}</p>
        <div class="scroll"><table><tr><th>Código</th><th>Bien o servicio</th><th class="n">%</th><th>Anexo</th><th>Base legal</th></tr>${t.rows.map((r, i) => ed
          ? `<tr><td>${E(r.c)}</td><td><input id="mt_n${i}" value="${E(r.n)}" style="width:100%"></td><td class="n"><input id="mt_r${i}" value="${r.r}" style="width:60px"></td><td><input id="mt_a${i}" value="${E(r.a)}" style="width:40px"></td><td class="small">${E(r.bl)}</td></tr>`
          : `<tr><td>${E(r.c)}</td><td>${E(r.n)}</td><td class="n">${r.r}</td><td>${E(r.a)}</td><td class="small">${E(r.bl)}</td></tr>`).join('')}</table></div>
        ${ed ? `<div class="row" style="margin-top:10px"><button class="b p" onclick="Maestros.guardarTasas()">${st.origen === 'nube' ? 'Guardar cambios' : 'Guardar la semilla verificada en la nube'}</button></div>` : ''}</div>`;
    } else {
      const f = datosFer(st.anio), ys = [...new Set([...Object.keys(SEM().feriados), ...Object.keys(st.fer), String(st.anio)])].sort();
      h += `<div class="card"><h2>Feriados nacionales</h2><div class="row"><div><label>Año</label><select onchange="Maestros.setAnio(this.value)">${ys.map((y) => `<option ${+y === st.anio ? 'selected' : ''}>${y}</option>`).join('')}</select></div></div>
        <p class="muted small">${f.verificado ? 'Verificado el ' + E(f.verificado) + '. ' : ''}${E((f.fuentes || []).join(' · '))}${f.items.length ? '' : ' Sin datos para este año.'}</p>
        <table><tr><th>Fecha</th><th>Nombre</th>${ed ? '<th></th>' : ''}</tr>${f.items.map((x, i) => ed
          ? `<tr><td><input type="date" id="mf_d${i}" value="${E(x.d)}"></td><td><input id="mf_n${i}" value="${E(x.n)}" style="width:100%"></td><td><button class="b d" onclick="Maestros.quitarFer(${i})">Quitar</button></td></tr>`
          : `<tr><td>${E(x.d.split('-').reverse().join('/'))}</td><td>${E(x.n)}</td></tr>`).join('')}</table>
        ${ed ? `<div class="row" style="margin-top:10px"><button class="b" onclick="Maestros.agregarFer()">Agregar fecha</button><button class="b p" onclick="Maestros.guardarFer()">Guardar año ${st.anio}</button></div>` : ''}</div>`;
    }
    return h;
  };
  M.guardarTasas = async () => {
    const t = JSON.parse(JSON.stringify(datosTasas())), v = (id) => document.getElementById(id);
    for (let i = 0; i < t.rows.length; i++) {
      if (!v('mt_n' + i)) continue;
      const r = parseFloat(String(v('mt_r' + i).value).replace(',', '.'));
      if (!(r >= 0 && r <= 100)) return toast(`La tasa del código ${t.rows[i].c} debe estar entre 0 y 100.`, 'err');
      t.rows[i].n = v('mt_n' + i).value.trim(); t.rows[i].r = r; t.rows[i].a = v('mt_a' + i).value.trim();
    }
    try { await guardar('tasas', t); st.tasas = t; st.origen = 'nube'; toast('Tasas guardadas en la nube.'); render(); } catch (e) { toast(e.message, 'err'); }
  };
  function leerFer() { const f = JSON.parse(JSON.stringify(datosFer(st.anio))); f.items = f.items.map((x, i) => { const d = document.getElementById('mf_d' + i), n = document.getElementById('mf_n' + i); return d ? { d: d.value, n: n.value.trim() } : x; }); return f; }
  M.agregarFer = () => { const f = leerFer(); f.items.push({ d: st.anio + '-01-01', n: '' }); st.fer[st.anio] = f; render(); };
  M.quitarFer = (i) => { const f = leerFer(); f.items.splice(i, 1); st.fer[st.anio] = f; render(); };
  M.guardarFer = async () => {
    const f = leerFer(), ok = f.items.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.d) && x.d.slice(0, 4) === String(st.anio));
    if (!ok) return toast('Todas las fechas deben ser válidas y del año ' + st.anio + '.', 'err');
    f.items.sort((a, b) => (a.d < b.d ? -1 : 1)); f.verificado = f.verificado || ''; f.editado = new Date().toISOString().slice(0, 10);
    try { await guardar('fer|' + st.anio, f); st.fer[st.anio] = f; toast('Feriados ' + st.anio + ' guardados.'); render(); } catch (e) { toast(e.message, 'err'); }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
