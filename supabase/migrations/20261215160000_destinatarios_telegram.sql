-- Chats de Telegram adicionales que reciben SOLO las alertas de un RUC (p. ej. el cliente). Solo el agente (service_role) accede.
create table if not exists public.lmi_destinatarios_telegram (
  id uuid primary key default gen_random_uuid(),
  ruc text not null,
  chat_id text not null,
  nombre text,
  activo boolean not null default true,
  creado timestamptz not null default now(),
  unique (ruc, chat_id)
);
alter table public.lmi_destinatarios_telegram enable row level security;
revoke all on public.lmi_destinatarios_telegram from public, anon, authenticated;
grant select, insert, update, delete on public.lmi_destinatarios_telegram to service_role;
