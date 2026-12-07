# FASE 05 — IMPLEMENTACIÓN DEL FRONTEND Y PANTALLAS DEFINITIVAS
## MÓDULO DE COTIZACIONES — SISTEMA RIDELAB RD / BIKERS' FORT CORE

**Fecha:** 1 de Diciembre de 2026  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Base de Datos Activa (`bikers_dbtest`):** **INTACTA** (`0` cotizaciones, `0` detalles, numerador ID `17` en `0`, `51/51` migraciones aplicadas/baseline)  
**Base de Ensayo Funcional E2E:** `bikers_cotizaciones_rehearsal` (100% aislada localmente)  
**Producción / AWS / Vercel / PgBouncer / `migrations/050*` y `051*` / `billingService.ts` / Taller / `globals.css`:** **INTACTOS — SIN MODIFICACIONES**

---

## 1. RESUMEN EJECUTIVO

Se completó la implementación integral del frontend definitivo del módulo de **Cotizaciones** para RideLab RD, sustituyendo los contenedores provisionales de Fase 03 en las 4 rutas autorizadas (`/quotes`, `/quotes/new`, `/quotes/[id]` y `/quotes/reports`) por interfaces funcionales reales conectadas a los endpoints transaccionales de Fase 04 (`/api/cotizaciones/*`), siguiendo el sistema de tokens visuales semánticos Light/Dark de [globals.css](file:///c:/ProyectoE/bikers/src/app/globals.css), los componentes reutilizables corporativos (`SearchableSelect`, `Button`, `Alert`, `SecurityConfirmDialog`, `ReportHeader`, `ReportPagination`) y las capacidades efectivas derivadas exclusivamente del motor RBAC server-side.

Todas las pruebas de tipos (`tsc --noEmit`), reglas estrictas React 19 / ESLint (`npx eslint`), flujos funcionales E2E sobre `bikers_cotizaciones_rehearsal`, renderizado SSR en servidor vivo `http://localhost:3000`, aislamiento `bikers_dbtest` y regresión sobre módulos existentes finalizaron en verde.

---

## 2. VERIFICACIÓN DEL AMBIENTE Y AISLAMIENTO

| Parámetro | Valor Verificado |
|---|---|
| **Rama Git** | `feature/segurid-crm-taller-ajustes-validaciones` (sin commit ni cambio de rama) |
| **Ambiente y Aislamiento** | `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_SMS=false`, `ENABLE_EMAIL=false` |
| **PostgreSQL Local (`bikers_dbtest`)** | `127.0.0.1:5432`, PostgreSQL `18.6`, usuario `bikers_test`, esquema `admin`, `96` tablas |
| **Estado de Migraciones (`npm run db:test:status`)** | `51` archivos en `migrations/`, `51` aplicadas/baseline, `0` pendientes, `0` alteradas (*Tampered*) |
| **RBAC en `bikers_dbtest`** | `19` módulos (`COTIZACIONES` activo), `45` pantallas, `11` roles, `132` matriz rol, `346` matriz pantalla |
| **Integridad Comercial (`bikers_dbtest`)** | `cotizaciones = 0`, `cotizacion_detalle = 0`, `facturas = 176`, `clientes = 114`, `productos = 137`, `usuario = 62`, numerador `codigo_sistema_id = 17` (`COT`, `202612`) con `ultimo_numero = 0` en empresas `1` y `2` |

---

## 3. ARQUITECTURA FRONTEND IMPLEMENTADA

### 3.1 Hooks de Orquestación (`src/hooks/quotes/`)
- [useQuoteCatalogs.ts](file:///c:/ProyectoE/bikers/src/hooks/quotes/useQuoteCatalogs.ts) (80 líneas): Obtiene catálogos autorizados de empresa (`GET /api/cotizaciones/catalogos`) y capacidades efectivas usando `AbortController`, mapeo de error `403` y recarga segura compatible con las reglas React 19 (`react-hooks/set-state-in-effect`).
- [useQuoteCalculation.ts](file:///c:/ProyectoE/bikers/src/hooks/quotes/useQuoteCalculation.ts) (158 líneas): Ejecuta recálculo autoritativo en servidor (`POST /api/cotizaciones/calcular`) con *debounce* de `220ms`, cancelación por `AbortController` y secuencia monótona (`requestSeqRef`) para descartar respuestas fuera de orden. Expone `isStale` derivado del último `serializedPayload` validado, manteniendo visibilidad del último monto calculado sin flash a cero mientras recalcula y bloqueando emisión cuando el cálculo está pendiente o en error.
- [useQuoteForm.ts](file:///c:/ProyectoE/bikers/src/hooks/quotes/useQuoteForm.ts) (461 líneas): Gestiona creación (`POST /api/cotizaciones`), edición de borrador (`PATCH /api/cotizaciones/[id]`), flujo combinado **"Guardar y Emitir"** (`saveAndEmit`), seguimiento de cambios sin guardar (*dirty state* usando estado `baselineSnapshot` en vez de lectura de `.current` en render), limpieza automática de `bicicleta_id` al cambiar de cliente si no pertenece al nuevo cliente, y persistencia de `persistedDraftId` e `Idempotency-Key` entre reintentos para no crear borradores duplicados si falla la emisión posterior.

### 3.2 Componentes Reutilizables del Dominio (`src/components/quotes/`)
- [quoteFormatters.ts](file:///c:/ProyectoE/bikers/src/components/quotes/quoteFormatters.ts) (84 líneas): Formateador monetario `RD$` (`es-DO`), fechas en zona horaria `America/Santo_Domingo`, generador `generateIdempotencyKey` (`crypto.randomUUID` con respaldo determinista) y mapeador `parseQuoteApiError` (`400`, `401`, `403`, `404`, `409`, `422`, `500+`).
- [QuoteStatusBadge.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteStatusBadge.tsx) (96 líneas): Badges semánticos para `BORRADOR`, `EMITIDA`, `APROBADA`, `RECHAZADA`, `VENCIDA`, `CONVERTIDA` y `ANULADA`, más badge complementario `"Vigencia expirada"` en `APROBADA` histórica vencida sin alterar el estado oficial.
- [QuoteCustomerSelector.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteCustomerSelector.tsx) (99 líneas): Reutiliza `SearchableSelect`, muestra nivel de cliente y descuentos diferenciados vigentes (`servicio` vs `producto`) o el *snapshot* histórico cuando está en solo lectura.
- [QuoteBicycleSelector.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteBicycleSelector.tsx) (74 líneas): Selector opcional de bicicleta filtrado en cliente estrictamente al `cliente_id` seleccionado.
- [QuoteItemSelector.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteItemSelector.tsx) (255 líneas): Selector dual `PRODUCTO` / `SERVICIO` con `SearchableSelect`, selección automática de almacén activo en productos, stock referencial sin exponer costos internos (`costo_actual` / `costo_promedio` / `costo_unitario`) y alta directa a la tabla de partidas.
- [QuoteItemsTable.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteItemsTable.tsx) (201 líneas): Tabla responsiva con edición de cantidad (`step="0.01"`), selector de almacén, precio de catálogo solo lectura, descuento de nivel por tipo de línea, total neto calculado en servidor y eliminación de línea en borradores.
- [QuoteTotalsSummary.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteTotalsSummary.tsx) (118 líneas): Tarjeta sticky de totales autoritativos (`Subtotal bruto`, `Descuento nivel`, `Base imponible`, `ITBIS`, `Total RD$`), estado de recálculo (`isCalculating` / `isStale`) y botones primarios (`Guardar Borrador`, `Guardar y Emitir`, `Volver / Cancelar`).
- [QuoteActionDialog.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteActionDialog.tsx) (274 líneas): Wrapper sobre `SecurityConfirmDialog` para confirmaciones críticas (`emit`, `approve`, `reject`, `cancel`, `duplicate`, `leave_dirty`) con cuerpo interior claveado por instancia (`QuoteActionDialogBody`) para reiniciar estado limpio al abrir/cerrar, captura obligatoria de `motivo` en rechazo/anulación y advertencia de consumo irreversible de numerador en emisión.
- [QuoteHistoryTimeline.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteHistoryTimeline.tsx) (119 líneas): Línea de tiempo de `admin.cotizacion_historial` con autor usuario vs automático `SISTEMA`, transiciones de estado, motivo y observaciones.
- [QuoteFilters.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteFilters.tsx) (278 líneas): Barra de filtros conectada a `/api/cotizaciones` (`search`, `cliente_id`, `estado`, `usuario_creacion`, rangos de fecha creación/emisión/vencimiento colapsables, `sortBy`, `sortOrder`, `limit` y sincronización en URL).
- [QuoteActionMenu.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteActionMenu.tsx) (225 líneas): Exporta la función pura `getAvailableQuoteActions(estado, vigenciaExpirada, totalLineas, capabilities)` y renderiza acciones compactas/expandidas strictly gated por estado y permiso RBAC. **No expone** acciones de Fase 06+ (PDF, correo, conversión a factura/OT o exportación).

### 3.3 Vistas Principales y Rutas App Router
- `/quotes` ([page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/page.tsx) → [QuoteListView.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteListView.tsx)): Consulta paginada con `ProtectedServerPage` (`COTIZACIONES_CONSULTA`), `ReportPagination`, menú de acciones en fila y manejo de conflicto `409` con recarga automática de tabla.
- `/quotes/new` ([page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/new/page.tsx) → [NewQuoteView.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/NewQuoteView.tsx)): Creación de borrador y emisión directa con guardia de cambios sin guardar (`beforeunload` + confirmación `leave_dirty`).
- `/quotes/[id]` ([page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/[id]/page.tsx) → [QuoteDetailView.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteDetailView.tsx)): Detalle completo por tabs (`Resumen y Partidas` / `Historial de Auditoría`), modo edición inline exclusivo cuando `estado_codigo === "BORRADOR"` y `capabilities.canEdit === true`, estado inválido controlado (`/quotes/abc`), estado `404` controlado y manejo de concurrencia `409`.
- `/quotes/reports` ([page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/reports/page.tsx) → [QuoteReportView.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportView.tsx)): Vista estructural protegida (`COTIZACIONES_REPORTE`) utilizando `ReportHeader` (`canExport={false}`) y contenedores preparatorios claramente marcados para **Fase 08**, sin KPIs ni gráficas simuladas.

---

## 4. ADAPTACIONES PUNTUALES DE SOPORTE EN BACKEND

Sin modificar la lógica comercial, financiera, triggers SQL ni reglas RBAC aprobadas en Fase 04, se realizaron únicamente cuatro adaptaciones aditivas para soportar la UI sin hardcodear roles ni exponer datos sensibles:
1. [quoteTypes.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteTypes.ts): Se agregaron `QuoteUiCapabilities`, `capabilities?: QuoteUiCapabilities` en `QuoteActorContext` y `usuarios` (`usuario_id`, `nombre_completo`) en `QuoteCatalogsResponseDto`.
2. [quotePermissions.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quotePermissions.ts): Se añadieron `EMPTY_QUOTE_CAPABILITIES`, `buildUiCapabilitiesFromScreenPerms` y `getQuoteUiCapabilitiesForUser(usuarioId)` manteniendo `canViewCosts: false` y `canApplyManualDiscount: false` de forma incondicional.
3. [quoteRepository.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteRepository.ts): Se incluyó en `getQuoteCatalogsForCompany` la proyección mínima de usuarios activos de la empresa (`usuario_id`, `nombre_completo` únicamente) para el filtro `"Usuario creador"` en `/quotes`, excluyendo correos, teléfonos, hashes o datos personales sensibles.
4. Endpoints `GET` ([route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/route.ts), `[id]/route.ts`, [catalogos/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/catalogos/route.ts)): Devuelven `capabilities: actor.capabilities` de manera aditiva junto a la carga existente.

---

## 5. SEGURIDAD, MATRIZ DE CAPACIDADES Y REGRESIÓN DE ALCANCE

### 5.1 Matriz UI por Estado (`getAvailableQuoteActions`)
| Estado | Detalle | Editar | Emitir | Aprobar | Rechazar | Anular | Duplicar |
|---|---|---|---|---|---|---|---|
| `BORRADOR` (0 líneas) | Si `canViewDetail` | Si `canEdit` | **No** | No | No | Si `canCancel` | Si `canDuplicate` |
| `BORRADOR` (>= 1 línea) | Si `canViewDetail` | Si `canEdit` | Si `canEmit` | No | No | Si `canCancel` | Si `canDuplicate` |
| `EMITIDA` (vigente) | Si `canViewDetail` | No | No | Si `canApprove` | Si `canReject` | Si `canCancel` | Si `canDuplicate` |
| `EMITIDA` (expirada) | Si `canViewDetail` | No | No | **No** | Si `canReject` | Si `canCancel` | Si `canDuplicate` |
| `APROBADA` (vigente / expirada) | Si `canViewDetail` | No | No | No | No | Si `canCancel` | Si `canDuplicate` |
| `RECHAZADA` / `VENCIDA` / `CONVERTIDA` / `ANULADA` | Si `canViewDetail` | No | No | No | No | No | Si `canDuplicate` |

### 5.2 Bloqueos Verificados
- Sin costos internos (`costo_actual`, `costo_promedio`, `costo_unitario`) ni descuentos manuales editables en DOM ni en payload de red (`canViewCosts === false`, `canApplyManualDiscount === false`).
- Sin acciones ni botones simulados de descarga PDF, envío por email, conversión a OT/Factura ni analítica de Fase 08.
- Protección server-side en las 4 páginas App Router mediante `ProtectedServerPage` + `getQuoteUiCapabilitiesForUser` (Rol 5 `Operador` recibe `Acceso Restringido`, usuario sin sesión recibe `307 -> /login`).

---

## 6. EVIDENCIA DE PRUEBAS EJECUTADAS

### 6.1 Compilación Estática y Linter React 19 / Next.js 16
- **`npx tsc --noEmit`**: Código de salida `0` (`0` errores en todo el proyecto).
- **`npx eslint "src/lib/quotes/*.ts" "src/hooks/quotes/*.ts" "src/components/quotes/*.{ts,tsx}" "src/app/(dashboard)/quotes/**/*.tsx" "src/app/api/cotizaciones/**/*.ts"`**: Código de salida `0` (`0` errores, `0` advertencias), incluyendo cumplimiento estricto de `react-hooks/set-state-in-effect` y `react-hooks/refs`.

### 6.2 Pruebas Funcionales de UI / Hooks / Capacidades y Flujos E2E (`bikers_cotizaciones_rehearsal`)
Script `scratch/test_phase05_frontend_flows.js` — **6/6 grupos PASS (`exit code 0`)**:
1. **T5-01**: Formateadores `formatMoneyRD`, `formatDateRD`, `formatDateTimeRD`, `generateIdempotencyKey` y `parseQuoteApiError` (`400/401/403/404/409/422/500`).
2. **T5-02**: Matriz completa `getAvailableQuoteActions` sobre los 7 estados (`BORRADOR` vacío y con líneas, `EMITIDA` vigente/expirada, `APROBADA`, terminales) confirmando ausencia total de acciones fuera de alcance.
3. **T5-03**: Capacidades RBAC reales sobre BD de ensayo para Roles `1`, `2`, `3`, `5` (bloqueado) y `6` (solo lectura).
4. **T5-04**: Catálogos comerciales y listado `usuarios` sin campos PII sensibles (`correo`, `telefono`, `contrasena`).
5. **T5-05**: Flujo comercial E2E completo sobre `bikers_cotizaciones_rehearsal`: cálculo autoritativo, borrador + idempotencia, edición de borrador, emisión + bloqueo `409` al reintentar con nueva clave, aprobación, duplicación a nuevo borrador limpio, rechazo, anulación, listado y auditoría histórica.
6. **T5-06**: Verificación de no alteración sobre `admin.facturas`, `admin.ordenes_trabajo`, `admin.movimientos_inventario` y `admin.existencias_producto`.

### 6.3 Pruebas en Servidor Local Vivo (`http://localhost:3000`, `bikers_dbtest` en solo lectura)
Script `scratch/test_phase05_live_ssr_and_regression.js` — **6/6 grupos PASS (`exit code 0`)**:
1. **L5-01**: Sin sesión, `/quotes`, `/quotes/new`, `/quotes/1` y `/quotes/reports` redirigen (`307 -> /login`).
2. **L5-02**: Rol `2` (Admin Empresa) renderiza `HTTP 200` sin errores de hidratación/Next en `/quotes`, `/quotes/new`, `/quotes/1`, `/quotes/abc` (`Identificador de cotización inválido`) y `/quotes/reports` (`Reporte Comercial de Cotizaciones`).
3. **L5-03**: Rol `5` (`Operador`) recibe `Acceso Restringido` server-side en las 4 rutas del módulo.
4. **L5-05**: Endpoints HTTP en vivo (`GET /api/cotizaciones`, `GET /api/cotizaciones/catalogos`, `POST /api/cotizaciones/calcular`, `404` en `/999999`, `400` en `/abc`, `403` para Rol `5`) retornan `capabilities` y cero costos internos. *(Nota: no existía un usuario activo con `rol_principal_id = 6` en `bikers_dbtest` para probar SSR directo de Rol 6 en vivo; su matriz exacta fue verificada en `bikers_cotizaciones_rehearsal` mediante `T5-03` y `T5-05`.)*
5. **L5-06**: Regresión de rutas existentes (`/workshop`, `/billing/invoices`, `/crm/customers`, `/inventory/summary`, `/reports/invoices-daily`, `/settings/security/roles`) -> todas `HTTP 200` sin marcadores de error.
6. **L5-07**: Verificación posterior en `bikers_dbtest`: `cotizaciones = 0`, numerador ID `17` en `ultimo_numero = 0`, sesiones temporales limpiadas.

### 6.4 Regresión Completa de Backend Fase 04
- `test_phase04_calculation_and_validation.js`: **6/6 pruebas unitarias PASS**.
- `test_phase04_integration_concurrency.js`: **8/8 grupos integración, concurrencia PostgreSQL `READ COMMITTED`, triggers 050 y no regresión PASS**.

---

## 7. LIMITACIONES Y NOTAS OPERATIVAS DOCUMENTADAS

1. **Verificación Visual Automatizada en Navegador (`Chrome DevTools MCP`)**: Al invocar el subagente de navegador sobre `http://localhost:3000/quotes`, Chrome DevTools MCP reportó **BLOCKED** (`DevToolsActivePort` `ENOENT` en `C:\Users\UAPA\AppData\Local\Google\Chrome\User Data\DevToolsActivePort` porque la sesión local de Chrome no tiene habilitado `chrome://inspect/#remote-debugging`). En consecuencia, las capturas visuales interactivas Light/Dark/Desktop/Mobile en Chrome quedan pendientes de inspección visual directa por parte del propietario en `http://localhost:3000` (con `npm run dev:test` activo) o tras habilitar *remote debugging* en Chrome.
2. **Idempotencia en Memoria (`quoteService.ts`)**: El almacén `idempotencyStore` en memoria TTL protege duplicados dentro de la misma instancia Node/Next.js y se apoya en llaves idempotentes persistidas en cliente (`useQuoteForm.ts`, `QuoteListView.tsx`, `QuoteDetailView.tsx`) más las restricciones y máquina de estados transaccional de PostgreSQL `050`, sin crear la migración `052` (reservada fuera del alcance de Fase 05).
3. **Archivo Legado de Fase 03**: `src/components/quotes/QuoteModuleShell.tsx` permanece en el repositorio sin referencias desde `/quotes*`, reemplazado por `QuoteListView`, `NewQuoteView`, `QuoteDetailView` y `QuoteReportView`.

---

## 8. ESTADO DE CIERRE Y SIGUIENTE PASO AUTORIZADO

La **Fase 05 (Frontend y Pantallas Definitivas del Módulo de Cotizaciones)** queda completada, verificada técnicamente y lista para revisión visual del propietario sobre `http://localhost:3000`. **No se ejecuta ninguna acción de Fase 06** (PDF, correo, conversiones a OT/Factura o migraciones adicionales) hasta recibir autorización expresa.
