# FASE 09 — REGISTRO OFICIAL DE HALLAZGOS, DEFECTOS Y OBSERVACIONES (MÓDULO COTIZACIONES)

**Proyecto:** RideLab RD / Bikers  
**Rama auditada:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Base de ensayo QA:** `bikers_cotizaciones_qa_final_rehearsal` (PostgreSQL `18.6`)  
**Base oficial local protegida:** `bikers_dbtest` (`54` migraciones aplicadas, `0` registros sintéticos)  
**Fecha de emisión:** `2026-12-02`

---

## 1. Criterio de Clasificación de Severidad

| Nivel | Criterio de Clasificación | Acción Requerida |
|---|---|---|
| **P0 (Bloqueante)** | Pérdida/corrupción de datos, falla transaccional severa, evasión RBAC/multiempresa, cálculo monetario corrupto o fuga real de secretos/envíos externos. | Bloquea avance; corrección inmediata obligatoria antes de entregar. |
| **P1 (Crítico)** | Error 500 en flujo principal operativo, ruptura de integración entre módulos o riesgo de seguridad/infraestructura crítico para salida a producción. | Corrección técnica inmediata (si está en alcance) o bloqueo formal de pase a producción. |
| **P2 (Moderado)** | Manejo de error HTTP inadecuado en borde, limitación arquitectónica en multi-instancia/serverless, decisión de regla comercial pendiente o cobertura visual bloqueada por entorno. | Corrección acotada o mitigación documentada y seguimiento previo a producción. |
| **P3 (Menor / Mejora)** | Optimización de rendimiento futuro, consistencia cosmética, accesibilidad HTML incremental o deuda menor de scripts de ensayo. | Recomendación técnica planificable sin riesgo inmediato. |

---

## 2. Resumen Cuantitativo de Hallazgos (Actualizado Cierre Fase 09.1)

| Severidad | Detectados | Resueltos en Código / Cierre Técnico (Fase 09 + 09.1) | Con Propuesta SQL/Plan Documentado / Decisión Comercial / Bloqueado |
|---|---|---|---|
| **P0** | `0` | `0` | `0` |
| **P1** | `2` (`H-01`, `H-05`) | `1` (`H-01` — Fix estructural `DEFAULT nextval`, cero `MAX+1`/`setval`) | `1` (`H-05` — Plan SecOps/Infra pre-producción documentado) |
| **P2** | `5` (`H-02`, `H-03`, `H-04`, `H-06`, `H-07`) | `1` (`H-02` mapeo HTTP `422` en conversión; brecha UOM/`RD$0` documentada como propuesta) | `4` (`H-03` Propuesta `056`; `H-04` Propuesta Taller; `H-06` `BLOCKED` entorno + checklist visual; `H-07` Plan Hardening HTTP) |
| **P3** | `3` (`H-08`, `H-09`, `H-10`) | `2` (`H-08` Aceptado ERP; `H-10` **CERRADO** — `50/50 <label htmlFor>` y `QA-REG-06 12/12 PASS`) | `1` (`H-09` — Propuesta `055 DESC NULLS LAST` validada + estudio escala PDF) |
| **Total** | **`10`** | **`4`** | **`6` *(todos con propuesta SQL/técnica, checklist o plan pre-producción en `docs/FASE_09_1_*.md`)*** |

---

## 3. Detalle Técnico de Hallazgos

