# FASE 08 — IMPLEMENTACIÓN DE REPORTES E INDICADORES COMERCIALES DE COTIZACIONES

**Estado:** COMPLETADA EN AMBIENTE LOCAL DE PRUEBAS (`bikers_dbtest` + ensayo en `bikers_cotizaciones_reportes_rehearsal`)  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Fecha de cierre:** 2026-12-02  
**Alcance y restricciones:** Ambiente local de pruebas únicamente (`APP_ENV=test`, `127.0.0.1:5432/bikers_dbtest`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`); sin cambios a migraciones `001..054` ni creación de migración `055`; sin escritura de datos de prueba en `bikers_dbtest`; sin conexión a producción/AWS/Vercel; sin commits/push/PR; sin iniciar Fase 09.

---

## 1. Resumen Ejecutivo

En la Fase 08 se implementó integralmente el módulo de **Reporte de Cotizaciones** en la ruta oficial [/quotes/reports](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/reports/page.tsx) (`COTIZACIONES_REPORTE`, `pantalla_id = 44`), alineado a la identidad visual, seguridad RBAC, aislamiento multiempresa y arquitectura backend/frontend de RideLab RD:

1. **Backend analítico dedicado (4 endpoints GET + servicios + repositorios):** `filtros`, `resumen`, `detalle` y `exportar` bajo transacciones PostgreSQL `REPEATABLE READ READ ONLY`, con límites semiabiertos en `America/Santo_Domingo` y precisión monetaria exacta sobre centavos (`BigInt`).
2. **Modelo dual Población vs. Eventos y salvaguardas analíticas:** KPIs principales y complementarios sobre la población creada en el rango seleccionado, evolución comercial basada en eventos reales de emisión (`fecha_emision`) y conversión (`fecha_conversion`) agrupados dinámicamente (`DAY` / `WEEK` / `MONTH` con rellenado de ceros), tasa de conversión anclada a población base elegible cuando se filtra por `estado` o `destino_conversion`, y preservación histórica de conversiones independientemente de anulaciones o facturación posterior.
3. **Exportación server-side real:** Generación en servidor de Excel (`.xlsx` mediante `ExcelJS`, hojas `Resumen` y `Detalle`, formatos numéricos `"RD$"#,##0.00` y saneamiento anti-inyección de fórmulas) y PDF A4 horizontal (`jsPDF` + `autoTable` con logotipo corporativo, paginación `Página X de Y`, leyenda *"No Válido como Comprobante Fiscal"* y tope explícito de `10,000` registros sin truncamiento silencioso).
4. **Frontend integrado al sistema de reportes:** Reutilización de [ReportHeader.tsx](file:///c:/ProyectoE/bikers/src/components/reports/ReportHeader.tsx), [ReportKpiCard.tsx](file:///c:/ProyectoE/bikers/src/components/reports/ReportKpiCard.tsx), [ReportPagination.tsx](file:///c:/ProyectoE/bikers/src/components/reports/ReportPagination.tsx), [ReportAccessDenied.tsx](file:///c:/ProyectoE/bikers/src/components/reports/ReportAccessDenied.tsx), [SearchableSelect.tsx](file:///c:/ProyectoE/bikers/src/components/ui/SearchableSelect.tsx) y [QuoteStatusBadge.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteStatusBadge.tsx).
5. **Validación integral aprobada:** Suite funcional/consistencia/RBAC de 11 roles en base de ensayo independiente (`bikers_cotizaciones_reportes_rehearsal`, 11/11 verificaciones aprobadas), benchmark `EXPLAIN (ANALYZE, BUFFERS)` con `615` cotizaciones (`0.25 ms`–`4.34 ms`), baterías de regresión Fases 01–07.4 al 100 %, `npx tsc --noEmit` (`exit 0`), ESLint focalizado (`exit 0`), `npm run build` (`exit 0`, `60/60` rutas) e integridad intacta de `bikers_dbtest` (`54` migraciones aplicadas, `0` pendientes, `0` alteradas).

---

## 2. Confirmación de Ambiente y Línea Base Previa

Auditoría ejecutada antes y después de la implementación sobre la base local de pruebas `bikers_dbtest` (`scripts/test_isolation_guard.js` + consulta de estructura/conteo):

| Parámetro / Métrica | Valor verificado |
|---|---|
| Host / Puerto / BD / Usuario | `127.0.0.1` : `5432` / `bikers_dbtest` / `bikers_test` (`PostgreSQL 18.6`) |
| `APP_ENV` / Servicios externos | `test` / `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false` |
| Tablas / Secuencias / Funciones / Triggers | `97` tablas / `47` secuencias / `11` funciones / `10` triggers |
| Migraciones aplicadas / pendientes / alteradas | `54` / `0` / `0` |
| Cotizaciones / Conversiones / Envíos email | `0` / `0` / `0` |
| Facturas / Órdenes de trabajo / Recepciones | `176` / `138` / `137` |
| Numerador `COTIZACION` (`codigo_sistema_id = 17`) | Empresa `1` -> `ultimo_numero: 0` (`activo: true`); Empresa `2` -> `ultimo_numero: 0` (`activo: true`) |
| `node scripts/test_isolation_guard.js` | **APROBADO** (`100 %`, bloques 1, 2 y 3 verificados) |

---

## 3. Inspección Real de Esquema de BD, Roles e Infraestructura de Reportes

- **Tablas del módulo Cotizaciones inspeccionadas:**
  - `admin.estado_cotizacion`: 7 estados activos (`BORRADOR`, `EMITIDA`, `APROBADA`, `RECHAZADA`, `VENCIDA`, `CONVERTIDA`, `ANULADA`).
  - `admin.cotizaciones`: fechas `fecha_creacion`, `fecha_emision`, `fecha_vencimiento`; desglose `subtotal_bruto`, `descuento_total`, `impuesto_total`, `total`; propietario `usuario_creacion`; campos confidenciales `nota_interna` excluidos de toda salida de reportes.
  - `admin.cotizacion_detalle`: líneas `PRODUCTO` / `SERVICIO` con campo confidencial `costo_unitario` excluido de reportes y exportaciones.
  - `admin.cotizacion_conversion`: relación 1:1 inmutable con `tipo_conversion IN ('FACTURA', 'ORDEN_TRABAJO')`, `factura_id`, `orden_trabajo_id`, `fecha_conversion`.
  - Catálogos asociados: `admin.clientes` (sin columna `razon_social`; `nombre_completo` / `nombre` / `apellido`), `admin.usuario` + `admin.usuario_identidad`, `admin.empresa` (`nombre_comercial`, `rnc`, `logotipo_url`), `admin.facturas`, `admin.ordenes_trabajo` + `admin.estado_orden_trabajo`.
- **Empresas activas en `admin.empresa`:** ID `1` (`RIDE LAB TEST`, RNC `131000000`) e ID `2` (`Taller SD TEST`, RNC `131000001`).
- **Matriz RBAC real en `admin.rol_funcional` para `COTIZACIONES_REPORTE` (`pantalla_id = 44`, ruta `/quotes/reports`):**
  - Roles con acceso (`puede_ver = true`, `puede_exportar = true`): `1` (Administrador General), `2` (Administrador de Empresa), `3` (Supervisor Comercial), `6` (Auditor), `7` (Analista Comercial), `8` (Consulta Ejecutiva).
  - Roles denegados (`puede_ver = false`, `puede_exportar = false`): `4` (Supervisor de Ruta), `5` (Operador), `9` (Soporte Técnico), `10` (Preuba), `11` (FELIX — estado `INACTIVO`).

---

## 4. Decisiones de Reutilización de Pantalla y Componentes

- **Pantalla oficial única:** Se reutilizó exactamente [/quotes/reports](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/reports/page.tsx) mapeada a `COTIZACIONES_REPORTE` en el Sidebar y `navigationConfig.ts`, sin crear rutas paralelas ni alterar la matriz RBAC ni [Sidebar.tsx](file:///c:/ProyectoE/bikers/src/components/layout/Sidebar.tsx).
- **Componentes de UI y estilos reutilizados:** [ReportHeader.tsx](file:///c:/ProyectoE/bikers/src/components/reports/ReportHeader.tsx), [ReportKpiCard.tsx](file:///c:/ProyectoE/bikers/src/components/reports/ReportKpiCard.tsx), [ReportPagination.tsx](file:///c:/ProyectoE/bikers/src/components/reports/ReportPagination.tsx), [ReportAccessDenied.tsx](file:///c:/ProyectoE/bikers/src/components/reports/ReportAccessDenied.tsx), [SearchableSelect.tsx](file:///c:/ProyectoE/bikers/src/components/ui/SearchableSelect.tsx), [QuoteStatusBadge.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteStatusBadge.tsx) y utilidades de formato de [quotePdfService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quotePdfService.ts) / [quoteFormatters.ts](file:///c:/ProyectoE/bikers/src/components/quotes/quoteFormatters.ts).
- **Aislamiento de archivos protegidos:** No se modificaron [billingPdfService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/billingPdfService.ts), [quotePdfService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quotePdfService.ts), `globals.css`, ni migraciones `001..054`.

---

## 5. Definición Oficial de Indicadores, Fórmulas y Casos Límite

### 5.1 Indicadores Principales (6 KPI Cards)

| Indicador | Fórmula / Criterio sobre Población Filtrada (`fecha_creacion`) |
|---|---|
| **Total de Cotizaciones** | `COUNT(*)` de `admin.cotizaciones` que cumplen los filtros seleccionados. |
| **Monto Cotizado Total** | `SUM(c.total)` donde `ec.codigo NOT IN ('BORRADOR', 'ANULADA') AND c.fecha_emision IS NOT NULL`. Excluye borradores y anuladas. |
| **Aprobadas Sin Convertir** | `COUNT(*)` donde `ec.codigo = 'APROBADA' AND cc.cotizacion_conversion_id IS NULL`. |
| **Cotizaciones Convertidas** | `COUNT(*)` donde `cc.cotizacion_conversion_id IS NOT NULL` (preserva conversiones históricas aun si la factura fue anulada posteriormente o la OT fue facturada). |
| **Monto Convertido** | `SUM(c.total)` sobre cotizaciones convertidas (`cc.cotizacion_conversion_id IS NOT NULL`), preservando los montos comerciales aprobados al cotizar. |
| **Tasa de Conversión (%)** | `ROUND((convertidas_emitidas * 100.0) / emitidas_no_anuladas, 2)` usando `BigInt` (`roundBigIntHalfAwayFromZero`) acotado a `[0.00, 100.00]`. |

### 5.2 Regla Anti-Engaño de la Tasa de Conversión y Denominador Cero

- **Denominador `0`:** Si `emitidas_no_anuladas = 0`, `tasa_conversion_porcentaje = 0` (`tasa_conversion_tiene_elegibles = false`, sin `NaN` ni `Infinity`).
- **Filtro por `estado` o `destino_conversion`:** Cuando el usuario filtra por un estado específico (ej. `CONVERTIDA` o `ANULADA`) o destino de conversión, la tasa de conversión en el KPI se mantiene **anclada a la población base elegible** (mismos filtros de empresa, fechas, cliente, tipo, responsable y código, omitiendo `estado` y `destino_conversion`), evitando mostrar tasas falsas de `100 %` o `0 %` y explicándolo en `tasa_conversion_alcance = "POBLACION_BASE_SIN_FILTRO_ESTADO_DESTINO"`.

### 5.3 Indicadores Complementarios (10 Métricas)

Desglosados en [QuoteReportKpis.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportKpis.tsx) y calculados en [quoteReportRepository.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportRepository.ts):
1. **Emitidas en el ciclo** (`fecha_emision IS NOT NULL`)
2. **Pendientes de aprobación** (`ec.codigo = 'EMITIDA'`)
3. **Aprobadas vigentes** (`ec.codigo = 'APROBADA' AND cc.cotizacion_conversion_id IS NULL AND (fecha_vencimiento IS NULL OR CURRENT_TIMESTAMP <= fecha_vencimiento)`)
4. **Aprobadas con vigencia vencida** (`ec.codigo = 'APROBADA' AND cc.cotizacion_conversion_id IS NULL AND CURRENT_TIMESTAMP > fecha_vencimiento`, conservando su estado `APROBADA`)
5. **Rechazadas** (`ec.codigo = 'RECHAZADA'`)
6. **Vencidas** (`ec.codigo = 'VENCIDA'`)
7. **Anuladas** (`ec.codigo = 'ANULADA'`)
8. **Borradores** (`ec.codigo = 'BORRADOR'`)
9. **Conversiones a Factura directa** (`cc.tipo_conversion = 'FACTURA'`)
10. **Conversiones a Orden de Trabajo** (`cc.tipo_conversion = 'ORDEN_TRABAJO'`)

- **Cotizaciones `RD$ 0.00`:** Contabilizan normalmente en los conteos de estado y montos (`0.00`) sin divisiones inválidas.

---

## 6. Zona Horaria, Rangos Semiabiertos y Semántica Temporal

- **Zona horaria oficial:** `America/Santo_Domingo` (`QUOTE_REPORT_TIMEZONE`).
- **Límites SQL semiabiertos (SARGable, sin aplicar funciones sobre la columna indexada):**
  ```sql
  campo >= ($desde::date::timestamp AT TIME ZONE 'America/Santo_Domingo')
  AND campo < (($hasta::date + 1)::timestamp AT TIME ZONE 'America/Santo_Domingo')
  ```
- **Alcance Población (`fecha_creacion`):** Usado en KPIs principales, KPIs complementarios, distribución por estados, conversiones por destino, detalle paginado, totales al pie y exportación `Detalle`.
- **Alcance Evento (`fecha_emision` y `fecha_conversion`):** Usado exclusivamente en la serie de **Evolución Comercial**, contabilizando eventos ocurridos dentro del rango aunque la cotización original haya sido creada en otro mes. La serie usa `generate_series` con relleno automático en `0` para períodos sin actividad y `DATE_TRUNC($unit, (ts AT TIME ZONE 'America/Santo_Domingo')::date::timestamp)`.

---

## 7. Filtros Implementados, Validaciones y Comportamiento de Consulta

Definidos en [quoteReportValidation.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportValidation.ts), [QuoteReportFilters.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportFilters.tsx) y [useQuoteReport.ts](file:///c:/ProyectoE/bikers/src/hooks/quotes/useQuoteReport.ts):

- **Filtros implementados:**
  1. `empresa_id`: Selector renderizado **únicamente** cuando `capabilities.isSuperAdmin === true` (`Rol 1` activo).
  2. Presets rápidos de fechas: *Mes actual* (por defecto `YYYY-MM-01` hasta hoy en `America/Santo_Domingo`), *Hoy*, *Últimos 7 días*, *Mes anterior*, *Este año*.
  3. `fecha_desde` y `fecha_hasta` (`YYYY-MM-DD`).
  4. `estado` (Todos + 7 estados oficiales).
  5. `cliente_id` (`SearchableSelect` filtrado por empresa activa).
  6. `tipo_cotizacion` (`TODOS`, `PRODUCTOS`, `SERVICIOS`, `PRODUCTOS_Y_SERVICIOS`, evaluado sin duplicar filas mediante subconsultas `EXISTS` / `LATERAL` sobre `admin.cotizacion_detalle`).
  7. `usuario_id` / Responsable (`SearchableSelect`).
  8. `destino_conversion` (`TODOS`, `FACTURA_DIRECTA`, `ORDEN_TRABAJO`, `SIN_CONVERTIR`).
  9. `codigo_cotizacion` / `codigo` (búsqueda parcial escapada para `ILIKE`).
- **Validaciones estrictas (`422 VALIDATION_ERROR`):** Formato `YYYY-MM-DD` real en calendario gregoriano (rechaza ej. `2026-02-31`), `fecha_desde <= fecha_hasta`, rango máximo `QUOTE_REPORT_MAX_DAYS_SPAN = 732` días, whitelists estrictas de `estado`, `tipo_cotizacion`, `destino_conversion`, `sortBy`, `sortOrder`, `formato` (`excel` | `pdf`), `page >= 1`, `limit <= 100`.
- **Patrón de borrador vs. aplicado:** `draftFilters` permite ajustar múltiples criterios antes de presionar **Consultar**, indicando cambios pendientes y reiniciando a `page = 1` en cada nueva consulta. `Limpiar filtros` restablece el período por defecto del mes actual. Se protegen carreras de red mediante `AbortController` y secuencia incremental `requestSeqRef`.

---

## 8. Arquitectura Backend Implementada

| Archivo | Responsabilidad principal |
|---|---|
| [quoteReportTypes.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportTypes.ts) | DTOs estrictos de filtros, capacidades UI, KPIs, distribuciones, evolución, detalle y exportación. |
| [quoteReportPermissions.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportPermissions.ts) | `authorizeQuoteReportOperation`, `authorizeQuoteReportHttpRequest` (precedencia `401 -> 403 -> 422`), `getQuoteReportCapabilitiesForUser`. |
| [quoteReportValidation.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportValidation.ts) | Validación estricta de fechas/calendario, rango máximo, enums, paginación y `determineEvolutionGrouping`. |
| [quoteReportRepository.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportRepository.ts) | Transacción `REPEATABLE READ READ ONLY` (`withRepeatableReadTransaction`), consultas parametrizadas secuenciales por cliente sin concurrencia de `PoolClient`, métricas agregadas sin duplicación por líneas, detalle con totales de población. |
| [quoteReportService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportService.ts) | Orquestación de opciones, resumen con tasa de conversión en `BigInt`, detalle paginado y payload de exportación (bloqueo `422` si supera `10,000` filas). |
| [quoteReportExportService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportExportService.ts) | Construcción en servidor de `Buffer` ExcelJS y `Buffer` PDF A4 horizontal sin exponer datos internos. |
| [filtros/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/reportes/filtros/route.ts) | `GET /api/cotizaciones/reportes/filtros` (opciones de filtro por empresa). |
| [resumen/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/reportes/resumen/route.ts) | `GET /api/cotizaciones/reportes/resumen` (KPIs, distribuciones, evolución). |
| [detalle/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/reportes/detalle/route.ts) | `GET /api/cotizaciones/reportes/detalle` (tabla paginada, ordenada y totales). |
| [exportar/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/reportes/exportar/route.ts) | `GET /api/cotizaciones/reportes/exportar` (Excel/PDF con `Cache-Control: private, no-store...` y `X-Content-Type-Options: nosniff`). |

---

## 9. Seguridad RBAC y Aislamiento Multiempresa

- Autenticación mediante `getWorkshopSession()` (`401 UNAUTHORIZED` si no existe sesión activa).
- Verificación obligatoria de al menos un rol funcional `ACTIVO` en `admin.rol_funcional` (rol principal o rol adicional).
- Evaluación exclusiva sobre `COTIZACIONES_REPORTE` via `getScreenPermissions("COTIZACIONES_REPORTE", usuario_id)` considerando overrides por usuario en `admin.usuario_permiso_personalizado`:
  - `VIEW_REPORT`: exige `puede_ver = true`.
  - `EXPORT_REPORT`: exige `puede_ver = true && puede_exportar = true` en servidor (el botón UI también se oculta cuando `canExport = false`).
  - Navegación a detalle (`/quotes/[id]`): condicionada a `COTIZACIONES_DETALLE.puede_ver` (`canViewDetail`).
- **Aislamiento multiempresa:** `validateCompanyAccess(session.empresa_id, requestedEmpresaId, isSuperAdmin)` verifica query `?empresa_id=` y header `x-empresa-id`. Todo usuario no SuperAdmin que solicite otra empresa recibe HTTP `403 COMPANY_ACCESS_DENIED`. Además, las empresas inactivas son rechazadas con `403`.

---

## 10. Implementación Frontend

- **SSR Guard ([page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/reports/page.tsx)):** Envuelve la vista con `ProtectedServerPage` (`screenCode="COTIZACIONES_REPORTE"`) e inyecta `initialEmpresaId`, `initialCompany` y `serverCapabilities`.
- **Estado y descargas ([useQuoteReport.ts](file:///c:/ProyectoE/bikers/src/hooks/quotes/useQuoteReport.ts)):** Maneja `draftFilters`, `appliedFilters`, recarga de opciones de cliente/responsable al cambiar de empresa (SuperAdmin), estados de carga independientes (`loadingSummary`, `loadingDetail`, `isExportingExcel`, `isExportingPdf`), lectura de `Content-Disposition` para descarga de Blob y manejo de errores HTTP `403`/`422`.
- **Contenedor ([QuoteReportView.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportView.tsx)):** Breadcrumb `COTIZACIONES > Reporte de cotizaciones`, `ReportHeader`, banners de error/exportación, filtros, KPIs, gráficos, tabla de detalle y nota metodológica explicativa.
- **Tabla ([QuoteReportTable.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportTable.tsx)):** Columnas ordenables (`fecha_creacion`, `fecha_emision`, `fecha_vencimiento`, `codigo_cotizacion`, `cliente_nombre`, `total`), `QuoteStatusBadge` + indicador de vigencia vencida cuando aplica, tipo calculado sin duplicación, vínculo al documento generado (Factura u OT + su estado actual), totales de la población completa al pie, paginación server-side (`ReportPagination`) y estado vacío exacto *"No se encontraron cotizaciones para los filtros seleccionados."*.

---

## 11. Gráficos Implementados (Sin Librerías Externas Nuevas)

Implementados con HTML/Tailwind semántico en [QuoteReportCharts.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportCharts.tsx), consistentes con `DashboardView.tsx`:
1. **Distribución por Estado (Población):** Barras proporcionales por los 7 estados oficiales ordenados (`BORRADOR` a `ANULADA`), mostrando cantidad, `%` de población y monto `RD$`, reutilizando `QuoteStatusBadge`.
2. **Conversiones por Destino (Relación 1:1):** Comparativo entre `Factura Directa` y `Orden de Trabajo` sobre cotizaciones convertidas, mostrando conteo, `%` de participación y monto convertido.
3. **Evolución Comercial (Alcance por Eventos):** Gráfico de barras verticales comparando *Emitidas (`fecha_emision`)* vs *Convertidas (`fecha_conversion`)*, con escala Y dinámica, tooltip interactivo al pasar el cursor y agrupación automática según extensión del rango:
   - `<= 31 días` -> **Día (`DAY`)**
   - `32 a 180 días` -> **Semana (`WEEK`)**
   - `> 180 días` -> **Mes (`MONTH`)**

---

## 12. Exportación Excel y PDF Server-Side

Implementada en [quoteReportExportService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportExportService.ts) y [exportar/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/reportes/exportar/route.ts):

- **Excel (`.xlsx` via `ExcelJS`):**
  - **Hoja `Resumen`:** Banner corporativo, período y RNC, filtros aplicados, tabla de indicadores principales y complementarios con formatos numéricos (`#,##0` y `"RD$"#,##0.00;("RD$"#,##0.00);"-"`), distribución por los 7 estados y conversiones por destino.
  - **Hoja `Detalle`:** 12 columnas comerciales (incluyendo Código, Emisión, Vigencia, Cliente, Tipo, Estado, Subtotal, Descuento, ITBIS, Total, Responsable, Destino/Documento generado) con valores numéricos reales (`number`) + fila de Totales al pie + auto-filtro. Excluye estrictamente `costo_unitario` y `nota_interna`.
  - **Seguridad Excel Formula Injection:** `sanitizeExcelCellText` antepone apóstrofe (`'`) a cadenas que inicien con `=`, `+`, `-`, `@`, `\t` o `\r`.
- **PDF (`jsPDF` + `autoTable` en A4 horizontal / `landscape`):**
  - Logotipo `COMPANY_LOGO_BASE64`, encabezado empresarial con período y fecha de impresión, resumen de filtros, bloque de KPIs principales en tabla, tabla `Detalle` con `showHead: "everyPage"`, fila de Totales al pie, leyenda *"Documento Analítico de Cotizaciones — No Válido como Comprobante Fiscal"* y paginación real `Página X de Y`.
  - Manejo limpio cuando no hay filas (`0` registros): incluye fila explícita sin resultados sin generar errores.
- **Límite de seguridad anti-truncamiento:** Si la consulta supera `10,000` registros (`QUOTE_REPORT_MAX_EXPORT_ROWS`), responde HTTP `422` pidiendo acotar filtros en lugar de recortar silenciosamente.

---

## 13. Pruebas Funcionales en Base de Ensayo Independiente

Ejecutadas sobre `bikers_cotizaciones_reportes_rehearsal` (volcado fresco desde `bikers_dbtest` mediante `scratch/create_phase08_rehearsal_db.js` y verificado con `scratch/phase08_comprehensive_rehearsal_suite.js`), exit `0`, **11/11 bloques aprobados**:

1. **14+ escenarios reales sembrados:**
   - `BORRADOR` con `nota_interna` confidencial (`PRODUCTO`, ITBIS `18 %`).
   - `EMITIDA` (`SERVICIO`, ITBIS `0 %`, segundo usuario responsable).
   - `APROBADA` vigente (`PRODUCTOS_Y_SERVICIOS`).
   - `APROBADA` con `fecha_vencimiento` vencida (verificando conservación del estado `APROBADA` sin auto-mutación y conteo en `aprobadas_vigencia_vencida = 1`).
   - `RECHAZADA` y `VENCIDA` (mediante `procesarVencimientosCotizaciones`).
   - `ANULADA` post-emisión (`fecha_emision IS NOT NULL`) y `ANULADA` pre-emisión (`BORRADOR -> ANULADA`).
   - Cotización total `RD$ 0.00` (`nivel_cliente` `100 %` descuento).
   - `CONVERTIDA -> FACTURA_DIRECTA` con cliente de nivel diferenciado y nombre `=SUM(1,2) Cliente Formula`.
   - `CONVERTIDA -> FACTURA_DIRECTA` posteriormente anulada via `anularFactura` (conserva conversión histórica).
   - `CONVERTIDA -> ORDEN_TRABAJO` completada y facturada via flujo real de Taller (`/api/taller/facturacion/ordenes/[id]`), verificando contabilización única como `ORDEN_TRABAJO`.
   - Cotización aislada en **Empresa `2`** (`Taller SD TEST`).
   - Escenarios temporales cruzados: cotización creada/emitida el mes anterior y convertida en el mes actual, y cotización creada en `2026-06` y convertida en `2026-07` (mes con `0` creadas y `1` evento de conversión).
2. **Validación de agrupaciones:** `DAY` (`31` puntos en julio 2026), `WEEK` (`60` días mayo–junio 2026) y `MONTH` (`12` puntos anuales 2026).

---

## 14. Consistencia Numérica (SQL Independiente, API, Excel y PDF)

Verificada automáticamente en la suite de ensayo contra consultas SQL directas independientes sobre `bikers_cotizaciones_reportes_rehearsal`:
- **Población del mes actual (Empresa `1`):** `total_cotizaciones = 12`, suma exacta de los 7 estados `= 12`, `cotizaciones_convertidas = 3` (`2` Factura directa + `1` Orden de trabajo = `3`), tasa base `33.33 %` (`0%..100%`), `aprobadas_vigencia_vencida = 1`, `aprobadas_vigentes = 2`.
- **Evolución del mes actual:** `total_convertidas_evento = 4` (`3` convertidas de este mes + `1` creada el mes anterior y convertida en el mes actual).
- **Mes con conversiones > creadas (`2026-07-01`..`2026-07-31`):** `total_cotizaciones = 0`, `tasa_conversion_porcentaje = 0` (`tasa_conversion_tiene_elegibles = false`), `total_convertidas_evento = 1`.
- **Filtro `estado=CONVERTIDA`:** `total_cotizaciones = 3`, manteniendo `tasa_conversion_porcentaje = 33.33 %` con `tasa_conversion_alcance = "POBLACION_BASE_SIN_FILTRO_ESTADO_DESTINO"`.
- **Paginación determinística (`limit=5`):** Páginas `1` (`5`), `2` (`5`) y `3` (`2`) cubren `12/12` IDs sin solapamientos y la suma de sus filas coincide exactamente con `totales.subtotal` y `totales.total` de respuesta y pie de tabla/Excel.
- **Excel y PDF:** Hoja `Detalle` verificó valores monetarios tipo `number` (`typeof === "number"`), gran total idéntico al API, escapado `'=SUM(1,2)...` en la celda de cliente y cero ocurrencias de `CONFIDENCIAL_INTERNA_NO_EXPONER` o `costo_unitario` tanto en JSON como en Excel/PDF.

---

## 15. Resultados de Pruebas de Seguridad

- **Sin sesión (`401`):** `filtros`, `resumen`, `detalle` y `exportar` devolvieron HTTP `401`.
- **Matriz completa de 11 roles (`admin.rol_funcional`):**
  - Roles `1, 2, 3, 6, 7, 8`: HTTP `200` en `filtros`, `resumen`, `detalle` y `exportar`.
  - Roles `4, 5, 9, 10` y Rol `11` (`INACTIVO`): HTTP `403` en los 4 endpoints.
- **Override personalizado (`usuario_permiso_personalizado`):** Usuario Rol `3` con `puede_ver = true, puede_exportar = false` recibió HTTP `200` en `resumen` y HTTP `403` al intentar `GET /api/cotizaciones/reportes/exportar`.
- **Aislamiento multiempresa (IDOR query & header):** Todos los roles activos autorizados distintos de `Rol 1` fueron rechazados con HTTP `403` al enviar `?empresa_id=2` o header `x-empresa-id: 2`. Rol `1` pudo consultar `?empresa_id=2` viendo exclusivamente `1` cotización de Empresa `2`.
- **Validaciones (`422`) e inyección SQL:** Fechas inexistentes (`2026-02-31`), rangos invertidos, rangos > `732` días, estados inválidos (`ESTADO_FALSO`), columnas de ordenamiento inválidas (`c.total;DROP`) y formatos no permitidos (`csv`) retornaron HTTP `422`. Parámetro `codigo=' OR 1=1 --` fue parametrizado de forma segura (`200`, `0` coincidencias).

---

## 16. Resultados de Rendimiento (`EXPLAIN ANALYZE`) e Índices

Ejecutado mediante `scratch/phase08_performance_explain.js` contra `bikers_cotizaciones_reportes_rehearsal` poblada con **`615` cotizaciones, `1,017` líneas de detalle y `125` conversiones** (evidencia completa guardada en [performance_explain_analyze.txt](file:///c:/ProyectoE/bikers/docs/evidencias_fase08/performance_explain_analyze.txt)):

| Consulta / Endpoint (Volumen 615 cotizaciones, rango anual `2026-01-01..2026-12-31`) | Tiempo medido | Plan / Notas |
|---|---|---|
| `Q1` Resumen — Tasa conversión base (rango 30 días) | **0.254 ms** (Plan: 1.542 ms) | `Hash Join` + `shared hit=30` |
| `Q2` Resumen — Agregados + filtro `PRODUCTOS_Y_SERVICIOS` (`EXISTS`) | **1.387 ms** (Plan: 1.247 ms) | `Hash Right Semi Join`, `0` duplicados |
| `Q3` Resumen — Evolución por eventos (`MONTH`, 12 buckets) | **0.804 ms** (Plan: 0.393 ms) | `HashAggregate` + `generate_series` |
| `Q4` Detalle paginado (`LIMIT 25 OFFSET 0` con `LATERAL` y joins) | **4.340 ms** (Plan: 3.459 ms) | `top-N heapsort` + `Memoize` + `Index Scan` en `idx_cotizacion_detalle_empresa_cotizacion` |
| `GET /api/cotizaciones/reportes/filtros` (end-to-end) | **97 ms** | Incluye autenticación y opciones de catálogo |
| `GET /api/cotizaciones/reportes/resumen` (end-to-end anual) | **31 ms** | Transacción `REPEATABLE READ READ ONLY` |
| `GET /api/cotizaciones/reportes/detalle?limit=25` (end-to-end) | **63 ms** | Incluye conteo de población + totales |
| `GET /api/cotizaciones/reportes/exportar?formato=excel` (`614` filas) | **536 ms** | Workbook ExcelJS `51,736 bytes` |
| `GET /api/cotizaciones/reportes/exportar?formato=pdf` (`614` filas) | **1,482 ms** | PDF multipágina landscape `3,716,048 bytes` |

- **Evaluación empírica de índice sin alterar migraciones (`ROLLBACK`-only test `Q4b`):** En la prueba transaccional revertida creando temporalmente `idx(empresa_id, fecha_creacion DESC)`, la consulta de detalle de rango mensual pasó de `Seq Scan + top-N heapsort` a `Index Scan + Incremental Sort` en **0.149 ms**. Para el volumen actual el rendimiento es sub-5 ms sin cambios de esquema, por lo que no se creó migración `055`, dejando documentada la recomendación para volúmenes futuros elevados.

---

## 17. Compatibilidad Visual, Temas, Responsive y Verificación en Navegador

- **Alineación de diseño implementada:** Toda la interfaz utiliza tokens semánticos del tema (`bg-card`, `bg-surface-subtle`, `border-border`, `text-foreground`, `text-foreground-muted`, `text-primary`, `bg-info`, `bg-success`, `bg-warning`, `bg-error`) garantizando compatibilidad Light/Dark y layout responsive (`grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6` para KPIs, `overflow-x-auto` para la tabla de detalle y grilla responsive de filtros).
- **Verificación HTTP en servidor vivo (`npm run dev:test` en `http://localhost:3000`):**
  - `/quotes/reports` -> `307` (protección SSR hacia `/login`).
  - `/api/cotizaciones/reportes/{filtros,resumen,detalle,exportar}` -> `401`.
- **Limitación transparente de navegador automatizado:** Al invocar el subagente de navegador Chrome (`chrome_devtools MCP`), la herramienta reportó bloqueo de entorno local:
  `ENOENT: no such file or directory, open 'C:\Users\UAPA\AppData\Local\Google\Chrome\User Data\DevToolsActivePort'` (Chrome no estaba iniciado con puerto de depuración remota). En cumplimiento estricto de las normas de veracidad, no se simulan ni declaran capturas visuales no ejecutadas.
- **Checklist de verificación visual manual disponible en el servidor en vivo (`http://localhost:3000/quotes/reports`):**
  1. Iniciar sesión en `/login` con usuario autorizado (ej. `Rol 1` SuperAdmin para comprobar visibilidad del selector `Empresa` y probar también un rol sin `puede_exportar` / un rol restringido para `ReportAccessDenied`).
  2. Verificar en modo Claro y Oscuro: breadcrumb, `ReportHeader`, los 9 filtros + presets de fecha, tarjetas de 6 KPIs principales + 10 complementarios, gráfico de 7 estados, gráfico de destinos, evolución comercial y tabla vacía (`No se encontraron cotizaciones para los filtros seleccionados.`) sin desbordes horizontales en Desktop (`1440px`) y Móvil (`390px`).

---

## 18. Evidencias de Exportación y Rendimiento Generadas

Almacenadas en [docs/evidencias_fase08/](file:///c:/ProyectoE/bikers/docs/evidencias_fase08):

| Archivo | Tamaño | Descripción |
|---|---|---|
| [reporte_cotizaciones_muestra.xlsx](file:///c:/ProyectoE/bikers/docs/evidencias_fase08/reporte_cotizaciones_muestra.xlsx) | `12,191 bytes` | Libro Excel real de muestra (hojas `Resumen` + `Detalle` con 12 registros del mes actual, formatos monetarios numéricos y neutralización `'=SUM(1,2)`). |
| [reporte_cotizaciones_muestra.pdf](file:///c:/ProyectoE/bikers/docs/evidencias_fase08/reporte_cotizaciones_muestra.pdf) | `1,255,748 bytes` | PDF real A4 horizontal con logotipo, filtros aplicados, indicadores clave, detalle tabular y leyenda fiscal. |
| [reporte_cotizaciones_sin_resultados.pdf](file:///c:/ProyectoE/bikers/docs/evidencias_fase08/reporte_cotizaciones_sin_resultados.pdf) | `1,208,153 bytes` | PDF A4 real generado sobre período vacío (`2025-01-01..2025-01-31`) validando renderizado limpio sin resultados. |
| [performance_explain_analyze.txt](file:///c:/ProyectoE/bikers/docs/evidencias_fase08/performance_explain_analyze.txt) | `20,135 bytes` | Planes completos `EXPLAIN (ANALYZE, BUFFERS)`, listado de índices, prueba transaccional `ROLLBACK` `Q4b` y tiempos end-to-end sobre 615 cotizaciones. |

---

## 19. Resultados de TypeScript, ESLint y Build Completo de Next.js

| Verificación | Alcance | Resultado | Detalle |
|---|---|---|---|
| `npx tsc --noEmit` | Proyecto completo | **APROBADO** (`exit 0`) | `0` errores de tipos tras la última edición. |
| `npx eslint` (Fase 08) | 17 archivos creados/editados en Fase 08 | **APROBADO** (`exit 0`) | `0` errores, `0` advertencias. |
| `npx eslint` (Módulo Cotizaciones completo) | `src/components/quotes`, `src/hooks/quotes`, `src/lib/quotes`, `src/app/api/cotizaciones`, `src/app/(dashboard)/quotes` | **APROBADO** (`exit 0`) | `0` errores, `0` advertencias en todo el módulo. |
| `npm run build` (dentro de sandbox Windows) | Compilación Turbopack sandboxed | Bloqueo ambiental sandbox (`exit 1`) | `TurbopackInternalError: failed to create junction point ... os error 80` (comportamiento conocido del sandbox en Windows). |
| `npm run build` (fuera de sandbox, caché `.next` limpia) | Build completo `Next.js 16.2.10` (Turbopack) | **APROBADO** (`exit 0`) | `✓ Compiled successfully in 18.2s`, `Finished TypeScript in 38.6s`, `✓ Generating static pages using 11 workers (60/60) in 471ms`. Rutas `/quotes/reports` y `/api/cotizaciones/reportes/{detalle,exportar,filtros,resumen}` compiladas correctamente. |

---

## 20. Pruebas de Regresión de Fases 01 a 07.4 (Post-Edición)

Ejecutadas nuevamente **después** de concluir todas las ediciones de Fase 08:

| Script / Suite | Resultado | Evidencia clave |
|---|---|---|
| `node scripts/test_isolation_guard.js` | **APROBADO** (`exit 0`) | 100 % bloques de aislamiento BD y mocking SES/SMS/S3 aprobados. |
| `test_phase04_calculation_and_validation.js` | **APROBADO** (`exit 0`) | `ALL 6 UNIT TESTS PASSED` (redondeo, 100 % descuento, DTO y FSM). |
| `test_phase061_email_store_unit.js` | **APROBADO** (`exit 0`) | `ALL 2 FASE 06.1 PIPELINE & HASH CHECKS PASSED!`. |
| `phase073_part1_routes_monetary_billing.js` | **APROBADO** (`exit 0`) | `10 checks passed!` (conversión a factura, congelación e imposibilidad de alteración). |
| `phase073_part2_workshop_bypass_concurrency_rbac.js` | **APROBADO** (`exit 0`) | `8 checks passed!` (bypass Taller/CRM bloqueados, continuidad OT, concurrencia, RBAC 11 roles, rollback 054 bloqueado). |
| `phase073_regression_f05_f06.js` | **APROBADO** (`exit 0`) | `listStatus: 200, totalListed: 10, pdfBytes: 78682, emailConvertedGuardStatus: 409, emailEligibleStatus: 200, emailMode: "SIMULADO"`. |
| `phase074_stabilized_routes_runtime.js` | **APROBADO** (`exit 0`) | `ALL 5 CHECKS PASSED` (rutas estabilizadas en Fase 07.4). |

---

## 21. Verificación Final de Integridad de `bikers_dbtest` y Archivos Protegidos

- `npm run db:test:status`: `54` migraciones en `migrations/`, `54` aplicadas/baseline, `0` pendientes, `0` alteradas.
- `npm run db:test:verify`: *Inmutabilidad confirmada: todos los checksums de archivos aplicados coinciden y orden cronológico verificado.*
- Conteo final intacto en `bikers_dbtest`: `97` tablas, `47` secuencias, `11` funciones, `10` triggers, `0` cotizaciones, `0` conversiones, `0` envíos email, `176` facturas, `138` OT, `137` recepciones, Numerador `17` (`empresa_id = 1 -> 0`, `empresa_id = 2 -> 0`).
- `git diff --stat -- migrations/ src/app/globals.css src/lib/billing/billingPdfService.ts src/lib/quotes/quotePdfService.ts`: **0 modificaciones**.

---

## 22. Listado Completo de Archivos Creados / Modificados en Fase 08

### Backend y Lógica (`src/lib/quotes/` y `src/app/api/cotizaciones/reportes/`)
- **Creado:** [quoteReportTypes.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportTypes.ts)
- **Creado:** [quoteReportPermissions.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportPermissions.ts)
- **Creado:** [quoteReportValidation.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportValidation.ts)
- **Creado:** [quoteReportRepository.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportRepository.ts)
- **Creado:** [quoteReportService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportService.ts)
- **Creado:** [quoteReportExportService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteReportExportService.ts)
- **Creado:** [filtros/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/reportes/filtros/route.ts)
- **Creado:** [resumen/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/reportes/resumen/route.ts)
- **Creado:** [detalle/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/reportes/detalle/route.ts)
- **Creado:** [exportar/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/reportes/exportar/route.ts)

### Frontend (`src/hooks/quotes/`, `src/components/quotes/` y `src/app/(dashboard)/quotes/reports/`)
- **Creado:** [useQuoteReport.ts](file:///c:/ProyectoE/bikers/src/hooks/quotes/useQuoteReport.ts)
- **Creado:** [QuoteReportFilters.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportFilters.tsx)
- **Creado:** [QuoteReportKpis.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportKpis.tsx)
- **Creado:** [QuoteReportCharts.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportCharts.tsx)
- **Creado:** [QuoteReportTable.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportTable.tsx)
- **Actualizado (pantalla existente reutilizada):** [QuoteReportView.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteReportView.tsx)
- **Actualizado (SSR guard):** [page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/reports/page.tsx)

### Evidencias y Documentación
- **Creado:** [docs/FASE_08_REPORTES_E_INDICADORES_COTIZACIONES.md](file:///c:/ProyectoE/bikers/docs/FASE_08_REPORTES_E_INDICADORES_COTIZACIONES.md)
- **Creados:** [reporte_cotizaciones_muestra.xlsx](file:///c:/ProyectoE/bikers/docs/evidencias_fase08/reporte_cotizaciones_muestra.xlsx), [reporte_cotizaciones_muestra.pdf](file:///c:/ProyectoE/bikers/docs/evidencias_fase08/reporte_cotizaciones_muestra.pdf), [reporte_cotizaciones_sin_resultados.pdf](file:///c:/ProyectoE/bikers/docs/evidencias_fase08/reporte_cotizaciones_sin_resultados.pdf), [performance_explain_analyze.txt](file:///c:/ProyectoE/bikers/docs/evidencias_fase08/performance_explain_analyze.txt)

---

## 23. Pendientes Opcionales Recomendados

1. **Índice opcional futuro (`idx_cotizaciones_empresa_fecha_creacion`):** Evaluado mediante prueba `ROLLBACK` en la sección 16 (`0.149 ms` sobre rango mensual mediante `Index Scan + Incremental Sort`). No es necesario mientras el volumen sea bajo/medio, pero puede incorporarse en una migración futura dedicada cuando la tabla crezca a miles o decenas de miles de registros históricos.
2. **Inspección visual manual interactiva:** Dado el bloqueo local de conexión remota Chrome DevTools (`DevToolsActivePort ENOENT`), revisar directamente en el navegador local `http://localhost:3000/quotes/reports` los modos Claro/Oscuro y resoluciones Desktop/Móvil antes de preparar el pase final.

---

## 24. Conclusión

La **Fase 08 — Implementación de Reportes e Indicadores Comerciales de Cotizaciones** queda completada, validada funcionalmente, verificada numérica y estructuralmente en ambiente local aislado de pruebas (`bikers_dbtest` intacta, ensayos ejecutados sobre `bikers_cotizaciones_reportes_rehearsal`) y lista para revisión. **Se solicita la aprobación expresa del propietario antes de iniciar la Fase 09.**
