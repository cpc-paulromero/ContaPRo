-- PRoConta · sub-suite «Planillas PRo»: datos de planillas en el mismo proyecto, separados por tablas y vinculados SOLO por empresa_id
-- (maestro común: lmi_empresas, indexado por RUC). Cambio aditivo: no modifica ni lee las tablas tributarias (lmi_datos, lmi_maestros…).

-- ---------------------------------------------------------------------
--  1. Perfiles y accesos por módulo (base común de roles; sin UI de terceros por ahora)
-- ---------------------------------------------------------------------
create table if not exists public.lmi_perfiles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  rol        text not null check (rol in ('admin_general','asesor','cliente')),
  created_at timestamptz not null default now()
);
create table if not exists public.lmi_accesos (
  empresa_id uuid not null references public.lmi_empresas(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  modulo     text not null check (modulo in ('impuestos','planillas')),
  nivel      text not null default 'lector' check (nivel in ('lector','usuario','administrador')),
  created_at timestamptz not null default now(),
  primary key (empresa_id, user_id, modulo)
);
alter table public.lmi_perfiles enable row level security;
alter table public.lmi_accesos  enable row level security;
-- solo el propietario administra perfiles y accesos; cada usuario ve los suyos
drop policy if exists lmi_perfiles_leer on public.lmi_perfiles;
create policy lmi_perfiles_leer on public.lmi_perfiles for select to authenticated using (user_id = auth.uid() or public.lmi_es_propietario());
drop policy if exists lmi_perfiles_admin on public.lmi_perfiles;
create policy lmi_perfiles_admin on public.lmi_perfiles for all to authenticated using (public.lmi_es_propietario()) with check (public.lmi_es_propietario());
drop policy if exists lmi_accesos_leer on public.lmi_accesos;
create policy lmi_accesos_leer on public.lmi_accesos for select to authenticated using (user_id = auth.uid() or public.lmi_es_propietario());
drop policy if exists lmi_accesos_admin on public.lmi_accesos;
create policy lmi_accesos_admin on public.lmi_accesos for all to authenticated using (public.lmi_es_propietario()) with check (public.lmi_es_propietario());
grant select, insert, update, delete on public.lmi_perfiles, public.lmi_accesos to authenticated;

-- ¿puede el usuario usar el módulo en la empresa? Propietario: siempre. Otros: miembro de la empresa Y con acceso explícito al módulo.
create or replace function public.lmi_modulo_ok(p_empresa uuid, p_modulo text, p_escribir boolean default false)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.lmi_es_propietario()
      or (public.lmi_es_miembro(p_empresa) and exists (
            select 1 from public.lmi_accesos a
             where a.empresa_id = p_empresa and a.user_id = auth.uid() and a.modulo = p_modulo
               and (not p_escribir or a.nivel in ('usuario','administrador'))))
$$;

-- ---------------------------------------------------------------------
--  2. Planillas PRo: tablas con prefijo pl_ (una por entidad, vinculadas por empresa_id)
-- ---------------------------------------------------------------------
create table if not exists public.pl_empresa_cfg (
  empresa_id   uuid primary key references public.lmi_empresas(id) on delete cascade,
  regimen_id   text not null default 'MICRO',
  permiso      text not null default 'usuario' check (permiso in ('usuario','administrador')),
  tipo_cuenta  text not null default 'cliente' check (tipo_cuenta in ('cliente','suscriptor','prueba')),
  origen       text not null default 'admin',
  direccion    text not null default '',
  rubro        text not null default '',
  ciudad       text not null default '',
  departamento text not null default '',
  provincia    text not null default '',
  distrito     text not null default '',
  correo       text not null default '',
  updated_at   timestamptz not null default now()
);
create table if not exists public.pl_trabajadores (
  id          text primary key,
  empresa_id  uuid not null references public.lmi_empresas(id) on delete cascade,
  data        jsonb not null,
  updated_at  timestamptz not null default now()
);
create index if not exists pl_trabajadores_empresa on public.pl_trabajadores(empresa_id);
create table if not exists public.pl_periodos (
  empresa_id  uuid not null references public.lmi_empresas(id) on delete cascade,
  periodo     text not null check (periodo ~ '^[0-9]{4}-[0-9]{2}$'),
  data        jsonb not null default '{}'::jsonb,
  primary key (empresa_id, periodo)
);
create table if not exists public.pl_prestadores4ta (
  id          text primary key,
  empresa_id  uuid not null references public.lmi_empresas(id) on delete cascade,
  ruc         text not null,
  data        jsonb not null,
  updated_at  timestamptz not null default now(),
  unique (empresa_id, ruc)
);
create index if not exists pl_prestadores4ta_empresa on public.pl_prestadores4ta(empresa_id);
-- parámetros generales (RMV, UIT, tasas con vigencia, AFP, conceptos): valen para todas las empresas
create table if not exists public.pl_ajustes (
  clave text primary key check (clave in ('config','afps','conceptos')),
  data  jsonb not null,
  updated_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['pl_empresa_cfg','pl_trabajadores','pl_periodos','pl_prestadores4ta','pl_ajustes'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- tablas por empresa: leer = módulo ok; escribir = módulo ok con nivel de escritura (y puede editar la empresa)
do $$ declare t text; begin
  foreach t in array array['pl_empresa_cfg','pl_trabajadores','pl_periodos','pl_prestadores4ta'] loop
    execute format('drop policy if exists %I on public.%I', t||'_sel', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.lmi_modulo_ok(empresa_id, ''planillas'', false))', t||'_sel', t);
    execute format('drop policy if exists %I on public.%I', t||'_ins', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.lmi_puede_editar(empresa_id) and public.lmi_modulo_ok(empresa_id, ''planillas'', true))', t||'_ins', t);
    execute format('drop policy if exists %I on public.%I', t||'_upd', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.lmi_puede_editar(empresa_id) and public.lmi_modulo_ok(empresa_id, ''planillas'', true)) with check (public.lmi_puede_editar(empresa_id) and public.lmi_modulo_ok(empresa_id, ''planillas'', true))', t||'_upd', t);
    execute format('drop policy if exists %I on public.%I', t||'_del', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.lmi_puede_editar(empresa_id) and public.lmi_modulo_ok(empresa_id, ''planillas'', true))', t||'_del', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
-- parámetros globales: leen los autenticados; escribe solo el propietario
drop policy if exists pl_ajustes_sel on public.pl_ajustes;
create policy pl_ajustes_sel on public.pl_ajustes for select to authenticated using (true);
drop policy if exists pl_ajustes_esc on public.pl_ajustes;
create policy pl_ajustes_esc on public.pl_ajustes for all to authenticated using (public.lmi_es_propietario()) with check (public.lmi_es_propietario());
grant select, insert, update, delete on public.pl_ajustes to authenticated;

-- Sin acceso anónimo
revoke all on public.lmi_perfiles, public.lmi_accesos, public.pl_empresa_cfg, public.pl_trabajadores, public.pl_periodos, public.pl_prestadores4ta, public.pl_ajustes from anon;
revoke execute on function public.lmi_modulo_ok(uuid, text, boolean) from public, anon;
grant execute on function public.lmi_modulo_ok(uuid, text, boolean) to authenticated;
