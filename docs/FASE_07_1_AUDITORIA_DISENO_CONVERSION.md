# FASE 07.1 — AUDITORÍA TÉCNICA Y DISEÑO DE INTEGRACIÓN DE COTIZACIONES CON TALLER Y FACTURACIÓN

**Fecha de Auditoría:** 1 de Diciembre de 2026  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Ambiente Auditado:** Exclusivamente Local, Solo Lectura (`127.0.0.1:5432` — `bikers_dbtest`)  
**Producción / Migraciones / Código Comercial:** **SIN MODIFICACIONES (SUBFASE EXCLUSIVAMENTE DE AUDITORÍA Y DISEÑO)**

---

## 1. OBJETIVO Y ALCANCE

Documentar la auditoría técnica completa de los módulos **Cotizaciones**, **Facturación** y **Taller** y definir la arquitectura definitiva para las dos conversiones autorizadas de una cotización aprobada y vigente:

1. **Conversión directa a Factura (`FACTURA`)** sin recálculo de catálogo ni doble descuento de nivel.
2. **Conversión directa a Orden de Trabajo (`ORDEN_TRABAJO`)** reutilizando el flujo oficial de Taller (recepción vinculada `CONVERTIDA_OT`, reserva de inventario, auditoría y tracking) con trazabilidad completa hasta su facturación futura.

No se modificó código productivo, `billingService.ts`, servicios de Taller, migraciones `050`/`051`/`052` ni datos en `bikers_dbtest` durante esta subfase.

---

## 2. VERIFICACIÓN DEL AMBIENTE (SOLO LECTURA)

| Parámetro | Valor Verificado | Estado |
|---|---|---|
| **Rama Git** | `feature/segurid-crm-taller-ajustes-validaciones` | Confirmado |
| **Flags de aislamiento** | `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false` | Intactas |
| **Conexión efectiva** | `bikers_dbtest` / `bikers_test` en `127.0.0.1/32:5432` (PostgreSQL `18.6`) | Confirmado |
| **Esquema `admin`** | `97` tablas, `47` secuencias, `9` funciones, `7` triggers | Confirmado |
| **Migraciones (`npm run db:test:status`)** | `52` aplicadas/baseline, `0` pendientes, `0` alteradas | Confirmado |
| **Registros de Cotizaciones** | `0` cotizaciones, `0` envíos email, numerador ID `17` (`COT`, `ultimo_numero=0`) | Intacto |

---

## 3. AUDITORÍA DEL MODELO DE COTIZACIONES

### 3.1 Estructuras Reales Auditadas (`migrations/050`, `051`, `052`)
* **`admin.cotizaciones`:** `cotizacion_id` (`PK`), `(empresa_id, cotizacion_id)` (`UNIQUE`), `(empresa_id, codigo_cotizacion)` (`UNIQUE`), `cliente_id` (`NOT NULL`), `bicicleta_id` (`NULL`), `estado_cotizacion_id`, `fecha_emision`, `fecha_vencimiento`, `subtotal_bruto`, `descuento_manual`, `descuento_nivel`, `descuento_total`, `base_imponible`, `porciento_impuesto`, `impuesto_total`, `total`, `nivel_cliente_id`, `porciento_descuento_servicio`, `porciento_descuento_producto`, `snapshot_cliente`, `snapshot_empresa`, `terminos_condiciones`, `observaciones_cliente`, `nota_interna`.
* **`admin.cotizacion_detalle`:** `tipo_linea` (`PRODUCTO` | `SERVICIO`), `producto_id`, `tipo_servicio_id`, `almacen_id`, `codigo`, `descripcion`, `cantidad`, `precio_unitario`, `costo_unitario`, `importe_bruto`, `descuento_manual`, `descuento_nivel`, `descuento_total`, `subtotal_neto`, `orden_visual`.
* **`admin.cotizacion_conversion`:**
  * Llaves únicas 1:1: `uq_cotizacion_conversion_cotizacion (cotizacion_id)`, `uq_cotizacion_conversion_factura (factura_id)`, `uq_cotizacion_conversion_orden (orden_trabajo_id)`.
  * Exclusión mutua (`chk_cotizacion_conversion_tipo`): `(FACTURA ∧ factura_id NOT NULL ∧ orden_trabajo_id IS NULL)` XOR `(ORDEN_TRABAJO ∧ orden_trabajo_id NOT NULL ∧ factura_id IS NULL)`.
  * FK compuesta multiempresa `fk_cotizacion_conversion_empresa_cotizacion` → `admin.cotizaciones(empresa_id, cotizacion_id) ON DELETE RESTRICT`, `factura_id` (`ON DELETE RESTRICT`), `orden_trabajo_id` (`ON DELETE RESTRICT`).
