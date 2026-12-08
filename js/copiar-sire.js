/* Copiar comprobantes del SIRE al Registro de Compras / Ventas de la app (opcional) y regla de exportación a ContaSis.
   · Fuentes separadas: el SIRE (Conciliación SIRE → Fuentes, cx|AAAAMM|<mod>.sire) y el registro exportado de ContaSis (….erp) NO se tocan.
   · La copia es una acción explícita del usuario: vuelca el SIRE al Registro de la app (e.bases), pensada para cuando aún no hay nada en ContaSis.
   · Exportación a ContaSis: con registro ContaSis cargado → solo los comprobantes que faltan en él; sin registro (vacío) → todos los del SIRE.
   Lógica pura en CopSire.* (probada en Node). */
(function (root) {
  'use strict';
  const CS = {};
  const C = () => root.Concil || (typeof require === 'function' ? require('./conciliacion-core.js') : null);
  const f2 = (x) => (Math.round((+x || 0) * 100) / 100).toFixed(2);
  const dmy = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };

  /* comprobante normalizado del SIRE → fila del Registro de Compras (mismas columnas que el TXT RCE) */
  CS.filaCompra = function (r, ruc, per) {
    const c = r.cmp || { biDG: r.base, igvDG: r.igv, biDGNG: 0, igvDGNG: 0, biDNG: 0, igvDNG: 0, noGrav: r.noGrav, isc: 0, icbper: 0, otros: r.otros };
    return {
      ruc: ruc, periodo: per || '', 'car sunat': r.car || '', 'fecha de emisión': dmy(r.fecha), 'fecha vcto/pago': '',
      'tipo cp/doc.': r.tipo, 'serie del cdp': r.serieRaw || r.serie, 'año': '', 'nro cp o doc. nro inicial (rango)': r.numRaw || r.num,
      'nro final (rango)': r.numFin && r.numFin !== r.num ? r.numFin : '', 'tipo doc identidad': r.tdoc, 'nro doc identidad': r.ndoc,
      'apellidos nombres/ razón social': r.nombre, 'bi gravado dg': f2(c.biDG), 'igv / ipm dg': f2(c.igvDG), 'bi gravado dgng': f2(c.biDGNG),
      'igv / ipm dgng': f2(c.igvDGNG), 'bi gravado dng': f2(c.biDNG), 'igv / ipm dng': f2(c.igvDNG), 'valor adq. ng': f2(c.noGrav),
      isc: f2(c.isc), icbper: f2(c.icbper), 'otros trib/ cargos': f2(c.otros), 'total cp': f2(r.total), moneda: r.moneda || 'PEN',
      'tipo de cambio': r.tc ? String(r.tc) : '1.000', 'fecha emisión doc modificado': dmy(r.relFecha), 'tipo cp modificado': r.relTipo || '',
      'serie cp modificado': r.relSerie || '', 'nro cp modificado': r.relNum || '', 'clasif de bss y sss': r.clasif || '', 'detracción': r.detr || '',
      'est. comp.': r.estado === 'anulado' ? '2' : '1', cuo: ''
    };
  };
  /* comprobante normalizado del SIRE → fila del Registro de Ventas (mismas claves que el lector RVIE) */
  CS.filaVenta = function (r) {
    const c = r.cmp || { expo: 0, base: r.base, igv: r.igv, exo: r.noGrav, ina: 0, isc: 0, icbper: 0, otros: r.otros };
    return { fecha: dmy(r.fecha), fvto: '', tipo: r.tipo, serie: r.serieRaw || r.serie, nro: r.numRaw || r.num, tdoc: r.tdoc, ruc: r.ndoc, rs: r.nombre,
      expo: f2(c.expo), bi: f2(c.base), igv: f2(c.igv), exo: f2(c.exo), inaf: f2(c.ina), isc: f2(c.isc), icbper: f2(c.icbper), otros: f2(c.otros),
      total: f2(r.total), moneda: r.moneda || 'PEN', tc: r.tc ? String(r.tc) : '', cuo: '' };
  };
  CS.fila = (mod, r, ruc, per) => (mod === 'ventas' ? CS.filaVenta(r) : CS.filaCompra(r, ruc, per));

  /* llave (tipo|serie|número|RUC proveedor) de un comprobante del Registro de Compras de la app, comparable con el registro de ContaSis */
  CS.llaveComp = function (c) {
    const K = C(); return K.keyOf('compras', K.mkRec('compras', { tipo: c.tipo, serie: c.serie, numero: c.nro, ndoc: c.ruc }));
  };
  /* conjunto de llaves del registro de ContaSis cargado (todos los períodos acumulados); null si el registro está vacío */
  CS.erpLlaves = function (cargasErp, ruc) {
    const ds = (cargasErp || []).filter((d) => d && d.rows && d.rows.length);
    if (!ds.length) return null;
    const K = C(), rows = K.acumular('compras', ds.map((d) => ({ periodo: d.periodo, fileName: d.fileName, loadedAt: d.loadedAt, rows: d.rows })), ruc).rows;
    return new Set(rows.map((r) => K.keyOf('compras', r)));
  };
  /* regla de exportación: registro vacío → todos; con registro → solo los que faltan en él */
  CS.aExportar = function (comps, erpSet) {
    if (!erpSet) return { lista: comps.slice(), yaEnErp: [], modo: 'todos' };
    const lista = [], ya = [];
    for (const c of comps) (erpSet.has(CS.llaveComp(c)) ? ya : lista).push(c);
    return { lista, yaEnErp: ya, modo: 'faltantes' };
  };

  /* fila del Registro de la app → comprobante normalizado (para guardar lo ya cargado como fuente SIRE) */
  CS.recDeFila = function (mod, o) {
    const K = C(), g = (k) => (o[k] == null ? '' : o[k]);
    if (mod === 'ventas') return K.mkRec('ventas', { tipo: g('tipo'), serie: g('serie'), numero: g('nro'), tdoc: g('tdoc'), ndoc: g('ruc'), nombre: g('rs'), fecha: g('fecha'),
      expo: g('expo'), base: g('bi'), igv: g('igv'), exo: g('exo'), ina: g('inaf'), isc: g('isc'), icbper: g('icbper'), otros: g('otros'), total: g('total'), moneda: g('moneda'), tc: g('tc') });
    return K.mkRec('compras', { tipo: g('tipo cp/doc.'), serie: g('serie del cdp'), numero: g('nro cp o doc. nro inicial (rango)'), numFin: g('nro final (rango)'), fecha: g('fecha de emisión'),
      tdoc: g('tipo doc identidad'), ndoc: g('nro doc identidad'), nombre: g('apellidos nombres/ razón social') || g('apellidos nombres/ razon social'), moneda: g('moneda'), tc: g('tipo de cambio'),
      biDG: g('bi gravado dg'), igvDG: g('igv / ipm dg'), biDGNG: g('bi gravado dgng'), igvDGNG: g('igv / ipm dgng'), biDNG: g('bi gravado dng'), igvDNG: g('igv / ipm dng'),
      noGrav: g('valor adq. ng'), isc: g('isc'), icbper: g('icbper'), otros: g('otros trib/ cargos'), total: g('total cp'), car: g('car sunat'), detr: g('detracción'), clasif: g('clasif de bss y sss'),
      estado: g('est. comp.'), relTipo: g('tipo cp modificado'), relSerie: g('serie cp modificado'), relNum: g('nro cp modificado'), relFecha: g('fecha emisión doc modificado') });
  };
  /* ¿todo lo guardado de ese período en el Registro viene del SIRE? (así se puede migrar sin mezclar ContaSis) */
  CS.soloSire = (b, mod) => !!b && b[mod].length > 0 && b.log.filter((x) => x.tipo === mod).every((x) => /^(SIRE|Copia del SIRE)/.test(x.fuente || ''));
  /* ── Registro de Ventas en formato ContaSis (fuente «erp» de ventas) ──
     Copiar el RVIE con ContaSis vacío deja en la fuente ERP exactamente lo que dejaría importar el archivo de ContaSis:
     los mismos comprobantes normalizados (mkRec), que alimentan Correlativos, Conciliación y la exportación. */
  CS.erpDesdeSire = (rows, nombre) => ({ fileName: nombre || 'Copia del RVIE (SIRE)', loadedAt: Date.now(), n: rows.length, rows: JSON.parse(JSON.stringify(rows)) });
  /* cambia serie y/o número de un comprobante (correlativo); recalcula las claves normalizadas */
  CS.editarCorrelativo = (r, serie, numero) => {
    const K = C(), s = String(serie == null ? r.serieRaw : serie).trim(), n = String(numero == null ? r.numRaw : numero).trim();
    if (!s || !n) throw new Error('La serie y el número no pueden quedar vacíos.');
    const x = Object.assign({}, r);
    x.serieRaw = s; x.serie = K.normSerie ? K.normSerie(s) : s.replace(/\s+/g, '').toUpperCase();
    x.numRaw = n; x.num = K.normNum ? K.normNum(n) : n.replace(/^0+/, '') || '0';
    x.numFin = x.num;
    return x;
  };
  CS.CAB_VENTAS = ['Fecha emisión', 'Tipo CP', 'Serie', 'Número', 'Tipo doc. identidad', 'Nro doc. identidad', 'Razón social', 'Valor facturado exportación', 'Base imponible', 'IGV', 'Exonerada', 'Inafecta', 'ISC', 'ICBPER', 'Otros', 'Total', 'Moneda', 'Tipo de cambio'];
  /* filas (cabecera + comprobantes) del Registro de Ventas para exportar; lee de nuevo con el mismo lector de ContaSis */
  CS.filasVentas = (rows) => [CS.CAB_VENTAS].concat(rows.map((r) => {
    const c = r.cmp || { expo: 0, base: r.base, igv: r.igv, exo: r.noGrav, ina: 0, isc: 0, icbper: 0, otros: r.otros };
    return [dmy(r.fecha), r.tipo, r.serieRaw || r.serie, r.numRaw || r.num, r.tdoc, r.ndoc, r.nombre, +c.expo || 0, +c.base || 0, +c.igv || 0, +c.exo || 0, +c.ina || 0, +c.isc || 0, +c.icbper || 0, +c.otros || 0, +r.total || 0, r.moneda || 'PEN', r.tc ? +r.tc : ''];
  }));
  root.CopSire = CS;
  if (typeof module !== 'undefined' && module.exports) module.exports = CS;
})(typeof window !== 'undefined' ? window : globalThis);
