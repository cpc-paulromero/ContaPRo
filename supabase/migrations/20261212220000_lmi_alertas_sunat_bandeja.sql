-- Bandeja de origen de cada alerta del Buzón SOL. Aplicada SOLO en pruebas; producción cuando se ordene (junto con lmi_alertas_sunat).
alter table public.lmi_alertas_sunat add column if not exists bandeja text not null default 'Notificaciones' check (bandeja in ('Notificaciones','Mensajes'));
comment on column public.lmi_alertas_sunat.bandeja is 'Bandeja del Buzón SOL de origen: Notificaciones (actos con efecto legal) o Mensajes (respuestas a trámites, comunicados).';
create index if not exists lmi_alertas_sunat_bandeja_idx on public.lmi_alertas_sunat (empresa_id, bandeja, creada_en desc);