* **`admin.cotizacion_historial`:** append-only estricto por `trg_cotizacion_historial_inmutable`. Soporta `tipo_evento = 'CONVERSION'`.

### 3.2 Regla Crítica de Orden de Ejecución entre Triggers (`050_modulo_cotizaciones.sql`)
* `trg_cotizacion_conversion_integridad` (`BEFORE INSERT/UPDATE/DELETE` en `cotizacion_conversion`):
  * Rechaza `UPDATE`/`DELETE`.
  * Exige que la cotización referenciada esté actualmente en estado **`APROBADA`** y con `clock_timestamp() <= fecha_vencimiento`.
  * Valida pertenencia multiempresa del documento destino (`facturas.empresa_id = NEW.empresa_id` o `ordenes_trabajo -> clientes.empresa_id = NEW.empresa_id`).
* `trg_cotizaciones_proteccion` (`BEFORE UPDATE` en `cotizaciones`):
  * Para transicionar `APROBADA → CONVERTIDA`, exige `clock_timestamp() <= OLD.fecha_vencimiento` **y que ya exista** la fila correspondiente en `admin.cotizacion_conversion`.
  * Impide modificar campos comerciales una vez que la cotización salió de `BORRADOR`.

**Conclusión de Factibilidad Transaccional:** El modelo de Cotizaciones **sí soporta completar la conversión y pasar a `CONVERTIDA` dentro de una única transacción PostgreSQL**, siempre que se respete este orden exacto bajo lock pesimista (`SELECT ... FOR UPDATE` en `admin.cotizaciones`):
1. Bloquear cotización (`FOR UPDATE`) y verificar `APROBADA`, vigencia activa (`now <= fecha_vencimiento`) y ausencia en `cotizacion_conversion`.
2. Crear el documento destino (`Factura` u `Orden de Trabajo + Recepción`) utilizando el mismo `PoolClient`.
3. `INSERT INTO admin.cotizacion_conversion` (mientras `cotizaciones` aún figura `APROBADA`).
4. `UPDATE admin.cotizaciones SET estado_cotizacion_id = <CONVERTIDA>, usuario_modificacion = $1, fecha_modificacion = clock_timestamp()`.
5. `INSERT INTO admin.cotizacion_historial` (`CONVERSION`).
6. `COMMIT`.

---

## 4. AUDITORÍA DEL MÓDULO DE FACTURACIÓN

### 4.1 Flujo y Tablas Reales (`src/lib/billing/billingService.ts` y `/api/facturacion/facturas`)
* **Tablas involucradas:** `admin.facturas`, `admin.detalle_factura`, `admin.pagos`, `admin.tipo_factura` (`1=FCF`, `2=FC`, `3=COT`, `4=NC`), `admin.tipo_pago` (`1=EFECTIVO`, `2=TARJETA`, `3=TRANSFERENCIA`, `4=CHEQUE`, `5=CREDITO`), `admin.productos`, `admin.existencias_producto`, `admin.movimientos_inventario`, `admin.tipo_movimiento_inventario` (`SAL_VENTA`), `admin.almacenes`, `admin.codigo_sistema` (ID `14` Factura `FAC`; ID `15` Salida Venta `SV`), `admin.clientes`, `admin.nivel_cliente`, `admin.detalle_factura_movimiento`, `admin.regla_reversion_movimiento`.
* **Comprobantes fiscales y CxC:** No existen tablas separadas de secuencias NCF DGII ni módulo independiente de Cuentas por Cobrar. La distinción fiscal se maneja por `tipo_factura_id` (`FCF` o `FC`) y la venta a crédito se persiste directamente en `admin.facturas` (`condicion_venta='CREDITO'`, `estado='PENDIENTE'`, `monto_pagado=0`, `balance_pendiente=total_factura`, `fecha_vencimiento` opcional, `0` registros en `admin.pagos`).
* **Estados válidos de factura (`facturas_estado_ck`):** `PENDIENTE`, `EMITIDA`, `PAGADA`, `ANULADA`.
* **Transacción externa (`externalClient`):** `crearFactura(input, externalClient?: PoolClient)` **sí acepta `externalClient`** (`isInternalTransaction = !externalClient`), adquiere `pg_advisory_xact_lock(7005)` y no ejecuta `BEGIN`/`COMMIT`/`ROLLBACK` ni `release()` cuando es invocada dentro de una transacción externa. Invoca `ensureReversalTraceabilitySchema(client)` al inicio de la ejecución.

