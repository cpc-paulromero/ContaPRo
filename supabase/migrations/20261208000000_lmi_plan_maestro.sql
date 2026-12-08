-- Plan Contable Maestro (global): una fila en lmi_maestros con clave «plan» = { ver, fecha, archivo, rows }.
-- Lo lee cualquier usuario con acceso y solo lo escribe el propietario (políticas ya existentes de lmi_maestros).
-- Los ajustes de cada empresa viajan dentro de su fila «cfg» de lmi_datos (e.planAj), sin cambios de esquema.
alter table public.lmi_maestros drop constraint if exists lmi_maestros_clave_check;
alter table public.lmi_maestros add constraint lmi_maestros_clave_check check (clave ~ '^(tasas|plan|fer\|[0-9]{4})$');
