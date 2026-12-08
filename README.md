# ContaPRo (suite: Liquidación mensual de impuestos + Planillas PRo)

**liquidacion_mensual_impuestos** (antes «SIRE → Contasis · versión web multiempresa») es la aplicación de Paul Romero · Asesoría Empresarial para preparar el **Registro de Compras SIRE → NewContaSis**,
ahora en versión web con **Supabase** (datos por empresa) y **sincronización directa con el API SIRE de SUNAT**.

Este repositorio contiene la app completa en su raíz.

```
liquidacion_mensual_impuestos/
├─ index.html                 App completa (la versión local + pestaña «API SIRE (SUNAT)»)
├─ config.js                  URL y clave anon de Supabase (vacías = modo local)
├─ js/cloud.js                Cliente Supabase por fetch (Auth, REST, Edge Functions)
├─ js/sire-sync.js            Pestaña API SIRE: credenciales, tickets, descarga, persistencia por empresa
├─ supabase/
│  ├─ migrations/…sql         Tablas, RLS, Vault, Storage
│  ├─ functions/sire-sync/    Edge Function (solicitar · estado · descargar)
│  └─ functions/_shared/      Cliente del API SUNAT + CORS
└─ tests/                     Pruebas (SUNAT simulado, interfaz, RLS)
```

## Dos formas de trabajar (conviven)

| Modo | Cuándo | Qué hace |
|---|---|---|
| **Local / manual** | `config.js` vacío, o sin iniciar sesión | Igual que siempre: cargas los archivos SIRE/PLE/XML a mano; los datos quedan en IndexedDB del navegador. |
| **Nube + API SIRE** | `config.js` completo y sesión iniciada | Las credenciales API de cada empresa se guardan cifradas; la app pide a SUNAT la propuesta de **Compras (RCE)** y de **Ventas (RVIE)** y la carga sola. Los datos de cada empresa se espejan en Supabase. |

La carga manual **no se tocó**: las pestañas *Registro de Compras* y *Registro de Ventas* siguen aceptando archivos aunque la nube esté activa.

## 1. Poner en marcha Supabase

> Recomendado: un **proyecto Supabase propio** para esta app (aquí viven credenciales API SUNAT y claves SOL).
> Las tablas llevan el prefijo `lmi_` por si se comparte proyecto con otra app (Planillas usa `empresas`).

1. **Crear el proyecto** en supabase.com y, en *Authentication → Providers*, dejar *Email* activo
   (puedes desactivar «Confirm email» si no quieres validar correos).
2. **Aplicar el esquema** — una de dos:
   - *SQL Editor* → pega **todo** `supabase/migrations/` (todos los archivos, en orden) → Run.
   - CLI: `supabase link --project-ref <REF> && supabase db push`.
   Se puede ejecutar varias veces sin perder datos.
3. **Desplegar la Edge Function** (desde ``):
   ```bash
   supabase functions deploy sire-sync --project-ref <REF>
   ```
   No necesita secretos propios (`SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY` los inyecta Supabase).
   Opcional: `supabase secrets set SIRE_USERNAME_SEPARATOR=" "` (ver *Puntos por validar*).
4. **Conectar la web**: en `config.js` pon `SUPABASE_URL` y `SUPABASE_ANON_KEY` (*Project Settings → API*).
   La clave **anon** es pública por diseño; **nunca** pongas la `service_role` en el navegador.

## 2. Publicar la web

La carpeta es estática. Con GitHub Pages (*Settings → Pages → Deploy from a branch*) queda en
`https://<usuario>.github.io/liquidacion_mensual_impuestos/`. También sirve Netlify, Vercel o Cloudflare Pages
apuntando a la raíz del repositorio.

## 3. Uso por empresa

1. Entra a **API SIRE (SUNAT)** → crea cuenta / inicia sesión.
2. Con la empresa activa → **Registrar esta empresa en la nube** (quedas como *admin*).
3. En SUNAT Operaciones en Línea → *Empresas → Credenciales de API SUNAT* genera `client_id` y `client_secret`.
4. Guarda **RUC, client_id, client_secret, usuario SOL y clave SOL** de esa empresa. Cada empresa tiene las suyas.
5. Elige ejercicio y mes → **Sincronizar ahora** en *Compras (RCE)* y/o *Ventas (RVIE)*. Son independientes.
6. La sincronización con la nube es **automática** (viene activada): al iniciar sesión en cualquier dispositivo se traen las empresas y sus datos, y lo que cambias se sube solo. No hay que traer nada a mano.

