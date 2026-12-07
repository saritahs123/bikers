# FASE 04 — IMPLEMENTACIÓN DEL BACKEND Y APIS COMERCIALES
## MÓDULO DE COTIZACIONES — SISTEMA RIDELAB RD / BIKERS' FORT CORE

**Fecha:** 1 de Diciembre de 2026  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Base de Datos Activa (`bikers_dbtest`):** **INTACTA** (`0` cotizaciones, numerador ID `17` en `0`, `51/51` migraciones aplicadas)  
**Base de Pruebas de Escritura y Concurrencia:** `bikers_cotizaciones_rehearsal` (100% aislada localmente)  
**Producción / AWS / Vercel / PgBouncer / `billingService.ts` / Taller:** **INTACTOS — SIN MODIFICACIONES**

---

## 1. RESUMEN EJECUTIVO

Se completó la implementación integral de la capa backend y los **12 endpoints REST** del módulo de **Cotizaciones**, desacoplados en `src/lib/quotes/` y `src/app/api/cotizaciones/`. Todas las operaciones transaccionales operan bajo PostgreSQL con bloqueo determinístico de filas, validación autoritativa en servidor (precios de catálogo, descuentos diferenciados por nivel de cliente, costos ocultos en respuestas generales, cálculos exactos con `BigInt` compatible bit a bit con `PostgreSQL NUMERIC(14,2) / ROUND`), protección RBAC apoyada en la migración `051` y registro inmutable en `admin.cotizacion_historial`.

Durante la verificación real de concurrencia en `bikers_cotizaciones_rehearsal` se detectó y resolvió un caso sutil de `EvalPlanQual` en PostgreSQL `READ COMMITTED` dentro de `lockCotizacionHeaderForUpdate` (y preventivamente en `procesarVencimientosCotizaciones`), además de priorizar la autorización `401/403` antes del parseo/validación de cuerpo en `authorizeQuoteHttpRequest`.

---

## 2. VERIFICACIÓN DEL AMBIENTE

| Parámetro | Valor Confirmado |
|---|---|
| **Rama Git** | `feature/segurid-crm-taller-ajustes-validaciones` |
| **Ambiente y Aislamiento** | `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_SMS=false`, `ENABLE_EMAIL=false` |
| **PostgreSQL (`bikers_dbtest`)** | `127.0.0.1:5432`, PostgreSQL `18.6`, usuario `bikers_test`, esquema `admin`, `96` tablas |
| **Estado de Migraciones** | `51` aplicadas/baseline, `0` pendientes, `0` alteradas (`npm run db:test:status`) |
| **Módulos / Pantallas RBAC** | `19` módulos (`COTIZACIONES` en `orden=3`), `45` pantallas |
| **Integridad Inicial y Final (`bikers_dbtest`)** | `0` cotizaciones, `0` detalles, numerador ID `17` (`COT`, `202612`) con `ultimo_numero = 0` en empresas `1` y `2` |

---

## 3. ARQUITECTURA DEL BACKEND (`src/lib/quotes/`)