### 4.2 Brechas Críticas Detectadas al Reutilizar `crearFactura` Directamente
1. **Doble descuento de nivel / recalculo contra perfil actual (`billingService.ts` líneas 402–532):**
   `crearFactura` siempre consulta el `nivel_cliente_id` **actual** del cliente en `admin.clientes` y vuelve a aplicar porcentajes actuales de `admin.nivel_cliente` sobre `lineaBase = lineaBruto - descManual`. Si se le pasan líneas provenientes de una cotización aprobada, **aplicaría el descuento de nivel por segunda vez** o alteraría los importes si el nivel del cliente cambió tras la aprobación.
2. **Deriva de redondeo IEEE-754 vs PostgreSQL `NUMERIC`:**
   `quoteCalculation.ts` calcula en enteros escalados `BigInt` (`roundBigIntHalfUp`), equivalente bit a bit a PostgreSQL `ROUND(x, 2)`. En cambio, `billingService.ts` usa `parseFloat((...).toFixed(2))` sobre flotantes JS (ej. `100.05 * 0.10 = 10.005 -> "10.00"` vs `10.01` en Cotizaciones/SQL), pudiendo generar diferencias de `RD$ 0.01`.
3. **Detalle de inventario en `VENTA_DIRECTA`:** En `crearFactura`, las líneas `PRODUCTO` generan movimiento físico `SAL_VENTA` vía `registrarMovimientoInventario` (con locks ordenados `producto_id ASC, almacen_id ASC`) y exigen `almacen_id` por línea y existencia disponible suficiente (`STOCK_INSUFICIENTE` `409`); las líneas `SERVICIO` no generan movimiento de inventario.

---

## 5. AUDITORÍA DEL MÓDULO DE TALLER

### 5.1 Flujo y Tablas Reales (`POST /api/taller/ordenes/crear-directa` y `receptionOrderService.ts`)
* **Tablas involucradas:** `admin.recepciones`, `admin.estado_recepcion` (`CONVERTIDA_OT`), `admin.ordenes_trabajo`, `admin.estado_orden_trabajo` (`RECIBIDA`), `admin.prioridad_orden_trabajo` (`BAJA`/`NORMAL`/`ALTA`/`URGENTE`), `admin.orden_servicios`, `admin.estado_orden_servicio` (`PENDIENTE`), `admin.estado_aprobacion` (`NO_REQUIERE` / `APROBADO`), `admin.orden_productos`, `admin.existencias_producto` (`cantidad_reservada`), `admin.orden_historial_estado`, `admin.orden_tracking`, `admin.auditoria_usuario`, `admin.bicicletas`, `admin.bicicleta_componentes`, `admin.almacenes`, `admin.clientes`, `admin.tipo_servicio`.
* **Obligatoriedad de Recepción y campos requeridos en PostgreSQL:**
  * En `admin.ordenes_trabajo`, **`recepcion_id` es `NOT NULL`** con FK obligatoria a `admin.recepciones` (igualmente **`bicicleta_id` es `NOT NULL`**). Por tanto, generar una OT válida **siempre requiere una recepción vinculada en estado `CONVERTIDA_OT`**, siguiendo el flujo oficial `crear-directa` (`is_direct_work_order`) sin crear recepciones artificiales sin vínculo ni omitir auditoría/historial/tracking.
  * `executeReceptionWithWorkOrder` exige al menos `1` servicio (`SERVICES_REQUIRED`), `cliente_id`, `bicicleta_id` perteneciente al cliente y almacén activo para cada producto (si la empresa posee `>1` almacén activo, `resolveDefaultWarehouse` exige selección explícita con `400 ALMACEN_REQUERIDO`).

### 5.2 Brechas Críticas Detectadas en Taller
1. **Ausencia de soporte para `externalClient?: PoolClient` (`receptionOrderService.ts`):**
   `executeReceptionWithWorkOrder` ejecuta lecturas previas fuera de transacción y abre su propia `withTransaction(...)` interna; además dispara `sendWelcomeNotification` inmediatamente después de su commit. No puede integrarse atómicamente con `cotizacion_conversion` ni revertirse si falla el paso a `CONVERTIDA` sin refactorizarlo en Fase 07.2 para aceptar `externalClient` y diferir `recordUserActivity` / `sendWelcomeNotification` hasta confirmar el `COMMIT` global.