## Cómo funciona la sincronización (asíncrona)

El API de SUNAT no entrega el archivo al instante ni admite llamadas desde un navegador (CORS), por eso va por una Edge Function en **dos pasos**:

```
Navegador                     Edge Function «sire-sync»                    SUNAT
   │  accion: solicitar ───────▶ valida JWT + rol editor/admin
   │                             lee credenciales (Vault, service_role)
   │                             POST token ─────────────────────────────▶ api-seguridad
   │                             GET exportar propuesta (RCE o RVIE) ────▶ api-sire   → numTicket
   │◀── ticket (lmi_tickets) ── guarda ticket
   │  accion: estado (cada ~6 s) ▶ GET consultaestadotickets ────────────▶ 05 en proceso … 06 Terminado
   │  accion: descargar ───────▶ GET archivoreporte ─────────────────────▶ ZIP
   │◀── URL firmada (10 min) ──── guarda el ZIP en Storage (privado)
   │  descarga el ZIP, extrae el .txt y lo procesa con el mismo lector de archivos de la carga manual
```

| Libro | Solicitud | codLibro |
|---|---|---|
| Compras (RCE) | `…/rce/propuesta/web/propuesta/{AAAAMM}/exportacioncomprobantepropuesta?codTipoArchivo=0&codOrigenEnvio=2` | `080000` |
| Ventas (RVIE) | `…/rvie/propuesta/web/propuesta/{AAAAMM}/exportapropuesta?codTipoArchivo=0` | `140000` |

Estado y descarga usan `…/rvierce/gestionprocesosmasivos/web/masivo/{consultaestadotickets|archivoreporte}`.
Fuente: *Manual de servicios Web API – SIRE Compras v29* y *SIRE Ventas v32* (cpe.sunat.gob.pe).
Si cierras la página con un ticket pendiente, la lista de tickets permite **Consultar estado** y **Descargar y cargar** después.

## Acceso restringido (página pública)

La web es pública, pero **solo pueden crear cuenta los correos de la tabla `lmi_acceso_permitido`**.
Un trigger sobre `auth.users` rechaza cualquier otro registro, incluso si alguien llama a la API de Supabase directamente.
Con la nube configurada, **toda la app queda detrás de una pantalla de acceso** (`js/acceso.js`): sin sesión no se ve nada más. Esa puerta controla el uso de la interfaz; la seguridad real de los datos está en Supabase (RLS y lista de correos).
El primer usuario se registra desde la pantalla de login de la app con su correo autorizado y elige su propia contraseña.

Para autorizar otro correo (SQL Editor de Supabase):

```sql
insert into public.lmi_acceso_permitido (email) values ('otro@correo.com');
```

## Seguridad de las credenciales

- `client_secret` y clave SOL se guardan **cifrados en Supabase Vault**; `lmi_credenciales` solo contiene los UUID de esos secretos.
- La tabla tiene RLS activado, sin políticas y sin privilegios para `anon`/`authenticated`: **ni el dueño puede leerla** desde el navegador.
- Se escriben con la función `lmi_guardar_credenciales` (solo *admin* de la empresa). Un secreto en blanco conserva el anterior.
- Solo la Edge Function, con `service_role`, ejecuta `lmi_obtener_credenciales` (descifra). Nunca se registran ni se devuelven secretos.
- Todas las demás tablas (`lmi_empresas`, `lmi_miembros`, `lmi_datos`, `lmi_tickets`) y el bucket `sire-archivos` tienen RLS por membresía de empresa (admin / editor / lector).
- Compartir una empresa: `select lmi_agregar_miembro('<empresa_id>', 'correo@…', 'editor')` (el usuario debe tener cuenta).

## Pruebas

```bash
node --experimental-transform-types --test tests/sunat.test.mjs   # API SUNAT simulado
python3 tests/ui_smoke.py                                         # interfaz con Supabase/SUNAT simulados
sudo bash tests/run_rls_test.sh                                   # migración + RLS en un PostgreSQL temporal
```

