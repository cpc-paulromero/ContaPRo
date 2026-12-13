-- El agente SUNAT y las funciones buzon-revisar / telegram-bot leen estas tablas con service_role. Concesión mínima.
-- Aplicada en PRODUCCIÓN (bninshfcenjsiuyhzyja) el 2026-12-13; en pruebas service_role ya tenía estos permisos (idempotente).
grant select on public.lmi_empresas to service_role;
grant select (empresa_id, ruc) on public.lmi_credenciales to service_role;