2. **Limitaciones de `executeReceptionWithWorkOrder` respecto a líneas de Cotización:**
   * `orden_servicios` en `receptionOrderService.ts` (línea 789) fija `cantidad = 1` y no inserta `valor_descuento` ni `porcentaje_descuento` (`subtotal = precio_unitario`), aunque las columnas `cantidad`, `porcentaje_descuento` y `valor_descuento` **sí existen** en `admin.orden_servicios` y `admin.orden_productos`.
   * En flujo directo actual (`is_direct_work_order = true`), `mecanico_id` y `fecha_prometida` se fuerzan a `null`.
   * `reserveProductsForNewWorkOrder` inserta `orden_productos` sin `valor_descuento` e incrementa `cantidad_reservada` en `existencias_producto` (sin `movimientos_inventario`).
3. **Diferencia tributaria y riesgo de doble descuento al facturar posteriormente la OT:**
   * `recalculateWorkOrderTotals.ts` calcula la OT **sin ITBIS** (`impuesto = 0.00`).
   * Cuando la OT pasa a `LISTA_ENTREGA` y se factura vía `billingService.crearFactura({ orden_trabajo_id })`, Facturación lee `cantidad`, `precio_unitario`, `valor_descuento` y `subtotal` desde `orden_servicios`/`orden_productos`, y **vuelve a aplicar** `nivel_cliente` e `impuesto` del cliente. Si `orden_servicios`/`orden_productos` ya llevaban `valor_descuento = descuento_manual + descuento_nivel`, al facturar la OT se duplicaría el descuento de nivel salvo que el origen de OT cotizada preserve sus importes/reglas.

---

## 6. COMPARATIVA MONETARIA Y POLÍTICA DE PRESERVACIÓN (SECCIÓN 8)

| Concepto | `quoteCalculation.ts` (Cotizaciones) | `billingService.ts` (Facturación) | `receptionOrderService.ts` / `recalculateWorkOrderTotals.ts` (Taller) |
|---|---|---|---|
| **Motor numérico** | Enteros escalados `BigInt` (`roundBigIntHalfUp`, Half-Away-From-Zero) = PostgreSQL `NUMERIC` | Flotante binario JS `parseFloat((x).toFixed(2))` | `Math.round(x * 100) / 100` en ingreso; SQL `ROUND(..., 2)` en recálculo |
| **Precisión en `.005`** | Exacto (`100.05 * 10% = 10.01`) | Riesgo de desvío `RD$ 0.01` (`10.005 -> 10.00`) | JS `Math.round` / SQL `ROUND` en recálculo |
| **Descuentos soportados** | `descuento_manual` + `descuento_nivel` diferenciado congelado | `descuento` (manual) + recálculo dinámico del nivel actual | `valor_descuento` por línea (usado en edición, omitido al crear recepción) |
| **ITBIS** | `ROUND(base_imponible * pct / 100, 2)` en cabecera | `parseFloat((subtotalNeto * pct / 100).toFixed(2))` en cabecera | `0.00` durante OT; calculado al facturar la OT |

**Política obligatoria de preservación para Fase 07.2:**
* Las cantidades, productos, servicios, descripciones, precios unitarios, `descuento_manual`, `descuento_nivel`, `base_imponible`, `porciento_impuesto`, `impuesto_total` y `total` se leen **exclusivamente desde PostgreSQL** (`admin.cotizaciones` y `admin.cotizacion_detalle` bloqueadas `FOR UPDATE`).
* Nunca se recalculan precios desde el catálogo ni se vuelve a consultar `admin.nivel_cliente` para la conversión directa a Factura.
* En `billingService.ts`, para conversión desde cotización (Fase 07.2), implementar un modo explícito controlado server-side (`preservarImportesCotizacion` / bypass de recálculo de nivel + uso directo de importes exactos validados en `cotizaciones`/`cotizacion_detalle`), rechazando la conversión si por cualquier restricción del destino los totales no pudieran conservarse íntegros.

---

## 7. MATRIZ RBAC Y DISPONIBILIDAD ACTUAL (SECCIÓN 7)

