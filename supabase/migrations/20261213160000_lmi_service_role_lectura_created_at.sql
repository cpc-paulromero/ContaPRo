-- El agente ordena las empresas por created_at; solo hace falta esa columna más (usuario y clave SOL siguen cerradas).
grant select (created_at) on public.lmi_credenciales to service_role;
