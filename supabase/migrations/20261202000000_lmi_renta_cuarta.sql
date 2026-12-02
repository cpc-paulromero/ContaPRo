-- Renta de 4.ª categoría: recibos por honorarios por empresa y año (r4|AAAA). Cambio aditivo del patrón de claves de lmi_datos.
alter table public.lmi_datos drop constraint if exists lmi_datos_clave_check;
alter table public.lmi_datos add constraint lmi_datos_clave_check check (
  clave ~ '^(cfg|[pb]\|[0-9]{4}\|[0-9]{1,2}|cx\|[0-9]{6}\|(compras|ventas)\.(erp|sire)|cxo|nt|dc\|[0-9]{4}|dtc|dtp\|[0-9]{6}|r4\|[0-9]{4})$'
);