Siguiendo separación estricta de responsabilidades sin concentrar lógica en `route.ts`:
- `quoteErrors.ts`: Errores tipados del dominio (`QuoteError`), mapeo de `SQLSTATE` (`40P01`, `40001`, `23505`, `23503`, `23514`, `P0001`, `P0002`) y sanitización HTTP.
- `quoteTypes.ts`: Contratos e interfaces TypeScript estrictas alineadas a las columnas reales de `050_modulo_cotizaciones.sql`.
- `quoteCalculation.ts`: Motor determinista decimal basado en enteros `BigInt` escalados (`escala 10^2`) y redondeo *Half-Away-From-Zero*.
- `quoteValidation.ts`: Validación estricta por lista blanca (*whitelist*), rechazando campos manipulables (`total`, `subtotal_bruto`, `impuesto_total`, `descuento_nivel`, `costo_unitario`, `usuario_id`, `codigo_cotizacion`, `estado_cotizacion_id`).
- `quotePermissions.ts`: Autorización server-side con `getWorkshopSession`, validación de rol activo, empresa activa, `validateCompanyAccess`, `getModulePermissions` y `getScreenPermissions`.
- `quoteStateMachine.ts`: Matriz de transiciones permitidas (`BORRADOR → EMITIDA/ANULADA`, `EMITIDA → APROBADA/RECHAZADA/VENCIDA/ANULADA`, `APROBADA → CONVERTIDA/ANULADA`), inmutabilidad post-emisión y elegibilidad de conversión por vigencia.
- `quoteRepository.ts`: Consultas PostgreSQL parametrizadas, bloqueos `FOR UPDATE`, llamadas a `admin.generar_codigo_sistema(empresa_id, 17)`, listados paginados sin exposición de `costo_unitario` y catálogos multitenant.
- `quoteService.ts`: Casos de uso transaccionales, orden canónico de locks, reintentos acotados ante `40P01`/`40001`, protección de idempotencia (`Idempotency-Key`), vencimientos automáticos `SISTEMA` y auditoría protegida con `SAVEPOINT`.
- `quoteHttp.ts`: Utilidad compartida para rutas Next.js (`authorizeQuoteHttpRequest`, extracción consistente de `empresa_id` e `Idempotency-Key`, sanitización de errores).

---

## 4. INVENTARIO DE ARCHIVOS CREADOS (FASE 04)

| Archivo | Propósito |
|---|---|
| [quoteErrors.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteErrors.ts) | Errores de dominio y sanitización `SQLSTATE` |
| [quoteTypes.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteTypes.ts) | Contratos TypeScript de entrada, salida y catálogos |
| [quoteCalculation.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteCalculation.ts) | Motor aritmético exacto compatible con `NUMERIC(14,2)` |
| [quoteStateMachine.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteStateMachine.ts) | Máquina de estados y validación de vigencia |
| [quoteValidation.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteValidation.ts) | Validadores de entrada y filtros paginados |
| [quotePermissions.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quotePermissions.ts) | Motor RBAC y aislamiento multitenant |
| [quoteRepository.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteRepository.ts) | Acceso SQL parametrizado y bloqueos `FOR UPDATE` |
| [quoteService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteService.ts) | Orquestación transaccional, vencimientos, historial y concurrencia |
| [quoteHttp.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteHttp.ts) | Adaptador HTTP reutilizable para App Router |
| [cotizaciones/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/route.ts) | `GET /api/cotizaciones` y `POST /api/cotizaciones` |
| [cotizaciones/[id]/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/%5Bid%5D/route.ts) | `GET` y `PATCH /api/cotizaciones/[id]` |
| [cotizaciones/calcular/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/calcular/route.ts) | `POST /api/cotizaciones/calcular` |
| [cotizaciones/catalogos/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/catalogos/route.ts) | `GET /api/cotizaciones/catalogos` |
| [cotizaciones/[id]/emitir/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/%5Bid%5D/emitir/route.ts) | `POST /api/cotizaciones/[id]/emitir` |
| [cotizaciones/[id]/aprobar/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/%5Bid%5D/aprobar/route.ts) | `POST /api/cotizaciones/[id]/aprobar` |
| [cotizaciones/[id]/rechazar/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/%5Bid%5D/rechazar/route.ts) | `POST /api/cotizaciones/[id]/rechazar` |
| [cotizaciones/[id]/anular/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/%5Bid%5D/anular/route.ts) | `POST /api/cotizaciones/[id]/anular` |
| [cotizaciones/[id]/duplicar/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/%5Bid%5D/duplicar/route.ts) | `POST /api/cotizaciones/[id]/duplicar` |
| [cotizaciones/[id]/historial/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/%5Bid%5D/historial/route.ts) | `GET /api/cotizaciones/[id]/historial` |

*(Ningún archivo preexistente de fases anteriores ni `billingService.ts` ni servicios de Taller fue alterado durante la Fase 04.)*

---

## 5. CONTRATOS TYPESCRIPT