Permisos reales vigentes en `bikers_dbtest`:
* **Cotizaciones:** Roles `1` (Admin General), `2` (Admin Empresa) y `3` (Supervisor Comercial) poseen `puede_aprobar` y `puede_cerrar`.
* **Facturación (`FACTURACION_NUEVA.puede_crear`):** Solo Roles `1` y `2` poseen `puede_crear=true` (`Supervisor Comercial` tiene `puede_crear=false`).
* **Taller (`TALLER_ORDENES.puede_crear` y `TALLER_RECEPCIONES.puede_crear`):** Solo Roles `1` y `2` poseen `puede_crear=true` (`Supervisor Comercial` tiene `puede_crear=false`).
* **Brecha RBAC:** No existe un permiso específico independiente para convertir cotizaciones. Reutilizar `puede_editar` o `puede_aprobar` violaría el principio de mínimo privilegio.

**Diseño RBAC Propuesto (Migración `053` en Fase 07.2):**
1. Registrar dos acciones RBAC ocultas en Sidebar (`tipo='ACCION'`, preservadas por `navigationSync.ts`) bajo `COTIZACIONES`:
   * `COTIZACIONES_CONVERTIR_FACTURA` (`/quotes/actions/convert-invoice`)
   * `COTIZACIONES_CONVERTIR_ORDEN` (`/quotes/actions/convert-work-order`)
2. Otorgar inicialmente `puede_ver=true, puede_crear=true` únicamente a Roles `1` (Administrador General) y `2` (Administrador de Empresa) — coherente con quienes ya poseen capacidad de emisión en los módulos destino; Roles `3..11` en `false` (configurable desde el módulo de Seguridad o mediante `usuario_permiso_personalizado`).
3. Exigir en servidor **autorización compuesta (Fail-Closed)**:
   * **A Factura:** sesión activa + empresa autorizada + módulo `COTIZACIONES` + `COTIZACIONES_DETALLE.puede_ver` + `COTIZACIONES_CONVERTIR_FACTURA.puede_crear` + `FACTURACION_NUEVA.puede_crear`.
   * **A Orden de Trabajo:** sesión activa + empresa autorizada + módulo `COTIZACIONES` + `COTIZACIONES_DETALLE.puede_ver` + `COTIZACIONES_CONVERTIR_ORDEN.puede_crear` + `TALLER_ORDENES.puede_crear`.

---

## 8. DISEÑO FUNCIONAL DE LAS CONVERSIONES (SECCIONES 9 Y 10)

### 8.1 Reglas Comunes Invariantes
* **Precondiciones bloqueantes:** estado `APROBADA`, `clock_timestamp() <= fecha_vencimiento`, cero conversiones previas en `admin.cotizacion_conversion` (`409` en reintentos/doble conversión), usuario activo, empresa activa y autorizada.
* **Exclusividad 1:1:** una cotización se convierte **una sola vez** hacia `FACTURA` **o** hacia `ORDEN_TRABAJO` (nunca ambas directamente). Si va a `ORDEN_TRABAJO`, la futura facturación seguirá el flujo de Taller (`LISTA_ENTREGA` → `getOrCreateInvoiceForWorkOrder`) sin generar una segunda entrada en `cotizacion_conversion`.
* **Idempotencia:** encabezado obligatorio `Idempotency-Key`; bajo `FOR UPDATE` sobre `cotizaciones`, si ya existe fila en `cotizacion_conversion` o el estado ya es `CONVERTIDA`, bloquear con `409` (sin volver a consumir numerador ni duplicar documento).

### 8.2 Conversión a Factura (`POST /api/cotizaciones/[id]/convertir-factura`)
* **Datos transferidos desde DB (solo lectura/congelados):** `empresa_id`, `cliente_id`, todas las líneas (`PRODUCTO`, `SERVICIO`) con `cantidad`, `precio_unitario`, `descuento_manual`, `descuento_nivel`, `subtotal_neto`, `base_imponible`, `porciento_impuesto`, `impuesto_total`, `total`, `nivel_cliente_id` y porcentajes históricos.
* **Campos adicionales exigidos al usuario en UI y API:**
  1. `tipo_factura_id`: obligatorio (`FCF` o `FC`; rechazar `COT` o `NC`).
  2. `condicion_venta`: obligatorio (`CONTADO` o `CREDITO`).
     * Si `CONTADO`: `tipo_pago_id` obligatorio y `monto_recibido` (`>= total` en `EFECTIVO`; sin inventar pagos).
     * Si `CREDITO`: `0` pagos, estado inicial `PENDIENTE`, `balance_pendiente = total`, `fecha_vencimiento` opcional (`>= fecha_factura`).
  3. `almacenes_por_detalle`: `almacen_id` definitivo para toda línea `PRODUCTO` cuyo `almacen_id` en la cotización sea `NULL` (auto-resuelto solo si la empresa tiene exactamente 1 almacén activo). Validar existencia física suficiente (`cantidad_actual - cantidad_reservada >= cantidad`).
  4. `observacion`: opcional (enlazando referencia `Desde Cotización COT-...`).
