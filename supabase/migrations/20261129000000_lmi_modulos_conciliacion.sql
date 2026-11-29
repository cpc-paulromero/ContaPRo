-- Módulos de conciliación SIRE, acumulados, correlativos, detracciones y datos maestros.
-- Es ADITIVA: no borra ni cambia datos existentes. Se puede ejecutar varias veces.
--
--  1. lmi_datos acepta claves nuevas (siguen siendo por empresa: empresa_id + RLS de siempre).
--  2. lmi_maestros: tablas GLOBALES (tasas de detracción, feriados); las lee cualquier usuario
--     con acceso, solo las escribe el propietario de la aplicación.
--  3. Propietario y preparación para crear usuarios (APAGADO por defecto: no crea ninguno).

-- ---------------------------------------------------------------------
--  1. Claves nuevas en lmi_datos
-- ---------------------------------------------------------------------
--   cx|AAAAMM|compras.erp | compras.sire | ventas.erp | ventas.sire   cargas del cruce por período y origen
--   cxo                                                               opciones del cruce
--   nt                                                                notas por comprobante
--   dc|AAAA        constancias de detracción SUNAT (por año)          \
--   dtc            reglas y tolerancias de detracciones                > fase 2
--   dtp|AAAAMM     datos del período de detracciones                  /
do $$
declare v_con text;
begin
  for v_con in
    select c.conname from pg_constraint c
     where c.conrelid = 'public.lmi_datos'::regclass and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ilike '%clave%'
  loop
    execute format('alter table public.lmi_datos drop constraint %I', v_con);
  end loop;
end $$;

alter table public.lmi_datos add constraint lmi_datos_clave_check check (
  clave ~ '^(cfg|[pb]\|[0-9]{4}\|[0-9]{1,2}|cx\|[0-9]{6}\|(compras|ventas)\.(erp|sire)|cxo|nt|dc\|[0-9]{4}|dtc|dtp\|[0-9]{6})$'
);

-- ---------------------------------------------------------------------
--  2. Propietario de la aplicación
-- ---------------------------------------------------------------------
alter table public.lmi_acceso_permitido add column if not exists es_propietario boolean not null default false;

-- El primer correo autorizado (el tuyo) queda como propietario, solo si aún no hay ninguno.
update public.lmi_acceso_permitido a set es_propietario = true
 where a.email = (select email from public.lmi_acceso_permitido order by created_at asc, email asc limit 1)
   and not exists (select 1 from public.lmi_acceso_permitido x where x.es_propietario);

create or replace function public.lmi_es_propietario()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.lmi_acceso_permitido a
     where a.es_propietario
       and a.email = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
  )
$$;

-- ---------------------------------------------------------------------
--  3. Datos maestros globales (tasas de detracción y feriados)
-- ---------------------------------------------------------------------
create table if not exists public.lmi_maestros (
  clave      text primary key check (clave ~ '^(tasas|fer\|[0-9]{4})$'),
  valor      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references auth.users(id) on delete set null
);

drop trigger if exists lmi_maestros_touch on public.lmi_maestros;
create trigger lmi_maestros_touch before update on public.lmi_maestros
  for each row execute function public.lmi_touch_updated_at();

alter table public.lmi_maestros enable row level security;
drop policy if exists lmi_maestros_select on public.lmi_maestros;
create policy lmi_maestros_select on public.lmi_maestros for select to authenticated using (true);
drop policy if exists lmi_maestros_insert on public.lmi_maestros;
create policy lmi_maestros_insert on public.lmi_maestros for insert to authenticated with check (public.lmi_es_propietario());
drop policy if exists lmi_maestros_update on public.lmi_maestros;
create policy lmi_maestros_update on public.lmi_maestros for update to authenticated
  using (public.lmi_es_propietario()) with check (public.lmi_es_propietario());
drop policy if exists lmi_maestros_delete on public.lmi_maestros;
create policy lmi_maestros_delete on public.lmi_maestros for delete to authenticated using (public.lmi_es_propietario());

revoke all on public.lmi_maestros from anon;
grant select, insert, update, delete on public.lmi_maestros to authenticated;

-- ---------------------------------------------------------------------
--  4. Preparación para crear usuarios (APAGADA)
-- ---------------------------------------------------------------------
create table if not exists public.lmi_ajustes (
  clave text primary key,
  valor jsonb not null
);
alter table public.lmi_ajustes enable row level security;
revoke all on public.lmi_ajustes from anon, authenticated;   -- sin políticas: solo funciones y service_role
insert into public.lmi_ajustes (clave, valor) values ('usuarios_habilitado', 'false'::jsonb)
on conflict (clave) do nothing;                              -- no pisa un valor ya decidido

-- Estado del interruptor (lo puede ver cualquier usuario con acceso, para mostrar u ocultar la pantalla).
create or replace function public.lmi_usuarios_habilitado()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select (valor)::text = 'true' from public.lmi_ajustes where clave = 'usuarios_habilitado'), false)
$$;

-- Autoriza un correo para crear cuenta. Solo el propietario y solo con el interruptor encendido.
create or replace function public.lmi_permitir_correo(p_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare v text := lower(trim(coalesce(p_email, '')));
begin
  if not public.lmi_es_propietario() then
    raise exception 'Solo el propietario de la aplicación puede autorizar usuarios' using errcode = '42501';
  end if;
  if not public.lmi_usuarios_habilitado() then
    raise exception 'La creación de usuarios está desactivada' using errcode = '42501';
  end if;
  if position('@' in v) <= 1 then
    raise exception 'Correo inválido' using errcode = '22023';
  end if;
  insert into public.lmi_acceso_permitido (email) values (v) on conflict do nothing;
end $$;

-- Retira la autorización de un correo (no se puede quitar al propietario).
create or replace function public.lmi_revocar_correo(p_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare v text := lower(trim(coalesce(p_email, '')));
begin
  if not public.lmi_es_propietario() then
    raise exception 'Solo el propietario de la aplicación puede revocar usuarios' using errcode = '42501';
  end if;
  if not public.lmi_usuarios_habilitado() then
    raise exception 'La creación de usuarios está desactivada' using errcode = '42501';
  end if;
  delete from public.lmi_acceso_permitido where email = v and not es_propietario;
end $$;

-- Lista de correos autorizados (solo el propietario).
create or replace function public.lmi_listar_correos()
returns table (email text, es_propietario boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.lmi_es_propietario() then
    raise exception 'Solo el propietario de la aplicación puede ver esta lista' using errcode = '42501';
  end if;
  return query select a.email, a.es_propietario, a.created_at from public.lmi_acceso_permitido a order by a.created_at, a.email;
end $$;

revoke execute on function
  public.lmi_es_propietario(), public.lmi_usuarios_habilitado(), public.lmi_permitir_correo(text),
  public.lmi_revocar_correo(text), public.lmi_listar_correos()
  from public, anon;
grant execute on function
  public.lmi_es_propietario(), public.lmi_usuarios_habilitado(), public.lmi_permitir_correo(text),
  public.lmi_revocar_correo(text), public.lmi_listar_correos()
  to authenticated;
