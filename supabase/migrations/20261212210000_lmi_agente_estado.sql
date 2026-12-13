-- Estado del agente SUNAT por RUC. Aplicada SOLO en pruebas (ycmvobhbnfrzofezteha). Producción: cuando se ordene.
create table if not exists public.lmi_agente_estado (
  ruc text primary key,
  estado text not null default 'ok' check (estado in ('ok','con_problema','pausada')),
  codigo text, motivo text,
  desde timestamptz not null default now(),
  ultimo_aviso timestamptz,
  actualizado timestamptz not null default now()
);
alter table public.lmi_agente_estado enable row level security;
revoke all on public.lmi_agente_estado from anon, authenticated;
grant all on public.lmi_agente_estado to service_role;
