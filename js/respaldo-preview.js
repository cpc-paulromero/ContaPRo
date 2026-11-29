/* Vista previa de un respaldo antes de restaurarlo: compara el .json con lo que hay hoy en el navegador.
   Solo lee; no modifica datos. La restauración sigue siendo la función existente (A.impJson). */
window.previewRespaldo = function (d, actual) {
  const cuenta = (o) => Object.values(o || {}).reduce((t, x) => t + Object.keys(x || {}).length, 0);
  const filas = (e, tipo) => Object.values(e.bases || {}).reduce((t, a) => t + Object.values(a).reduce((u, b) => u + ((b[tipo] || []).length), 0), 0);
  const L = [], nuevas = [], quitadas = [], cambian = [];
  const ra = Object.keys(actual.empresas || {}), rb = Object.keys(d.empresas || {});
  rb.forEach((r) => {
    const n = d.empresas[r], o = actual.empresas[r];
    if (!o) { nuevas.push(`${r} · ${n.nombre} (${cuenta(n.periodos)} mes(es), ${(n.plan || []).length} cuentas)`); return; }
    const dif = [], par = (l, a, b) => { if (a !== b) dif.push(`${l}: ${a} → ${b}`); };
    par('meses procesados', cuenta(o.periodos), cuenta(n.periodos));
    par('cuentas del plan', (o.plan || []).length, (n.plan || []).length);
    par('reglas de proveedor', Object.keys(o.reglas || {}).length, Object.keys(n.reglas || {}).length);
    par('compras guardadas', filas(o, 'compras'), filas(n, 'compras'));
    par('ventas guardadas', filas(o, 'ventas'), filas(n, 'ventas'));
    if (dif.length) cambian.push(`${r} · ${n.nombre}: ` + dif.join('; '));
  });
  ra.forEach((r) => { if (!d.empresas[r]) quitadas.push(`${r} · ${actual.empresas[r].nombre} (${cuenta(actual.empresas[r].periodos)} mes(es))`); });
  const iguales = rb.length - nuevas.length - cambian.length;
  L.push(`Vista previa del respaldo: ${rb.length} empresa(s) en el archivo, ${ra.length} en este navegador.`);
  if (nuevas.length) L.push(`\nSe agregan (${nuevas.length}):\n · ` + nuevas.join('\n · '));
  if (cambian.length) L.push(`\nCambian (${cambian.length}):\n · ` + cambian.join('\n · '));
  if (iguales > 0) L.push(`\nSin cambios aparentes: ${iguales}.`);
  if (quitadas.length) L.push(`\nSe PERDERÍAN, porque no están en el respaldo (${quitadas.length}):\n · ` + quitadas.join('\n · '));
  L.push('\nRestaurar reemplaza TODOS los datos locales por los del archivo. ¿Continuar?');
  return L.join('\n');
};
