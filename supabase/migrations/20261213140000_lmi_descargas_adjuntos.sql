-- Descarga bajo demanda de adjuntos del Buzón SOL (constancias y archivos principales).
-- · lmi_descargas: una fila por (alerta, archivo). La crea la función «buzon-descargar» (service_role); la persona solo LEE las de sus empresas.
-- · Bucket privado «buzon-adjuntos»: sin políticas para anon/authenticated; solo se entrega con enlaces firmados de 10 min.
-- · Retención: 24 h (expira_en). El agente y la función borran el archivo y marcan la fila como «expirado».
create table if not exists public.lmi_descargas (
  id             uuid primary key default gen_random_uuid(),
  alerta_id      uuid not null references public.lmi_alertas_sunat(id) on delete cascade,
  empresa_id     uuid not null references public.lmi_empresas(id) on delete cascade,
  nombre         text not null,
  estado         text not null default 'pendiente' check (estado in ('pendiente','en_proceso','listo','error','expirado')),
  detalle        text,
  ruta           text,
  bytes          bigint,
  creada_en      timestamptz not null default now(),
  actualizada_en timestamptz not null default now(),
  expira_en      timestamptz
);
create unique index if not exists lmi_descargas_alerta_nombre on public.lmi_descargas (alerta_id, nombre);
create index if not exists lmi_descargas_empresa_estado on public.lmi_descargas (empresa_id, estado);

alter table public.lmi_descargas enable row level security;
drop policy if exists lmi_descargas_select on public.lmi_descargas;
create policy lmi_descargas_select on public.lmi_descargas for select to authenticated using (lmi_es_miembro(empresa_id));

revoke all on public.lmi_descargas from anon, authenticated;
grant select on public.lmi_descargas to authenticated;
grant all on public.lmi_descargas to service_role;

insert into storage.buckets (id, name, public, file_size_limit)
values ('buzon-adjuntos', 'buzon-adjuntos', false, 26214400)
on conflict (id) do nothing;