* **Restricción de numeradores y efectos:** El código `FAC-...` y `SV-...` solo se generan dentro de la transacción ya validada (si falta stock o falla validación, `ROLLBACK` íntegro revierte todo).

### 8.3 Conversión a Orden de Trabajo (`POST /api/cotizaciones/[id]/convertir-orden`)
* **Precondiciones adicionales:** debe contener al menos `1` línea `SERVICIO` (si es solo productos, bloquear con `422` indicando usar conversión a Factura). Debe existir o suministrarse una `bicicleta_id` válida propiedad del `cliente_id` (si `cotizaciones.bicicleta_id` es `NULL`, es obligatorio seleccionarla en el modal; nunca modificar retrospectivamente `admin.cotizaciones.bicicleta_id`).
* **Datos transferidos desde DB:** `cliente_id`, `bicicleta_id`, líneas `SERVICIO` (con `tipo_servicio_id`, `cantidad`, `precio_unitario`, descuentos aprobados), líneas `PRODUCTO` (con `producto_id`, `almacen_id`, `cantidad`, `precio_unitario`, descuentos aprobados) y `observaciones_cliente`.
* **Campos adicionales del usuario en UI y API:**
  1. `bicicleta_id`: obligatorio si `cotizaciones.bicicleta_id` es `NULL`.
  2. `almacenes_por_detalle`: `almacen_id` obligatorio para líneas `PRODUCTO` sin almacén (con verificación atómica de reserva en `existencias_producto`).
  3. `prioridad_id`: opcional (default `NORMAL`).
  4. `mecanico_id` y `fecha_prometida`: opcionales (validados contra mecánicos activos de la empresa).
  5. `observacion_interna_ot`: opcional (sin copiar automáticamente `nota_interna` confidencial si no corresponde).
* **Flujo transaccional único en Fase 07.2:**
  * Refactorizar `executeReceptionWithWorkOrder` para admitir `externalClient?: PoolClient`, respetar `cantidad` y `valor_descuento` por servicio/producto cuando provienen de cotización, y diferir `recordUserActivity` / `sendWelcomeNotification` hasta confirmar el `COMMIT`.
  * Dentro de una sola transacción: crear Recepción (`CONVERTIDA_OT`) → `ordenes_trabajo` (`RECIBIDA`) → `orden_servicios` → `reserveProductsForNewWorkOrder` (`orden_productos` + `cantidad_reservada`, cero salida física) → `orden_historial_estado` → `orden_tracking` → `auditoria_usuario` → `cotizacion_conversion` (`ORDEN_TRABAJO`) → `cotizaciones = CONVERTIDA` → `cotizacion_historial`.
  * Al facturarse la OT en el futuro (al llegar a `LISTA_ENTREGA`), prever un mecanismo explícito para no reaplicar `nivel_cliente` sobre líneas que ya incluyen descuento congelado de cotización.

---

## 9. PLAN DE IMPLEMENTACIÓN RECOMENDADO PARA FASE 07.2

1. **Migración `053` (RBAC Conversiones + Soporte de Presupuestos/Trazabilidad):** registrar `COTIZACIONES_CONVERTIR_FACTURA` y `COTIZACIONES_CONVERTIR_ORDEN` con permisos mínimos para roles `1` y `2` (y evaluación en base de ensayo `bikers_cotizaciones_email_rehearsal` o nueva copia limpia antes de `bikers_dbtest`).
2. **Backend:**
   * Crear `quoteConversionService.ts` y endpoints `POST /api/cotizaciones/[id]/convertir-factura` y `POST /api/cotizaciones/[id]/convertir-orden`.
   * Añadir soporte de modo de importes congelados en `billingService.ts` (evitando doble descuento de nivel y usando precisión decimal exacta) y soporte transaccional `externalClient` en `receptionOrderService.ts` + `cantidad`/`valor_descuento` en servicios/productos de OT.
3. **Frontend (`/quotes/[id]`):** integrar botones condicionales **Convertir a Factura** y **Convertir a Orden de Trabajo** en [QuoteDetailView.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteDetailView.tsx) con modales dedicados para completar almacenes, tipo de factura, condición/pago, bicicleta (si faltaba), prioridad, mecánico y fecha prometida, manteniendo la trazabilidad en [QuoteHistoryTimeline.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteHistoryTimeline.tsx).