Definidos en [quoteTypes.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteTypes.ts) con correspondencia exacta a `050_modulo_cotizaciones.sql`:
- `EstadoCotizacionCodigo`: `'BORRADOR' | 'EMITIDA' | 'APROBADA' | 'RECHAZADA' | 'VENCIDA' | 'CONVERTIDA' | 'ANULADA'`
- Entradas estrictas: `QuoteCreateInputDto`, `QuoteUpdateInputDto`, `QuoteCalculateInputDto`, `QuoteLineInputDto`, `QuoteEmitInputDto`, `QuoteApproveInputDto`, `QuoteReasonActionInputDto`, `QuoteListFilters`
- Salidas segregadas sin costos internos: `QuoteSummaryDto`, `QuoteDetailDto`, `QuoteDetailLinePublicDto`, `CalculatedQuoteTotalsDto`, `CalculatedQuoteLineDto`, `QuoteHistorialItemDto`, `QuoteCatalogsResponseDto`, `QuoteListResponseDto`, `ExpirationProcessResultDto`.

---

## 6. MOTOR DE CÁLCULO (`quoteCalculation.ts`)

1. Parsea `cantidad` (`NUMERIC(12,2)`), `precio_unitario` (`NUMERIC(14,2)`), `descuento_manual` y porcentajes (`NUMERIC(5,2)`) a enteros `BigInt` en escala `100` (`parseStrictDecimal2Scaled`), rechazando `NaN`, `Infinity`, negativos, más de 2 decimales no nulos y desbordamientos.
2. Orden comercial por línea:
   - `importe_bruto = roundHalfUp(cantidad * precio_unitario, 2)`
   - `descuento_manual` validado `<= importe_bruto`
   - `base_linea = importe_bruto - descuento_manual`
   - `descuento_nivel = min(base_linea, roundHalfUp(base_linea * (pct_linea / 100), 2))` usando `porciento_descuento_servicio` para `SERVICIO` y `porciento_descuento_producto` para `PRODUCTO`
   - `descuento_total = descuento_manual + descuento_nivel`, `subtotal_neto = importe_bruto - descuento_total`
3. Consolidación de cabecera:
   - Sumatoria exacta de líneas (`subtotal_bruto`, `descuento_manual`, `descuento_nivel`, `descuento_total`, `base_imponible = subtotal_bruto - descuento_total`)
   - `impuesto_total = roundHalfUp(base_imponible * (porciento_impuesto / 100), 2)`
   - `total = base_imponible + impuesto_total`

No se instaló ninguna dependencia externa.

---

## 7. COMPARACIÓN CON `billingService.ts` Y NOTA PARA FUTURA CONVERSIÓN (FASE 07)

| Aspecto | `billingService.ts` | `quoteCalculation.ts` (Fase 04) |
|---|---|---|
| **Orden de precedencia** | `bruto -> descuento_manual -> descuento_nivel(tipo) -> base -> impuesto -> total` | Idéntico orden de precedencia |
| **Descuentos diferenciados** | `descuento_servicio` / `descuento_producto` solo si `nivel_cliente.activo` | Idéntica regla (`nivel_cliente.activo = true`) |
| **Aritmética de redondeo** | `parseFloat((...).toFixed(2))` (punto flotante IEEE-754) | `BigInt` escalado + `roundBigIntHalfUp` (= PostgreSQL `NUMERIC ROUND`) |
| **Impacto en conversión (Fase 07)** | Ejemplo límite: `0.15 * 6.70 = 1.005` en `.toFixed(2)` da `1.00`, mientras `NUMERIC` y `quoteCalculation.ts` dan `1.01` (`RD$ 0.01`) | Al convertir una cotización aprobada en Factura durante Fase 07, si existe diferencia de `RD$ 0.01` por casos límite de medio centavo en `billingService.ts`, deberá reconciliarse explícitamente o respetarse el snapshot de la cotización conforme a la política fiscal de Fase 07. |

---

## 8. MATRIZ DE AUTORIZACIÓN POR ENDPOINT (`quotePermissions.ts`)