## Puntos por validar con credenciales reales

Estas pruebas usan simulaciones (no hay acceso a SUNAT ni a tu proyecto Supabase desde el entorno de desarrollo). Conviene confirmar con **una empresa real** y, si algo difiere, el ajuste está acotado en `supabase/functions/_shared/sunat.ts`:

- **`username` del token**: el manual SIRE escribe `{RUC} {USUARIO}`; otros manuales de SUNAT (p. ej. GRE) indican «RUC + usuario» pegados. Por defecto se **pegan** (`20123456789USUARIO`). Si SUNAT responde `invalid_grant` con credenciales correctas, prueba `SIRE_USERNAME_SEPARATOR=" "`.
- **Consulta de estado**: se envían además `codLibro` y `codOrigenEnvio` (el manual los lista en la tabla de parámetros pero no en la URL de ejemplo).
- **`codTipoArchivoReporte` nulo**: se envía el texto `null`, como indica el manual.
- **Formato del TXT**: se reutiliza el lector de la carga manual (RCE con/sin cabecera; RVIE ≥ 26 columnas). Si SUNAT cambia columnas, ajustar ahí.
- **Vault**: la migración usa `vault.create_secret` / `vault.update_secret` / `vault.decrypted_secrets` (API estándar de Supabase); se probó contra un stub, no contra Vault real.
- **Datos por empresa**: se sincronizan configuración, períodos/bases, conciliación, detracciones y renta de 4.ª; el padrón SSCO y la plantilla global (`meta`) siguen locales. Cada navegador guarda su copia (rápida y usable sin conexión) y la nube es el punto común; al sincronizar gana el dato más reciente según la última sincronización de ese navegador. Borrar una empresa en el navegador la borra también en la nube (si no, volvería a aparecer).


## Plan Contable Maestro
- El plan de cuentas **base** es único y global (`lmi_maestros`, clave `plan`; lo escribe solo el propietario). Se carga en *Datos maestros → Plan contable*.
- Toda empresa, existente o nueva, parte del maestro. Cada empresa guarda solo sus **ajustes** (`planAj`: cuentas propias o editadas y cuentas desactivadas) y su plan resuelto (`plan`), así el resto de la app no cambió.
- Editar, agregar o desactivar una cuenta en una empresa **no** modifica el maestro ni a las demás empresas.
- Un cambio posterior del maestro no se impone solo: en *Histórico y reglas* cada empresa puede **Importar novedades** (suma cuentas nuevas y descripciones nuevas de cuentas que no editó) o **Restablecer al maestro** (descarta sus ajustes).
- Lógica pura: `js/plan-maestro.js` (`tests/plan.test.mjs`); flujo completo: `tests/plan_smoke.py`.

## SIRE ↔ Registros de Compras/Ventas (copia opcional y exportación a ContaSis)
- **Fuentes separadas**: el SIRE (RCE/RVIE) y el registro exportado de ContaSis se cargan por separado en *Conciliación SIRE → Fuentes* (`cx|AAAAMM|<mod>.sire` / `.erp`). El cruce comparativo entre ambos no cambia.
- **Registro de Compras/Ventas de la app** (`e.bases`): se alimenta con el TXT del SIRE/PLE cargado en cada pestaña, con la API del SIRE o —nuevo y opcional— con el botón **«Copiar comprobantes del SIRE al Registro»** (`js/copiar-sire.js`), pensado para cuando aún no hay nada en ContaSis. La copia conserva el desglose DG/DGNG/DNG (`cmp` en los comprobantes normalizados; las cargas anteriores a este cambio no lo tienen y se copian con la base completa en DG).
- **Excel para ContaSis**: con registro de ContaSis cargado exporta solo los comprobantes que faltan en él; con el registro vacío exporta todos los del SIRE. Los que ya están en ContaSis se marcan «ya en ContaSis» y no exigen cuenta/glosa.
- Al volver a «Registro de Compras» se abre sola el período guardado (mes anterior si tiene compras; si no, el más reciente).

