-- El agente ordena la lista de empresas por created_at. Solo esa columna: usuario y clave SOL siguen cerradas.
grant select (created_at) on public.lmi_credenciales to service_role;