| Endpoint | Operación | Pantalla / Permiso Requerido | Estados Permitidos | Restricciones Adicionales |
|---|---|---|---|---|
| `GET /api/cotizaciones` | `LIST` | `COTIZACIONES_CONSULTA.puede_ver` o `COTIZACIONES_REPORTE.puede_ver` | Todos | Filtro obligatorio `empresa_id = actor.empresa_id`; excluye `costo_unitario` |
| `POST /api/cotizaciones` | `CREATE_DRAFT` | `COTIZACIONES_CREAR.puede_ver && puede_crear` | Crea `BORRADOR` | Rechaza `descuento_manual > 0`, precios manipulados y campos prohibidos |
| `GET /api/cotizaciones/[id]` | `VIEW_DETAIL` | `COTIZACIONES_DETALLE.puede_ver` | Todos | `404` uniforme si pertenece a otra empresa; excluye `costo_unitario` |
| `PATCH /api/cotizaciones/[id]` | `EDIT_DRAFT` | `(DETALLE \| CONSULTA).puede_ver && puede_editar` | Solo `BORRADOR` | Bloquea cabecera antes de detalles; inmutable post-emisión (`409`) |
| `POST /api/cotizaciones/calcular` | `CALCULATE` | `(CREAR.ver && crear)` o `((CONSULTA \| DETALLE).ver && editar)` | N/A (solo lectura) | Precios desde catálogo; nunca guarda cambios |
| `POST /api/cotizaciones/[id]/emitir` | `EMIT` | `(DETALLE \| CONSULTA).puede_ver && puede_editar` | Solo `BORRADOR` (`lineas >= 1`) | Numerador ID `17`, snapshots, `America/Santo_Domingo` + 15d default |
| `POST /api/cotizaciones/[id]/aprobar` | `APPROVE` | `(DETALLE \| CONSULTA).puede_ver && puede_aprobar` | Solo `EMITIDA` vigente | Rechaza si `now > fecha_vencimiento` (`409 QUOTE_EXPIRED`) |
| `POST /api/cotizaciones/[id]/rechazar` | `REJECT` | `(DETALLE \| CONSULTA).puede_ver && puede_cerrar` | Solo `EMITIDA` | Requiere `motivo` (`3..255` caracteres) |
| `POST /api/cotizaciones/[id]/anular` | `CANCEL` | `(DETALLE \| CONSULTA).puede_ver && puede_inactivar` | `BORRADOR`, `EMITIDA`, `APROBADA` | Bloquea `CONVERTIDA`, `RECHAZADA`, `VENCIDA`, `ANULADA`; requiere `motivo` |
| `POST /api/cotizaciones/[id]/duplicar` | `DUPLICATE` | `CREAR.(ver && crear)` y `(DETALLE \| CONSULTA).puede_ver` | Todos dentro de empresa | Nuevo `BORRADOR` con precios/niveles actuales vigentes |
| `GET /api/cotizaciones/[id]/historial` | `VIEW_HISTORY` | `COTIZACIONES_DETALLE.puede_ver` | Todos | Append-only; soporta eventos `USUARIO` y `SISTEMA` |
| `GET /api/cotizaciones/catalogos` | `VIEW_CATALOGS` | `(CREAR.ver && crear)` o `CONSULTA.puede_ver` | N/A | Clientes, bicicletas, almacenes y productos filtrados por empresa; sin costos |

**Capacidades restringidas por defecto (Sección 10):** `VIEW_COSTS` (`can_view_costs = false`) y `APPLY_MANUAL_DISCOUNT` (`can_apply_manual_discount = false`). Hasta aprobar permisos granulares dedicados, cualquier `descuento_manual > 0` devuelve `403 MANUAL_DISCOUNT_NOT_AUTHORIZED` y ningún DTO expone `costo_unitario`, `costo_actual` ni `costo_promedio`.

---

## 9. REGLAS DE NEGOCIO IMPLEMENTADAS

