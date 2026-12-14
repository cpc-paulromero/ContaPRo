-- Registro de lo que lanzó el programador del agente (evita lanzar dos veces la misma tarea en la misma franja).
create table if not exists public.agente_programador_log (
  tarea text not null,
  franja text not null,
  creado timestamptz not null default now(),
  primary key (tarea, franja)
);
alter table public.agente_programador_log enable row level security;   -- sin políticas: solo la función (service role) escribe
revoke all on public.agente_programador_log from anon, authenticated;
grant select, insert, update, delete on public.agente_programador_log to service_role;
