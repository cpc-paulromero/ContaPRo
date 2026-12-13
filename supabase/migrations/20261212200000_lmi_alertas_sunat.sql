-- Alertas del Buzón Electrónico SOL de SUNAT (las inserta el agente externo con service_role; el navegador solo lee y marca «leída»).
-- Acceso por empresa, con la misma lógica que lmi_datos: ve quien es miembro; la clonación producción→pruebas conserva los ids de empresa.
-- NO guarda claves SOL ni tokens: esos viven solo en el entorno del agente.
create table if not exists public.lmi_alertas_sunat (
  id                 uuid primary key default gen_random_uuid(),
  empresa_id         uuid not null references public.lmi_empresas(id) on delete cascade,
  identificador      text not null check (length(trim(identificador)) > 0),
  tipo_documento     text,
  resumen            text not null,
  urgencia           text not null check (urgencia in ('Alta','Media','Informativa')),
  plazo              date,
  fecha_notificacion timestamptz,
  creada_en          timestamptz not null default now(),
  telegram_enviado   boolean not null default false,
  leida              boolean not null default false,
  unique (empresa_id, identificador)
);
create index if not exists lmi_alertas_sunat_emp_idx on public.lmi_alertas_sunat(empresa_id, leida, creada_en desc);

alter table public.lmi_alertas_sunat enable row level security;
drop policy if exists lmi_alertas_sunat_select on public.lmi_alertas_sunat;
create policy lmi_alertas_sunat_select on public.lmi_alertas_sunat for select to authenticated
  using (public.lmi_es_miembro(empresa_id));
drop policy if exists lmi_alertas_sunat_update on public.lmi_alertas_sunat;
create policy lmi_alertas_sunat_update on public.lmi_alertas_sunat for update to authenticated
  using (public.lmi_es_miembro(empresa_id)) with check (public.lmi_es_miembro(empresa_id));
drop policy if exists lmi_alertas_sunat_insert on public.lmi_alertas_sunat;
create policy lmi_alertas_sunat_insert on public.lmi_alertas_sunat for insert to authenticated
  with check (public.lmi_puede_editar(empresa_id));

revoke all on public.lmi_alertas_sunat from anon, authenticated;
grant select, insert on public.lmi_alertas_sunat to authenticated;
grant update (leida) on public.lmi_alertas_sunat to authenticated;   -- el navegador solo puede cambiar «leida»
grant select, insert, update, delete on public.lmi_alertas_sunat to service_role;
