/* Vista de solo lectura en el orden de columnas de los formatos PLE 14.1 (Registro de Ventas e Ingresos) y 8.1 (Registro de Compras).
   · Parte de los comprobantes normalizados de la fuente elegida (ContaSis o SIRE); no modifica nada ni toca la exportación.
   · El número de cada columna es su posición en el layout PLE que el propio lector de la app ya interpreta (tests/…); las columnas
     que la app no guarda se omiten (el número de columna deja ver el salto) y los descuentos/IVAP de ventas ya vienen sumados en BI/IGV.
   · Incluye totales por columna (lógica pura, probada en Node). */
(function (root) {
  'use strict';
  const V = {};
  const dmy = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  const n = (x) => +x || 0;
  const cmp = (r) => r.cmp || {};

  /* col: [nº de columna PLE, título, clave, tipo]  ·  tipo 'n' = importe sumable, 't' = texto */
  V.COLS = {
    ventas: [
      [1, 'Periodo', 'periodo', 't'], [2, 'CUO', 'cuo', 't'], [3, 'Correlativo', 'corr', 't'], [4, 'Fecha emisión', 'fecha', 't'], [6, 'Tipo CP', 'tipo', 't'],
      [7, 'Serie', 'serie', 't'], [8, 'Número', 'numero', 't'], [9, 'Nro final', 'numFin', 't'], [10, 'Tipo doc.', 'tdoc', 't'], [11, 'Nro doc.', 'ndoc', 't'],
      [12, 'Razón social', 'nombre', 't'], [13, 'Valor facturado exportación', 'expo', 'n'], [14, 'Base imponible gravada', 'base', 'n'], [16, 'IGV / IPM', 'igv', 'n'],
      [18, 'Exonerada', 'exo', 'n'], [19, 'Inafecta', 'ina', 'n'], [20, 'ISC', 'isc', 'n'], [23, 'ICBPER', 'icbper', 'n'], [24, 'Otros tributos', 'otros', 'n'],
      [25, 'Total CP', 'total', 'n'], [26, 'Moneda', 'moneda', 't'], [27, 'Tipo de cambio', 'tc', 't'], [28, 'Fecha doc. modificado', 'relFecha', 't'],
      [29, 'Tipo CP modificado', 'relTipo', 't'], [30, 'Serie modificado', 'relSerie', 't'], [31, 'Nro CP modificado', 'relNum', 't'], [35, 'Estado', 'estado', 't']
    ],
    compras: [
      [1, 'Periodo', 'periodo', 't'], [2, 'CUO', 'cuo', 't'], [3, 'Correlativo', 'corr', 't'], [4, 'Fecha emisión', 'fecha', 't'], [6, 'Tipo CP', 'tipo', 't'],
      [7, 'Serie', 'serie', 't'], [9, 'Número', 'numero', 't'], [10, 'Nro final', 'numFin', 't'], [11, 'Tipo doc.', 'tdoc', 't'], [12, 'Nro doc.', 'ndoc', 't'],
      [13, 'Razón social', 'nombre', 't'], [14, 'BI gravado DG', 'biDG', 'n'], [15, 'IGV DG', 'igvDG', 'n'], [16, 'BI gravado DGNG', 'biDGNG', 'n'], [17, 'IGV DGNG', 'igvDGNG', 'n'],
      [18, 'BI gravado DNG', 'biDNG', 'n'], [19, 'IGV DNG', 'igvDNG', 'n'], [20, 'Valor adq. NG', 'noGrav', 'n'], [21, 'ISC', 'isc', 'n'], [22, 'ICBPER', 'icbper', 'n'],
      [23, 'Otros trib./cargos', 'otros', 'n'], [24, 'Total CP', 'total', 'n'], [25, 'Moneda', 'moneda', 't'], [26, 'Tipo de cambio', 'tc', 't'],
      [27, 'Fecha doc. modificado', 'relFecha', 't'], [28, 'Tipo CP modificado', 'relTipo', 't'], [29, 'Serie modificado', 'relSerie', 't'], [31, 'Nro CP modificado', 'relNum', 't'],
      [33, 'Detracción', 'detr', 't'], [35, 'Clasif. bienes y servicios', 'clasif', 't'], [42, 'Estado', 'estado', 't']
    ]
  };

  /* valor de una celda para un comprobante normalizado */
  V.valor = function (mod, r, clave, periodo) {
    const c = cmp(r);
    switch (clave) {
      case 'periodo': return periodo ? periodo + '00' : '';
      case 'fecha': return dmy(r.fecha);
      case 'relFecha': return dmy(r.relFecha);
      case 'numero': return r.numRaw || r.num || '';
      case 'numFin': return r.numFin && r.numFin !== r.num ? r.numFin : '';
      case 'serie': return r.serieRaw || r.serie || '';
      case 'tc': return r.tc ? String(r.tc) : '';
      case 'total': return n(r.total);
      case 'base': return mod === 'ventas' ? n(c.base) : n(r.base);
      case 'igv': return mod === 'ventas' ? n(c.igv) : n(r.igv);
      case 'noGrav': return n(c.noGrav);
      default: return typeof c[clave] === 'number' ? c[clave] : (r[clave] == null ? '' : r[clave]);
    }
  };

  V.filas = (mod, recs, periodo) => recs.map((r) => V.COLS[mod].map(([, , k, t]) => {
    const v = V.valor(mod, r, k, periodo);
    return t === 'n' ? n(v) : v;
  }));

  /* suma por columna de importes, en céntimos para no arrastrar errores de coma flotante */
  V.totales = (mod, filas) => V.COLS[mod].map(([, , , t], j) => (t === 'n' ? filas.reduce((a, f) => a + Math.round(n(f[j]) * 100), 0) / 100 : null));

  root.VistaSunat = V;
  if (typeof module !== 'undefined' && module.exports) module.exports = V;
})(typeof window !== 'undefined' ? window : globalThis);
