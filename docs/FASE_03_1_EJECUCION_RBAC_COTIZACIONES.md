# FASE 03.1 — VALIDACIÓN FINAL Y EJECUCIÓN CONTROLADA DE LA MIGRACIÓN RBAC 051
## MÓDULO DE COTIZACIONES — SISTEMA RIDELAB RD / BIKERS' FORT CORE

**Fecha:** 1 de Diciembre de 2026  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Base de Datos Ejecutada:** `127.0.0.1:5432/bikers_dbtest` (PostgreSQL `18.6`, usuario `bikers_test`, esquema `admin`)  
**Estado de Migraciones:** `51` aplicadas/baseline, `0` pendientes, `0` alteradas  
**Producción / AWS / Vercel / PgBouncer:** **INTACTOS — SIN MODIFICACIONES NI CONEXIONES**

---

## 1. RESUMEN EJECUTIVO

Con la aprobación expresa del propietario sobre la matriz RBAC de los **11 roles reales**, se completó la ejecución controlada de [051_rbac_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/051_rbac_modulo_cotizaciones.sql) exclusivamente sobre **`bikers_dbtest`**.  

Previo a la migración se generó un backup preventivo `pg_dump -Fc`, se capturó el baseline de seguridad y datos comerciales, se detuvo temporalmente el servidor local y se validó pre-flight. La migración se aplicó atómicamente mediante `npm run db:test:migrate` en **`106ms`**, aprobó [validate_migration_051.sql](file:///c:/ProyectoE/bikers/scripts/validate_migration_051.sql) (`[VALIDACIÓN 051 OK]`), preservó al 100% los permisos y datos preexistentes, reinició `npm run dev:test` sin incidentes y superó las verificaciones de autorización HTTP autenticada, rutas, regresión modular, TypeScript (`tsc --noEmit`) y ESLint.

---

## 2. MATRIZ RBAC DEFINITIVA (11 ROLES REALES APROBADOS)

Cobertura aplicada sin modificar permisos ajenos y sin crear roles nuevos (`11` filas en `admin.matriz_acceso_rol`, `44` filas en `admin.matriz_acceso_pantalla`):

| ID | Nombre (`estado`) | Alcance por Empresa | Módulo `COTIZACIONES` (`matriz_acceso_rol`) | `COTIZACIONES_CREAR` (`/quotes/new`, req. `puede_crear`) | `COTIZACIONES_CONSULTA` (`/quotes`) | `COTIZACIONES_DETALLE` (`/quotes/[id]`, oculta Sidebar) | `COTIZACIONES_REPORTE` (`/quotes/reports`) | Justificación |
|---:|---|---|---|---|---|---|---|---|
| **1** | **Administrador General** (`ACTIVO`) | Global multitenant (`isSuperAdmin = true`) | Completo (12 acciones `true`) | `ver`, `crear`, `editar`, `exportar`, `aprobar`, `eliminar` | `ver`, `crear`, `editar`, `inactivar`, `exportar`, `aprobar`, `cerrar`, `reabrir`, `eliminar` | `ver`, `crear`, `editar`, `inactivar`, `exportar`, `aprobar`, `cerrar`, `reabrir`, `eliminar` | `ver`, `exportar` | Supervisión total, administración y auditoría del módulo sin restricciones de empresa. |
| **2** | **Administrador de Empresa** (`ACTIVO`) | Empresa asignada (`validateCompanyAccess`) | `ver`, `crear`, `editar`, `inactivar`, `exportar`, `aprobar`, `cerrar`, `reabrir` | `ver`, `crear`, `editar`, `exportar` | `ver`, `crear`, `editar`, `inactivar`, `exportar`, `aprobar`, `cerrar`, `reabrir` | `ver`, `crear`, `editar`, `inactivar`, `exportar`, `aprobar`, `cerrar`, `reabrir` | `ver`, `exportar` | Gestión comercial y operativa completa dentro de su empresa; sin `eliminar` ni `importar` por trazabilidad. |
| **3** | **Supervisor Comercial** (`ACTIVO`) | Empresa asignada | `ver`, `crear`, `editar`, `exportar`, `aprobar`, `cerrar` | `ver`, `crear`, `editar` | `ver`, `crear`, `editar`, `exportar`, `aprobar`, `cerrar` | `ver`, `crear`, `editar`, `exportar`, `aprobar`, `cerrar` | `ver`, `exportar` | Supervisión comercial y ventas dentro de su empresa; sin `inactivar`, `reabrir` ni `eliminar`. |
| **4** | **Supervisor de Ruta** (`ACTIVO`) | Empresa asignada | **DENEGADO** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | Rol logístico de rutas fuera del alcance comercial (Fail-Closed). |
| **5** | **Operador** (`ACTIVO`) | Empresa asignada | **DENEGADO** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | Preserva política Fail-Closed vigente del rol base (usuarios específicos operan mediante permisos explícitos). |
| **6** | **Auditor** (`ACTIVO`) | Empresa asignada | Solo lectura (`ver`, `exportar`) | **DENEGADA** (`ver=false`, `crear=false`) | Solo lectura (`ver`, `exportar`) | Solo lectura (`ver`, `exportar`) | Solo lectura (`ver`, `exportar`) | Auditoría y trazabilidad documental sin capacidad de crear ni alterar documentos. |
| **7** | **Analista Comercial** (`ACTIVO`) | Empresa asignada | Solo lectura (`ver`, `exportar`) | **DENEGADA** (`ver=false`, `crear=false`) | Solo lectura (`ver`, `exportar`) | Solo lectura (`ver`, `exportar`) | Solo lectura (`ver`, `exportar`) | Análisis BI y consulta comercial sin captura ni transiciones de estado. |
| **8** | **Consulta Ejecutiva** (`ACTIVO`) | Empresa asignada | Solo lectura (`ver`, `exportar`) | **DENEGADA** (`ver=false`, `crear=false`) | Solo lectura (`ver`, `exportar`) | Solo lectura (`ver`, `exportar`) | Solo lectura (`ver`, `exportar`) | Visibilidad ejecutiva de consulta y reportes sin privilegios de escritura. |
| **9** | **Soporte Técnico** (`ACTIVO`) | Empresa asignada | **DENEGADO** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | Rol técnico de configuración sin acceso a documentos comerciales. |
| **10** | **Preuba** (`ACTIVO`) | Empresa asignada | **DENEGADO** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | Rol residual de pruebas bloqueado por mínimo privilegio. |
| **11** | **FELIX** (`INACTIVO`) | Empresa asignada | **DENEGADO** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | **DENEGADA** (todas `false`) | Rol inactivo en `rol_funcional`; registrado en `false` por cobertura íntegra Fail-Closed. |

---

## 3. EVIDENCIA DE APROBACIÓN DEL PROPIETARIO

El propietario emitió la orden formal **«RIDELAB RD — AUTORIZACIÓN DE EJECUCIÓN DEFINITIVA / FASE 03.1 — MIGRACIÓN RBAC 051»** el **1 de Diciembre de 2026**, aprobando expresamente la matriz RBAC de los **11 roles** (`IDs 1..11`) y autorizando la ejecución de las secciones 8 a 13 exclusivamente sobre `bikers_dbtest`, manteniendo las consideraciones obligatorias de Fase 04 y las restricciones vigentes.

---

## 4. VERIFICACIÓN DEL AMBIENTE (`bikers_dbtest`)

| Parámetro | Valor Confirmado |
|---|---|
| **Rama Git** | `feature/segurid-crm-taller-ajustes-validaciones` |
| **Ambiente / Servicios Externos** | `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_SMS=false`, `ENABLE_EMAIL=false`, `AWS_S3_BUCKET=bikers-test-mock-media` |
| **Host / Puerto / Base / Usuario** | `127.0.0.1:5432` · `bikers_dbtest` · `bikers_test` · esquema `admin` |
| **Motor PostgreSQL** | `PostgreSQL 18.6 on x86_64-windows` |
| **Prevalidación (`prevalidate_migration_051.sql`)** | `[PREVALIDACIÓN 051 OK] Entorno listo para aplicar 051_rbac_modulo_cotizaciones.sql.` (`roles_totales = 11`, `ultima_migracion = 50`) |

---

## 5. BACKUP PREVENTIVO (`bikers_dbtest` PRE-051)

Se preservó intacto el backup previo de la Fase 02.2 y se generó un nuevo backup completo antes de ejecutar la migración 051:

- **Archivo:** `C:\ProyectoE\bikers\scratch\backups\bikers_dbtest_pre051_20261201_103420.dump`
- **Formato:** Custom (`pg_dump -Fc`)
- **Fecha de creación:** `2026-12-01T14:34:21.326Z` (`10:34:20` hora local)
- **Tamaño:** `1,146,809` bytes (`1.09 MB`)
- **Validación `pg_restore --list`:** `1,532` objetos listados sin errores
- **SHA-256:** `c396f8f02057718239c2ead9a11c671966880b6344b594e22cbf140e4286f4b3`

---

## 6. BASELINE DE SEGURIDAD Y DATOS COMERCIALES (`PRE-051`)

Capturado inmediatamente antes de aplicar `051`:
- **Tablas en `admin`:** `96`
- **Módulos (`admin.modulo_sistema`):** `18` totales (`9` activos: `DASHBOARD=1`, `TALLER=2`, `FACTURACION=3`, `CRM=4`, `INVENTARIO=5`, `REPORTES=6`, `CONFIGURACION=7`, `SEGURIDAD=8`, `MODULO_NO_AUTORIZADO=17`)
- **Pantallas (`admin.pantalla_sistema`):** `41` totales (`40` activas)
- **Roles (`admin.rol_funcional`):** `11`
- **Filas en `admin.matriz_acceso_rol`:** `121`
- **Filas en `admin.matriz_acceso_pantalla`:** `302`
- **Conteos comerciales iniciales:** `cotizaciones = 0`, `cotizacion_detalle = 0`, `clientes = 114`, `facturas = 176`, `productos = 137`, `usuario = 62`
- **Numerador `codigo_sistema_id = 17` (`COTIZACION`, `COT`, `202612`):** `ultimo_numero = 0` en empresa `1` y empresa `2`

---

## 7. PRUEBAS DE AUTORIZACIÓN AUTENTICADA

### 7.1 Suite en Base de Ensayo (`bikers_cotizaciones_rehearsal` — 9 perfiles)
Superadas **`11/11` aserciones `PASS`** ejecutando las funciones reales de [workshop-session.ts](file:///c:/ProyectoE/bikers/src/lib/workshop-session.ts), [navigationSync.ts](file:///c:/ProyectoE/bikers/src/lib/navigationSync.ts) y [navigationConfig.ts](file:///c:/ProyectoE/bikers/src/config/navigationConfig.ts):
- Usuario con acceso completo autorizado (`Rol 2`): Sidebar muestra `3` pantallas (`CREAR`, `CONSULTA`, `REPORTE`), oculta `DETALLE`; acceso concedido a las `4` rutas.
- Usuario con acceso exclusivo a consulta: solo `/quotes` visible y autorizado.
- Usuario con `puede_ver = true` y `puede_crear = false` en `COTIZACIONES_CREAR`: `getRequiredActionForScreen` exige `puede_crear` y deniega `/quotes/new`; Sidebar oculta `CREAR COTIZACIÓN`.
- Usuario sin acceso (`Rol 5 Operador`): bloqueado Fail-Closed en las 4 pantallas; módulo oculto en Sidebar.
- Usuario con acceso exclusivo a reportes: solo `/quotes/reports` autorizado y visible.
- Usuario con acceso parcial (solo `COTIZACIONES_DETALLE` oculta en Sidebar): módulo `COTIZACIONES` se oculta completamente en Sidebar (`visibleScreens.length === 0`), `/quotes/123` permitido, `/quotes*` restantes denegados, y `resolveDefaultAuthorizedPath` evita literalmente `[id]`.
- Usuario inactivo (`INACTIVO`): acceso rechazado en navegación y permisos de pantalla.
- Validación multitenant (`validateCompanyAccess`): bloquea empresa no autorizada (`validateCompanyAccess(1, 2, false) === false`).
- Sincronización `syncNavigationToDatabase(true)` x2: `0` duplicados y `0` mutaciones sobre módulos/permisos previos.

### 7.2 Verificación HTTP Autenticada y Fail-Closed en Vivo (`http://localhost:3000` sobre `bikers_dbtest` Post-051)
Usando sesiones temporales en `admin.usuario_sesion` (eliminadas limpiamente al finalizar):
- **Sin sesión:** `/quotes`, `/quotes/new`, `/quotes/1`, `/quotes/abc` y `/quotes/reports` devolvieron todos `307 -> /login`.
- **Usuario autorizado (`Rol 2`, `usuario_id = 344`):** `200 OK` en `/quotes`, `/quotes/new`, `/quotes/reports`, `/quotes/1` (`REF #1`) y `/quotes/abc` (`Identificador de cotización inválido`).
- **Usuario sin permisos (`Rol 5 Operador`, `usuario_id = 346`):** `200 OK` renderizando `Acceso Restringido` (`AccessDeniedView`) en `/quotes`, `/quotes/new`, `/quotes/1` y `/quotes/reports`.
- **Regresión en módulos existentes (`Rol 1`, `usuario_id = 1`):** `200 OK` sin errores ni bloqueos indebidos en `/`, `/workshop`, `/billing/invoices`, `/crm/customers`, `/inventory/summary`, `/reports/invoices-daily` y `/settings/security/roles`.

---

## 8. PRUEBAS DE RUTAS (`matchScreenByPath` y App Router)

Comprobado mediante aserciones unitarias en [navigationConfig.ts](file:///c:/ProyectoE/bikers/src/config/navigationConfig.ts):
- `/quotes` → `COTIZACIONES_CONSULTA`
- `/quotes/new` → `COTIZACIONES_CREAR` (estática priorizada frente a `[id]`)
- `/quotes/reports` → `COTIZACIONES_REPORTE` (estática priorizada frente a `[id]`)
- `/quotes/1`, `/quotes/123` → `COTIZACIONES_DETALLE`
- `/quotes/abc` → `COTIZACIONES_DETALLE` en RBAC, y manejo controlado en [quotes/[id]/page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/%5Bid%5D/page.tsx) mostrando alerta controlada (`Identificador de cotización inválido`) sin consultar tablas comerciales.
- `/quotes/1/extra`, `/quotes/new/extra`, `/quotes/reports/extra`, `/ruta-inexistente-xyz` → `null` (sin fallback por prefijo indebido).
- Rutas dinámicas existentes preservadas: `/billing/invoices/999` → `FACTURACION_FACTURAS`, `/workshop?view=work_orders` → `TALLER_ORDENES`.
- `resolveDefaultAuthorizedPath`: excluye `lowerRuta.includes("[")` para no seleccionar nunca una ruta literal `/quotes/[id]`.

---

## 9. RESULTADO DE EJECUCIÓN DE LA MIGRACIÓN 051 EN `bikers_dbtest`

1. Servidor local detenido temporalmente (`task-755` cancelada).
2. `npm run db:test:status` previo: `50` aplicadas/baseline, `1` pendiente (`051_rbac_modulo_cotizaciones.sql`), `0` alteradas.
3. `scripts/prevalidate_migration_051.sql`: `[PREVALIDACIÓN 051 OK]`.
4. `npm run db:test:migrate`: **`[OK - APLICADA] 051_rbac_modulo_cotizaciones.sql (106ms)`**.
5. `scripts/validate_migration_051.sql`: **`[VALIDACIÓN 051 OK] Todos los registros RBAC y políticas de mínimo privilegio verificados.`**

---

## 10. COMPARACIÓN ANTES Y DESPUÉS (`bikers_dbtest`)

| Métrica | Baseline Pre-051 | Post-051 | Delta | Verificación |
|---|---:|---:|---:|---|
| Tablas en `admin` | `96` | `96` | `0` | Íntegro |
| Migraciones aplicadas/baseline | `50` | `51` | `+1` (`051`) | `0` pendientes / `0` alteradas |
| Módulos (`admin.modulo_sistema`) | `18` (`9` activos) | `19` (`10` activos) | `+1` (`COTIZACIONES`, `orden=3`) | Entre `TALLER(2)` y `FACTURACION(4)` |
| Pantallas (`admin.pantalla_sistema`) | `41` (`40` activas) | `45` (`44` activas) | `+4` | `3` visibles + `1` detalle oculta |
| Roles (`admin.rol_funcional`) | `11` | `11` | `0` | Sin roles nuevos |
| `admin.matriz_acceso_rol` | `121` | `132` | `+11` | `121` filas previas **100% idénticas** |
| `admin.matriz_acceso_pantalla` | `302` | `346` | `+44` | `302` filas previas **100% idénticas** |
| Registros `cotizaciones` / `cotizacion_detalle` | `0` / `0` | `0` / `0` | `0` | Sin datos comerciales ficticios |
| Numerador `COTIZACION` (ID 17) | `0` (emp. 1 y 2) | `0` (emp. 1 y 2) | `0` | Sin consumir |
| `clientes` / `facturas` / `productos` / `usuario` | `114` / `176` / `137` / `62` | `114` / `176` / `137` / `62` | `0` | Datos comerciales preservados |

Orden final de módulos activos en `admin.modulo_sistema`:
`DASHBOARD(1)` → `TALLER(2)` → **`COTIZACIONES(3)`** → `FACTURACION(4)` → `CRM(5)` → `INVENTARIO(6)` → `REPORTES(7)` → `CONFIGURACION(8)` → `SEGURIDAD(9)` (y `MODULO_NO_AUTORIZADO(17)` de prueba preexistente).

---

## 11. EVIDENCIAS VISUALES DISPONIBLES

- **Limitación de navegador gráfico en el entorno:** Al invocar el subagente `browser` (`chrome_devtools` MCP), no existía un navegador Chrome con depuración remota activa (`ENOENT` en `C:\Users\UAPA\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`), por lo que **no se pudieron capturar capturas de pantalla desde Chrome**. No se presentan mockups como evidencia real.
- **Verificación SSR/HTML y estilos en el servidor vivo (`http://localhost:3000`):** Mediante petición HTTP autenticada sobre el servidor reiniciado (`npm run dev:test`), se confirmó en el HTML renderizado:
  - El contenedor `<aside>` del Sidebar renderiza en orden exacto **`TALLER` → `COTIZACIONES` → `FACTURACIÓN`**.
  - `DETALLE DE COTIZACIÓN` no aparece como ítem de menú lateral.
  - Los 4 endpoints App Router renderizan breadcrumbs, títulos y códigos (`COTIZACIONES_CONSULTA`, `COTIZACIONES_CREAR`, `COTIZACIONES_REPORTE`, `COTIZACIONES_DETALLE` con `REF #1` e `Identificador de cotización inválido` para `/quotes/abc`), clases responsive (`md:grid-cols-2 lg:grid-cols-3`) y tokens CSS compatibles con Light/Dark Mode (`bg-card`, `border-border`, `text-foreground`).

---

## 12. RESULTADO DE COMPILACIÓN Y ESLINT

| Verificación | Alcance | Resultado |
|---|---|---|
| **`npx tsc --noEmit`** | Proyecto completo | **Exit code `0`** (`0` errores) |
| **`npx eslint`** | [navigationConfig.ts](file:///c:/ProyectoE/bikers/src/config/navigationConfig.ts), [Sidebar.tsx](file:///c:/ProyectoE/bikers/src/components/layout/Sidebar.tsx), [workshop-session.ts](file:///c:/ProyectoE/bikers/src/lib/workshop-session.ts), [QuoteModuleShell.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteModuleShell.tsx), [quotes/page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/page.tsx), [quotes/new/page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/new/page.tsx), [quotes/[id]/page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/%5Bid%5D/page.tsx), [quotes/reports/page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/reports/page.tsx) | **Exit code `0`** (`0` errores, `0` warnings) |
| **Servidor local `npm run dev:test`** | `http://localhost:3000` conectado a `127.0.0.1:5432/bikers_dbtest` (`APP_ENV=test`) | **Activo y operativo** |

---

## 13. ESTADO FINAL DE MIGRACIONES (`bikers_dbtest`)

Resultado exacto de `npm run db:test:status`:
- **Total en `migrations/`:** `51`
- **Aplicadas / Baseline:** `51` (`001..044 BASELINE`, `045..051 APPLIED`, `051_rbac_modulo_cotizaciones.sql` aplicada el `2026-12-01 14:35:15`)
- **Pendientes:** `0`
- **Alteradas (`Tampered`):** `0`

---

## 14. ESTADO FINAL DE GIT

- **Rama actual:** `feature/segurid-crm-taller-ajustes-validaciones` (sin commits, sin push, sin merge, sin PRs)
- **Modificados (`M`):** `package.json`, `scripts/start_test_server.js`, `scripts/validate_local_db.js`, `src/components/layout/Sidebar.tsx`, `src/config/navigationConfig.ts`, `src/lib/db.ts`, `src/lib/workshop-session.ts`
- **Nuevos sin rastrear (`??`):** documentación de fases `01..03` y referencia de aislamiento/producción en `docs/`, `migrations/050_modulo_cotizaciones.sql`, `migrations/051_rbac_modulo_cotizaciones.sql`, scripts de prevalidación/validación/rollback/pruebas de `050` y `051`, `src/app/(dashboard)/quotes/` y `src/components/quotes/`. *(Al finalizar este documento se agrega [FASE_03_1_EJECUCION_RBAC_COTIZACIONES.md](file:///c:/ProyectoE/bikers/docs/FASE_03_1_EJECUCION_RBAC_COTIZACIONES.md).)*

---

## 15. RIESGOS PENDIENTES

1. **Inspección visual humana en navegador Chrome (Light Mode / Dark Mode / Mobile):** Al no disponer de sesión Chrome DevTools activa en esta ejecución, conviene que el propietario verifique visualmente las pantallas `/quotes`, `/quotes/new`, `/quotes/reports`, `/quotes/1` y `/quotes/abc` directamente en `http://localhost:3000` (el servidor quedó iniciado en modo `test`).
2. **Brecha RBAC para operaciones granulares de Fase 04:** Las 12 acciones booleanas actuales aún no distinguen visibilidad de costos/márgenes ni autorización de descuentos excepcionales; dichas capacidades deberán permanecer cerradas hasta su diseño formal en Fase 04.

---

## 16. RECOMENDACIONES Y REGLAS OBLIGATORIAS PARA FASE 04 — BACKEND Y APIS COMERCIALES

Antes de implementar cualquier endpoint o servicio comercial en Fase 04, deberán aplicarse obligatoriamente las siguientes reglas:

1. **Eliminación lógica vs. física:** El permiso `puede_eliminar` **no autoriza** eliminar físicamente cotizaciones emitidas (`ENVIADA`, `APROBADA`, `RECHAZADA`, `VENCIDA`, `CONVERTIDA`).
2. **Prohibición de retorno a borrador:** El permiso `puede_reabrir` **no autoriza** regresar cotizaciones emitidas al estado `BORRADOR`.
3. **Respeto estricto a integridad en PostgreSQL:** Los permisos RBAC de usuario **no pueden evadir** los triggers ni las restricciones `CHECK` / integridad comercial definidas en [050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql).
4. **Costos internos y márgenes:** El acceso a `costo_unitario` y márgenes de rentabilidad requiere autorización específica dedicada (por defecto denegada).
5. **Descuentos excepcionales:** La aplicación de descuentos manuales fuera o por encima del nivel histórico del cliente requiere autorización específica dedicada.
6. **Validación cruzada en conversiones:** Convertir una cotización aprobada hacia Facturación o Taller exigirá permisos válidos tanto en `COTIZACIONES` como en la pantalla destino (`FACTURACION_NUEVA.puede_crear` o `TALLER_RECEPCIONES.puede_crear` / `TALLER_ORDENES.puede_crear`), dentro de una transacción atómica.
7. **Exportaciones con alcance multitenant y protección de datos sensibles:** Toda exportación (`puede_exportar`) deberá filtrarse por empresa autorizada (`validateCompanyAccess`) y omitir costos/márgenes si el usuario no posee permiso específico sobre información sensible.
8. **Denegación por defecto:** Cualquier operación comercial futura que no cuente con una autorización específica explícitamente definida debe permanecer **bloqueada por defecto (Fail-Closed)**.

---

**Estado de Fase 03.1:** **COMPLETADA.** Se detiene el avance antes de la **Fase 04 — Backend y APIs comerciales** a la espera de autorización expresa del propietario.
