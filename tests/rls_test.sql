-- Pruebas de seguridad de la migración (RLS, aislamiento por empresa, Vault).
-- Las ejecuta tests/run_rls_test.sh sobre un PostgreSQL temporal con rls_stub.sql.
\set ON_ERROR_STOP on
\set A '''aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'''
\set B '''bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'''
\set C '''cccccccc-cccc-cccc-cccc-cccccccccccc'''

-- El trigger lmi_bloquear_registro solo deja crear cuentas a correos autorizados.
insert into public.lmi_acceso_permitido(email) values ('a@x.pe'),('b@x.pe'),('c@x.pe');
insert into auth.users(id,email) values (:A,'a@x.pe'),(:B,'b@x.pe'),(:C,'c@x.pe');
create temp table base_correos as select count(*)::int as n from public.lmi_acceso_permitido;

create schema t;
grant usage on schema t to anon, authenticated, service_role;
alter default privileges in schema t grant all on tables to anon, authenticated, service_role;
alter default privileges in schema t grant all on sequences to anon, authenticated, service_role;
set search_path = t, public;
create table t.res(n serial, ok boolean, prueba text);

create or replace function t.email_de(p_uid text) returns text language sql security definer as
$$ select email from auth.users where id = nullif(p_uid,'')::uuid $$;

-- helper: ejecuta SQL como un rol/usuario y espera éxito o un error concreto
create or replace function t.espera_error(p_prueba text, p_rol text, p_uid text, p_sql text, p_patron text)
returns void language plpgsql as $$
declare v_msg text;
begin
  execute format('set local role %I', p_rol);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid,''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', coalesce(p_uid,''), 'email', t.email_de(p_uid))::text, true);
  begin
    execute p_sql;
    reset role;
    insert into res(ok,prueba) values (false, p_prueba || '  [debía fallar y NO falló]');
  exception when others then
    v_msg := sqlerrm; reset role;
    insert into res(ok,prueba) values (v_msg ~* p_patron, p_prueba || '  [' || left(v_msg,70) || ']');
  end;
end $$;

create or replace function t.espera_ok(p_prueba text, p_rol text, p_uid text, p_sql text, p_esperado bigint default null)
returns void language plpgsql as $$
declare v bigint;
begin
  execute format('set local role %I', p_rol);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid,''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', coalesce(p_uid,''), 'email', t.email_de(p_uid))::text, true);
  if p_esperado is null then execute p_sql; v := null;
  else execute 'select count(*) from (' || p_sql || ') q' into v; end if;
  reset role;
  insert into res(ok,prueba) values (p_esperado is null or v = p_esperado, p_prueba || coalesce('  [filas=' || v || ']',''));
end $$;

