# FASE 07.2 — IMPLEMENTACIÓN TRANSACCIONAL DE CONVERSIONES DE COTIZACIONES A FACTURAS Y ÓRDENES DE TRABAJO

**Proyecto:** RideLab RD / Bikers  
**Rama:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Fecha:** 2026-12-01  
**Estado de ejecución DB:** Aplicado y validado integralmente en `bikers_cotizaciones_conversion_rehearsal`. Migraciones `053` y `054` permanecen en `scripts/proposals/` pendientes de autorización expresa del propietario antes de ejecutarse en `bikers_dbtest`.

---

## 1. Gobernanza y Protección del Ambiente Local (`bikers_dbtest`)

Durante toda la Fase 07.2 se mantuvieron intactas las garantías de aislamiento:

- `APP_ENV=test`, `127.0.0.1:5432`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`.
- Backup preventivo generado antes de los ensayos en `scratch/backups/bikers_dbtest_pre072_20261201_214532.dump` (`1,167,425` bytes, `1,558` objetos validados vía `pg_restore --list`, SHA-256 `212ef0eb4509e2e0a58afbee74659179219abade5874558e5db0452987cb5428`).
- `migrations/` conserva exactamente 52 archivos (`001..052`) sin modificaciones ni checksums alterados (`npm run db:test:status` / `npm run db:test:verify`: 52 aplicadas, 0 pendientes, 0 alteradas).
- `bikers_dbtest` conserva exactamente: `97` tablas en esquema `admin`, `0` cotizaciones, `0` registros en `cotizacion_conversion`, `0` en `cotizacion_envio_email`, `176` facturas, `138` órdenes de trabajo, `137` recepciones y numerador `codigo_sistema_id = 17` en `0`.
- En `bikers_dbtest`, mientras las migraciones propuestas `053` y `054` esperan aprobación formal, `checkConversionInfraReady()` responde `ready = false`, los botones de conversión permanecen ocultos en UI y los nuevos endpoints retornan `401` (no autenticado) o `503 CONVERSION_INFRA_NOT_READY` (fail-closed).

---

## 2. Propuestas de Migración Pendientes de Aprobación (`scripts/proposals/`)

Las migraciones propuestas se ubican exclusivamente en `scripts/proposals/` (sin colocarse aún en `migrations/`) y fueron sometidas a prevalidación, aplicación, rollback `054 -> 053` (bloqueando rollback `053` mientras `054` está activa), reaplicación y pruebas SQL funcionales en `bikers_cotizaciones_conversion_rehearsal`:

1. `scripts/proposals/053_rbac_conversion_cotizaciones.sql` (con `prevalidate_migration_053.sql`, `validate_migration_053.sql`, `rollback_053_rbac_conversion_cotizaciones.sql`, `test_cotizaciones_053_funcional.sql`):
   - Registra `COTIZACIONES_CONVERTIR_FACTURA` (`/quotes/actions/convert-invoice`) y `COTIZACIONES_CONVERTIR_ORDEN` (`/quotes/actions/convert-work-order`) en `admin.pantalla_sistema` como `tipo = 'ACCION'` (ocultas del Sidebar y preservadas por `navigationSync.ts`).
   - Matriz inicial en `admin.matriz_acceso_pantalla`: habilitada (`puede_ver = true`, `puede_crear = true`) para `Administrador General` (rol 1) y `Administrador de Empresa` (rol 2); denegada (`false`) para los roles 3..11.

2. `scripts/proposals/054_cotizaciones_conversion_trazabilidad_y_taller.sql` (con `prevalidate_migration_054.sql`, `validate_migration_054.sql`, `rollback_054_cotizaciones_conversion_trazabilidad_y_taller.sql`, `test_cotizaciones_054_funcional.sql`):
   - Extiende `admin.cotizacion_conversion` con `idempotency_key VARCHAR(128)` y `payload_hash CHAR(64)` e índice único `(empresa_id, cotizacion_id, idempotency_key)` + formatos SHA-256 / idempotency.
   - Extiende `admin.facturas` (`origen_cotizacion_id`, `porciento_impuesto`, `importes_congelados`) y `admin.detalle_factura` (`cotizacion_detalle_id`, `origen_cotizacion`, `descuento_manual`, `descuento_nivel`).
   - Extiende `admin.ordenes_trabajo` (`origen_cotizacion_id`, `cotizacion_codigo`, `nivel_cliente_cotizado_id`, `porciento_desc_servicio_cotizado`, `porciento_desc_producto_cotizado`, `porciento_impuesto_cotizado`) y `admin.orden_servicios` / `admin.orden_productos` (`cotizacion_detalle_id`, `origen_cotizacion`, `descuento_manual_cotizado`, `descuento_nivel_cotizado`, `precio_unitario_cotizado`, `cantidad_cotizada`).
   - Instala triggers `trg_orden_servicios_cotizada_guard` y `trg_orden_productos_cotizada_guard` que bloquean cambios comerciales o eliminación de líneas con `origen_cotizacion = true`, manteniendo habilitada la ejecución operativa (cambio de estado técnico, consumo de repuestos, cronómetro, notas y líneas adicionales `origen_cotizacion = false`).

---

## 3. Cambios Implementados en Backend y Frontend

### 3.1 Motor Decimal Exacto y Dominio de Conversión (`src/lib/quotes/`)
- `src/lib/quotes/quoteMonetary.ts`: Cálculos decimales exactos basados en `BigInt` (`parseDecimalToScale2Exact`, `roundBigIntHalfAwayFromZero`, `scaled2ToSafeNumber`, `assertExactMonetaryMatch`) con verificación de límites `NUMERIC(10,2)`, `NUMERIC(12,2)` y `NUMERIC(14,2)`.
- `src/lib/quotes/quoteConversionTypes.ts` y `src/lib/quotes/quoteConversionValidation.ts`: Contratos estrictos sin aceptar campos manipulables (`precio_unitario`, `descuento`, `total`, `cliente_id`, `empresa_id`) y cálculo canónico SHA-256 (`computeConversionPayloadHash`).
- `src/lib/quotes/quoteConversionPermissions.ts`: `checkConversionInfraReady()` + autorización compuesta (`authorizeQuoteConversionOperation`, `checkConversionAuthorizationForActor`, `getQuoteConversionCapabilitiesForUser`) exigiendo sesión/usuario/rol activos, multitenancy y permisos simultáneos en Cotizaciones, acción de conversión y módulo destino (`FACTURACION_NUEVA` o `TALLER_ORDENES`).
- `src/lib/quotes/quoteConversionRepository.ts` y `src/lib/quotes/quoteConversionService.ts`:
  - `validarElegibilidadConversion`, `consultarResultadoConversion`, `convertirCotizacionFactura` y `convertirCotizacionOrdenTrabajo`.
  - Orden estricto de bloqueos (`cotizaciones FOR UPDATE` -> `7005` / `7004 -> 7003` -> `existencias_producto (producto_id ASC, almacen_id ASC) FOR UPDATE` -> numeradores), reintento seguro ante `40P01`/`40001`, recuperación post-commit mediante `idempotency_key` + `payload_hash`, vínculo 1:1 previo al estado `CONVERTIDA`, evento `CONVERSION` en `cotizacion_historial` y auditoría forense transaccional.
- `src/lib/quotes/quoteErrors.ts`, `quoteTypes.ts`, `quoteRepository.ts`, `quoteHttp.ts`: Soporte de códigos HTTP de conversión (`400/401/403/404/409/422/503`) y carga del vínculo `conversion` + `ot_factura_vinculada` en el detalle de cotización.

### 3.2 Facturación (`src/lib/billing/`)
- `src/lib/billing/billingTypes.ts` y `src/lib/billing/billingService.ts`:
  - Refactorización interna mediante `persistPreparedInvoice` compartida y creación de `crearFacturaDesdeCotizacionAprobada(...)` (requiere transacción abierta y datos bloqueados de BD; rechaza `COT`/`NC`, soporta `CONTADO` y `CREDITO`, genera `SAL_VENTA` solo para `PRODUCTO` en orden determinístico, congela importes exactos con `RD$ 0.00` de diferencia).
  - Adaptación de `crearFactura` (incluyendo facturación posterior de OT vía `getOrCreateInvoiceForWorkOrder`) para detectar OTs con `origen_cotizacion_id`, preservar exactamente precios/descuentos de líneas `origen_cotizacion = true` sin doble descuento de nivel, aplicar nivel de cliente vigente solo a líneas adicionales (`origen_cotizacion = false`) y aplicar `porciento_impuesto_cotizado` con `BigInt`.

### 3.3 Taller (`src/lib/workshop/` y rutas de detalle OT)
- `src/lib/workshop/receptionOrderService.ts`: Soporte opcional interno `{ externalClient, deferPostCommitEffects, quoteContext }` preservando íntegramente `executeReceptionWithWorkOrder(payload, session, req)` para el flujo normal; soporta servicios con `cantidad`, `valor_descuento` y `subtotal_neto` cotizados, metadata `054` en OT/servicios y diferimiento de efectos/notificaciones post-COMMIT.
- `src/lib/workshop/workshopInventoryReservationService.ts`: Reserva atómica de repuestos cotizados preservando `valor_descuento`, `subtotal` y metadata `054` en `reserveProductsForNewWorkOrder`; protección en `syncProductsForWorkOrderUpdate` ante intento de alteración o eliminación de líneas `origen_cotizacion = true` (`409 QUOTED_LINE_IMMUTABLE`).
- `src/lib/workshop/recalculateWorkOrderTotals.ts` y `src/lib/workshop/syncWorkOrderInvoice.ts`: Evitan doble resta de `valor_descuento` y preservan `porciento_impuesto_cotizado` y trazabilidad `detalle_factura` cuando la OT proviene de cotización, manteniendo intactas las órdenes normales sin cotización.
- `src/app/api/taller/ordenes/[id]/servicios/[servicioId]/route.ts` y `src/app/api/taller/ordenes/[id]/productos/[productoId]/route.ts`: Guardias fail-closed `409 QUOTED_LINE_IMMUTABLE` ante alteración comercial o eliminación de líneas cotizadas, manteniendo operativos los cambios de estado técnico, cronómetro, notas y consumo (`utilizado = true`).

### 3.4 Endpoints y Frontend
- API Routes:
  - `POST /api/cotizaciones/[id]/convertir-factura` (`src/app/api/cotizaciones/[id]/convertir-factura/route.ts`)
  - `POST /api/cotizaciones/[id]/convertir-orden-trabajo` (`src/app/api/cotizaciones/[id]/convertir-orden-trabajo/route.ts`)
  - `GET /api/cotizaciones/[id]/conversion` (`src/app/api/cotizaciones/[id]/conversion/route.ts`)
  - `GET /api/cotizaciones/[id]` (`src/app/api/cotizaciones/[id]/route.ts`): incluye `conversionCapabilities`.
- Frontend (`src/components/quotes/` y `src/app/(dashboard)/quotes/[id]/page.tsx`):
  - `QuoteConvertInvoiceDialog.tsx`: Modal para emitir factura `CONTADO` o `CRÉDITO` con importes congelados, selección de tipo (`FCF`/`FC`), método de pago/devuelta y almacén por línea cuando falta.
  - `QuoteConvertWorkOrderDialog.tsx`: Modal para generar recepción + OT con selección de bicicleta del cliente cuando la cotización no incluye bicicleta, almacenes para reserva y parámetros operativos (prioridad, mecánico, fecha prometida).
  - `QuoteDetailView.tsx` y `QuoteHistoryTimeline.tsx`: Botones visibles solo cuando `053/054` están activas, la cotización está `APROBADA` vigente y el usuario posee autorización compuesta; panel de trazabilidad cuando está `CONVERTIDA` (incluyendo factura vinculada si la OT se factura posteriormente) y badge `CONVERSION` en bitácora.

---

## 4. Resultados de Verificación y Evidencia

| Verificación | Destino | Resultado |
| :--- | :--- | :--- |
| `npx tsc --noEmit` | Código fuente completo | **PASÓ** (código salida 0, 0 errores) |
| `npx eslint` (27 archivos modificados/creados) | Workspace | **PASÓ** (código salida 0, 0 errores) |
| `node scripts/test_isolation_guard.js` | Política de aislamiento | **PASÓ** (código salida 0, 100%) |
| `npm run db:test:status` y `npm run db:test:verify` | `bikers_dbtest` | **PASÓ** (52 aplicadas, 0 pendientes, 0 alteradas) |
| Migraciones `053` + `054`, rollback `054 -> 053` y SQL tests | `bikers_cotizaciones_conversion_rehearsal` | **PASÓ** |
| Suite funcional/precisión/rollback/concurrencia/RBAC (15 bloques) | `bikers_cotizaciones_conversion_rehearsal` | **15/15 PASARON (100%)** |
| Guardia `syncProductsForWorkOrderUpdate` en línea cotizada | `bikers_cotizaciones_conversion_rehearsal` | **PASÓ** (`blockedModify: true, blockedDelete: true`) |
| Endpoints en vivo (`http://127.0.0.1:3000`) y guardia fail-closed | `bikers_dbtest` | **PASÓ** (`401` anónimo en endpoints de conversión, `/login` `200`, páginas protegidas `307`, y `checkConversionAuthorizationForActor` -> `503 CONVERSION_INFRA_NOT_READY` por ausencia de `053/054`) |

---

## 5. Pendiente de Aprobación Explícita para `bikers_dbtest`

Para habilitar las conversiones en `bikers_dbtest` en una autorización posterior, se requiere aprobación expresa del propietario para:
1. Promover e incorporar en `migrations/` las migraciones propuestas `053_rbac_conversion_cotizaciones.sql` y `054_cotizaciones_conversion_trazabilidad_y_taller.sql` y ejecutarlas mediante el runner oficial sobre `bikers_dbtest`.
2. Confirmar la política definitiva de inmutabilidad en Taller para líneas `origen_cotizacion = true` reflejada en los triggers `054` y endpoints de detalle de OT.