- En `BORRADOR`: `codigo_cotizacion`, `fecha_emision` y `fecha_vencimiento` permanecen `NULL`; sin reservas ni salidas de inventario, facturas, órdenes ni pagos.
- En `EMITIDA`: vigencia predeterminada `15` días (`1..180`) en `America/Santo_Domingo`, snapshots inmutables `snapshot_cliente` y `snapshot_empresa`, y consumo único de `admin.generar_codigo_sistema(empresa_id, 17)` (`COT-empresa_id-YYYYMM-consecutivo`).
- Aprobación de cotización vencida rechazada (`409 QUOTE_EXPIRED`); cotización `APROBADA` que vence posteriormente conserva estado histórico `APROBADA` pero expone `vigencia_expirada: true` y `elegible_para_conversion: false`.
- Duplicación crea un nuevo `BORRADOR` independiente usando precios y descuentos de nivel actuales vigentes y registrando diferencias en `metadatos`.
- Vencimiento automático (`procesarVencimientosCotizaciones`): servicio dedicado con `FOR UPDATE SKIP LOCKED` y `origen_actor = 'SISTEMA'`, `usuario_id = NULL`, sin efectos secundarios dentro de endpoints `GET`. Para automatización futura (Vercel Cron / worker externo autenticado en producción), se invocará este servicio mediante endpoint interno autenticado por secreto dedicado.

---

## 10. DOCUMENTACIÓN Y CONTRATO DE APIS (REFERENCIA PARA FASE 05)

Formato uniforme de error (`400`, `401`, `403`, `404`, `409`, `422`, `500`):
```json
{
  "success": false,
  "error": "STATE_CONFLICT",
  "message": "No se puede emitir una cotización en estado EMITIDA."
}
```

| Endpoint | Request Clave | Response Éxito (`200`/`201`) | Errores Posibles |
|---|---|---|---|
| `GET /api/cotizaciones` | Query: `search`, `codigo_cotizacion`, `cliente_id`, `estado`, `fecha_creacion_desde/hasta`, `fecha_emision_desde/hasta`, `fecha_vencimiento_desde/hasta`, `usuario_creacion`, `page`, `limit` (max 100), `sortBy`, `sortOrder` | `200 { success: true, items: QuoteSummaryDto[], pagination }` | `401`, `403`, `422` |
| `POST /api/cotizaciones` | Header opc: `Idempotency-Key`. Body: `{ cliente_id, bicicleta_id?, dias_vigencia?, porciento_impuesto?, terminos_condiciones?, observaciones_cliente?, nota_interna?, lineas: QuoteLineInputDto[] }` | `201 { success: true, message, cotizacion: QuoteDetailDto }` | `400`, `401`, `403`, `409`, `422` |
| `GET /api/cotizaciones/[id]` | Path param `id` entero positivo | `200 { success: true, cotizacion: QuoteDetailDto }` | `400`, `401`, `403`, `404` |
| `PATCH /api/cotizaciones/[id]` | Body parcial de borrador (mismos campos permitidos que `POST`, sin `empresa_id`) | `200 { success: true, message, cotizacion: QuoteDetailDto }` | `400`, `401`, `403`, `404`, `409`, `422` |
| `POST /api/cotizaciones/calcular` | `{ cliente_id?, porciento_impuesto?, lineas: QuoteLineInputDto[] }` (mínimo 1 línea) | `200 { success: true, totales: CalculatedQuoteTotalsDto, lineas: CalculatedQuoteLineDto[] }` | `400`, `401`, `403`, `422` |
| `POST /api/cotizaciones/[id]/emitir` | Header opc: `Idempotency-Key`. Body opc: `{ dias_vigencia?, observaciones? }` | `200 { success: true, message, cotizacion: QuoteDetailDto }` | `400`, `401`, `403`, `404`, `409`, `422` |
| `POST /api/cotizaciones/[id]/aprobar` | Body opc: `{ observaciones? }` | `200 { success: true, message, cotizacion: QuoteDetailDto }` | `400`, `401`, `403`, `404`, `409` |
| `POST /api/cotizaciones/[id]/rechazar` | `{ motivo, observaciones? }` (`motivo >= 3` chars) | `200 { success: true, message, cotizacion: QuoteDetailDto }` | `400`, `401`, `403`, `404`, `409`, `422` |
| `POST /api/cotizaciones/[id]/anular` | `{ motivo, observaciones? }` (`motivo >= 3` chars) | `200 { success: true, message, cotizacion: QuoteDetailDto }` | `400`, `401`, `403`, `404`, `409`, `422` |
| `POST /api/cotizaciones/[id]/duplicar` | Sin cuerpo requerido | `201 { success: true, message, cotizacion: QuoteDetailDto }` | `400`, `401`, `403`, `404`, `422` |
| `GET /api/cotizaciones/[id]/historial` | Path param `id` entero positivo | `200 { success: true, historial: QuoteHistorialItemDto[] }` | `400`, `401`, `403`, `404` |
| `GET /api/cotizaciones/catalogos` | Query/Header opc `empresa_id` (solo SuperAdmin) | `200 { success: true, ...QuoteCatalogsResponseDto }` | `401`, `403` |

