/* ContaPRo · pestaña «Planillas PRo». Carga la sub-suite (planillas/index.html) en un iframe del mismo origen que se
   conserva entre pestañas (no se recarga), comparte la sesión (window.Cloud) y sigue a la empresa activa de la suite. */
(function (root) {
  'use strict';
  let fr = null, listo = false, registrando = false, avisoRuc = null; const reintentadas = new Set();

  function empresaActiva() { try { return typeof emp === 'function' ? emp() : null; } catch (e) { return null; } }
  function avisar(m) { try { if (typeof toast === 'function') toast(m); } catch (e) { /* sin aviso */ } }
  function ajustar() {
    if (!fr) return;
    const top = Math.max(0, Math.round(fr.getBoundingClientRect().top));
    fr.style.height = 'calc(100vh - ' + (top > 0 && top < window.innerHeight ? top : 120) + 'px)';
  }
  function montar() {
    if (fr) return fr;
    fr = document.createElement('iframe');
    fr.id = 'plFrame'; fr.title = 'Planillas PRo'; fr.src = 'planillas/index.html';
    fr.style.cssText = 'display:none;width:100%;border:0;background:#fff;min-height:480px';
    fr.addEventListener('load', () => { listo = true; });
    const v = document.getElementById('view'); v.parentNode.insertBefore(fr, v.nextSibling);
    window.addEventListener('resize', ajustar);
    return fr;
  }
  /* la empresa de la suite debe existir en lmi_empresas para que planillas pueda guardar con empresa_id */
  async function asegurarEnNube(e) {
    if (!e || registrando || !root.Cloud || !Cloud.logged) return false;
    registrando = true;
    try {
      const r = await Cloud.select('lmi_empresas', 'select=id&ruc=eq.' + encodeURIComponent(e.ruc));
      if (r && r.length) return false;
      await Cloud.insert('lmi_empresas', { ruc: e.ruc, razon_social: e.nombre });
      avisar('Empresa ' + e.ruc + ' registrada en la nube para Planillas PRo.');
      return true;
    } catch (x) { if (avisoRuc !== e.ruc) { avisoRuc = e.ruc; avisar('No se pudo registrar la empresa en la nube: ' + x.message); } return false; }
    finally { registrando = false; }
  }
  async function mostrar() {
    montar();
    const e = empresaActiva();
    const creada = await asegurarEnNube(e);
    fr.style.display = 'block'; ajustar();
    if (creada && listo) { try { fr.contentWindow.location.reload(); } catch (x) { /* se recargará solo */ } }
    else if (listo) {
      try {
        const w = fr.contentWindow; w.PL_sync && w.PL_sync();
        /* la empresa ya está en la nube pero Planillas aún no la conoce (p. ej. se registró desde el SIRE): se recarga una vez */
        if (e && w.PL_estado && !w.PL_estado().enNube && !reintentadas.has(e.ruc)) { reintentadas.add(e.ruc); w.location.reload(); }
      } catch (x) { /* sin acceso */ }
    }
  }
  function ocultar() { if (fr) fr.style.display = 'none'; }
  /* lo llama render() de la suite en cada dibujo */
  function alRender(tab) {
    const v = document.getElementById('view');
    if (tab === 'plan') { v.style.display = 'none'; mostrar(); }
    else { v.style.display = ''; ocultar(); }
  }
  function recargar() { if (fr && listo) { try { fr.contentWindow.location.reload(); } catch (e) { /* ok */ } } }
  root.Planillas = { alRender, recargar, estado: () => ({ montado: !!fr, listo }) };
})(window);
