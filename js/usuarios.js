/* Pestaña «Usuarios»: estructura lista pero APAGADA. Hoy solo tú operas el sistema.
   Con USUARIOS_HABILITADO=false (config.js) no se hace ninguna llamada a la nube ni se puede crear nada.
   Para activarla más adelante: (1) aplicar la migración 20261129000000, (2) lmi_ajustes.usuarios_habilitado = true
   (3) USUARIOS_HABILITADO: true en config.js. Aun así, solo el propietario puede autorizar correos. */
(function () {
  'use strict';
  const U = window.Usuarios = {};
  const ON = () => !!(window.SIRE_CONFIG && window.SIRE_CONFIG.USUARIOS_HABILITADO === true);
  const S = { lista: null, err: '' };
  const rolTxt = { admin: 'Administrador', editor: 'Editor', lector: 'Solo lectura' };

  U.view = function () {
    if (!ON()) return `<div class="card"><h2>Usuarios</h2>
      <div class="msg m-info">Acceso exclusivo: por ahora solo el propietario opera el sistema. La invitación de usuarios y la asignación de rol por empresa están preparadas pero <b>apagadas</b>; no se puede crear ni autorizar a nadie desde aquí.</div>
      <p class="muted small ayuda">Cuando decidas habilitarlas, los roles serán <b>Administrador</b>, <b>Editor</b> y <b>Solo lectura</b>, asignados por empresa (el mismo <code>empresa_id</code> de los demás datos) y con las políticas RLS que ya existen. El inicio de sesión con correo y contraseña no cambia.</p></div>`;
    if (!window.Cloud || !Cloud.logged) return '<div class="card"><div class="msg m-warn">Inicia sesión para administrar usuarios.</div></div>';
    if (S.lista === null) { S.lista = []; U.cargar(); }
    const e = emp(), c = e && window.SireSync && SireSync.cloudEmp ? SireSync.cloudEmp(e.ruc) : null;
    return `<div class="card"><h2>Usuarios autorizados</h2>${S.err ? `<div class="msg m-err">${esc(S.err)}</div>` : ''}
      <table><tr><th>Correo</th><th></th></tr>${S.lista.map((x) => `<tr><td>${esc(x.email)}</td><td>${x.es_propietario ? '<span class="badge b-ok">propietario</span>' : `<button class="b d" onclick="Usuarios.revocar(${esc(JSON.stringify(x.email)).replace(/"/g, '&quot;')})">Revocar</button>`}</td></tr>`).join('')}</table></div>
      <div class="card"><h2>Invitar</h2><div class="row"><div><label>Correo</label><input id="usrMail" type="email" style="width:260px"></div>
      <div><label>Rol en ${esc(e ? e.nombre : 'la empresa activa')}</label><select id="usrRol">${Object.keys(rolTxt).map((r) => `<option value="${r}" ${r === 'lector' ? 'selected' : ''}>${rolTxt[r]}</option>`).join('')}</select></div>
      <button class="b p" onclick="Usuarios.invitar()" ${c ? '' : 'disabled'}>Autorizar</button></div>
      <p class="muted small ayuda">Autorizar permite que ese correo se registre; la persona crea su propia contraseña. Después se le asigna el rol en esta empresa.</p></div>`;
  };
  U.cargar = async () => { try { S.lista = (await Cloud.rpc('lmi_listar_correos')) || []; S.err = ''; } catch (e) { S.err = e.message; } render(); };
  U.invitar = async () => {
    const m = document.getElementById('usrMail').value.trim().toLowerCase(), rol = document.getElementById('usrRol').value;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m)) return toast('Escribe un correo válido.', 'err');
    if (!(await ask(`¿Autorizar a ${m} con rol «${rolTxt[rol]}»?`, 'Autorizar'))) return;
    try {
      await Cloud.rpc('lmi_permitir_correo', { p_email: m });
      const c = SireSync.cloudEmp(emp().ruc);
      try { await Cloud.rpc('lmi_agregar_miembro', { p_empresa: c.id, p_email: m, p_rol: rol }); toast('Usuario autorizado y con rol asignado.'); }
      catch (e) { toast('Correo autorizado. El rol se asignará cuando la persona se registre (' + e.message + ').'); }
      U.cargar();
    } catch (e) { toast(e.message, 'err'); }
  };
  U.revocar = async (m) => { if (!(await ask('¿Revocar el acceso de ' + m + '?', 'Revocar'))) return; try { await Cloud.rpc('lmi_revocar_correo', { p_email: m }); U.cargar(); } catch (e) { toast(e.message, 'err'); } };
})();