*(No se implementan `DELETE`, conversiones, PDF, envío de correo ni exportaciones Excel en Fase 04.)*

---

## 11. ESTRATEGIA DE TRANSACCIONES Y AUDITORÍA (SECCIONES 11 Y 13 DE FASE 04)

- Todas las operaciones de escritura utilizan `withTransaction` (`BEGIN ... COMMIT / ROLLBACK`).
- El historial en `admin.cotizacion_historial` forma parte de la misma transacción.
- `recordUserActivity` se ejecuta con el mismo `PoolClient` protegido por `SAVEPOINT sp_quote_audit`: si la transacción comercial falla o hace `ROLLBACK`, no queda ningún evento falso persistido.
- **Hallazgo real de PostgreSQL (`EvalPlanQual`) resuelto:** Se evitó realizar `JOIN admin.estado_cotizacion` dentro de `SELECT ... FOR UPDATE`, bloqueando primero `admin.cotizaciones` únicamente (`FOR UPDATE`) y consultando luego `admin.estado_cotizacion` por ID para eliminar falsos vacíos `404` bajo concurrencia en `READ COMMITTED`.

---

## 12. MANEJO DE CONCURRENCIA E IDEMPOTENCIA

- **Orden canónico de bloqueos:** `1. Cabecera admin.cotizaciones (FOR UPDATE)` → `2. Detalles admin.cotizacion_detalle (FOR UPDATE)` → `3. Numerador admin.generar_codigo_sistema(empresa_id, 17)` → `4. Historial y Auditoría`.
- **Reintentos acotados:** `executeTxWithConcurrencyRetry` reintenta hasta `2` veces únicamente ante `40P01` (`deadlock_detected`) o `40001` (`serialization_failure`) antes de `COMMIT`; nunca reintenta errores cuyo resultado de commit sea ambiguo.
- **Protección contra solicitudes duplicadas:** Cabecera bloqueada `FOR UPDATE` impide doble emisión de la misma cotización (`409 STATE_CONFLICT` al segundo intento) + soporte de encabezado `Idempotency-Key` en creación y emisión mediante caché TTL acotada por `(usuario_id, empresa_id, endpoint, key)`. *(Para persistencia distribuida entre múltiples instancias Serverless Vercel se recomienda evaluar columna `idempotency_key` en futura migración antes de producción.)*

---

## 13. PRUEBAS EJECUTADAS (RESULTADOS VERIFICADOS)

### 14–17. Matrices de Pruebas Unitarias, Funcionales, Seguridad, Concurrencia y Regresión

