/* Pestaña «Inicio»: logo de la empresa, estado del mes (período global) y siguiente paso sugerido. Solo lee; no cambia datos tributarios. */
(function (root) {
  'use strict';
  const I = {};
  const per6 = () => (root.perGlobal ? root.perGlobal() : '').replace('-', '');
  const lbl = (p) => (root.mesLabel ? root.mesLabel(+p.slice(0, 4), +p.slice(4)) : p);

  /* reduce la imagen a un cuadrado pequeño (≤ 20 KB aprox.) para guardarla con los datos de la empresa */
  function reducir(file) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const s = 160, k = Math.min(1, s / Math.max(img.width, img.height)), w = Math.round(img.width * k), h = Math.round(img.height * k);
        const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url); res(c.toDataURL('image/png'));
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('No pude leer la imagen.')); };
      img.src = url;
    });
  }
  I.subirLogo = async () => {
    const f = (document.getElementById('inLogo') || {}).files && document.getElementById('inLogo').files[0]; if (!f) return toast('Elige una imagen (PNG o JPG).', 'err');
    try { const e = emp(); e.logo = await reducir(f); save(); render(); toast('Logo guardado en esta empresa.'); } catch (er) { toast(er.message, 'err'); }
  };
  I.quitarLogo = () => { const e = emp(); delete e.logo; save(); render(); };

  function fila(ok, titulo, detalle, ir) {
    return `<tr><td style="width:28px">${ok === true ? '🟢' : ok === false ? '🔴' : '🟡'}</td><td>${titulo}</td><td class="small muted">${detalle}</td><td>${ir ? `<button class="b" style="padding:2px 8px" onclick="A.tab('${ir}')">Ir</button>` : ''}</td></tr>`;
  }
  I.view = function () {
    const e = emp(); if (!e) return `<div class="card"><div class="msg m-warn">Primero crea una empresa en <b>Ajustes → Empresas</b>.</div></div>`;
    const p = per6(), a = +p.slice(0, 4), m = +p.slice(4);
    const nube = !!(root.Cloud && Cloud.logged);
    let h = (root.AlertasSunat ? AlertasSunat.avisoEmpresa(e.ruc) : '') + `<div class="card"><div class="row" style="align-items:center;gap:14px">
      ${e.logo ? `<img src="${e.logo}" alt="Logo" style="width:72px;height:72px;object-fit:contain;border:1px solid var(--line);border-radius:10px;background:#fff">` : `<div style="width:72px;height:72px;border:1px dashed var(--line);border-radius:10px;display:flex;align-items:center;justify-content:center;color:var(--mut);font-size:12px;text-align:center">Sin logo</div>`}
      <div style="min-width:0"><h2 style="margin:0">${esc(e.nombre)}</h2><div class="muted small">RUC ${esc(e.ruc)} · período de trabajo <b>${lbl(p)}</b> ${nube ? '· ☁ sincronizado' : '· modo local'}</div>
      <div class="row" style="margin-top:6px"><input type="file" id="inLogo" accept="image/*" style="max-width:220px"><button class="b" onclick="Inicio.subirLogo()">Guardar logo</button>${e.logo ? `<button class="b d" onclick="Inicio.quitarLogo()">Quitar</button>` : ''}</div></div></div></div>`;
    const cr = root.Cruce && Cruce.almacen; let cs = (mod, o) => []; let listo = false;
    if (cr && cr.asegurar()) { cs = (mod, o) => cr.cargas(mod, o); listo = true; }
    const tiene = (mod, o) => cs(mod, o).find((c) => c.periodo === p);
    const b = baseDe(e, a, m), per = e.periodos[a] && e.periodos[a][m];
    const rows = [];
    for (const mod of ['compras', 'ventas']) {
      const T = mod === 'compras' ? 'Compras' : 'Ventas', s = tiene(mod, 'sire'), x = tiene(mod, 'erp');
      rows.push(fila(!!s, `SIRE ${T}`, s ? `${s.rows.length} comprobantes` : 'sin cargar', 'fuentes'));
      rows.push(fila(!!x, `ContaSis ${T}`, x ? `${x.rows.length} comprobantes` : 'sin cargar (opcional si aún no registraste nada)', 'fuentes'));
      let est = null, det = 'carga el SIRE y el registro de ContaSis para cruzar';
      if (listo && s && x && Cruce.resumen) { const r = Cruce.resumen(mod, p); if (r) { est = r.stats.dif + r.stats.sys + r.stats.sire === 0; det = est ? `${r.stats.ok} coinciden, sin diferencias` : `${r.stats.ok} coinciden · ${r.stats.dif} con diferencias · ${r.stats.sys} solo ContaSis · ${r.stats.sire} solo SIRE`; } }
      rows.push(fila(est === null ? null : est, `Cruce ${T}`, det, mod === 'compras' ? 'cruceC' : 'cruceV'));
    }
    const nc = b ? b.compras.length : 0;
    rows.push(fila(nc ? true : null, 'Registro de Compras de la app', nc ? `${nc} comprobantes` : 'vacío', 'proc'));
    rows.push(fila(per ? true : null, 'Excel para ContaSis', per ? `exportado: ${per.n} comprobantes` : 'sin exportar este mes', 'proc'));
    h += `<div class="card"><h2>Estado de ${lbl(p)}</h2><table>${rows.join('')}</table><p class="muted small ayuda">🟢 listo · 🟡 pendiente u opcional · 🔴 falta. Cambia el período en el encabezado.</p></div>`;
    let sig;
    if (!tiene('compras', 'sire') && !nc) sig = ['Carga el SIRE de compras del período (API o archivo).', 'fuentes'];
    else if (!tiene('compras', 'erp') && !per) sig = ['Si ya registraste en ContaSis, carga su registro; si no, copia el SIRE al Registro y revisa.', 'fuentes'];
    else if (!per) sig = ['Revisa el Registro de Compras y genera el Excel para ContaSis.', 'proc'];
    else sig = ['Compras listo. Revisa Detracciones y Renta 4.ª categoría del mes.', 'detr'];
    h += `<div class="card"><h2>Siguiente paso sugerido</h2><div class="row"><span>${sig[0]}</span><button class="b p" onclick="A.tab('${sig[1]}')">Ir</button></div></div>`;
    return h;
  };
  root.Inicio = I;
})(window);
