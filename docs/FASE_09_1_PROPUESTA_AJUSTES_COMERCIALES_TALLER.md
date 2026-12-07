# FASE 09.1 — PROPUESTA DE AJUSTES COMERCIALES (TALLER, UOM, COTIZACIONES RD$ 0.00 Y EXPORTACIÓN PDF)

**Proyecto:** RideLab RD / Bikers  
**Rama:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Fecha:** `2026-12-02`  
**Hallazgos vinculados:** `H-04` (`P2 — Decisión Comercial`), `H-02` (`P2 — UOM en entrada`), `H-09` (`P3 — Estudio escala exportación PDF`)  
**Estado:** **AUDITORÍA COMPLETADA Y PROPUESTAS DOCUMENTADAS — CERO CAMBIOS DE REGLAS COMERCIALES APLICADOS SIN AUTORIZACIÓN**

---

## 1. Auditoría Técnica Detallada del Flujo Cotización -> Taller (Sección 7 / H-04)

Tras inspeccionar directamente los manejadores y servicios de Taller y Facturación:

- [ordenes/[id]/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/%5Bid%5D/route.ts)
- [servicios/[servicioId]/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/%5Bid%5D/servicios/%5BservicioId%5D/route.ts)
- [servicios/[servicioId]/mano-obra/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/%5Bid%5D/servicios/%5BservicioId%5D/mano-obra/route.ts)
- [productos/[productoId]/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/%5Bid%5D/productos/%5BproductoId%5D/route.ts)
- [servicios/[servicioId]/productos/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/%5Bid%5D/servicios/%5BservicioId%5D/productos/route.ts)
- [productos/[productoId]/consumir/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/%5Bid%5D/productos/%5BproductoId%5D/consumir/route.ts)
- [productos/[productoId]/reversar/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/%5Bid%5D/productos/%5BproductoId%5D/reversar/route.ts)
- [workshopInventoryReservationService.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/workshopInventoryReservationService.ts)
- [workOrderDeletionService.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/workOrderDeletionService.ts)
- [recalculateWorkOrderTotals.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/recalculateWorkOrderTotals.ts)
- [syncWorkOrderInvoice.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/syncWorkOrderInvoice.ts)

### 1.1 Comportamiento Actual por Escenario Operativo