### H-01 — Desincronización de secuencia `admin.detalle_factura_detalle_factura_id_seq` y borrado FK en sincronización OT -> Factura
- **Severidad:** `P1 (Crítico)`
- **Estado:** **CORREGIDO DEFINITIVAMENTE EN FASE 09.1 (ARQUITECTURA LIMPIA SIN `MAX+1` NI `setval`)**
- **Componente afectado:**
  - [billingService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/billingService.ts#L540-L660)
  - [syncWorkOrderInvoice.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/syncWorkOrderInvoice.ts#L165-L215)
- **Causa raíz:**
  1. `persistPreparedInvoice` en `billingService.ts` calculaba `MAX(detalle_factura_id) + 1` ignorando `DEFAULT nextval('admin.detalle_factura_detalle_factura_id_seq'::regclass)` (migración `010`), adelantando la tabla respecto a la secuencia.
  2. `syncWorkOrderInvoice.ts` insertaba usando `DEFAULT nextval(...)` sin lock consultivo de facturación, provocando colisión `SQLSTATE 23505` (`detalle_factura_id_pk`).
  3. Además, `syncWorkOrderInvoice.ts` eliminaba filas en `admin.detalle_factura` sin limpiar previamente hijos en `admin.detalle_factura_movimiento` (`SQLSTATE 23503`).
- **Corrección aplicada (Fase 09.1):**
  1. **Eliminado `MAX(detalle_factura_id) + 1` y eliminado `SELECT setval(...)` en `billingService.ts`:** `admin.detalle_factura` ahora usa exclusivamente `DEFAULT nextval('admin.detalle_factura_detalle_factura_id_seq'::regclass)` de forma atómica y obtiene el `detalle_factura_id` desde `RETURNING *` para `registrarDetalleFacturaMovimiento`.
  2. **Eliminado `SELECT setval(...)` en `syncWorkOrderInvoice.ts`:** conserva únicamente la limpieza previa de hijos en `admin.detalle_factura_movimiento` y reconstruye `admin.detalle_factura` vía `DEFAULT nextval(...)`.
- **Evidencia de verificación (Fase 09.1):** `QA-091-H01 PASS` ([h01_revalidacion_facturacion_taller.txt](file:///c:/ProyectoE/bikers/docs/evidencias_fase09_1/h01_revalidacion_facturacion_taller.txt): factura normal `#182`, cotización->factura `#183`, OT cotizada `#184` freeze `true`, OT directa `#185` sync tras FK cleanup, concurrencia `4` facturas + `2` sync simultáneos sin `23505`, rollback forzado con `0` huérfanos, `seq_last=340 >= max_id=339`), `QA-OT-01 PASS`, `phase073_part2 8/8 PASS`.

---

### H-02 — Error HTTP `500` no mapeado ante `ValidacionInventarioError` en conversión UOM no decimal (`1.5 UND`)
- **Severidad:** `P2 (Moderado)`
- **Estado:** **MAPEO HTTP CORREGIDO (`422`); BRECHA DE PREVALIDACIÓN EN BORRADOR DOCUMENTADA**
- **Componente afectado:**
  - [quoteErrors.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteErrors.ts)
  - [quoteConversionService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteConversionService.ts)
  - [quoteService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteService.ts) (pendiente de decisión comercial)
- **Causa raíz:** Al convertir una cotización aprobada con cantidad fraccionaria (`1.5`) sobre un producto cuya unidad de medida es indivisible (`permite_decimales = false`, ej. `UND`), el servicio de inventario lanzaba `ValidacionInventarioError` (`DECIMALES_NO_PERMITIDOS`), pero `toQuoteErrorResponse` no reconocía errores de dominio de inventario y devolvía HTTP `500 INTERNAL_ERROR`. Adicionalmente, el bloque `catch` de `convertirCotizacionOrdenTrabajo` registraba erróneamente la etiqueta de log `[convertirCotizacionFactura]`.
- **Corrección aplicada:** Se mapearon `ValidacionInventarioError` / `AlmacenNoEncontradoError` (`DECIMALES_NO_PERMITIDOS`) a HTTP `422 VALIDATION_ERROR` y `AccesoDenegadoInventarioError` a HTTP `403 COMPANY_ACCESS_DENIED` en `quoteErrors.ts`; se corrigió la etiqueta de log en `quoteConversionService.ts` y se omitió trazas `Unexpected error` innecesarias para errores de validación de inventario.
- **Brecha abierta (Regla comercial intacta):** `POST /api/cotizaciones` y `/emitir` aún permiten registrar o emitir cotizaciones con cantidades fraccionarias para productos `UND` (`permite_decimales = false`). No se modificó esa regla de entrada en Fase 09 por restricción de alcance sin aprobación del propietario.
- **Evidencia:** `QA-MON-03` (`PASS` verificando respuesta controlada HTTP `422`: *"La unidad de medida 'UND' no permite cantidades decimales. Cantidad recibida: 1.5."*).

---

### H-03 — Idempotencia del ciclo de vida en `Map` en memoria (`quoteService.ts`) sin validación de `payload_hash` ni persistencia distribuida
- **Severidad:** `P2 (Moderado)`
- **Estado:** **ABIERTO (RIESGO ARQUITECTÓNICO PRE-PRODUCCIÓN SERVERLESS)**
- **Componente afectado:** [quoteService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteService.ts#L59-L115) (`IN_MEMORY_IDEMPOTENCY_STORE`)
- **Descripción:** A diferencia de las conversiones (`admin.cotizacion_conversion`, restricción `uq_cotizacion_conversion_empresa_idem` + `payload_hash` SHA-256) y los envíos de correo (`admin.cotizacion_envio_email`, `uq_cotizacion_envio_email_idempotency` + `payload_hash`), la idempotencia en creación de borrador (`crearCotizacionBorrador`) y emisión (`emitirCotizacion`) usa un `Map` volátil en memoria con TTL de `120_000 ms` y no compara `payload_hash`.
- **Evidencia empírica (`QA-CONC-01`):** Al invocar dos veces `crearCotizacionBorrador` con la misma `Idempotency-Key` y payloads distintos (`dias_vigencia: 10, cantidad: 1` vs `dias_vigencia: 30, cantidad: 5`), devolvió el primer borrador sin lanzar conflicto `409` (`Ciclo vida Map memoria reuse=true`), y en Vercel Serverless multi-instancia la clave no se comparte entre lambdas ni sobrevive a reinicios.
- **Mitigación actual parcial:** `emitirCotizacion` está protegida adicionalmente por bloqueo `FOR UPDATE` y transición única `BORRADOR -> EMITIDA` (`409` en reintento sobre estado `EMITIDA`). En `POST /api/cotizaciones` sí existe riesgo de duplicado de borrador en reintentos concurrentes distribuidos entre lambdas.
- **Recomendación:** Persistir `idempotency_key` + `payload_hash` para creación/emisión en una futura migración aprobada por el propietario.

---

### H-04 — Política estricta de alcance cerrado en Órdenes de Trabajo convertidas desde Cotización (Sección 15)
- **Severidad:** `P2 (Moderado — Decisión Comercial)`
- **Estado:** **ABIERTO (REGLA FUNCIONAL IMPLEMENTADA INTENCIONALMENTE, REQUIERE VALIDACIÓN COMERCIAL)**
- **Componentes afectados:**
  - [ordenes/[id]/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/[id]/route.ts)
  - [servicios/[servicioId]/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/[id]/servicios/[servicioId]/route.ts)
  - Trigger DB `[INMUTABILIDAD 054]` (`trg_orden_servicios_cotizada_guard`, `trg_orden_productos_cotizada_guard`)
- **Comportamiento verificado en auditoría:**
  1. No es posible eliminar, cancelar parcialmente ni reducir cantidad de servicios o repuestos cotizados dentro de una OT originada en cotización (`409 QUOTED_LINE_IMMUTABLE` / `P0001`).
  2. La acción `MARCAR_LISTA_ENTREGA` exige que todos los servicios de la OT estén completados (`409 ORDER_HAS_INCOMPLETE_SERVICES`).
  3. Durante `MARCAR_LISTA_ENTREGA`, `autoConsumirRepuestosPendientes` consume automáticamente todas las unidades reservadas pendientes de repuestos cotizados antes de habilitar la facturación.
  4. Sí es permitido añadir mano de obra, servicios extra o repuestos adicionales y facturarlos en conjunto (`QA-OT-01 PASS`).
- **Riesgo comercial:** Si en operación real el cliente desiste parcialmente de un servicio/repuesto o un repuesto reservado no requiere instalarse, el taller queda obligado a completar/facturar todo el alcance aprobado salvo que anule/gestione una nueva orden o el propietario autorice un flujo de excepción supervisada.

---

### H-05 — Secretos históricos en repositorio y certificado TLS vencido en PgBouncer productivo
- **Severidad:** `P1 (Infraestructura / SecOps Pre-Producción)`
- **Estado:** **ABIERTO (BLOQUEANTE DE SALIDA A PRODUCCIÓN, EXTERNO A COTIZACIONES)**
- **Referencia verificada:** [INCIDENCIA_SEGURIDAD_AISLAMIENTO_AMBIENTES.md](file:///c:/ProyectoE/bikers/docs/INCIDENCIA_SEGURIDAD_AISLAMIENTO_AMBIENTES.md#L86-L118)
- **Descripción:**
  1. Pendiente rotación de credenciales de base de datos productiva expuestas en el commit histórico `7e17b7b` (y llaves que residieron en documentación local previa al enmascarado).
  2. Pendiente renovación del certificado TLS en `db.bikerrd.com:6432` (`INC-INFRA-2026-SSL-001`, error `CERT_HAS_EXPIRED`) para operar conexiones SSL verificadas (`rejectUnauthorized: true`) en producción Vercel.
  3. El archivo [run_real_rehearsal_isolated_db.js](file:///c:/ProyectoE/bikers/scripts/run_real_rehearsal_isolated_db.js) mantiene credenciales de prueba locales (`127.0.0.1`) codificadas.

---

### H-06 — Bloqueo ambiental de pruebas visuales en navegador real y escaneo externo `npm audit`
- **Severidad:** `P2 (Cobertura Ambiental Pendiente)`
- **Estado:** **ABIERTO (`BLOCKED` POR ENTORNO)**
- **Evidencia directa:**
  1. El subagente `browser` (`Chrome DevTools MCP`) falló al iniciar con `ENOENT: no such file or directory, open 'C:\Users\UAPA\AppData\Local\Google\Chrome\User Data\DevToolsActivePort'`, impidiendo validar visualmente en navegador vivo los 3 casos `QA-UX-02`, `QA-UX-03` y `QA-UX-04` (desktop `1440x900`, mobile `390x844`, contraste Light/Dark real, iframe PDF y descargas DOM).
  2. `npm audit --json` fue bloqueado en sandbox (`HTTP 403 Forbidden` a `registry.npmjs.org`) y agotó timeout `60s` fuera del sandbox por restricción de red saliente (`QA-DEP-01 BLOCKED`).
- **Acción requerida:** Ejecutar el checklist visual manual incluido en el informe de Fase 09 y correr `npm audit` desde un entorno con conectividad autorizada antes del pase final.

---

### H-07 — Endurecimiento de seguridad HTTP (CSRF explícito, Rate Limiting y Cabeceras CSP)
- **Severidad:** `P2 (Hardening Pre-Producción)`
- **Estado:** **ABIERTO (RECOMENDADO ANTES DE PRODUCCIÓN)**
- **Evidencia:**
  1. [actions.ts](file:///c:/ProyectoE/bikers/src/app/login/actions.ts#L244-L254) emite cookie `session_token` con `httpOnly: true`, `sameSite: "lax"` y `secure: process.env.NODE_ENV === "production"`, sin token anti-CSRF doble ni verificación estricta de cabecera `Origin`/`Referer` en APIs mutables.
  2. [next.config.ts](file:///c:/ProyectoE/bikers/next.config.ts) no define cabeceras HTTP de defensa (`Content-Security-Policy`, `X-Frame-Options`, `Referrer-Policy`, `Strict-Transport-Security`).
  3. Las rutas intensivas en CPU/BD (`/api/cotizaciones/[id]/pdf`, `/email`, `/reportes/exportar`) dependen de autenticación/RBAC, sin limitación de tasa (*rate limiting*) por usuario o IP.

---

### H-08 — Numerador ID `17` sin relleno a `6` dígitos ni reinicio al cambiar mes/año
- **Severidad:** `P3 (Menor / Consistencia Sistémica)`
- **Estado:** **ACEPTADO (CONSISTENTE CON FACTURACIÓN Y TALLER)**
- **Evidencia (`QA-NUM-01`):** Aunque `admin.codigo_sistema` registra `longitud_numero = 6` para `codigo_sistema_id = 17` (`COT`), `admin.generar_codigo_sistema(empresa_id, 17)` emite códigos sin padding (`COT-1-202612-1`, `COT-2-202612-1`) y conserva `ultimo_numero` acumulativo tras cambio de período (`42 -> 43`), replicando exactamente la convención histórica de `FAC-` y `OT-`. Se confirmó independencia por empresa y rollback transaccional limpio sin consumo de secuencia.

---

### H-09 — Límite único de exportación (`10,000` filas) para PDF y ausencia de índice `idx_cotizaciones_empresa_fecha_creacion`
- **Severidad:** `P3 (Optimización de Escalabilidad)`
- **Estado:** **OBSERVACIÓN DOCUMENTADA (NO SE CREÓ MIGRACIÓN 055 EN FASE 09)**
- **Evidencia (`QA-PERF-03`, `QA-PERF-04`, `QA-PERF-IDX`):**
  1. A `3,227` filas exportadas en PDF landscape (`QUOTE_REPORT_MAX_EXPORT_ROWS = 10000`), `buildQuoteReportPdfBuffer` generó `14.28 MB` en `5,362 ms` (`RSS 465.9 MB`). Aunque `10,000` es seguro para XLSX (`190 KB` en `3,227` filas), un PDF cercano a `10,000` filas puede exceder memoria o timeouts en Vercel Serverless. Recomendable establecer tope específico de PDF (`<= 2,000` filas) manteniendo `10,000` para Excel.
  2. La prueba controlada en transacción revertida (`ROLLBACK`) de `CREATE INDEX idx_cotizaciones_empresa_fecha_creacion ON admin.cotizaciones (empresa_id, fecha_creacion DESC)` a `100,000` filas mostró:
     - Tamaño en disco: `2.94 MB` (`1.52 MB` a `50k`).
     - Listado Top 20 (`ORDER BY fecha_creacion DESC LIMIT 20`): pasó de `64.299 ms` (`2,085` buffer hits) a `0.160 ms` (`Index Scan`, `21` buffer hits — **402x más rápido**).
     - Filtro rango `5d` (`~2.8%`): `17.778 ms -> 4.875 ms`; `30d` (`~17%`): `19.652 ms -> 7.052 ms`.
     - Costo en escritura sobre lote de `200` filas: despreciable (`17.82 ms` sin índice vs `14.85 ms` con índice).
     - Recomendación para futura migración aprobada (`055`): incorporar `idx_cotizaciones_empresa_fecha_creacion`.

---

### H-10 — Etiquetas `<label>` sin atributo `htmlFor` en UI y script histórico de limpieza Fase 08 bloqueado por trigger real
- **Severidad:** `P3 (Mejora Accesibilidad UX / Deuda Script Rehearsal)`
- **Estado:** **CERRADO EN FASE 09.1**
- **Correcciones y evidencia de cierre:**
  1. **Accesibilidad (`QA-UX-01` / `QA-091-A11Y`):** En `src/components/ui/SearchableSelect.tsx` y los `10` componentes con formularios/modales en `src/components/quotes/` se añadieron asociaciones explícitas `htmlFor`/`id` (`useId()`), `aria-expanded` / `aria-haspopup="listbox"`, cierre `Escape`, `role="alert"` y `aria-label` en botones de cierre sin alterar `globals.css`. Verificado `50/50` etiquetas `<label>` con `htmlFor` (`0` sin `htmlFor`) y `0` errores ESLint/TS.
  2. **Script de ensayo Fase 08 (`QA-REG-06`):** Actualizado `phase08_comprehensive_rehearsal_suite.js` para validar estado inicial limpio en `bikers_cotizaciones_qa_final_rehearsal` restaurada (sin `DELETE` sobre `admin.cotizacion_envio_email` ni debilitar trigger `trg_cotizacion_envio_email_guard`) verificando explícitamente su bloqueo `P0001`: **`12/12 PASSED`** (`QA-REG-06 PASS`).
- **Actualización general Fase 09.1 para hallazgos abiertos (`H-02..H-09`):**
  - `H-02` / `H-04` (reglas UOM/`RD$0` y Taller alcance cerrado) y `H-09` (propuesta `055 DESC NULLS LAST` + estudio PDF): ver [FASE_09_1_PROPUESTA_AJUSTES_COMERCIALES_TALLER.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_PROPUESTA_AJUSTES_COMERCIALES_TALLER.md).
  - `H-03` (propuesta `056` `admin.cotizacion_idempotencia`): ver [FASE_09_1_PROPUESTA_IDEMPOTENCIA_PERSISTENTE.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_PROPUESTA_IDEMPOTENCIA_PERSISTENTE.md).
  - `H-05` / `H-07` / `QA-DEP-01`: ver [FASE_09_1_PLAN_SEGURIDAD_PREPRODUCCION.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_PLAN_SEGURIDAD_PREPRODUCCION.md).
  - `H-06` (`QA-UX-02..04` `BLOCKED` por Chrome DevTools MCP): ver [FASE_09_1_CHECKLIST_VALIDACION_VISUAL.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_CHECKLIST_VALIDACION_VISUAL.md).
  - Cierre consolidado Fase 09.1: [FASE_09_1_CORRECCIONES_FINALES_Y_CIERRE_HALLAZGOS.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_CORRECCIONES_FINALES_Y_CIERRE_HALLAZGOS.md).