-- ===== 1. Alta de empresa y membresía =====
select t.espera_ok('A crea su empresa', 'authenticated', :A, $q$insert into public.lmi_empresas(ruc,razon_social) values ('20123456789','EMPRESA A SAC')$q$);
select t.espera_ok('A queda como admin automáticamente', 'authenticated', :A, $q$select 1 from public.lmi_miembros where rol='admin'$q$, 1);
select t.espera_error('RUC inválido rechazado', 'authenticated', :A, $q$insert into public.lmi_empresas(ruc,razon_social) values ('123','X')$q$, 'check');
select t.espera_error('A no puede crearse empresa a nombre de B', 'authenticated', :A, format($q$insert into public.lmi_empresas(ruc,razon_social,created_by) values ('20555555555','Y',%L)$q$, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 'row-level security');

-- ===== 2. Aislamiento: B no ve nada de A =====
select t.espera_ok('B no ve empresas de A', 'authenticated', :B, $q$select 1 from public.lmi_empresas$q$, 0);
select t.espera_ok('B no ve miembros de A', 'authenticated', :B, $q$select 1 from public.lmi_miembros$q$, 0);

create table t.emp as select id from public.lmi_empresas limit 1;

select t.espera_error('B no puede escribir datos en empresa de A', 'authenticated', :B,
  $q$insert into public.lmi_datos(empresa_id,clave,valor) select id,'cfg','{}' from emp$q$, 'row-level security');
select t.espera_error('B no puede guardar credenciales en empresa de A', 'authenticated', :B,
  $q$select public.lmi_guardar_credenciales((select id from emp),'20123456789','cid','sec','USR','pw')$q$, 'administrador');
select t.espera_error('anon no puede leer empresas', 'anon', null, $q$select 1 from public.lmi_empresas$q$, 'permission denied');

-- ===== 3. Credenciales: Vault + sin lectura desde el navegador =====
select t.espera_ok('A guarda credenciales (admin)', 'authenticated', :A,
  $q$select public.lmi_guardar_credenciales((select id from emp),'20123456789','client-abc','SECRETO-API','MODDATOS','CLAVE-SOL')$q$);
select t.espera_error('A NO puede leer la tabla lmi_credenciales', 'authenticated', :A, $q$select * from public.lmi_credenciales$q$, 'permission denied');
select t.espera_error('A NO puede escribir directo en lmi_credenciales', 'authenticated', :A,
  $q$update public.lmi_credenciales set client_id='x'$q$, 'permission denied');
select t.espera_error('A NO puede descifrar con lmi_obtener_credenciales', 'authenticated', :A,
  $q$select * from public.lmi_obtener_credenciales((select id from emp))$q$, 'permission denied');
select t.espera_error('A NO puede leer vault.decrypted_secrets', 'authenticated', :A, $q$select * from vault.decrypted_secrets$q$, 'permission denied');
select t.espera_ok('estado de credenciales no incluye secretos', 'authenticated', :A,
  $q$select 1 from public.lmi_credenciales_estado((select id from emp)) where configurado and client_id='client-abc' and usuario_sol='MODDATOS'$q$, 1);

do $$
declare v_tabla text; v_n int;
begin
  -- la tabla solo guarda UUID, jamás los textos secretos
  select string_agg(t::text, ' ') into v_tabla from public.lmi_credenciales t;
  insert into res(ok,prueba) values (v_tabla not like '%SECRETO-API%' and v_tabla not like '%CLAVE-SOL%', 'lmi_credenciales no contiene los secretos en claro');
  select count(*) into v_n from vault.secrets where secret in ('SECRETO-API','CLAVE-SOL');
  insert into res(ok,prueba) values (v_n = 2, 'los 2 secretos están en Vault [filas=' || v_n || ']');
end $$;

do $$
declare r record; v boolean;
begin
  set local role service_role;
  select * into r from public.lmi_obtener_credenciales((select id from t.emp));
  perform public.lmi_marcar_credenciales((select id from t.emp), false, 'invalid_grant');
  v := r.client_secret='SECRETO-API' and r.clave_sol='CLAVE-SOL' and r.client_id='client-abc' and r.ruc='20123456789';
  reset role;
  insert into t.res(ok,prueba) values (v, 'service_role (Edge Function) sí obtiene las credenciales descifradas');
end $$;
select t.espera_ok('último error queda registrado', 'authenticated', :A,
  $q$select 1 from public.lmi_credenciales_estado((select id from emp)) where ultimo_error='invalid_grant'$q$, 1);

-- actualizar con secretos en blanco conserva los anteriores
select t.espera_ok('actualizar sin secretos conserva los cifrados', 'authenticated', :A,
  $q$select public.lmi_guardar_credenciales((select id from emp),'20123456789','client-nuevo','','NUEVOUSR','')$q$);
select t.espera_ok('...y se actualizó client_id/usuario', 'authenticated', :A,
  $q$select 1 from public.lmi_credenciales_estado((select id from emp)) where client_id='client-nuevo' and usuario_sol='NUEVOUSR'$q$, 1);
do $$ begin insert into res(ok,prueba) values ((select count(*) from vault.secrets where secret in ('SECRETO-API','CLAVE-SOL'))=2, 'los secretos anteriores siguen en Vault'); end $$;

-- ===== 4. Roles: A agrega a B como lector =====
select t.espera_ok('A agrega a B como lector', 'authenticated', :A, $q$select public.lmi_agregar_miembro((select id from emp),'b@x.pe','lector')$q$);
select t.espera_error('B (lector) no puede agregar miembros', 'authenticated', :B, $q$select public.lmi_agregar_miembro((select id from emp),'c@x.pe','editor')$q$, 'administrador');
select t.espera_error('correo inexistente se informa', 'authenticated', :A, $q$select public.lmi_agregar_miembro((select id from emp),'nadie@x.pe','editor')$q$, 'No existe');
select t.espera_ok('B ahora ve la empresa', 'authenticated', :B, $q$select 1 from public.lmi_empresas$q$, 1);
select t.espera_error('B (lector) no puede ver el estado de credenciales', 'authenticated', :B, $q$select * from public.lmi_credenciales_estado((select id from emp))$q$, 'permiso');
select t.espera_error('B (lector) no puede guardar credenciales', 'authenticated', :B,
  $q$select public.lmi_guardar_credenciales((select id from emp),'20123456789','c','s','u','p')$q$, 'administrador');
select t.espera_error('B (lector) no puede escribir datos', 'authenticated', :B,
  $q$insert into public.lmi_datos(empresa_id,clave,valor) select id,'cfg','{}' from emp$q$, 'row-level security');
select t.espera_ok('C (ajeno) no ve nada', 'authenticated', :C, $q$select 1 from public.lmi_empresas$q$, 0);

-- ===== 5. Datos por empresa (persistencia) =====
select t.espera_ok('A (admin) guarda cfg', 'authenticated', :A, $q$insert into public.lmi_datos(empresa_id,clave,valor) select id,'cfg','{"nombre":"A"}' from emp$q$);
select t.espera_ok('A guarda período y base', 'authenticated', :A, $q$insert into public.lmi_datos(empresa_id,clave,valor) select id,k,'{"n":1}' from emp, (values ('p|2026|10'),('b|2026|10')) v(k)$q$);
select t.espera_error('clave inválida rechazada', 'authenticated', :A, $q$insert into public.lmi_datos(empresa_id,clave,valor) select id,'hack','{}' from emp$q$, 'check');
select t.espera_ok('B (lector) lee los datos', 'authenticated', :B, $q$select 1 from public.lmi_datos$q$, 3);
select t.espera_ok('upsert de A actualiza sin duplicar', 'authenticated', :A,
  $q$insert into public.lmi_datos(empresa_id,clave,valor) select id,'cfg','{"nombre":"A2"}' from emp on conflict (empresa_id,clave) do update set valor=excluded.valor$q$);
select t.espera_ok('sigue habiendo 3 filas', 'authenticated', :A, $q$select 1 from public.lmi_datos$q$, 3);

-- ===== 6. Tickets: solo lectura desde el navegador =====
insert into public.lmi_tickets(empresa_id,libro,periodo,num_ticket) select id,'compras','202610','T1' from emp;
select t.espera_ok('A ve sus tickets', 'authenticated', :A, $q$select 1 from public.lmi_tickets$q$, 1);
select t.espera_ok('C no ve tickets ajenos', 'authenticated', :C, $q$select 1 from public.lmi_tickets$q$, 0);
select t.espera_error('A NO puede crear tickets desde el navegador', 'authenticated', :A,
  $q$insert into public.lmi_tickets(empresa_id,libro,periodo,num_ticket) select id,'ventas','202610','T9' from emp$q$, 'permission denied');
select t.espera_error('periodo inválido rechazado', 'service_role', null,
  $q$insert into public.lmi_tickets(empresa_id,libro,periodo,num_ticket) select id,'ventas','202613','T8' from emp$q$, 'check');

-- ===== 7. Storage =====
insert into storage.objects(bucket_id,name) select 'sire-archivos', id::text || '/compras/202610/T1/x.zip' from emp;
insert into storage.objects(bucket_id,name) values ('sire-archivos','no-es-uuid/x.zip');
select t.espera_ok('A ve el archivo de su empresa', 'authenticated', :A, $q$select 1 from storage.objects$q$, 1);
select t.espera_ok('B (miembro) ve el archivo', 'authenticated', :B, $q$select 1 from storage.objects$q$, 1);
select t.espera_ok('C (ajeno) no ve archivos', 'authenticated', :C, $q$select 1 from storage.objects$q$, 0);
select t.espera_ok('bucket es privado', 'service_role', null, $q$select 1 from storage.buckets where id='sire-archivos' and not public$q$, 1);

-- ===== 8. Eliminar credenciales borra también Vault =====
select t.espera_error('B (lector) no puede eliminar credenciales', 'authenticated', :B, $q$select public.lmi_eliminar_credenciales((select id from emp))$q$, 'administrador');
select t.espera_ok('A elimina credenciales', 'authenticated', :A, $q$select public.lmi_eliminar_credenciales((select id from emp))$q$);
do $$ begin insert into res(ok,prueba) values ((select count(*) from vault.secrets)=0, 'Vault queda sin secretos tras eliminar'); end $$;
select t.espera_ok('estado vuelve a «no configurado»', 'authenticated', :A,
  $q$select 1 from public.lmi_credenciales_estado((select id from emp)) where not configurado$q$, 1);

-- ===== 9. Borrar la empresa limpia todo en cascada =====
do $$
declare n int;
begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',true);
  delete from public.lmi_empresas; get diagnostics n = row_count;
  reset role;
  insert into t.res(ok,prueba) values (n=0 and (select count(*) from public.lmi_empresas)=1, 'B (lector) no borra la empresa (RLS: 0 filas) [filas=' || n || ']');
end $$;
select t.espera_ok('A borra su empresa', 'authenticated', :A, $q$delete from public.lmi_empresas$q$);
do $$ begin
  insert into res(ok,prueba) values ((select count(*) from public.lmi_datos)=0 and (select count(*) from public.lmi_tickets)=0 and (select count(*) from public.lmi_miembros)=0,
    'borrado en cascada: datos, tickets y miembros');
end $$;


-- ===== 10. Módulos nuevos: claves de lmi_datos, maestros globales y usuarios apagados =====
-- (la empresa de A ya se borró en la sección 9; se crea otra)
select t.espera_ok('A crea empresa nueva', 'authenticated', :A, $q$insert into public.lmi_empresas(ruc,razon_social) values ('20111111111','EMP NUEVA SAC')$q$);
create temp table emp2 as select id from public.lmi_empresas limit 1;
grant select on emp2 to authenticated;
select t.espera_ok('claves nuevas aceptadas (cruce, opciones, notas, detracciones)', 'authenticated', :A,
  $q$insert into public.lmi_datos(empresa_id,clave,valor) select id,k,'{"n":1}' from emp2,
     (values ('cx|202610|compras.erp'),('cx|202610|compras.sire'),('cx|202610|ventas.erp'),('cx|202610|ventas.sire'),
             ('cxo'),('nt'),('dc|2026'),('dtc'),('dtp|202610')) v(k)$q$);
select t.espera_error('clave de cruce inválida rechazada (origen)', 'authenticated', :A,
  $q$insert into public.lmi_datos(empresa_id,clave,valor) select id,'cx|202610|compras.otro','{}' from emp2$q$, 'check');
select t.espera_error('clave de cruce inválida rechazada (período)', 'authenticated', :A,
  $q$insert into public.lmi_datos(empresa_id,clave,valor) select id,'cx|2026|compras.erp','{}' from emp2$q$, 'check');
select t.espera_ok('las claves viejas siguen valiendo', 'authenticated', :A,
  $q$insert into public.lmi_datos(empresa_id,clave,valor) select id,k,'{}' from emp2, (values ('cfg'),('p|2026|10'),('b|2026|10')) v(k)$q$);
select t.espera_error('un extraño no escribe en la empresa de A', 'authenticated', :C,
  $q$insert into public.lmi_datos(empresa_id,clave,valor) select id,'cx|202610|ventas.erp','{}' from emp2$q$, 'row-level security');

-- A es el propietario de la aplicación; B y C no.
update public.lmi_acceso_permitido set es_propietario = (email = 'a@x.pe');
select t.espera_ok('maestros: propietario guarda tasas', 'authenticated', :A,
  $q$insert into public.lmi_maestros(clave,valor) values ('tasas','{"rows":[]}'),('fer|2026','[]')$q$);
select t.espera_ok('maestros: cualquier usuario con acceso los lee', 'authenticated', :B, $q$select 1 from public.lmi_maestros$q$, 2);
select t.espera_error('maestros: un no propietario no escribe', 'authenticated', :B,
  $q$insert into public.lmi_maestros(clave,valor) values ('fer|2027','[]')$q$, 'row-level security');
select t.espera_ok('maestros: un no propietario no modifica (0 filas)', 'authenticated', :B,
  $q$update public.lmi_maestros set valor='{"x":1}'::jsonb where clave='tasas'$q$);
do $$ begin
  insert into t.res(ok,prueba) values ((select valor from public.lmi_maestros where clave='tasas') = '{"rows":[]}'::jsonb, 'maestros: el valor no cambió tras el intento de B');
end $$;
select t.espera_error('maestros: clave inválida rechazada', 'authenticated', :A,
  $q$insert into public.lmi_maestros(clave,valor) values ('otra','{}')$q$, 'check');
select t.espera_error('maestros: anónimo sin acceso', 'anon', null, $q$select 1 from public.lmi_maestros$q$, 'permission denied');

-- Usuarios: apagado por defecto
do $$ begin
  insert into t.res(ok,prueba) values (not public.lmi_usuarios_habilitado(), 'usuarios: interruptor apagado por defecto');
end $$;
select t.espera_error('usuarios: con el interruptor apagado ni el propietario autoriza', 'authenticated', :A,
  $q$select public.lmi_permitir_correo('nuevo@x.pe')$q$, 'desactivada');
select t.espera_error('usuarios: un no propietario no autoriza', 'authenticated', :B,
  $q$select public.lmi_permitir_correo('nuevo@x.pe')$q$, 'propietario');
select t.espera_error('usuarios: un no propietario no ve la lista', 'authenticated', :B,
  $q$select * from public.lmi_listar_correos()$q$, 'propietario');
select t.espera_error('usuarios: la lista de correos no se lee directo', 'authenticated', :A,
  $q$select * from public.lmi_acceso_permitido$q$, 'permission denied');
do $$ begin
  insert into t.res(ok,prueba) values ((select count(*) from public.lmi_acceso_permitido) = (select n from base_correos), 'usuarios: no se creó ningún correo nuevo [' || (select count(*) from public.lmi_acceso_permitido) || ']');
end $$;
-- Con el interruptor encendido (lo haría el propietario desde el panel) la función sí funciona.
update public.lmi_ajustes set valor = 'true'::jsonb where clave = 'usuarios_habilitado';
select t.espera_ok('usuarios: encendido, el propietario autoriza un correo', 'authenticated', :A, $q$select public.lmi_permitir_correo('Nuevo@X.pe ')$q$);
select t.espera_error('usuarios: encendido, un no propietario sigue sin poder', 'authenticated', :B,
  $q$select public.lmi_permitir_correo('otro@x.pe')$q$, 'propietario');
do $$ begin
  insert into t.res(ok,prueba) values (exists(select 1 from public.lmi_acceso_permitido where email='nuevo@x.pe'), 'usuarios: el correo se guardó en minúsculas y sin espacios');
end $$;
select t.espera_ok('usuarios: el propietario revoca ese correo', 'authenticated', :A, $q$select public.lmi_revocar_correo('nuevo@x.pe')$q$);
select t.espera_ok('usuarios: revocar al propietario no hace nada', 'authenticated', :A, $q$select public.lmi_revocar_correo('a@x.pe')$q$);
do $$ begin
  insert into t.res(ok,prueba) values (exists(select 1 from public.lmi_acceso_permitido where email='a@x.pe' and es_propietario) and not exists(select 1 from public.lmi_acceso_permitido where email='nuevo@x.pe'),
    'usuarios: el propietario sigue y el correo revocado ya no está');
end $$;
update public.lmi_ajustes set valor = 'false'::jsonb where clave = 'usuarios_habilitado';


-- ===== Planillas PRo (pl_*): aislamiento por empresa y por módulo =====
-- A es propietario (a@x.pe es el primero) y dueño de su empresa; B es otro usuario.
select t.espera_ok('planillas: A crea una empresa para planillas', 'authenticated', :A, $q$insert into public.lmi_empresas(ruc,razon_social) values ('20999888777','EMPRESA PLANILLAS SAC')$q$);
create temp table emp_pl as select id from public.lmi_empresas where ruc='20999888777' limit 1;
grant select on emp_pl to authenticated;
do $$ begin insert into t.res(ok,prueba) values ((select count(*) from emp_pl)=1,'planillas: la empresa de prueba existe'); end $$;
select t.espera_ok('planillas: A (propietario) guarda config de la empresa', 'authenticated', :A,
  $q$insert into public.pl_empresa_cfg(empresa_id,regimen_id) select id,'MICRO' from emp_pl$q$);
select t.espera_ok('planillas: A guarda un trabajador', 'authenticated', :A,
  $q$insert into public.pl_trabajadores(id,empresa_id,data) select 'w1',id,'{"dni":"1"}' from emp_pl$q$);
select t.espera_ok('planillas: A guarda un mes', 'authenticated', :A,
  $q$insert into public.pl_periodos(empresa_id,periodo,data) select id,'2026-10','{}' from emp_pl$q$);
select t.espera_ok('planillas: A lee su trabajador', 'authenticated', :A, $q$select 1 from public.pl_trabajadores$q$, 1);
select t.espera_ok('planillas: B no ve trabajadores de A', 'authenticated', :B, $q$select 1 from public.pl_trabajadores$q$, 0);
select t.espera_ok('planillas: B no ve meses de A', 'authenticated', :B, $q$select 1 from public.pl_periodos$q$, 0);
select t.espera_error('planillas: B no puede escribir trabajadores en la empresa de A', 'authenticated', :B,
  $q$insert into public.pl_trabajadores(id,empresa_id,data) select 'w2',id,'{}' from emp_pl$q$, 'row-level security');
select t.espera_error('planillas: mes con formato inválido rechazado', 'authenticated', :A,
  $q$insert into public.pl_periodos(empresa_id,periodo,data) select id,'2026-1','{}' from emp_pl$q$, 'check');
-- B se vuelve miembro de la empresa pero SIN acceso al módulo: sigue sin ver nada.
insert into public.lmi_miembros(empresa_id,user_id,rol) select id,:B::uuid,'editor' from emp_pl;
select t.espera_ok('planillas: miembro sin acceso al módulo no ve trabajadores', 'authenticated', :B, $q$select 1 from public.pl_trabajadores$q$, 0);
-- con acceso lector ve pero no escribe; con acceso usuario escribe
insert into public.lmi_accesos(empresa_id,user_id,modulo,nivel) select id,:B::uuid,'planillas','lector' from emp_pl;
select t.espera_ok('planillas: lector ve los trabajadores', 'authenticated', :B, $q$select 1 from public.pl_trabajadores$q$, 1);
select t.espera_error('planillas: lector no puede escribir', 'authenticated', :B,
  $q$insert into public.pl_trabajadores(id,empresa_id,data) select 'w3',id,'{}' from emp_pl$q$, 'row-level security');
update public.lmi_accesos set nivel='usuario' where user_id=:B::uuid and modulo='planillas';
select t.espera_ok('planillas: usuario con acceso escribe trabajadores', 'authenticated', :B,
  $q$insert into public.pl_trabajadores(id,empresa_id,data) select 'w4',id,'{}' from emp_pl$q$);
-- el acceso a Planillas no abre lo tributario (lmi_datos) ni al revés
select t.espera_ok('planillas: el acceso a Planillas no da acceso al módulo de impuestos', 'authenticated', :B,
  $q$select 1 from public.lmi_accesos where modulo='impuestos'$q$, 0);
-- parámetros globales: leen todos, escribe solo el propietario
select t.espera_ok('planillas: A (propietario) guarda parámetros globales', 'authenticated', :A,
  $q$insert into public.pl_ajustes(clave,data) values ('config','{"uit":5500}')$q$);
select t.espera_ok('planillas: B lee parámetros globales', 'authenticated', :B, $q$select 1 from public.pl_ajustes$q$, 1);
select t.espera_error('planillas: B no puede cambiar parámetros globales', 'authenticated', :B,
  $q$insert into public.pl_ajustes(clave,data) values ('otra','{"uit":1}')$q$, 'row-level security|permission');
select t.espera_error('planillas: anon no tiene acceso', 'anon', null, $q$select 1 from public.pl_trabajadores$q$, 'permission denied');

\echo
select case when ok then '✔' else '✘' end || ' ' || prueba as resultado from res order by n;
\echo
select count(*) filter (where ok) as ok, count(*) filter (where not ok) as fallan from res \gset
\if :fallan
  \echo 'HAY PRUEBAS FALLIDAS'
  \quit 3
\endif