| Suite / Entorno | Cobertura Verificada | Resultado |
|---|---|---|
| **Unitarias (`test_phase04_calculation_and_validation.js`)** | Productos, servicios, combinadas, cantidades decimales, descuentos diferenciados por nivel, precedencia manual→nivel, descuento 100%, medio centavo (`0.15*6.70=1.01`, `26.75*10%=2.68`, `0.25*18%=0.05`), rechazo `NaN`/`Infinity`/negativos/>2 decimales/desbordamiento, whitelist DTO, máquina de estados y SQLSTATE `40P01`/`23505`/`23514` | **`6/6 PASS`** |
| **Integración, Ciclo Comercial, Concurrencia, EXPLAIN y Regresión en `bikers_cotizaciones_rehearsal` (`test_phase04_integration_concurrency.js`)** | Seguridad (sin sesión `401`, inactivo `401`, Rol 5 `403`, Rol 6 solo lectura, Rol 3 sin anular `403`, IDOR cross-company `403`/`404`, SuperAdmin empresa explícita), precios manipulados `403`, descuento manual bloqueado `403`, catálogos/DTOs sin costos, borrador→edición→emisión vacía bloqueada sin consumir numerador→emisión `COT-1-YYYYMM-N`→inmutabilidad→aprobación→aprobada expirada no elegible→rechazo→anulación→vencimiento automático `SISTEMA` (`usuario_id=NULL`)→duplicación, equivalencia real PostgreSQL `CHECK` medio centavo, concurrencia 2 sesiones (emisión simultánea 1 OK / 1 `409` / +1 numerador, edición vs emisión, aprobación vs anulación, vencimiento concurrente `SKIP LOCKED`), `Idempotency-Key`, `EXPLAIN` plan sobre `idx_cotizaciones_*`, **cero delta** en `facturas`, `pagos`, `ordenes_trabajo`, `recepciones`, `movimientos_inventario`, `existencias_producto` | **`8/8 PASS`** |
| **Contrato HTTP en Vivo sobre `http://localhost:3000` (`test_phase04_http_contract_readonly.js`)** | Todas las 12 rutas devuelven `401` sin sesión y `403` con Rol 5; Rol 2 obtiene `200` en `GET /api/cotizaciones`, `GET /api/cotizaciones/catalogos` (sin costos), `POST /api/cotizaciones/calcular`, `404` en `/999999`, `400` en `/abc` y `405` en `DELETE` (sin escrituras en `bikers_dbtest`) | **PASS (12/12 rutas)** |

---

## 18–20. COMPILACIÓN, ESLINT, MIGRACIONES Y GIT

- **`npx tsc --noEmit`:** Exit code `0` (`0` errores).
- **`npx eslint src/lib/quotes/*.ts "src/app/api/cotizaciones/**/*.ts"`:** Exit code `0` (`0` errores / `0` warnings).
- **`npm run db:test:status` y estado de `bikers_dbtest`:** `96` tablas, `51` migraciones aplicadas/baseline, `0` pendientes, `0` alteradas, `0` cotizaciones, numerador ID `17` en `0` para ambas empresas, datos comerciales intactos (`clientes=114`, `facturas=176`, `productos=137`, `usuario=62`).
- **Git:** Rama `feature/segurid-crm-taller-ajustes-validaciones` sin commits, push, merge ni PRs.

---

## 21. RIESGOS Y DECISIONES PENDIENTES

1. **Permisos granulares para costos y descuentos manuales:** Actualmente permanecen bloqueados en servidor (`can_view_costs = false`, `can_apply_manual_discount = false`). Para habilitarlos en Fase 05/07 se requerirá aprobación de extensión RBAC explícita.
2. **Idempotencia multi-instancia persistente:** Si se requiere idempotencia ante reintentos entre múltiples funciones Serverless en producción, proponer columna `idempotency_key` indexada en una futura migración controlada antes de habilitar producción.
3. **Diferencia límite de medio centavo respecto a `billingService.ts`:** Considerar en Fase 07 durante la conversión a factura sin modificar `billingService.ts` en esta etapa.

---

## 22. RECOMENDACIÓN PARA LA FASE 05 — FRONTEND Y PANTALLAS DEFINITIVAS

Con el backend completo, seguro y probado:
1. Consumir `GET /api/cotizaciones/catalogos`, `POST /api/cotizaciones/calcular` y los endpoints REST bajo `/api/cotizaciones*` respetando los códigos HTTP `401/403/409/422`.
2. Enviar `Idempotency-Key` en los formularios de creación de borrador y emisión para blindar doble clic desde UI.
3. Respetar estrictamente la ocultación de controles de edición/anulación/aprobación según permisos efectivos entregados por el servidor y mantener Light/Dark Mode.

**Estado de Fase 04:** **COMPLETADA.** Se detiene el avance antes de iniciar la **Fase 05 — Frontend y pantallas definitivas** a la espera de autorización expresa del propietario.
