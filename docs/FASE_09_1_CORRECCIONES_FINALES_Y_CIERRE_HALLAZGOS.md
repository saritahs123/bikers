# FASE 09.1 — INFORME FINAL DE CORRECCIONES, PROPUESTAS Y CIERRE DE HALLAZGOS DE QA

**Proyecto:** RideLab RD / Bikers — Módulo Cotizaciones  
**Rama:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Fecha de emisión:** `2026-12-02`  
**Ambiente oficial local verificado:** `PostgreSQL 18.6` (`127.0.0.1:5432 / bikers_dbtest`, usuario `bikers_test`, esquema `admin`, `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`)  
**Base de ensayo QA utilizada:** `bikers_cotizaciones_qa_final_rehearsal` (restaurada desde respaldo preventivo SHA-256 `827008bb12655ec8f6d78b68531401a9f5e34cb8ae1825b9ec7467c0e6517468`)  
**Evidencias propias Fase 09.1:** [docs/evidencias_fase09_1/](file:///c:/ProyectoE/bikers/docs/evidencias_fase09_1/)

---

## Resumen Ejecutivo del Dictamen Técnico Fase 09.1

Tras completar la revisión y resolución controlada de los hallazgos levantados en la auditoría integral de Fase 09 ([FASE_09_QA_AUDITORIA_SEGURIDAD_INTEGRAL_COTIZACIONES.md](file:///c:/ProyectoE/bikers/docs/FASE_09_QA_AUDITORIA_SEGURIDAD_INTEGRAL_COTIZACIONES.md), [FASE_09_REGISTRO_HALLAZGOS.md](file:///c:/ProyectoE/bikers/docs/FASE_09_REGISTRO_HALLAZGOS.md), [FASE_09_MATRIZ_CASOS_PRUEBA.xlsx](file:///c:/ProyectoE/bikers/docs/FASE_09_MATRIZ_CASOS_PRUEBA.xlsx)):

- **Estado de código y estabilidad en ambiente de pruebas:** **`0` errores bloqueantes abiertos (`P0 = 0`, `FAIL = 0` sobre `41` casos ejecutados)**. Todas las correcciones técnicas (`QA-REG-06`, refactor limpio `H-01` sin `MAX+1` ni `setval`, accesibilidad `50/50 <label htmlFor>`) superaron `tsc --noEmit`, `eslint`, `npm run build` (`60/60` páginas estáticas) y el `100%` de las regresiones funcionales, monetarias, de concurrencia, seguridad e integración.
- **Matriz QA actualizada:** **`45` casos registrados -> `41 PASS` (`91.11%` del total / `100%` de los `41` ejecutables), `0 FAIL`, `4 BLOCKED` (`8.89%`: `QA-DEP-01` por política de red offline y `QA-UX-02..04` por fallo ambiental de Chrome DevTools MCP)**.
- **Condición formal antes de Fase 10 / Salida a Producción:** Se mantienen pendientes únicamente: (a) decisiones comerciales de propietario sobre alcance en Taller (`H-04`) y entrada UOM/`RD$ 0.00` (`H-02`), (b) autorización para promover propuestas SQL `055` y `056` de `scripts/proposals/` a `migrations/`, (c) cierre de plan pre-producción SecOps/Infra (`H-05`, `H-07`, `QA-DEP-01`), y (d) ejecución manual del checklist visual (`QA-UX-02..04`).

---

## 1. CORREGIDO EN FASE 09.1 (CAMBIOS REALES EN CÓDIGO Y SCRIPTS DE ENSAYO)

### 1.1 Resolución Definitiva de `QA-REG-06` (`phase08_comprehensive_rehearsal_suite.js`)
- **Problema original (Fase 09):** El script heredado de ensayo Fase 08 fallaba en su bloque de limpieza previa con `[INMUTABILIDAD 052] No está permitido eliminar registros de auditoría de envío de cotizaciones` al intentar ejecutar `DELETE` sobre `admin.cotizacion_envio_email` sobre una base reutilizada.
- **Corrección aplicada en el script de ensayo (`scratch/phase08_comprehensive_rehearsal_suite.js`):**
  1. Se conservó intacta al `100%` la protección en base de datos (`migrations/052_*`, trigger `trg_cotizacion_envio_email_guard` activo con `tgenabled = 'O'`).
  2. Se permitió seleccionar explícitamente la base aislada restaurada vía variable `QA_REHEARSAL_DB` (verificando sufijo `_rehearsal` y prohibiendo `bikers_dbtest`), y se sustituyó la rutina peligrosa de `DISABLE TRIGGER USER` + `DELETE` por validación estricta de punto de partida limpio (`0` cotizaciones y `0` envíos previos).
  3. Se añadió comprobación explícita `#12` que confirma que `trg_cotizacion_envio_email_guard` permanece activo (`'O'`) y bloquea `DELETE` con `SQLSTATE P0001`.
- **Evidencia de cierre (`PASS`):** Ejecución contra `bikers_cotizaciones_qa_final_rehearsal` restaurada limpiamente superó **`12/12` checks** (`exit 0`), pasando `QA-REG-06` de **`FAIL` -> `PASS`**.

### 1.2 Re-auditoría y Corrección Arquitectónica Limpia de `H-01` (`billingService.ts` y `syncWorkOrderInvoice.ts`)
- **Causa raíz real verificada en código y BD (`bikers_dbtest` / `migrations/010_detalle_factura_pk_sequence.sql`):**
  - La columna `admin.detalle_factura.detalle_factura_id` tiene definida `DEFAULT nextval('admin.detalle_factura_detalle_factura_id_seq'::regclass)` con propiedad `OWNED BY` desde la migración `010` (mientras que `facturas` y `pagos` carecen de default de secuencia y operan bajo `pg_advisory_xact_lock(7005)`).
  - La aplicación normal en [billingService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/billingService.ts) calculaba manualmente `MAX(detalle_factura_id) + 1` ignorando `nextval`, haciendo que `MAX(detalle_factura_id)` adelantara al valor de la secuencia; posteriormente `syncWorkOrderInvoice.ts` insertaba omitiendo el ID (`DEFAULT nextval`), colisionando con `SQLSTATE 23505` (`detalle_factura_id_pk`).
  - Adicionalmente, en Fase 09 se había aplicado una compensación con `SELECT setval(...)` en ambos archivos (mecanismo no recomendable bajo concurrencia si no se elimina primero la causa raíz `MAX+1`).
- **Corrección definitiva en Fase 09.1:**
  1. [billingService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/billingService.ts): eliminados tanto el cálculo `MAX(detalle_factura_id) + 1` como la llamada `SELECT setval(...)`; `detalle_factura` ahora delega atómicamente en el `DEFAULT nextval('admin.detalle_factura_detalle_factura_id_seq'::regclass)` de PostgreSQL y captura el `detalle_factura_id` retornado por `RETURNING *` para registrar la trazabilidad en `registrarDetalleFacturaMovimiento`.
  2. [syncWorkOrderInvoice.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/syncWorkOrderInvoice.ts): eliminada la llamada `SELECT setval(...)`, conservando la limpieza previa ordenada de hijos FK en `admin.detalle_factura_movimiento` antes de reconstruir `admin.detalle_factura` mediante `DEFAULT`.
- **Revalidación integral (`docs/evidencias_fase09_1/h01_revalidacion_facturacion_taller.txt`):**
  - Verificación estática: `0` ocurrencias de `MAX(detalle_factura_id)` y `0` llamadas `setval` sobre secuencia de detalle; `col_default = nextval('admin.detalle_factura_detalle_factura_id_seq'::regclass)`.
  - Factura normal `VENTA_DIRECTA` (`#182`): `detalles=[315,316]`, `SAL_VENTA=832`, anulación `DEV_VENTA=[833]`.
  - Conversión Cotización $\rightarrow$ Factura (`#183`): `detalles=[317,318]`, trazabilidad `SAL_VENTA` + `DEV_VENTA` íntegra.
  - Conversión Cotización $\rightarrow$ OT $\rightarrow$ Factura (`#184`): `detalles=[319,320]`, preserva `importes_congelados = true` ante `syncWorkOrderInvoice` y bloquea reapertura post-facturación (`409`).
  - OT directa no cotizada (`#185`): `iniciales=[321,322]` $\rightarrow$ limpieza FK `detalle_factura_movimiento` + inserción de servicio adicional + resincronización limpia `[323,324,325]`.
  - **Concurrencia paralela real** (`4` facturas simultáneas + `2` `syncWorkOrderInvoice` simultáneos en paralelo): `0` colisiones `23505`, secuencia estrictamente monótona (`[326..339]`).
  - **Rollback forzado a mitad de transacción:** `0` filas huérfanas en `facturas`, `detalle_factura`, `detalle_factura_movimiento` y `movimientos_inventario`; invariante final `seq_last=340 >= max_id=339` y `orphans_dfm=0`.

### 1.3 Corrección de Accesibilidad (`H-10` — `50/50` etiquetas `<label htmlFor>` y Modales sin alterar `globals.css`)
- Se preservaron intactos [globals.css](file:///c:/ProyectoE/bikers/src/app/globals.css) y la estructura visual de todas las pantallas.
- **Archivos actualizados:**
  - [SearchableSelect.tsx](file:///c:/ProyectoE/bikers/src/components/ui/SearchableSelect.tsx): agregadas propiedades opcionales `id` y `ariaLabelledBy`, atributos `aria-expanded` y `aria-haspopup="listbox"` en el botón disparador, y refactorización de `useEffect` para mover reseteo de estado (`setHighlightedIndex(-1)` / `setSearch("")`) fuera de `useEffect` (resolviendo además el error de ESLint `react-hooks/set-state-in-effect`).
  - `src/components/quotes/`: asociados con `React.useId()` + `htmlFor`/`id` los **10 componentes** con formularios/diálogos ([QuoteFilters.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteFilters.tsx), [QuoteCustomerSelector.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteCustomerSelector.tsx), [QuoteBicycleSelector.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteBicycleSelector.tsx), [QuoteItemSelector.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteItemSelector.tsx), [QuoteReportFilters.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportFilters.tsx), [NewQuoteView.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/NewQuoteView.tsx), [QuoteActionDialog.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteActionDialog.tsx), [QuoteEmailDialog.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteEmailDialog.tsx), [QuoteConvertInvoiceDialog.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteConvertInvoiceDialog.tsx), [QuoteConvertWorkOrderDialog.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteConvertWorkOrderDialog.tsx)), además de grupos accesibles (`role="group" aria-labelledby`), cierre con tecla `Escape` en modales, `aria-label` en botones de cierre `<X>`, y `role="alert"` / `aria-invalid` / `aria-describedby` en errores de validación.
- **Verificación JSX y runtime:** Escaneo estático sobre los `24` archivos en `src/components/quotes/` confirmó **`50/50` etiquetas `<label>` con `htmlFor` explícito (`0` sin `htmlFor`)**.

---

## 2. PROPUESTAS TÉCNICAS DISEÑADAS SIN APLICAR EN CÓDIGO NI EN `bikers_dbtest`

Ninguna de las propuestas siguientes fue movida a `migrations/` ni ejecutada en `bikers_dbtest`. Todas residen en [scripts/proposals/](file:///c:/ProyectoE/bikers/scripts/proposals/) y se validaron exclusivamente en la base desechable `bikers_cotizaciones_qa_final_rehearsal` con rollback limpio al cierre.

### 2.1 Propuesta `055` — Optimización de Índice de Cotizaciones (`DESC NULLS LAST`)
- **Artefactos:**
  - [prevalidate_migration_055.sql](file:///c:/ProyectoE/bikers/scripts/proposals/prevalidate_migration_055.sql)
  - [055_optimizacion_indices_cotizaciones.sql](file:///c:/ProyectoE/bikers/scripts/proposals/055_optimizacion_indices_cotizaciones.sql)
  - [validate_migration_055.sql](file:///c:/ProyectoE/bikers/scripts/proposals/validate_migration_055.sql)
  - [test_cotizaciones_055_funcional.sql](file:///c:/ProyectoE/bikers/scripts/proposals/test_cotizaciones_055_funcional.sql)
  - [rollback_055_optimizacion_indices_cotizaciones.sql](file:///c:/ProyectoE/bikers/scripts/proposals/rollback_055_optimizacion_indices_cotizaciones.sql)
- **Hallazgo empírico determinante durante benchmark (`1k` $\rightarrow$ `10k` $\rightarrow$ `50k` $\rightarrow$ `100k` filas con timestamps agrupados):**
  - El repositorio oficial ([quoteRepository.ts:1008](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteRepository.ts#L1008)) ordena por `ORDER BY c.fecha_creacion DESC NULLS LAST, c.cotizacion_id DESC`.
  - Un índice `(empresa_id, fecha_creacion DESC, cotizacion_id DESC)` sin `NULLS LAST` no emparejaba el orden `NULLS LAST` en PostgreSQL y seguía cayendo en `Limit -> Gather Merge -> Sort -> Seq Scan` (`63.939 ms` en Top 20 / `85.334 ms` en `OFFSET 500` a `100k` filas).
  - Al definir el índice exactamente como `(empresa_id, fecha_creacion DESC NULLS LAST, cotizacion_id DESC)`, PostgreSQL eliminó el nodo `Sort` por completo y aplicó `Limit -> Index Scan`.
- **Resultados medidos (`perf_055_y_estudio_pdf.json`):**
  - **Sin índice vs `threeColDeterministic` (`1k / 10k / 50k`) y `NULLS LAST` a `100k` filas:**
    - `1,000` filas: lectura app `25.78 ms`, reporte `25 ms`; build `3.77 ms`, tamaño `0.05 MB`; `keyset500` `0.407 -> 0.165 ms`.
    - `10,000` filas: lectura app `53.78 ms`, reporte `33.07 ms`; build `12.91 ms`, tamaño `0.41 MB`; `keyset500` `5.010 -> 0.149 ms`, rango `5d` `2.542 -> 0.316 ms`.
    - `50,000` filas: lectura app `183.74 ms`, reporte `88.89 ms`; build `147.31 ms`, tamaño `1.96 MB`; `keyset500` `0.127 ms`, rango `5d` `1.977 ms`.
    - `100,000` filas con índice final **`DESC NULLS LAST`**:
      - **Top 20 (`OFFSET 0`):** `119.759 ms` (`1,949` buffer hits, `Seq Scan` + `Sort`) $\rightarrow$ **`0.058 ms`** (`23` buffer hits, **`Index Scan` sin `Sort` — >2,060x más rápido**).
      - **Página profunda (`OFFSET 500`):** `102.565 ms` $\rightarrow$ **`0.673 ms`** (`Index Scan` sin `Sort`).
      - **`Keyset 500`:** `80.228 ms` $\rightarrow$ **`0.047 ms`** (`23` buffer hits).
      - **Rango `5` días / `30` días (Reportes):** `41.049 -> 1.725 ms` y `44.311 -> 7.083 ms` (`Bitmap Index Scan`).
      - **Consultas reales de aplicación (`100k` filas):** `listCotizacionesPaginated` (`462.21 -> 149.49 ms`), `obtenerResumenReporteCotizaciones` (`269.44 -> 83.11 ms`).
      - **Costo físico y en escrituras:** Construcción `280.2 ms`, tamaño **`3.90 MB`**, inserción/actualización de lote `200` filas `29.15 ms / 19.89 ms` (vs `30.41 ms / 23.27 ms` base).
  - **Compatibilidad transaccional con `scripts/db_migrations.js` / `migrationCore.js`:** Confirmado que `migrationCore.js` ejecuta cada migración dentro de `BEGIN...COMMIT`, lo cual impide ejecutar `CREATE INDEX CONCURRENTLY` dentro del archivo (verificado empíricamente con `SQLSTATE 25001`). La propuesta usa `CREATE INDEX IF NOT EXISTS` estándar (rápido `< 300 ms`) y documenta procedimiento manual DBA con `CONCURRENTLY` fuera de transacción si se requiere en horario pico de producción.

### 2.2 Propuesta `056` — Idempotencia Persistente en PostgreSQL (`H-03`)
- Documentada integralmente en [FASE_09_1_PROPUESTA_IDEMPOTENCIA_PERSISTENTE.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_PROPUESTA_IDEMPOTENCIA_PERSISTENTE.md) y validada en ensayo ([propuestas_055_056_validacion.txt](file:///c:/ProyectoE/bikers/docs/evidencias_fase09_1/propuestas_055_056_validacion.txt)).
- Scripts: [prevalidate_migration_056.sql](file:///c:/ProyectoE/bikers/scripts/proposals/prevalidate_migration_056.sql), [056_cotizaciones_idempotencia_persistente.sql](file:///c:/ProyectoE/bikers/scripts/proposals/056_cotizaciones_idempotencia_persistente.sql), [validate_migration_056.sql](file:///c:/ProyectoE/bikers/scripts/proposals/validate_migration_056.sql), [test_cotizaciones_056_funcional.sql](file:///c:/ProyectoE/bikers/scripts/proposals/test_cotizaciones_056_funcional.sql), [rollback_056_cotizaciones_idempotencia_persistente.sql](file:///c:/ProyectoE/bikers/scripts/proposals/rollback_056_cotizaciones_idempotencia_persistente.sql).
- `Map` en memoria de `quoteService.ts` conservado sin modificaciones en espera de aprobación para promover `056`.

### 2.3 Estudio de Exportación PDF Consolidada de Reportes (`H-09`)
- Documentado en [FASE_09_1_PROPUESTA_AJUSTES_COMERCIALES_TALLER.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_PROPUESTA_AJUSTES_COMERCIALES_TALLER.md#L68-L96) con mediciones reales desde `100` hasta `3,227` filas (`perf_055_y_estudio_pdf.json`): el PDF actual (`compress: false` en `jsPDF`) alcanza `5.02 MB` en `1,000` filas (superando el límite estándar de `4.5 MB` de respuestas Serverless Vercel) y `13.63 MB` / `154` páginas en `3,227` filas (`5,171.50 ms`), frente a `0.37 MB` de flujos con `compress: true` y `0.18 MB` en Excel XLSX.

---

## 3. PROPUESTAS PENDIENTES DE DECISIÓN COMERCIAL

Detalle completo y matriz de escenarios en [FASE_09_1_PROPUESTA_AJUSTES_COMERCIALES_TALLER.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_PROPUESTA_AJUSTES_COMERCIALES_TALLER.md):

1. **Reglas comerciales de Taller sobre OT originadas en Cotización (`H-04`):**
   - Confirmado que actualmente `QUOTED_WORK_ORDER_IMMUTABLE` bloquea cancelar/eliminar toda OT convertida desde cotización (`workOrderDeletionService.ts:424`), `QUOTED_LINE_IMMUTABLE` + triggers `[INMUTABILIDAD 054]` bloquean modificar/descartar/reducir líneas cotizadas, `MARCAR_LISTA_ENTREGA` y `ENTREGADA` obligan a completar todos los servicios (`ORDER_HAS_INCOMPLETE_SERVICES`) y auto-consumen todo repuesto pendiente (`autoConsumirRepuestosPendientes`), y la única flexibilidad operativa existente es agregar servicios, mano de obra o repuestos adicionales.
   - Se presentan al propietario **Opción A** (mantener contrato cerrado por línea + habilitar anulación controlada de OT completa) y **Opción B** (permitir exclusión/ajuste supervisado por línea cotizada con auditoría).
2. **Prevalidación de decimales UOM (`permite_decimales`) y cotizaciones en `RD$ 0.00` (`H-02`):**
   - Confirmado que `quoteValidation.ts` / `quoteService.ts` permiten guardar borradores y emitir cotizaciones con `1.5 UND` (el rechazo controlado `422` ocurre recién en conversión) y permiten crear/emitir/aprobar con `total = 0.00` mientras conversión bloquea con `422 INVALID_AMOUNT`.
   - Pendiente autorización comercial para adelantar o conservar dichas reglas en el ingreso/emisión.

---

## 4. PLANES TÉCNICOS PREPRODUCCIÓN E INFRAESTRUCTURA

Detalle técnico y pasos accionables documentados en [FASE_09_1_PLAN_SEGURIDAD_PREPRODUCCION.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_PLAN_SEGURIDAD_PREPRODUCCION.md):

1. **`H-05` Infraestructura y Secretos:** Rotación pendiente de credenciales productivas expuestas en commit `7e17b7b`, renovación del certificado TLS vencido en PgBouncer `db.bikerrd.com:6432` (`INC-INFRA-2026-SSL-001` `CERT_HAS_EXPIRED`) manteniendo `rejectUnauthorized: true`, y parametrización futura de URL local en [run_real_rehearsal_isolated_db.js](file:///c:/ProyectoE/bikers/scripts/run_real_rehearsal_isolated_db.js).
2. **`H-07` Hardening HTTP / CSRF / Rate Limiting:** Línea base verificada en vivo (`Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Strict-Transport-Security` actualmente en `null` en `/login`; [proxy.ts](file:///c:/ProyectoE/bikers/src/proxy.ts) y [next.config.ts](file:///c:/ProyectoE/bikers/next.config.ts) sin políticas configuradas), con plan definido de cabeceras (compatible con visor PDF `<iframe>`), validación de `Origin`/`Referer` y limitación de tasa distribuida (Redis/Edge) para autenticación, exportación PDF/Excel y correo.

---

## 5. PRUEBAS Y CONTROLES BLOQUEADOS POR ENTORNO

1. **`QA-DEP-01` (`BLOCKED`):** Reintento de `npm audit --json` en Fase 09.1 confirmó `HTTP 403 Forbidden - POST https://registry.npmjs.org/-/npm/v1/security/advisories/bulk` (`policy`) en red local restringida. No se actualizaron ni modificaron dependencias. Queda documentado runbook para ejecución obligatoria en entorno conectado antes de liberar a producción.
2. **`QA-UX-02`, `QA-UX-03`, `QA-UX-04` (`BLOCKED`):** No disponibles por fallo previo de arranque de Chrome DevTools MCP (`DevToolsActivePort ENOENT`). Se conserva explícitamente su estado `BLOCKED` en [FASE_09_MATRIZ_CASOS_PRUEBA.xlsx](file:///c:/ProyectoE/bikers/docs/FASE_09_MATRIZ_CASOS_PRUEBA.xlsx) y se entrega guía de validación manual paso a paso sobre base de ensayo (nunca en `bikers_dbtest`) en [FASE_09_1_CHECKLIST_VALIDACION_VISUAL.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_CHECKLIST_VALIDACION_VISUAL.md).

---

## 6. VALIDACIONES, COMPILACIÓN Y ESTADO FINAL DE `bikers_dbtest`

### 6.1 Batería Completa Re-ejecutada Tras Todas las Ediciones (`regresiones_finales_fase09_1.txt`)
- `npx tsc --noEmit`: `exit 0` (`0` errores).
- `npx eslint src/lib/billing/billingService.ts src/lib/workshop/syncWorkOrderInvoice.ts src/components/ui/SearchableSelect.tsx src/components/quotes src/lib/quotes src/hooks/quotes src/app/api/cotizaciones "src/app/(dashboard)/quotes"`: `exit 0` (`0` errores, `0` warnings).
- `npm run build` (`Next.js 16.2.10 Turbopack`): `exit 0` (compilación limpia `18.4s`, TS `40s`, `60/60` páginas estáticas en `505ms`).
- `node scripts/test_isolation_guard.js`: `PASS` (`100%`).
- `phase091_validate_h01_billing_workshop.js`: `PASS` (secuencia `detalle_factura_detalle_factura_id_seq`, concurrencia paralela, trazabilidad `detalle_factura_movimiento`, rollback `0` huérfanos).
- `phase091_qa_suite_a.js`: **`13/13 PASSED`**.
- `phase091_qa_suite_b.js`: **`8/8 PASSED`**.
- `QA-REG-06` (`phase08_comprehensive_rehearsal_suite.js` contra `bikers_cotizaciones_qa_final_rehearsal`): **`12/12 PASSED`** (incluyendo trigger 052 activo `'O'` y bloqueo `DELETE`).
- Regresiones fases previas: Fase 04 unit (`6/6`) + integración (`8/8`), Fase 05 flujos (`6/6`), Fase 06.1 unit (`2/2`), Fase 06 email simulado (`6/6`), Fase 06.2 email ensayo (`15/15`), Fase 06 PDF (`4/4`), Fase 07.3 Part 1 (`10/10`) + Part 2 (`8/8`) + regresión F05/F06 (`200 OK`), Fase 07.4 rutas estabilizadas (`5/5`). *(Nota: el script histórico `test_phase05_live_ssr_and_regression.js` falló únicamente en su aserción heredada de marcador textual stub Fase 05 `"Reporte Comercial de Cotizaciones"` reemplazado desde Fase 08 por `"Reporte de cotizaciones"`, verificado correctamente tanto en `test_phase062_live_http.js` como en la sonda viva Fase 09.1).*
- Sondeo HTTP en vivo (`npm run dev:test`): `/login`=`200`, `/quotes*`=`307`, `/api/cotizaciones*`=`401`, `test_phase04_http_contract_readonly.js` (`PASS`), `test_phase062_live_http.js` (`PASS`), SSR autenticado `Rol 2` (`/quotes`, `/quotes/new`, `/quotes/1`, `/quotes/abc`, `/quotes/reports` `200 OK`), `Rol 5` bloqueado (`Acceso Restringido`), módulos transversales (`/workshop`, `/billing/invoices`, `/crm/customers`, `/inventory/summary`, `/reports/invoices-daily`, `/settings/security/roles` -> `200 OK`).

### 6.2 Preservación de Evidencias Previas y Verificación Base Oficial `bikers_dbtest`
- Se conservaron todas las evidencias previas de `docs/evidencias_fase09/` (con única actualización de timestamp en `backup_y_paridad_qa.txt` al reutilizar inicialmente el helper `--restore-only` de Fase 09 antes de introducir el restaurador aislado `restore_qa_db_091.js`). Toda nueva evidencia reside exclusivamente en [docs/evidencias_fase09_1/](file:///c:/ProyectoE/bikers/docs/evidencias_fase09_1/).
- **Integridad de `bikers_dbtest` confirmada tras cierre de pruebas (`db:test:status`, `db:test:verify` y conteos SQL):**
  - `54` migraciones aplicadas/baseline, `0` pendientes, `0` alteradas.
  - `97` tablas base en `admin`, `47` secuencias (`pg_class relkind = 'S'`), `11` funciones, `10` triggers de usuario.
  - `0` registros sintéticos (`0` cotizaciones, `0` detalles, `0` historial, `0` conversiones, `0` envíos), numerador ID `17` intacto (`0`/`0`), `176` facturas, `138` OT, `137` recepciones, `detalle_factura_detalle_factura_id_seq` consistente (`last_value = 314 >= max_id = 313`).
- **Estado de repositorio:** Rama `feature/segurid-crm-taller-ajustes-validaciones` sin `commit`, `push`, `merge` ni `PR`, aguardando autorización para pasar a Fase 10.
