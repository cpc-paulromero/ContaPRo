/* Ayudas de uso: los párrafos con clase "ayuda" (instrucciones propias de la app) quedan ocultos tras un botón ℹ️.
   Se muestran al tocar el botón (móvil y PC) y también al pasar el cursor en PC. Los estados importantes (vacío, errores,
   cargando, límites de listas) NO llevan esa clase y siempre se ven. */
(function () {
  const HOVER = window.matchMedia && matchMedia('(hover: hover)').matches;
  function montar(p) {
    if (p.dataset.ay) return; p.dataset.ay = '1';
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ayuda-btn'; b.textContent = 'ℹ️'; b.title = 'Ver instrucciones'; b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-label', 'Ver instrucciones');
    const abrir = (v) => { p.classList.toggle('ayuda-abierta', v); b.setAttribute('aria-expanded', String(v)); };
    if (HOVER) {   // PC: al pasar el cursor se ve; al hacer clic queda fija (otro clic la oculta)
      b.addEventListener('mouseenter', () => abrir(true));
      b.addEventListener('mouseleave', () => { if (!b.dataset.fijo) abrir(false); });
      b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); if (b.dataset.fijo) { b.dataset.fijo = ''; abrir(false); } else { b.dataset.fijo = '1'; abrir(true); } });
    } else {       // móvil: tocar alterna
      b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); abrir(!p.classList.contains('ayuda-abierta')); });
    }
    p.parentNode.insertBefore(b, p);
  }
  function barrer(raiz) { (raiz || document).querySelectorAll('.ayuda:not([data-ay])').forEach(montar); }
  let t = null;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => barrer(), 30); }).observe(document.documentElement, { childList: true, subtree: true });
  barrer(); document.addEventListener('DOMContentLoaded', () => barrer());
  window.Ayudas = { barrer };
})();
