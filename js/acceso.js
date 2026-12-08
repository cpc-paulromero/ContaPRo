/* Puerta de acceso a TODA la app.
   Si la nube está configurada (config.js) y no hay sesión de Supabase, se muestra solo esta pantalla
   de acceso y el resto de la interfaz queda oculto. Sin config.js (modo local) no hace nada.
   Aviso honesto: esto controla quién usa la interfaz; la seguridad real de los datos está en Supabase
   (RLS por empresa y lista de correos autorizados), no en este archivo. */
(function () {
  'use strict';
  if (!window.Cloud || !Cloud.enabled) return;

  const css = document.createElement('style');
  css.textContent = `
  body.sin-acceso > *:not(#gate){display:none!important}
  #gate{position:fixed;inset:0;z-index:99999;background:#2C3C63;display:flex;align-items:flex-start;justify-content:center;padding:16px;font-family:inherit;overflow-y:auto;-webkit-overflow-scrolling:touch}
  #gate .caja{margin:auto 0}
  #gate .caja{background:#fff;border-radius:12px;border-top:5px solid #C9AA6F;width:100%;max-width:380px;padding:28px 26px;box-shadow:0 12px 40px rgba(0,0,0,.35)}
  #gate .enc{display:flex;align-items:center;gap:14px;margin-bottom:6px}
  #gate .enc img{width:56px;height:56px;border-radius:10px;flex:none;display:block}
  #gate .enc div{display:flex;flex-direction:column;line-height:1.2;min-width:0}
  #gate .enc small{color:#8a6d2f;letter-spacing:.14em;text-transform:uppercase;font-size:11px;font-weight:600}
  #gate h1{font-size:20px;margin:3px 0 0;color:#2C3C63}
  #gate p{color:#667085;font-size:13px;margin:0 0 16px}
  #gate label{display:block;font-size:12px;color:#667085;margin:10px 0 4px}
  #gate input{width:100%;box-sizing:border-box;padding:10px;border:1px solid #cfd6e2;border-radius:8px;font-size:15px}
  #gate button{width:100%;margin-top:16px;padding:11px;border:0;border-radius:8px;background:#2C3C63;color:#fff;font-size:15px;font-weight:600;cursor:pointer}
  #gate button:disabled{opacity:.6;cursor:wait}
  #gate .alt{background:transparent;color:#2C3C63;font-weight:500;font-size:13px;margin-top:6px;text-decoration:underline}
  #gate .msg{margin-top:12px;font-size:13px;min-height:18px}
  #gate .err{color:#b42318}#gate .ok{color:#1b7f4b}
  #gate .lcontact{margin-top:22px;padding-top:16px;border-top:1px solid #e3e7ef;display:grid;grid-template-columns:1fr 1fr;gap:8px}
  #gate .lcontact .lct{grid-column:1/-1;font-size:11px;letter-spacing:.09em;text-transform:uppercase;color:#8a6d33;font-weight:700;margin-bottom:2px}
  #gate .lcontact a{display:flex;align-items:center;gap:9px;padding:8px 10px;border-radius:10px;background:#f1f3f8;color:#1d2330;text-decoration:none;font-size:13px;min-width:0;transition:background .15s}
  #gate .lcontact a:hover{background:#e6e9f3}
  #gate .lcontact a span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #gate .lcontact a small{display:block;font-size:10.5px;color:#5d6678;letter-spacing:0;text-transform:none;font-weight:400}
  #gate .lcontact a.full{grid-column:1/-1}#gate .lcontact svg{width:24px;height:24px;flex:none}
  #gate .lfoot{margin-top:14px;text-align:center;font-size:11px;color:#5d6678}
  @media (max-width:420px){#gate .lcontact{grid-template-columns:1fr}}
`;
  document.head.appendChild(css);

  const gate = document.createElement('div');
  gate.id = 'gate';
  gate.setAttribute('role', 'dialog');
  gate.innerHTML = `<form class="caja" autocomplete="on">
    <div class="enc"><img src="img/logo.png" alt="Paul Romero" width="56" height="56">
      <div><small>Paul Romero · Asesoría Empresarial</small><h1>ContaPRo</h1></div></div>
    <p>Acceso restringido. Inicia sesión para continuar.</p>
    <label for="g_mail">Correo</label><input id="g_mail" type="email" autocomplete="username" required>
    <label for="g_pw">Contraseña</label><input id="g_pw" type="password" autocomplete="current-password" required minlength="6">
    <button type="submit" id="g_ok">Entrar</button>
    <button type="button" class="alt" id="g_reg">Crear cuenta (solo correos autorizados)</button>
    <div class="msg" id="g_msg" aria-live="polite"></div>
  <div class="lcontact"><div class="lct">Contáctanos</div>
    <a href="https://www.facebook.com/prasesoria" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#1877F2"/><path fill="#fff" d="M13.4 19.5v-6.1h2.05l.31-2.38H13.4V9.5c0-.69.19-1.16 1.18-1.16h1.26V6.21a17 17 0 0 0-1.84-.09c-1.82 0-3.07 1.11-3.07 3.15v1.75H8.87v2.38h2.06v6.1z"/></svg><span><small>Facebook</small>@prasesoria</span></a>
    <a href="https://www.instagram.com/prasesoria" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="gigg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#FEDA75"/><stop offset=".35" stop-color="#FA7E1E"/><stop offset=".65" stop-color="#D62976"/><stop offset="1" stop-color="#4F5BD5"/></linearGradient></defs><rect width="24" height="24" rx="6" fill="url(#gigg)"/><rect x="5.5" y="5.5" width="13" height="13" rx="4" fill="none" stroke="#fff" stroke-width="1.6"/><circle cx="12" cy="12" r="3.1" fill="none" stroke="#fff" stroke-width="1.6"/><circle cx="16.1" cy="7.9" r=".95" fill="#fff"/></svg><span><small>Instagram</small>@prasesoria</span></a>
    <a class="full" href="https://wa.me/message/77DKJ2B7L4NAP1" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#25D366"/><path fill="#fff" d="M12 5.2a6.8 6.8 0 0 0-5.86 10.25L5.3 18.7l3.33-.83A6.8 6.8 0 1 0 12 5.2zm0 12.4a5.6 5.6 0 0 1-2.86-.78l-.2-.12-1.98.5.53-1.92-.13-.2A5.6 5.6 0 1 1 12 17.6z"/><path fill="#fff" d="M15.1 13.3c-.17-.08-1-.49-1.15-.55-.16-.06-.27-.08-.38.09-.11.17-.44.55-.54.66-.1.11-.2.13-.37.04a4.6 4.6 0 0 1-2.3-2c-.17-.3.17-.28.5-.93.05-.11.03-.2-.02-.29l-.52-1.24c-.14-.33-.28-.28-.38-.29h-.33a.63.63 0 0 0-.46.21 1.9 1.9 0 0 0-.6 1.43 3.4 3.4 0 0 0 .7 1.78 7.6 7.6 0 0 0 2.9 2.57c1.08.47 1.5.5 2.04.42.33-.05 1-.41 1.15-.8.14-.4.14-.73.1-.8-.04-.08-.15-.12-.32-.2z"/></svg><span><small>WhatsApp</small>@PaulRomeroB</span></a>
    <a class="full" href="mailto:promeroasesoria@gmail.com"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#C8A96A"/><rect x="6" y="8" width="12" height="8.5" rx="1.5" fill="none" stroke="#fff" stroke-width="1.5"/><path d="M6.5 8.8l5.5 4.2 5.5-4.2" fill="none" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg><span><small>Correo</small>promeroasesoria@gmail.com</span></a>
  </div>
    <div class="lfoot">© Paul Romero · Asesoría Empresarial</div></form>`;

  const $ = (id) => gate.querySelector('#' + id);
  const msg = (t, ok) => { const m = $('g_msg'); m.textContent = t || ''; m.className = 'msg ' + (t ? (ok ? 'ok' : 'err') : ''); };
  const ocupado = (b) => { $('g_ok').disabled = b; $('g_reg').disabled = b; };

  function aplicar() {
    const bloquear = !Cloud.logged;
    document.body.classList.toggle('sin-acceso', bloquear);
    if (bloquear) {
      if (!gate.isConnected) document.body.appendChild(gate);
      $('g_pw').value = '';
    } else if (gate.isConnected) {
      gate.remove();
    }
  }

  gate.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault(); msg(''); ocupado(true);
    try { await Cloud.login($('g_mail').value.trim(), $('g_pw').value); }
    catch (e) { msg(/invalid login/i.test(e.message) ? 'Correo o contraseña incorrectos.' : e.message); }
    ocupado(false);
  });
  $('g_reg').addEventListener('click', async () => {
    const mail = $('g_mail').value.trim(), pw = $('g_pw').value;
    if (!mail || pw.length < 6) return msg('Escribe tu correo y una contraseña de al menos 6 caracteres.');
    msg(''); ocupado(true);
    try {
      const r = await Cloud.signup(mail, pw);
      if (r.confirmar) msg('Cuenta creada. Revisa tu correo para confirmarla y luego inicia sesión.', true);
    } catch (e) { msg(/no autorizado|not authorized|database error/i.test(e.message) ? 'Este correo no tiene acceso a la aplicación.' : e.message); }
    ocupado(false);
  });

  Cloud.on(aplicar);
  if (document.body) aplicar(); else document.addEventListener('DOMContentLoaded', aplicar);
})();
