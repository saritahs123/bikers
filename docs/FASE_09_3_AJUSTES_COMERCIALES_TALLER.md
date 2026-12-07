# FASE 09.3 — AJUSTES COMERCIALES SUPERVISADOS DE TALLER (OPCIÓN B)

## 1. Resumen Ejecutivo

Se implementó en el ambiente local de pruebas (`APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`) la **Opción B: Ajuste Comercial Supervisado por Línea en Taller**, conforme al diseño aprobado en [`FASE_09_1_PROPUESTA_AJUSTES_COMERCIALES_TALLER.md`](file:///c:/ProyectoE/bikers/docs/FASE_09_1_PROPUESTA_AJUSTES_COMERCIALES_TALLER.md).

Principios garantizados sin alteración de la arquitectura existente:
- **Inmutabilidad de la cotización original:** `admin.cotizaciones`, `admin.cotizacion_detalle`, `admin.cotizacion_conversion` y todas las columnas históricas congeladas en Taller (`cantidad_cotizada`, `precio_unitario_cotizado`, `descuento_manual_cotizado`, `descuento_nivel_cotizado`, `cotizacion_detalle_id`, `origen_cotizacion`) permanecen intactas e imposibles de alterar o eliminar físicamente.
- **Trazabilidad supervisada append-only:** Cada exclusión total (`cantidad_nueva = 0`), exclusión parcial (`0 < cantidad_nueva < cantidad_cotizada`) o restauración de alcance (`RESTAURACION_ALCANCE`) exige motivo obligatorio (5 a 1000 caracteres), autorización RBAC específica (`TALLER_AJUSTE_COMERCIAL` + `TALLER_ORDENES.puede_editar`), queda persistida en la bitácora append-only `admin.orden_trabajo_ajuste_comercial` y genera registro en `admin.orden_historial_estado`, `admin.usuario_auditoria` y `admin.usuario_actividad`.
- **Aislamiento y promoción diferida de Propuesta 057:** Todo el DDL/SQL de la migración propuesta `057` y sus scripts de prevalidación, validación, rollback protegido y prueba SQL funcional permanecen **exclusivamente en `scripts/proposals/`**. La base oficial `bikers_dbtest` permanece intacta en **56** migraciones aplicadas, **0** pendientes y **0** alteradas, con comportamiento **fail-closed** (`HTTP 503 ADJUSTMENT_INFRA_NOT_READY` en API y acción deshabilitada en UI).

---

## 2. Propuesta SQL 057 y Validación en Base de Ensayo Independiente

### 2.1 Artefactos SQL generados en `scripts/proposals/`
1. [057_taller_ajustes_comerciales_supervisados.sql](file:///c:/ProyectoE/bikers/scripts/proposals/057_taller_ajustes_comerciales_supervisados.sql)
   - Registra la acción RBAC `TALLER_AJUSTE_COMERCIAL` (`tipo = 'ACCION'`, ruta `/workshop/actions/commercial-adjustment`) en `admin.pantalla_sistema` bajo el módulo `TALLER`, asignando permisos `puede_ver = true, puede_crear = true, puede_editar = true, puede_aprobar = true` únicamente a los roles nominales `'Administrador General'` y `'Administrador de Empresa'` y `false` al resto (cerrado por defecto).
   - Agrega a `admin.orden_servicios` y `admin.orden_productos`:
     - `excluida_alcance` (`BOOLEAN NOT NULL DEFAULT false`)
     - `cantidad_ajustada` (`NUMERIC(10,2)`)
     - `descuento_manual_ajustado` (`NUMERIC(12,2)`)
     - `descuento_nivel_ajustado` (`NUMERIC(12,2)`)
     - `motivo_ajuste_cotizacion` (`TEXT`)
     - `usuario_ajuste_id` (`INTEGER` FK restringida a `admin.usuario`)
     - `fecha_ajuste` (`TIMESTAMPTZ`)
   - Agrega constraints de integridad `chk_os_ajuste_integridad`, `chk_op_ajuste_integridad` y `chk_op_no_consumido_y_excluido` (`NOT (utilizado = true AND excluida_alcance = true)`).
   - Crea la tabla append-only `admin.orden_trabajo_ajuste_comercial` y la función trigger `admin.fn_trg_ajuste_comercial_integridad()`, bloqueando `UPDATE` y `DELETE` (`[INMUTABILIDAD 057]`) y validando empresa, cotización y línea destino en `INSERT`.
   - Evoluciona `admin.fn_trg_ot_linea_cotizada_guard()` manteniendo inmutables los valores `*_cotizado`, `precio_unitario`, `activo` y bloqueando `DELETE`, permitiendo mutar únicamente alcance/descuentos ajustados cuando `app.taller_ajuste_supervisado = 'AUTHORIZED'`, el motivo tiene al menos 5 caracteres y (para repuestos) `OLD.utilizado = false`.
2. [prevalidate_migration_057.sql](file:///c:/ProyectoE/bikers/scripts/proposals/prevalidate_migration_057.sql) — verifica 054/055/056 aplicadas, ausencia previa de objetos 057 y presencia de módulo `TALLER` y roles nominales activos.
3. [validate_migration_057.sql](file:///c:/ProyectoE/bikers/scripts/proposals/validate_migration_057.sql) — valida `TALLER_AJUSTE_COMERCIAL`, matriz cerrada para no administradores, las 14 columnas nuevas, la tabla de bitácora y al menos 5 triggers activos.
4. [rollback_057_taller_ajustes_comerciales_supervisados.sql](file:///c:/ProyectoE/bikers/scripts/proposals/rollback_057_taller_ajustes_comerciales_supervisados.sql) — **rollback protegido**: bloquea (`[ROLLBACK 057 BLOQUEADO]`) si existen registros en `admin.orden_trabajo_ajuste_comercial`; cuando no existen, restaura exactamente `fn_trg_ot_linea_cotizada_guard()` de la migración 054 y elimina columnas, tabla y permiso RBAC 057.
5. [test_cotizaciones_057_funcional.sql](file:///c:/ProyectoE/bikers/scripts/proposals/test_cotizaciones_057_funcional.sql) — prueba transaccional (`BEGIN ... ROLLBACK`) sobre `fn_trg_ot_linea_cotizada_guard()`, bloqueo de modificación de `cantidad_cotizada`, `descuento_manual_cotizado`, `descuento_nivel_cotizado` y `precio_unitario_cotizado`, bloqueo de ajuste cuando `utilizado = true`, registro append-only y bloqueo de consumo posterior sobre línea excluida.

### 2.2 Resultados observados sobre `bikers_cotizaciones_qa_final_rehearsal`
BD de ensayo clonada desde `bikers_dbtest` (`pg_dump`/`pg_restore`: 98 tablas, 48 secuencias, 56 migraciones, 0 cotizaciones, 176 facturas, 138 órdenes):
- `[02 PREVAL OK] Prerrequisitos verificados para TALLER_AJUSTE_COMERCIAL, extensión de OT y admin.orden_trabajo_ajuste_comercial.`
- `[03 APPLY 057 OK]`
- `[04 VALIDATE 057 OK] Acción RBAC (pantalla_id=49), 14 columnas en OT, bitácora y triggers validados correctamente.`
- `[05 FUNC SQL TEST OK] Triggers 054/057, bitácora append-only y protección ante consumo excluido verificados.`
- `[06 PROTECTED ROLLBACK BLOCK OK]` — bloqueó rollback cuando existió registro histórico en `admin.orden_trabajo_ajuste_comercial`.
- `[07 CLEAN ROLLBACK + PREVAL OK]` — revirtió a exactamente 98 tablas y volvió a superar prevalidación 057.
- `[08 RE-APPLY 057 ON REHEARSAL OK]` (`pantalla_id=50`).
- `[09 BIKERS_DBTEST UNTOUCHED OK]` — `bikers_dbtest` preservada intacta (`migrations=56`, `tables=98`, `cotizaciones=0`).

---

## 3. Implementación Backend e Integración con Taller, Inventario y Facturación

### 3.1 Servicio transaccional y endpoint dedicado
- [workOrderCommercialAdjustmentService.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/workOrderCommercialAdjustmentService.ts):
  - `checkWorkOrderAdjustmentInfraReady()` y `authorizeWorkOrderAdjustmentRequest()`: verificación dinámica de esquema 054/057 y RBAC compuesto (`TALLER_ORDENES` + `TALLER_AJUSTE_COMERCIAL`), retornando `503 ADJUSTMENT_INFRA_NOT_READY` cuando 057 no está instalada.
  - `getWorkOrderCommercialOverview()`: calcula en precisión exacta `BigInt` escala 2 (`parseDecimalToScale2Exact`, `roundBigIntHalfAwayFromZero`, `scaled2ToSafeNumber`) el resumen comparativo (`importe_original_cotizado_lineas`, `ajustes_autorizados_neto`, `conceptos_cotizados_alcance_vigente`, `conceptos_cotizados_ejecutados_facturables`, `productos_cotizados_pendientes_consumo`, `conceptos_adicionales_vigentes`, `descuentos_vigentes`, `impuesto_vigente`, `total_orden_vigente`, `total_final_a_facturar`, indicadores `sin_conceptos_en_alcance` y `sin_conceptos_facturables`, más `tratamiento_comercial_requerido`) y recupera `historial_ajustes`.
  - `executeWorkOrderCommercialAdjustment()`:
    - Adquiere bloqueo canónico `FOR UPDATE OF ot` primero (prevención de deadlocks), verifica aislamiento multiempresa (`404 NOT_FOUND`), orden de origen cotizado (`409 OT_NO_ES_COTIZADA`) y bloquea si `facturado = true`, `estado = ENTREGADA` o si existe factura no anulada en `admin.facturas`.
    - Ordena líneas por `(tipo_linea ASC, linea_id ASC)` y existencias por `(producto_id ASC, almacen_id ASC)`.
    - Para **servicios**: bloquea si existe sesión de cronómetro abierta (`409 SERVICIO_CON_CRONOMETRO_ACTIVO`) o si se intenta excluir totalmente un servicio `COMPLETADO` (`409 SERVICIO_YA_COMPLETADO`).
    - Para **productos**: exige reverso previo cuando `utilizado = true` (`409 PRODUCTO_CON_CONSUMO_ACTIVO`), valida `permite_decimales` de unidad de medida (`422 DECIMALS_NOT_ALLOWED`), libera o restaura únicamente `existencias_producto.cantidad_reservada` en delta neto (validando stock disponible en restauraciones) sin tocar `cantidad_actual`, `costo_promedio` ni `movimientos_inventario`.
    - Recalcula descuentos manuales y de nivel de manera proporcional exacta en `BigInt` (`descuento_manual_ajustado`, `descuento_nivel_ajustado`, preservando intactos los `*_cotizado`).
    - Soporta **sustitución atómica opcional** (`sustitucion`) mediante `reserveProductsForNewWorkOrder()` dentro de la misma transacción, dejando trazabilidad en `orden_productos`.
    - Recalcula totales de OT con `recalculateWorkOrderTotals()`, registra evento en `admin.orden_historial_estado` y registra auditoría vía `recordUserAudit` y `recordUserActivity`.
- [route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/[id]/ajustes-comerciales/route.ts): expone `GET` y `POST` `/api/taller/ordenes/[id]/ajustes-comerciales`.

### 3.2 Ajustes e invariantes en Taller, Inventario y Facturación
- [validateOrderState.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/validateOrderState.ts): `queryIncompleteServicesAndTimers` ignora servicios marcados con `excluida_alcance = true` para permitir el cierre operativo de la orden.
- [recalculateWorkOrderTotals.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/recalculateWorkOrderTotals.ts): excluye servicios, mano de obra asociada y productos con `excluida_alcance = true` en el cálculo de totales de la OT.
- [workshopInventoryReservationService.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/workshopInventoryReservationService.ts): `syncProductsForWorkOrderUpdate` preserva intactas las líneas con `excluida_alcance = true` sin lanzar `QUOTED_LINE_IMMUTABLE` ni intentar doble liberación/eliminación.
- [syncWorkOrderInvoice.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/syncWorkOrderInvoice.ts): excluye líneas `excluida_alcance = true` y utiliza `COALESCE(descuento_*_ajustado, descuento_*_cotizado)`.
- [consumir/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/[id]/productos/[productoId]/consumir/route.ts) y [reversar/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/[id]/productos/[productoId]/reversar/route.ts): bloquean con `409 LINEA_EXCLUIDA_ALCANCE` si la línea tiene `excluida_alcance = true`.
- [productos/[productoId]/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/[id]/productos/[productoId]/route.ts), [servicios/[servicioId]/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/[id]/servicios/[servicioId]/route.ts) y [servicios/[servicioId]/productos/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/[id]/servicios/[servicioId]/productos/route.ts): bloquean modificaciones, acciones operativas, agregados de repuestos o eliminaciones físicas sobre líneas cotizadas/excluidas (`409 LINEA_EXCLUIDA_ALCANCE` / `409 QUOTED_LINE_IMMUTABLE`).
- [ordenes/[id]/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/[id]/route.ts):
  - `GET`: expone `es_orden_cotizada`, `cotizacion_codigo`, campos 054/057 por línea, `commercial_overview` y `permisos.puede_ajustar_comercial`.
  - `autoConsumirRepuestosPendientes`: excluye productos con `excluida_alcance = true` (`AND COALESCE(op.excluida_alcance, false) = false`) para evitar auto-consumo al pasar a `LISTA_ENTREGA` o `ENTREGADA`.
  - `PUT` (`MARCAR_LISTA_ENTREGA` y `ENTREGADA`): bloquea con `409 OT_SIN_CONCEPTOS_FACTURABLES` si la orden cotizada/ajustada queda con cero conceptos activos facturables.
- [billingService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/billingService.ts):
  - En `crearFactura` y `getOrCreateInvoiceForWorkOrder`, excluye líneas `excluida_alcance = true` y utiliza `COALESCE(descuento_manual_ajustado, descuento_manual_cotizado)` y `COALESCE(descuento_nivel_ajustado, descuento_nivel_cotizado)`.
  - Activa el contexto fiscal de OT cotizada con `if (otQuotedContext)` incluso si todas las líneas cotizadas fueron excluidas/sustituidas dejando solo adicionales (`importesCongelados = hasQuotedOtLines && !hasNonQuotedLines`), preservando `porciento_impuesto_cotizado`.
  - Bloquea `409 / OT_SIN_CONCEPTOS_FACTURABLES` si una OT cotizada o con exclusiones queda con `0` conceptos facturables en lugar de generar línea dummy `RD$ 0.00`.
  - En `getOrCreateInvoiceForWorkOrder`, adquiere bloqueo `FOR UPDATE OF ot` antes que `FOR UPDATE OF f` para mantener orden de bloqueo consistente frente a concurrencia.
- [taller/facturacion/ordenes/[id]/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/facturacion/ordenes/[id]/route.ts), [facturacion/ordenes-facturables/route.ts](file:///c:/ProyectoE/bikers/src/app/api/facturacion/ordenes-facturables/route.ts) y [facturacion/facturas/route.ts](file:///c:/ProyectoE/bikers/src/app/api/facturacion/facturas/route.ts): filtran líneas excluidas, marcan `puede_facturarse = false` ante cero conceptos facturables y propagan `409 OT_SIN_CONCEPTOS_FACTURABLES`.

---

## 4. Interfaz de Usuario en Taller

- [WorkOrderCommercialScopeSection.jsx](file:///c:/ProyectoE/bikers/src/components/workshop/WorkOrderCommercialScopeSection.jsx):
  - Visible exclusivamente cuando la OT proviene de cotización (`origen_cotizacion_id != null`).
  - Muestra alerta de bloqueo cuando la orden queda sin conceptos ejecutados ni facturables.
  - Despliega resumen comparativo: **Cotizado Original**, **Ajustes Autorizados**, **Cotizado Vigente**, **Adicionales Taller**, **Descuentos e ITBIS** y **Total Final A Facturar**.
  - Lista el alcance por línea cotizada (`VIGENTE`, `PARCIAL`, `EXCLUIDO`), muestra indicación de `"Reversar primero"` sobre repuestos consumidos y renderiza la bitácora auditable histórica.
  - Incluye modal portal (`AdjustmentModalShell`) para autorizar exclusión total, ajuste parcial o restauración con motivo obligatorio y sustitución atómica opcional de repuesto consultando inventario por almacén.
- [WorkOrderDetailView.jsx](file:///c:/ProyectoE/bikers/src/components/workshop/WorkOrderDetailView.jsx): integra el panel comparativo, deshabilita `MARCAR LISTA PARA ENTREGA` y `ENTREGAR A CLIENTE` ante `sin_conceptos_en_alcance` / `sin_conceptos_facturables`, excluye servicios `excluida_alcance` del conteo de servicios incompletos e identifica ítems excluidos en el Resumen Financiero.
- [WorkOrderServicesView.jsx](file:///c:/ProyectoE/bikers/src/components/workshop/WorkOrderServicesView.jsx): muestra insignias `COTIZADO` y `EXCLUIDO DEL ALCANCE`, atenúa/tacha ítems excluidos y deshabilita acciones operativas (`INICIAR`, `PAUSAR`, `FINALIZAR`, editar, eliminar, reversar) sobre conceptos excluidos o cotizados protegidos.

---

## 5. Evidencias de Pruebas, Concurrencia y Estabilidad Técnica

### 5.1 Suite focalizada Fase 09.3 (`bikers_cotizaciones_qa_final_rehearsal` + probe read-only en `bikers_dbtest`)
Ejecución verificada tras la última edición de código (`node scratch/phase093_focused_suite.js`, exit code `0`):
- `[00]` Infraestructura 057: `ready=true` en `bikers_cotizaciones_qa_final_rehearsal` y `ready=false` (**fail-closed**) en `bikers_dbtest`.
- `[01]` Conversión Cotización → OT (`COT-1-202612-5` → `OT #562`): reserva inicial verificada (`+3` P1, `+2` P2).
- `[02]` Seguridad y validación: `401` sin sesión, `403` rol `Operador` sin `TALLER_AJUSTE_COMERCIAL`, `404` usuario Admin de otra empresa (`empresa_id=2`), `400` motivo corto, `422` exceso sobre `cantidad_cotizada` y `422` decimal en unidad entera.
- `[03]` Servicios: bloqueo con cronómetro activo (`409 SERVICIO_CON_CRONOMETRO_ACTIVO`), exclusión total (`S2` → `0`) bloqueando ejecución y agregado de repuestos posteriores (`409`), ajuste parcial (`S1` `2→1` con prorrateo exacto `40→20`), y restauración (`1→2→1`).
- `[04]` Repuestos e inventario: bloqueo tras `/consumir` (`409 PRODUCTO_CON_CONSUMO_ACTIVO`), desbloqueo tras `/reversar`, exclusión parcial `P1` (`3→1` con prorrateo `25→8.33` exacto y liberación `-2` reserva), sustitución atómica `P2` (`2→0`, liberación `-2`) + repuesto sustituto (`+2` reserva), bloqueo manual `/consumir` sobre `P2` excluido (`409 LINEA_EXCLUIDA_ALCANCE`), y confirmación DB `[INMUTABILIDAD 057]` al intentar `DELETE` sobre bitácora.
- `[05]` Facturación mixta e inmutabilidad: adición de servicio extra, transición a `LISTA_ENTREGA` omitiendo `S2` excluido y **sin auto-consumir** `P2` excluido; emisión de factura `#184` (`total=6220.57`, 4 líneas ejecutadas, ITBIS `18%`, `P1` prorrateado `8.33`, `importes_congelados=false`); cabecera y detalle de cotización origen intactos; ajuste post-facturación bloqueado (`409`).
- `[06]` Cero facturables y sustitución en 2 pasos: exclusión 100% cotizada bloqueó `MARCAR_LISTA_ENTREGA` (`409 OT_SIN_CONCEPTOS_FACTURABLES`); tras agregar servicio adicional, facturación completada solo con la línea adicional preservando ITBIS `18%`.
- `[07]` Atomicidad ante fallo de stock en sustitución (`409 STOCK_INSUFICIENTE`): 0 fugas de reserva y 0 filas en bitácora.
- `[08]` Concurrencia real en 2 procesos OS (`phase093_focused_suite.js` vs `phase093_concurrency_worker.js` sincronizados): exactamente 1 ganador y 1 rechazo determinista (`main=200`, `worker=409`), sin violación de invariantes.

### 5.2 Regresión funcional de flujos existentes (`H-01`) con Propuesta 057 aplicada
Reinicio limpio de `bikers_cotizaciones_qa_final_rehearsal` + `057` seguido de `node scratch/phase091_validate_h01_billing_workshop.js` (exit code `0`):
- `H-01 REVALIDATION RESULT: PASS`: factura directa `#182` (`SAL_VENTA=832`, `DEV_VENTA=[833]`), cotización a factura `#183`, OT cotizada sin ajustes `#184` (`importes_congelados=true`), OT directa `#185` (`syncWorkOrderInvoice`), 4 facturas + 2 sync concurrentes (`23505=0`) y rollback limpio (`0` huérfanos).

### 5.3 Verificación final de TypeScript, ESLint, Build, HTTP Live (fail-closed) y `bikers_dbtest`
1. `npx tsc --noEmit`: **0 errores** (exit code `0`).
2. `npx eslint` sobre los 16 archivos nuevos y refactorizados principales de Fase 09.3 (`workOrderCommercialAdjustmentService.ts`, `ajustes-comerciales/route.ts`, `WorkOrderCommercialScopeSection.jsx`, `recalculateWorkOrderTotals.ts`, `workshopInventoryReservationService.ts`, `syncWorkOrderInvoice.ts`, `billingService.ts`, `ordenes/[id]/route.ts`, `consumir/route.ts`, `reversar/route.ts`, `productos/[productoId]/route.ts`, `servicios/[servicioId]/route.ts`, `servicios/[servicioId]/productos/route.ts`, `taller/facturacion/ordenes/[id]/route.ts`, `ordenes-facturables/route.ts`, `facturas/route.ts`): **0 errores y 0 advertencias** (exit code `0`).
3. `npx eslint` sobre los 3 archivos legados tocados (`validateOrderState.ts`, `WorkOrderDetailView.jsx`, `WorkOrderServicesView.jsx`): exit code `1` únicamente por hallazgos preexistentes en líneas no modificadas (**3** errores preexistentes `@typescript-eslint/no-explicit-any` en `validateOrderState.ts` líneas 7, 97 y 149; **21** warnings preexistentes de variables/hooks no usadas en `WorkOrderDetailView.jsx` y **10** warnings preexistentes en `WorkOrderServicesView.jsx`; **0** errores nuevos introducidos).
4. `npm run build` (ejecutado tras limpiar `.next` fuera de sandbox por restricción de junction point de Turbopack en Windows): exit code `0`, compilación completa en `19.2s`, TypeScript en `18.0s`, **60/60** rutas/páginas generadas incluyendo `├ ƒ /api/taller/ordenes/[id]/ajustes-comerciales`.
5. Prueba HTTP live sobre `next start` contra `bikers_dbtest` (`127.0.0.1:3093`):
   - `GET /work-orders` y `GET /quotes`: HTTP `307`.
   - `GET /api/taller/ordenes/1/ajustes-comerciales` sin sesión: HTTP `401`.
   - Sesión autenticada en `bikers_dbtest`: `GET /api/taller/ordenes/[id]` con `permisos.puede_ajustar_comercial=false`, `permisos.infra_ajustes_ready=false`; `GET /ajustes-comerciales` HTTP `200` (`infra_ready=false`); `POST /ajustes-comerciales` HTTP **`503`** (`ADJUSTMENT_INFRA_NOT_READY`), confirmando limpieza posterior de sesión transitoria (`transient_sessions=0`).
6. Estado final de `bikers_dbtest` (`npm run db:test:status` y `npm run db:test:verify`):
   - **56** migraciones aplicadas (`001` a `056`), **0** pendientes, **0** alteradas.
   - **98** tablas, **48** secuencias, **0** cotizaciones, **176** facturas, **138** órdenes de trabajo.

---

## 6. Pendiente de Autorización del Propietario

La migración **`057_taller_ajustes_comerciales_supervisados.sql`** permanece exclusivamente en `scripts/proposals/` sin promover a `migrations/` ni aplicar sobre `bikers_dbtest`. La funcionalidad completa de ajustes comerciales supervisados en `bikers_dbtest` quedará habilitada en cuanto el propietario autorice expresamente promover y ejecutar la migración `057`.
