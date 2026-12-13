-- Marca de la última revisión manual (botón de ContaPRo) para el enfriamiento. Aplicada SOLO en pruebas.
alter table public.lmi_agente_estado add column if not exists ultima_manual timestamptz;