| # | Escenario Operativo Evaluado | Comportamiento Actual Verificado en Código y BD | Implicación / Limitación Detectada |
|---|---|---|---|
| **1** | **Cotización aprobada -> OT cuando cliente decide NO realizar parte de un servicio cotizado** | `servicios/[servicioId]/route.ts` bloquea editar cantidad/precio/descuento (`409 QUOTED_LINE_IMMUTABLE`) y bloquea `DELETE` (`409 QUOTED_LINE_IMMUTABLE`). `ordenes/[id]/route.ts` también bloquea removerlo en `PUT` y bloquea `MARCAR_LISTA_ENTREGA` con `409 ORDER_HAS_INCOMPLETE_SERVICES` si no está `COMPLETADO`. Triggers DB `trg_orden_servicios_cotizada_guard` refuerzan `[INMUTABILIDAD 054]` (`P0001`). | El taller no puede cerrar/entregar la OT sin marcar ese servicio como completado ni omitirlo del cobro final, aunque técnicamente no se ejecute. |
| **2** | **Cotización aprobada -> OT cuando un repuesto reservado NO es necesario instalarlo** | `productos/[productoId]/route.ts`, `servicios/[servicioId]/productos/route.ts` y `workshopInventoryReservationService.ts` bloquean reducir cantidad o eliminar (`409 QUOTED_LINE_IMMUTABLE` + trigger `[INMUTABILIDAD 054]`). Además, al ejecutar `MARCAR_LISTA_ENTREGA` (o `ENTREGADA`), `autoConsumirRepuestosPendientes` consume obligatoriamente toda línea con `utilizado = false`. | El sistema fuerza salida física de inventario (`CONSUMO_TALLER` / `SAL_ORDEN`) y facturación de un repuesto cotizado aunque no se haya instalado físicamente en la bicicleta. |
| **3** | **Consumo parcial de repuestos respecto a la cantidad cotizada** | `consumir/route.ts` consume siempre el `100%` de `item.cantidad` de la línea en `orden_productos` (no admite cantidad parcial). Editar cantidad de una línea cotizada está bloqueado (`409`). | Si se cotizaron 2 unidades y solo se usó 1, no existe devolución parcial de la segunda unidad sin romper la invariante cotizada. |
| **4** | **Sustitución de repuesto reservado por otro equivalente/alterno** | No hay flujo de sustitución en línea cotizada. Se puede agregar el repuesto sustituto como línea adicional (`utilizado = false/true`), pero el repuesto original cotizado sigue inamovible en la OT y será auto-consumido al pasar a `LISTA_ENTREGA`. | Riesgo de doble cobro o rebaja física no deseada del repuesto original si el taller cambia de marca/medida durante la reparación. |
| **5** | **Cancelación / descarte parcial de líneas cotizadas** | Bloqueado al `100%` en backend y base de datos (`QUOTED_LINE_IMMUTABLE` / `P0001`). | Cero tolerancia actual a reducción de alcance tras aprobarse la cotización. |
| **6** | **Adición de servicios, repuestos adicionales y mano de obra sobre OT cotizada** | **Permitido y validado:** `POST /servicios`, `POST /productos`, `POST /servicios/[servicioId]/mano-obra` permiten agregar ítems no cotizados (`origen_cotizacion = false`). `recalculateWorkOrderTotals` calcula el total combinado respetando `porciento_impuesto_cotizado`. | Funciona adecuadamente para incrementos de alcance (`QA-OT-01 PASS`). |
| **7** | **Auto-consumo de repuestos cotizados pendientes en `MARCAR_LISTA_ENTREGA` y `ENTREGADA`** | Confirmado en `ordenes/[id]/route.ts`: tanto `MARCAR_LISTA_ENTREGA` (línea `1519`) como `ENTREGADA` (línea `1591`) invocan `autoConsumirRepuestosPendientes`, rebajando `cantidad_actual` y `cantidad_reservada` para todo `utilizado = false`. | Garantiza que nunca se entregue/facture una reserva sin descargar inventario, pero acoplado al escenario #2 impide no consumir repuestos cotizados descartados. |
| **8** | **Liberación de reserva al cancelar / eliminar OT completa** | `ALLOWED_TRANSITIONS` (`ordenes/[id]/route.ts:1362-1369`) no contempla estado `CANCELADA`. Por otro lado, `workOrderDeletionService.ts:424-431` bloquea explícitamente `DELETE /api/taller/ordenes/[id]` con `409 QUOTED_WORK_ORDER_IMMUTABLE` si `origen_cotizacion_id IS NOT NULL` o existe en `admin.cotizacion_conversion`. | **Riesgo operativo:** Una OT convertida desde cotización **no puede cancelarse ni eliminarse** actualmente; sus reservas quedan bloqueadas salvo modificación directa fuera del flujo normal. |
| **9** | **Reverso de consumo (`POST /reversar`) en repuesto cotizado** | `reversar/route.ts` solo opera en estado `REPARACION`, revierte el total consumido de la línea devolviendo stock físico y restaurando `utilizado = false` y la reserva, vinculando `MOVIMIENTO_ORIGEN` y recalculando PMP. Sin embargo, al quedar nuevamente como reservado, volverá a auto-consumirse al pasar a `LISTA_ENTREGA`. | Permite corregir un consumo prematuro temporalmente, pero no libera definitivamente el repuesto para excluirlo del cierre. |
| **10** | **Sincronización e impacto sobre facturación final de la OT** | `getOrCreateInvoiceForWorkOrder` genera factura de OT consolidando líneas cotizadas y adicionales. En OT originadas de cotización se observó en prueba real (`h01_revalidacion_facturacion_taller.txt`) que `importes_congelados = true` se preserva en `admin.facturas`, evitando mutaciones posteriores desde `syncWorkOrderInvoice`, y los reintentos de `REABRIR_REPARACION` quedan bloqueados una vez marcada `facturado = true` (`409 ORDER_ALREADY_INVOICED`). | Protege integridad financiera una vez facturada la OT, pero refuerza la necesidad de resolver alcance antes de generar factura. |

### 1.2 Opciones de Decisión Comercial para Aprobación del Propietario

#### Opción A — Mantener Política Estricta de Contrato Cerrado + Agregar Únicamente Cancelación Controlada de OT Completa (Recomendada como mínimo viable seguro)
- Conservar inmutables líneas de servicios/repuestos cotizados (alcance pactado en cotización aprobada).
- Si el cliente cambia de opinión antes de entregar y sin pagos activos: habilitar flujo controlado de **Anulación/Cancelación de OT Cotizada** con permiso específico, motivo obligatorio, liberación de reservas no consumidas, reverso supervisado de repuestos consumidos y trazabilidad hacia la cotización (ej. manteniendo historial y liberando o re-emitiendo nueva cotización modificada).
- **Pros:** Mantiene intacta la trazabilidad comercial exacta Cotización $\leftrightarrow$ OT $\leftrightarrow$ Factura (`importes_congelados`).
- **Contras:** Modificar hacia abajo un servicio/repuesto exige anular OT y generar nueva cotización ajustada.