## Reorganización por fases (Fase 1 hecha: «Fuentes» y período global)
- **Período de trabajo global** (selector «Período» del encabezado, se recuerda en el navegador): lo usan Fuentes, Registro de Compras y Registro de Ventas.
- **Pestaña «Fuentes»**: cuatro tarjetas (SIRE Compras/Ventas y ContaSis Compras/Ventas), cada una con «Cargar archivo»; las del SIRE además con «Sincronizar con SUNAT (API SIRE)». Cada fuente se guarda por separado (`cx|AAAAMM|<mod>.sire|erp`).
- La sincronización por API sigue alimentando el Registro y ahora también guarda la fuente SIRE de Fuentes.
- «Registro de Compras» y «Registro de Ventas» ya no cargan archivos; se alimentan de la API, de «Copiar comprobantes del SIRE al Registro» o de lo ya guardado.
- Lo ya guardado en el Registro desde el SIRE se puede pasar a la fuente SIRE con un botón (solo si todo lo de ese período viene del SIRE).
- Siguen: Fase 2 (Compras unificada), Fase 3 (Ajustes/Impuestos/Ventas), Fase 4 (Inicio con semáforo y logo).

## Fases 2–4 hechas: menú de 6 grupos
- **Inicio** (`js/inicio.js`): logo por empresa (se guarda reducido en los datos de la empresa y viaja con la sincronización), semáforo del mes (fuentes, cruces, registro, exportación) y siguiente paso sugerido.
- **Fuentes**: Cargar fuentes · API SIRE (SUNAT).
- **Compras**: 1 · Cruce SIRE vs ContaSis → 2 · Revisar y exportar → Historial de exportaciones · Formato Excel · Excluidos SSCO.
- **Ventas**: 1 · Cruce SIRE vs ContaSis → 2 · Revisar y exportar → 3 · Vista SUNAT (PLE 14.1) → 4 · Correlativos (el cruce usa la misma lógica; solo se fija el registro).
- **Impuestos**: Detracciones · Renta 4.ª categoría.
- **Ajustes**: Empresas · Plan contable y reglas · Datos maestros · Configuración general · Respaldo · Usuarios.
- Las claves internas de pestaña no cambiaron (`A.tab('proc')`, `'detr'`, …); `A.tab('cruce')` abre el cruce de Compras.

## ContaPRo · Planillas PRo (integración)
- Nueva pestaña **Planillas PRo** (carpeta `planillas/`): la app original de planillas (trabajadores, AFP/ONP/EsSalud con vigencias, mínimo 9 % de la RMV, boletas, PLAME .jor/.rem, AFPnet) se mantiene con su nombre y su lógica de cálculo, en un iframe del mismo origen que comparte la sesión de ContaPRo (`planillas/suite.js` adapta el acceso a datos).
- Datos en tablas `pl_*` de Supabase (migración `20261208120000_proconta_planillas.sql`), vinculadas **solo por `empresa_id`** a `lmi_empresas` (maestro común por RUC). Sin acceso de terceros por ahora; solo el propietario.
- La empresa activa de ContaPRo es la empresa de Planillas; si no está en la nube se registra al abrir la pestaña.
- Prueba: `python3 tests/planillas_smoke.py` (Supabase simulado).
- **Importar respaldo de PlanillaPRo:** Ajustes → Respaldo → «Importar respaldo de PlanillaPRo» (`js/planillas-import.js`). Vista previa por RUC (existente / nueva / inválido), no guarda nada hasta confirmar, crea las empresas que falten, no migra cuentas de prueba/suscriptor, conserva parámetros ya guardados salvo que lo marques, es idempotente y verifica cantidades e importes antes y después de guardar. Pruebas: `tests/planillas_import.test.mjs` (datos sintéticos; con `RESPALDO_PLANILLAS=ruta.json` también prueba tu archivo real, que no se sube al repositorio).
- **Período único:** el del encabezado (`PER`, `A.per()`, `A.setPer()`) es la única fuente de verdad. Fuentes, Compras, Ventas, Cruce, API SIRE (Ejercicio/Mes) y Planillas PRo (Planilla mensual, Dctos., Honorarios) lo leen y, si lo cambias en cualquiera de esos selectores, se cambia en todos.
- **Renta 4.ª categoría ← Planillas PRo:** si la empresa activa tiene recibos en Planillas PRo (Honorarios 4ta), la pestaña Renta 4.ª los lee de ahí (solo lectura: fecha de pago e indicador de retención del IR se corrigen en Planillas) y calcula la retención del mes con el período global. Sin recibos en Planillas, sigue disponible la carga local del TXT de SUNAT.
- **Registro de Compras:** nueva columna **IGV/Base** (IGV ÷ Base × 100, dos decimales) junto a «Tasa», en la revisión del período y en el detalle de los períodos guardados; se resalta en rojo si no es ≈ 18 % ni ≈ 10.5 %. No altera la exportación a ContaSis.
- **API SIRE por empresa:** la bitácora y el estado «Sincronizando…» son por empresa (RUC). Si cambias de empresa con una sincronización en curso, la espera se detiene, no se carga nada en la otra empresa y el aviso queda en la bitácora de la empresa original (el ticket sigue en SUNAT). Prueba: `tests/sire_empresa_smoke.py`.


