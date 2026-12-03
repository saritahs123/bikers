# PROYECTO RIDELAB RD / BIKERS — FASE 09.2: OPTIMIZACIÓN Y CORRECCIONES TÉCNICAS FINALES

**Fecha:** 2026-12-02  
**Rama:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Ambiente:** Local de pruebas (`APP_ENV=test`, `127.0.0.1:5432`, `bikers_dbtest`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`)  
**Alcance:** Cierre de optimización de índices (`055`), idempotencia persistente (`056`), validación temprana UOM en productos, reglas de borradores/emisión en `RD$ 0.00`, compresión del PDF consolidado de reportes y verificación integral controlada. Taller Opción B queda reservado para la Fase 09.3.

---

## 1. Resumen de Cambios Aplicados

| Área | Cambio implementado | Referencia principal |
| :--- | :--- | :--- |
| **Índice listado/reportes (`055`)** | Promoción y aplicación de `idx_cotizaciones_empresa_fecha_creacion` sobre `(empresa_id, fecha_creacion DESC NULLS LAST, cotizacion_id DESC)` mediante `CREATE INDEX IF NOT EXISTS`. Sin índices equivalentes preexistentes. | `migrations/055_optimizacion_indices_cotizaciones.sql` |
| **Idempotencia persistente (`056`)** | Reemplazo del `Map` en memoria (`quoteService.ts`) por `admin.cotizacion_idempotencia` en PostgreSQL para `CREAR_COTIZACION` (`201`) y `EMITIR_COTIZACION` (`200`). Serialización concurrente intra-TX con `pg_advisory_xact_lock` + `SELECT ... FOR UPDATE`, validación canónica SHA-256 (`payload_hash`), replay exacto (`response_snapshot`), conflicto HTTP `409 DUPLICATE_CONFLICT` por payload alterado, otro usuario de la misma empresa o reutilización entre cotizaciones, atomicidad ante `ROLLBACK` y retención TTL de **24 horas** (`expira_en`). Límite operativo: filas expiradas se depuran de forma perezosa al reutilizar la clave o invocando `admin.limpiar_cotizacion_idempotencia_expirada(500)`. | `migrations/056_cotizaciones_idempotencia_persistente.sql`, `src/lib/quotes/quoteRepository.ts`, `src/lib/quotes/quoteService.ts` |
| **Validación temprana UOM** | Lectura autoritativa de `admin.unidad_medida.permite_decimales` en `validateAndFetchCatalogItems`. En `resolveAndCalculateLines` (cubre cálculo `/calcular`, creación `POST`, edición `PATCH` y emisión `POST /emitir`) rechaza cantidades fraccionarias en `PRODUCTO` cuando `permite_decimales = false` con HTTP `422` (`details.codigo = "UOM_DECIMAL_NOT_ALLOWED"`), sin restringir productos con `permite_decimales = true` ni cantidades decimales en líneas `SERVICIO`. UI sincronizada con `step="1"`, `min="1"`, alerta en selector/tabla y bloqueo previo al envío. | `src/lib/quotes/quoteRepository.ts`, `src/lib/quotes/quoteService.ts`, `src/hooks/quotes/useQuoteForm.ts`, `src/components/quotes/QuoteItemSelector.tsx`, `src/components/quotes/QuoteItemsTable.tsx` |
| **Cotizaciones `RD$ 0.00` solo borrador** | Creación y edición de borradores con total `RD$ 0.00` permitidas; `emitirCotizacion` bloquea `total <= 0` con HTTP `422 INVALID_AMOUNT` antes de consumir el numerador `17` (`admin.codigo_sistema`). No se alteraron `quoteCalculation.ts` ni `quoteMonetary.ts`. UI conserva habilitado **Guardar Borrador**, deshabilita **Emitir Cotización** (`NewQuoteView`, `QuoteActionMenu`, `QuoteActionDialog`) e informa mediante alertas en formulario, diálogo y detalle. | `src/lib/quotes/quoteService.ts`, `src/hooks/quotes/useQuoteForm.ts`, `src/components/quotes/NewQuoteView.tsx`, `src/components/quotes/QuoteDetailView.tsx`, `src/components/quotes/QuoteListView.tsx`, `src/components/quotes/QuoteActionMenu.tsx`, `src/components/quotes/QuoteActionDialog.tsx`, `src/components/security/SecurityConfirmDialog.jsx` |
| **Compresión PDF reportes** | Activado `compress: true` en `new jsPDF(...)` dentro de `buildQuoteReportPdfBuffer` manteniendo layout, logo y paginación; añadido control posterior `QUOTE_REPORT_PDF_MAX_BYTES = 4_000_000` (4.00 MB decimales) que lanza `QuoteError("PAYLOAD_TOO_LARGE", ..., 422)` recomendando acotar filtros/fechas o usar Excel, sin truncamiento silencioso. Sin cambios en `billingPdfService.ts` ni `quotePdfService.ts`. | `src/lib/quotes/quoteReportExportService.ts` |

---

## 2. Migraciones Promovidas y Aplicadas (`bikers_dbtest`)

1. **Respaldo preventivo:** `pg_dump -Fc` verificado con `pg_restore --list` antes de migrar (`bikers_dbtest_phase092_pre_055_056_2026-12-03T01-39-38-746Z.dump`, `1,185,995` bytes, `1,591` entradas).
2. **Validación previa en base de ensayo (`bikers_cotizaciones_qa_final_rehearsal`):** `phase091_verify_proposals_055_056.js` aprobó prevalidación, aplicación, validación, pruebas SQL funcionales, rollback bloqueado ante filas activas (`056`) y rollback limpio en `055` y `056`.
3. **Promoción y ejecución oficial en `bikers_dbtest` (`npm run db:test:migrate`):**
   - `055_optimizacion_indices_cotizaciones.sql`: aplicada en `127 ms` (`[VALIDATE 055 OK]`).
   - `056_cotizaciones_idempotencia_persistente.sql`: aplicada en `76 ms` (`[VALIDATE 056 OK]`).

---

## 3. Resultados de Pruebas Focalizadas y Validación Técnica

### 3.1 Suite focalizada Fase 09.2 en ensayo (`bikers_cotizaciones_qa_final_rehearsal` + `055`/`056`)

| Grupo | Casos cubiertos | Resultado |
| :--- | :--- | :--- |
| **A — Idempotencia persistente** | Concurrencia real en 2 procesos OS separados (`CREAR_COTIZACION` `201` y `EMITIR_COTIZACION` `200`, Numerador `17` avanza `+1`), replay post-reinicio con orden distinto de llaves JSON y edición posterior del borrador (devuelve snapshot original), conflictos `409 DUPLICATE_CONFLICT` por payload alterado, otro usuario o distinta cotización, aislamiento por `empresa_id`, atomicidad ante `ROLLBACK` (`0` filas huérfanas), reemplazo y limpieza de claves >24h (`admin.limpiar_cotizacion_idempotencia_expirada(500)` = `1`), llave inválida (`400`). | **PASS (`A1..A8`)** |
| **B — Validación temprana UOM** | Producto `UND` (`permite_decimales = false`, `producto_id=1`) con `1.5`: rechazado (`422`, `UOM_DECIMAL_NOT_ALLOWED`) en `/calcular`, `POST /cotizaciones`, `PATCH /cotizaciones/[id]` y `POST /emitir` (Numerador `17` intacto). Producto `ML` (`permite_decimales = true`, `producto_id=247`) y `SERVICIO` con cantidades fraccionarias: aceptados en todo el ciclo hasta emisión (`200`/`201`). | **PASS (`B1..B5`)** |
| **C — Cotizaciones `RD$ 0.00`** | Borrador vacío (`201`) y borrador con línea `RD$ 0.00` creados (`201`) y editados (`200`); intento de emisión rechazado (`422 INVALID_AMOUNT`) sin consumir Numerador `17`; `getAvailableQuoteActions(..., 0).canEmit === false`. | **PASS (`C1..C4`)** |
| **D — PDF comprimido reportes** | `buildQuoteReportPdfBuffer` con `FlateDecode` (`/FlateDecode` verificado), endpoint HTTP `GET /api/cotizaciones/reportes/exportar?formato=pdf` -> `200 OK`, y rechazo controlado `422 PAYLOAD_TOO_LARGE` al superar `4,000,000` bytes (`16,833` filas densas -> `4,714,117` bytes). | **PASS (`D1..D3`)** |
| **E — Seguridad y regresión** | Listado con índice `055`, RBAC `401`/`403` y aislamiento multiempresa (`403`/`404`) en ensayo; regresión Facturación y Taller (`phase091_validate_h01_billing_workshop.js` con `055`/`056` aplicadas). | **PASS (`E1..E3` + `H-01 PASS`)** |

### 3.2 Comparativa de tamaño PDF consolidado de reportes (antes vs. después)

Misma estructura de filas de estudio de la Fase 09.1 (`buildQuoteReportPdfBuffer`), conservando exactamente el número de páginas y el logo corporativo:

| Filas | Páginas (antes / después) | Tamaño Fase 09.1 (sin comprimir) | Tamaño Fase 09.2 (`compress: true`) | Reducción | Tiempo (ms) |
| ---: | :---: | ---: | ---: | ---: | ---: |
| 100 | 6 / 6 | 1,616,373 B (1.54 MiB) | 145,049 B (0.15 MB) | -91.03% | 591.39 |
| 500 | 25 / 25 | 3,238,499 B (3.09 MiB) | 249,456 B (0.25 MB) | -92.30% | 960.16 |
| 1,000 | 48 / 48 | 5,262,772 B (5.02 MiB) | 378,759 B (0.38 MB) | -92.80% | 1,575.43 |
| 1,500 | 72 / 72 | 7,291,563 B (6.95 MiB) | 509,501 B (0.51 MB) | -93.01% | 2,052.61 |
| 2,000 | 96 / 96 | 9,320,372 B (8.89 MiB) | 640,223 B (0.64 MB) | -93.13% | 2,686.79 |
| 3,227 | 154 / 154 | 14,295,617 B (13.63 MiB) | 959,688 B (0.96 MB) | -93.29% | 4,116.55 |

### 3.3 Compilación, Lint, Build y Live HTTP/SSR sobre `bikers_dbtest`

- `npx tsc --noEmit`: exit `0`.
- `npx eslint` sobre los 12 archivos de código modificados: exit `0`.
- `npm run build` (ejecutado limpiando `.next` previo): exit `0` (`Compiled successfully in 15.6s`, `60/60` páginas estáticas).
- Live sobre `npm run dev:test`:
  - `test_phase062_live_http.js`: HTTP `401`/`400`/`403`/`404` y `9` rutas SSR (`200 OK`).
  - `test_phase05_live_ssr_and_regression.js`: `L5-01`, `L5-02` (`/quotes/reports` actualizado a Fase 08/09), `L5-03`, `L5-05`, `L5-06` y `L5-07` aprobados (`L5-04` omitido en `bikers_dbtest` por ausencia de usuario Rol 6 activo, cubierto previamente en ensayo).
  - `phase092_live_smoke.js` (solo lectura): `/api/cotizaciones/calcular` con `1.5 UND` -> `422 UOM_DECIMAL_NOT_ALLOWED`; producto `ML` `1.5` -> `200`; servicio `1.5` -> `200`; `/api/cotizaciones/reportes/exportar?formato=pdf` -> `200`, `118,387` B (`%PDF-`, `/FlateDecode`).

---

## 4. Estado Final de `bikers_dbtest`

Verificado tras todas las pruebas (`npm run db:test:status`, `npm run db:test:verify` e inspección SQL de solo lectura):

- **Migraciones:** `56` aplicadas / baseline, `0` pendientes, `0` alteradas (`Tampered: 0`), checksums e integridad cronológica confirmados.
- **Tablas en schema `admin`:** `98` (`admin.cotizacion_idempotencia` con `4` índices).
- **Índice `055`:** `idx_cotizaciones_empresa_fecha_creacion` activo en `admin.cotizaciones`.
- **Registros comerciales en `bikers_dbtest`:** `cotizaciones = 0`, `cotizacion_idempotencia = 0`, `cotizacion_conversion = 0`, `cotizacion_envio_email = 0`, `num17_max = 0`.

---

## 5. Archivos Modificados o Promovidos en el Repositorio

- **Backend / Exportación:** `src/lib/quotes/quoteRepository.ts`, `src/lib/quotes/quoteService.ts`, `src/lib/quotes/quoteReportExportService.ts`
- **Frontend / Hooks:** `src/hooks/quotes/useQuoteForm.ts`, `src/components/quotes/QuoteItemSelector.tsx`, `src/components/quotes/QuoteItemsTable.tsx`, `src/components/quotes/QuoteActionMenu.tsx`, `src/components/quotes/QuoteActionDialog.tsx`, `src/components/quotes/NewQuoteView.tsx`, `src/components/quotes/QuoteDetailView.tsx`, `src/components/quotes/QuoteListView.tsx`, `src/components/security/SecurityConfirmDialog.jsx`
- **Migraciones y scripts promovidos:** `migrations/055_optimizacion_indices_cotizaciones.sql`, `migrations/056_cotizaciones_idempotencia_persistente.sql`, `scripts/prevalidate_migration_055.sql`, `scripts/validate_migration_055.sql`, `scripts/rollback_055_optimizacion_indices_cotizaciones.sql`, `scripts/test_cotizaciones_055_funcional.sql`, `scripts/prevalidate_migration_056.sql`, `scripts/validate_migration_056.sql`, `scripts/rollback_056_cotizaciones_idempotencia_persistente.sql`, `scripts/test_cotizaciones_056_funcional.sql`

---

## 6. Hallazgos o Puntos Pendientes

- **Taller Opción B (ajuste supervisado por línea):** sin implementar en esta fase; reservado explícitamente para la **Fase 09.3**.
- **Retención TTL de `admin.cotizacion_idempotencia`:** la limpieza por lote (`admin.limpiar_cotizacion_idempotencia_expirada`) requiere invocación programada o mantenimiento periódico para purgar claves expiradas que no vuelvan a ser consultadas.