#### Opción B — Permitir Reducción/Exclusión Supervisada de Líneas Cotizadas dentro de la OT ("Ajuste de Alcance de Taller")
- Requeriría nueva columna de estado/motivo en `orden_servicios` / `orden_productos` (ej. `excluida_alcance = true`, `cantidad_ejecutada`, `motivo_ajuste_cotizacion`), ajuste controlado del trigger `[INMUTABILIDAD 054]`, permiso RBAC gerencial dedicado, liberación de reserva del delta no usado, ajuste en `MARCAR_LISTA_ENTREGA` y recálculo controlado antes de facturar.
- **Pros:** Máxima flexibilidad operativa para sustituciones y no-consumos en taller sin rehacer cotización ni OT.
- **Contras:** Incrementa complejidad de auditoría contable entre `cotizaciones.total` aprobado vs `facturas.total` final y requiere migración de esquema + pruebas exhaustivas.

---

## 2. Propuesta sobre Validaciones de Entrada en Cotizaciones (Sección 8 / H-02)

### 2.1 Validación temprana de `permite_decimales` (UOM) en Borrador y Emisión
- **Estado actual verificado:**
  - El frontend ([QuoteItemSelector.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteItemSelector.tsx#L114)) lee `permite_decimales` del catálogo ([quoteRepository.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteRepository.ts#L1130)) para guiar al usuario en UI.
  - En backend, [quoteValidation.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteValidation.ts#L227) valida únicamente escala decimal general `NUMERIC(12,2) > 0` al crear/editar/emitir (`POST /api/cotizaciones`, `PATCH`, `POST /emitir`).
  - Al momento de convertir a Factura o OT ([quoteConversionService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteConversionService.ts)), Inventario rechaza `1.5 UND` con `422 VALIDATION_ERROR` (`ValidacionInventarioError`: *"La unidad de medida 'UND' no permite cantidades decimales"*).
- **Riesgo comercial:** Un vendedor puede emitir y entregar al cliente una cotización aprobada con `1.5 UND`, y el bloqueo ocurre tarde recién al intentar facturar o crear la OT (como en Taller sí se valida desde el ingreso en `ordenes/[id]/productos/route.ts:139`).
- **Propuesta (pendiente de autorización):** Validar en `resolveAndCalculateLines` ([quoteService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteService.ts)) —para líneas `PRODUCTO` cuyo maestro `admin.unidad_medida` tenga `permite_decimales = false`— que la cantidad sea entera (`Number.isInteger` o residuo módulo `100 === 0` en entero escalado) antes de guardar `BORRADOR` y antes de `EMITIR` / `APROBAR`, devolviendo HTTP `422 VALIDATION_ERROR` coherente con Taller e Inventario.

### 2.2 Política para Cotizaciones con Total `RD$ 0.00` (100% descuento o precio `0`)
- **Estado actual verificado:**
  - `POST /api/cotizaciones` y `POST /api/cotizaciones/[id]/emitir` (`quoteService.ts`) y `aprobar` permiten crear, emitir y aprobar cotizaciones con `total = 0.00` (por ejemplo, descuento `100%` autorizado o nivel `100%` en cliente).
  - Por diseño actual de integración comercial (`quoteConversionService.ts:226`), tanto `convertir-factura` como `convertir-orden-trabajo` bloquean conversión si `total <= 0` con HTTP `422 INVALID_AMOUNT` (*"La cotización debe tener un total mayor a 0."*).
- **Opciones para decisión del propietario:**
  1. **Opción 1 (Consistente y preventiva — Recomendada):** Prohibir emitir/aprobar cotizaciones cuyo `total <= 0` (con excepción explícita solo si existe flujo formal de garantía/cortesía), o advertir al vendedor antes de emitir que una cotización en `RD$ 0.00` no podrá convertirse a factura ni orden de trabajo.
  2. **Opción 2:** Mantener la creación/aprobación de cotizaciones `RD$ 0.00` como documento informativo/cortesía no convertible, documentando explícitamente la regla en manual de operaciones.

---

## 3. Estudio Técnico de Exportación PDF Consolidada de Reportes (Sección 12 / H-09)

Se ejecutó medición empírica controlada mediante [phase091_perf_and_pdf_benchmark.js](file:///C:/Users/UAPA/.gemini/antigravity/brain/a29e17e9-7b26-44bc-8a61-22c832c2853e/scratch/phase091_perf_and_pdf_benchmark.js) sobre la implementación actual de [quoteReportExportService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportExportService.ts), registrada en [perf_055_y_estudio_pdf.json](file:///c:/ProyectoE/bikers/docs/evidencias_fase09_1/perf_055_y_estudio_pdf.json).

### 3.1 Mediciones Reales de Escalamiento (PDF Actual sin `compress: true` vs Excel vs PDF Comprimido de Referencia)

| Filas Exportadas | PDF Actual (bytes) | PDF Actual (MB) | Páginas A4 | Imágenes Embebidas | Tiempo PDF (ms) | Delta Heap Node (MB) | Excel XLSX (MB / ms) | Referencia PDF `compress: true` (MB) | ¿Supera Límite Serverless Vercel `4.5 MB`? |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **100** | `1,616,373` | `1.54 MB` | `6` | `2` | `436.27 ms` | `14.23 MB` | `0.02 MB` / `219.05 ms` | `0.01 MB` *(stream)* | No |
| **500** | `3,238,499` | `3.09 MB` | `25` | `2` | `1,500.83 ms` | `24.10 MB` | `0.04 MB` / `534.22 ms` | `0.06 MB` | No (`68.7%` del tope) |
| **1,000** | `5,262,772` | `5.02 MB` | `48` | `2` | `1,821.22 ms` | `47.38 MB` | `0.06 MB` / `718.10 ms` | `0.12 MB` | **Sí (`> 4.5 MB`)** |
| **1,500** | `7,291,563` | `6.95 MB` | `72` | `2` | `2,754.73 ms` | `54.00 MB` | `0.09 MB` / `1,530.83 ms` | `0.18 MB` | **Sí (`> 4.5 MB`)** |
| **2,000** | `9,320,372` | `8.89 MB` | `96` | `2` | `3,323.06 ms` | `62.68 MB` | `0.12 MB` / `1,059.50 ms` | `0.23 MB` | **Sí (`> 4.5 MB`)** |
| **3,227** | `14,295,617` | `13.63 MB` | `154` | `2` | `5,171.50 ms` | `123.08 MB` | `0.18 MB` / `2,455.08 ms` | `0.37 MB` | **Sí (`3.03x` límite)** |

### 3.2 Hallazgos Técnicos Clave del Estudio PDF
1. **Causa raíz del peso base (`~1.15 MB` constantes):** Se embeben solo **`2`** objetos de imagen (logotipo PNG + canal alfa SMask reutilizado una vez), por lo que las imágenes **no** se duplican por página ni crecen linealmente con las filas.
2. **Causa raíz del crecimiento lineal (`~4.16 KB/fila` adicionales en PDF actual):** `new jsPDF(...)` en `quoteReportExportService.ts` usa por defecto `compress: false`. Los flujos vectoriales de tablas generadas por `jspdf-autotable` crecen sin compresión deflate (`FlateDecode`), alcanzando `5.02 MB` ya en `1,000` filas y superando el límite estándar de cuerpo HTTP de **Vercel Serverless Functions (`4.5 MB`)** entre `750` y `1,000` filas.
3. **Comparativa:** Con `compress: true`, el contenido tabular se comprime drásticamente (`0.37 MB` de streams comprimidos a `3,227` filas vs `>13 MB` sin comprimir, más el logo fijo), y **Excel (`.xlsx`)** pesa apenas **`0.18 MB`** a `3,227` filas.

### 3.3 Propuesta de Ajuste Futuro (Pendiente de Autorización)
- **Medida 1 (Técnica de alto impacto):** Habilitar compresión interna `compress: true` al instanciar `jsPDF` en exportaciones de reportes consolidados (manteniendo idéntico diseño visual) + revisar logotipo PNG a resolución óptima web.
- **Medida 2 (Tope operativo seguro):** Diferenciar `QUOTE_REPORT_MAX_EXPORT_ROWS`:
  - **Excel (`.xlsx`):** mantener límite actual de `10,000` filas (seguro en memoria y `< 1 MB`).
  - **PDF (`.pdf`):** establecer tope recomendado de **`500` a `1,000` filas sin compresión** (o hasta `2,000` filas una vez activado `compress: true`) con mensaje HTTP `422 VALIDATION_ERROR` sugiriendo acotar filtros o usar Excel para volúmenes masivos.