### Copiar el RVIE al Registro de Ventas (formato ContaSis)
Si el registro de ContaSis de ventas del período está vacío, «Copiar comprobantes del SIRE» crea también la fuente ContaSis de ventas con los mismos comprobantes normalizados que daría importar el archivo de ContaSis. En «Registro de Ventas» se pueden corregir serie y número (alimenta «Correlativos») y exportar un Excel. Si ContaSis ya tenía comprobantes ese período, no se modifica.


### Vista SUNAT (solo lectura) y totales por columna
Compras → «3 · Vista SUNAT (PLE 8.1)» y Ventas → «3 · Vista SUNAT (PLE 14.1)» muestran el registro del período de trabajo (fuente ContaSis o SIRE) en el orden de columnas del PLE, con el número de columna sobre cada título y una fila de totales. No modifican datos ni exportaciones. Las tablas de Compras y Ventas llevan fila de totales que se recalcula al cambiar los comprobantes (`js/vista-sunat.js`).

### Formato Excel de Ventas (importación en ContaSis)
Ventas → «Formato Excel» genera el Excel con la plantilla oficial de NewContaSis 26.00 (44 columnas A–AR, datos desde la fila 14; «con cabecera» conserva las filas 1–13, «sin cabecera» queda listo para subir). Misma regla que Compras: con registro de ContaSis cargado exporta solo los comprobantes del RVIE que faltan; sin él (o si solo existe la copia que hizo la app) exporta todos. Las cuentas contables (base, otros, total, ICBPER) se configuran por empresa y se validan con su plan; en la tabla se puede cambiar por comprobante. Centro de costos, glosa y régimen especial quedan vacíos. El botón «Exportar Excel para ContaSis» de «2 · Revisar y exportar» usa este mismo formato.

### Archivos del SIRE: solo datos
Los ZIP que baja la función `sire-sync` son **temporales**: al terminar de cargar las filas, la app pide `liberar` y el ZIP se borra de Storage (queda el ticket como historial). En «API SIRE» hay un botón «Verificar archivos guardados» que, para los ZIP que quedaron de cargas anteriores, comprueba que todos sus comprobantes ya estén como datos y solo entonces permite eliminarlos.


## Planillas PRo: pestaña Vacaciones

Control del saldo vacacional por trabajador, sin cambios en la base de datos:

- **Devengo** prorrateado desde la fecha de ingreso hasta hoy (o el cese): años × días anuales + meses/12 + días/360. Días anuales: los de cada régimen (General D.L. 728: 30; Micro y Pequeña: 15). Tiempo parcial: **6 días**, según la Res. N° 826-2023-SUNAFIL/TFL-Primera Sala, que es un criterio administrativo no vinculante (no hay norma legal expresa).
- **Gozados** = «ya gozados antes del sistema» (campo editable por trabajador, `vacInicial`) + los «Días de vacaciones en este mes» registrados en Planilla mensual › Ajustar.
- **Saldo** = devengados − gozados; **valorización** = remuneración computable ÷ 30 × saldo.
- No se descuentan faltas: el D.Leg. 713 las trata en el récord vacacional. Si hay más de 10 faltas en 12 meses se muestra un aviso para revisarlo.
- Un pago de vacaciones registrado como ingreso eventual sin los días se rechaza al guardar el ajuste.
