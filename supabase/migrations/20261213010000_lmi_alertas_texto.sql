-- Texto de los mensajes/notificaciones del Buzón SOL (lo lee el agente al abrirlos) + extracto y plazo extraídos por reglas.
alter table public.lmi_alertas_sunat
  add column if not exists texto       text,
  add column if not exists texto_en    timestamptz,
  add column if not exists extracto    text,
  add column if not exists plazo_texto text,
  add column if not exists adjuntos    text[];
comment on column public.lmi_alertas_sunat.texto is 'Texto del mensaje tal como lo muestra el Buzón SOL (máx. 8000 caracteres). Solo lo escribe el agente (service_role).';
comment on column public.lmi_alertas_sunat.extracto is 'Frases textuales con lo esencial, elegidas por reglas (no es un resumen generado por IA).';
