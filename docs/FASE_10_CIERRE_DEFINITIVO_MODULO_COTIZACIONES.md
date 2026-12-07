# PROYECTO RIDELAB RD / BIKERS — FASE 10: CIERRE DEFINITIVO, DOCUMENTACIÓN Y PREPARACIÓN DE ENTREGA DEL MÓDULO DE COTIZACIONES

**Proyecto:** RideLab RD / Bikers  
**Módulo:** Cotizaciones (Ciclo de vida, Documentos PDF/Correo simulado, Conversiones a Facturación y Taller, Ajustes Comerciales Supervisados y Reportes Gerenciales)  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Fecha de cierre:** `2026-12-03`  
**Ambiente verificado:** Local de pruebas aislado (`APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`)  
**Base oficial de pruebas:** PostgreSQL `18.6` (`127.0.0.1:5432 / bikers_dbtest`, usuario `bikers_test`, esquema `admin`)  
**Base desechable de ensayos de escritura:** `bikers_cotizaciones_qa_final_rehearsal`

---

## 1. Dictamen Ejecutivo de Cierre (Ambiente Local de Pruebas)

El desarrollo, integración, endurecimiento de seguridad HTTP, validación funcional/transaccional y estabilización técnica del **Módulo de Cotizaciones** quedan **COMPLETADOS Y APROBADOS EN AMBIENTE LOCAL DE PRUEBAS**, manteniendo `bikers_dbtest` íntegra, con `57` migraciones aplicadas (`0` pendientes, `0` alteradas) y `0` registros comerciales sintéticos.

- **Estado de código y compilación final:** `npx tsc --noEmit` (`exit 0`), `npx eslint` sobre todo el módulo Cotizaciones + ajustes Fase 09.3/09.4 + endurecimiento Fase 10 (`exit 0`, `0` errores y `0` advertencias), y `npm run build` con Next.js `16.2.10` Turbopack (`exit 0`, `60/60` rutas estáticas y `ƒ Proxy (Middleware)`).
- **Verificación en vivo HTTP + SSR (`next start` y `npm run dev:test`):** superada `exit 0` sobre `http://127.0.0.1:3000` verificando encabezados de seguridad, exclusión de HSTS en HTTP local y emisión bajo HTTPS de producción, rechazo CSRF (`403 CSRF_ORIGIN_DENIED`), precedencia RBAC `401/403` y cero mutaciones comerciales en `bikers_dbtest`.
- **Pendientes fuera del alcance local (pre-producción / propietario):** descritos explícitamente en la Sección 5 (rotación de credenciales históricas `7e17b7b` y renovación SSL en PgBouncer `db.bikerrd.com:6432` de `H-05`, corrida de checklist visual manual y `npm audit` en CI de `H-06`/`QA-DEP-01`, e incorporación de *rate limiting* distribuido en infraestructura Vercel/Redis de `H-07.C`). No se ejecutó `git commit`, `git push`, PR ni despliegue productivo.

---

## 2. Línea Base Verificada y Protección de Ambientes

Verificado al cierre mediante `npm run db:test:status`, `npm run db:test:verify`, [scripts/test_isolation_guard.js](file:///c:/ProyectoE/bikers/scripts/test_isolation_guard.js) (`100% PASS`) y consulta directa de inventario sobre `bikers_dbtest`:

| Indicador Verificado | Valor Final Observado | Estado |
| :--- | :--- | :--- |
| Host / Base oficial local | `127.0.0.1:5432 / bikers_dbtest` (`bikers_test`) | Confirmado |
| Banderas de aislamiento | `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false` | Confirmado |
| Migraciones (`admin.schema_migrations`) | `57` aplicadas / baseline (`050..057` activas), `0` pendientes, `0` alteradas (`Tampered: 0`) | Verificado |
| Objetos en esquema `admin` | `99` tablas base, `49` secuencias, `13` funciones | Verificado |
| Cotizaciones / Conversiones / Email / Idempotencia | `0` / `0` / `0` / `0` | Limpio |
| Facturas / Órdenes de trabajo / Ajustes 057 | `176` / `138` / `0` | Intacto |
| Inventario global (`admin.existencias_producto`) | `sum(cantidad_actual) = 1307.00`, `sum(cantidad_reservada) = 0.00` | Intacto |
| Numerador `17` (`COT` en `admin.codigo_sistema`) | `MAX(ultimo_numero) = 0` | Intacto |
| Puerto TCP `3000` al cierre | Libre (`0` procesos residuales) | Confirmado |
| Respaldo preventivo reutilizable existente | `bikers_dbtest_pre057_2026-12-03T03-15-03-794Z.dump` (`1,194,041` B, `1,591` entradas TOC) | Preservado |

---

## 3. Cambios de Endurecimiento de Seguridad, Limpieza Técnica y Cierre de Hallazgos (Fase 10)

### 3.1 Cabeceras HTTP de Seguridad Compatibles con PDF `blob:` / `<iframe>` (`next.config.ts` y `src/proxy.ts`)
- En [next.config.ts](file:///c:/ProyectoE/bikers/next.config.ts) se implementó `async headers()`:
  - Regla general (`/(.*)`):
    - `X-Content-Type-Options: nosniff`
    - `Referrer-Policy: strict-origin-when-cross-origin`
    - `X-Frame-Options: SAMEORIGIN` *(preserva el visor embebido `<iframe src="blob:...">` y PDFs en mismo origen)*
    - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
    - `X-DNS-Prefetch-Control: off`
    - `Content-Security-Policy` con `default-src 'self'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'self'`, `object-src 'self' blob:`, `frame-src 'self' blob:`, `child-src 'self' blob:`, `worker-src 'self' blob:`, `img-src 'self' data: blob: https://images.unsplash.com https://lh3.googleusercontent.com https://*.amazonaws.com`, `font-src 'self' data: https://fonts.gstatic.com`, `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`, `script-src 'self' 'unsafe-inline'` (añadiendo `'unsafe-eval'` solo cuando `NODE_ENV === "development"`), y `connect-src 'self' https://*.amazonaws.com`.
  - Regla específica posterior para `/login`: sobrescribe `X-Frame-Options: DENY` y `frame-ancestors 'none'`.
- En [src/proxy.ts](file:///c:/ProyectoE/bikers/src/proxy.ts) se conservó `matcher` intacto y se emite `Strict-Transport-Security: max-age=31536000; includeSubDomains` **únicamente** cuando `process.env.NODE_ENV === "production"` y la petición llega sobre HTTPS (`x-forwarded-proto=https` o `request.nextUrl.protocol === "https:"`), garantizando que nunca se envíe sobre `http://127.0.0.1:3000`.

### 3.2 Protección CSRF (`Origin`/`Referer`/`Sec-Fetch-Site`), Cookies y Límites de Petición
- En [quoteHttp.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteHttp.ts):
  - Incorporada `assertSameOriginRequest(request)` para métodos mutables (`POST`, `PUT`, `PATCH`, `DELETE`): bloquea `Sec-Fetch-Site: cross-site`, `Origin: null`, encabezados malformados y orígenes/referers cuyo host difiera del dominio autorizado (`403 CSRF_ORIGIN_DENIED`), ejecutándose al inicio de `authorizeQuoteHttpRequest`, `authorizeQuoteConversionHttpRequest`, [POST /api/cotizaciones/[id]/email](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/[id]/email/route.ts) y [POST /api/taller/ordenes/[id]/ajustes-comerciales](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/[id]/ajustes-comerciales/route.ts). Las solicitudes automatizadas sin `Origin`/`Referer` mantienen la validación estricta de sesión y RBAC.
  - Incorporado límite `MAX_QUOTE_JSON_BODY_BYTES = 512 * 1024` (`524,288` bytes, HTTP `413 PAYLOAD_TOO_LARGE`) en `readOptionalJsonBody`, `readRequiredJsonBody` y en `POST /api/taller/ordenes/[id]/ajustes-comerciales`.
- En [quoteValidation.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteValidation.ts): acotado `page` máximo en `validateQuoteListFilters` a `10,000` (consistente con `quoteReportValidation.ts`, junto con `limit <= 100` y `lineas <= 200`).
- **Cookies de sesión verificadas ([login/actions.ts](file:///c:/ProyectoE/bikers/src/app/login/actions.ts#L243-L265)):** `session_token` y `session_user_id` utilizan `httpOnly: true`, `sameSite: "lax"`, `secure: process.env.NODE_ENV === "production"` y `path: "/"`, con eliminación explícita en [logout/route.ts](file:///c:/ProyectoE/bikers/src/app/api/auth/logout/route.ts) y [heartbeat/route.ts](file:///c:/ProyectoE/bikers/src/app/api/auth/heartbeat/route.ts).

### 3.3 Evaluación Honesta de Rate Limiting Multi-Instancia (Vercel)
- Confirmado mediante inspección estática que no existe ningún `Map` en memoria actuando como *rate limiter* o almacén de idempotencia en el módulo Cotizaciones (la idempotencia de creación/emisión fue reemplazada en Fase 09.2 por `admin.cotizacion_idempotencia` en PostgreSQL y `admin.cotizacion_envio_email` en Fase 06).
- Los endpoints están protegidos localmente contra abuso accidental por: autenticación + RBAC por operación, idempotencia persistente (`056` / `052`), tope de `512 KiB` por cuerpo JSON, máximo `200` líneas por cotización, paginación acotada (`10,000` páginas × `100` filas), rango de reportes de hasta `732` días, tope de exportación de `10,000` filas y límite `4,000,000` bytes en PDF consolidado.
- **Pendiente de infraestructura productiva:** Un *rate limiting* por IP/usuario realmente efectivo bajo Vercel Serverless multi-instancia requiere almacén compartido externo (Upstash Redis, Vercel KV o Vercel WAF/Edge Rate Limiting); **no** se introdujeron contadores en memoria que resultarían ineficaces entre instancias.

### 3.4 Limpieza Técnica y Escaneo de Dependencias
- **Credenciales locales codificadas (`H-05` ítem 3):** Refactorizado [scripts/run_real_rehearsal_isolated_db.js](file:///c:/ProyectoE/bikers/scripts/run_real_rehearsal_isolated_db.js) para resolver conexiones desde `.env.test.local` y variables de entorno (`DATABASE_URL`, `REHEARSAL_DATABASE_URL`, `PG_SUPERUSER_URL`, `PGPASSWORD`), eliminando contraseñas literales del repositorio. Confirmado `0` coincidencias de credenciales o secretos duros en código fuente y evidencias.
- **Higiene de código:** Escaneo sobre `src/app/api/cotizaciones`, `src/lib/quotes`, `src/components/quotes`, `src/hooks/quotes`, `src/app/(dashboard)/quotes`, `workOrderCommercialAdjustmentService.ts`, `ajustes-comerciales/route.ts` y `WorkOrderCommercialScopeSection.jsx` confirmó `0` `console.log`/`debug`/`info`, `0` `TODO`/`FIXME` y `0` imports sin usar.
- **Auditoría de dependencias (`npm audit --json`):** Un único intento ejecutado en Fase 10 retornó `403 Forbidden - POST https://registry.npmjs.org/-/npm/v1/security/advisories/bulk` (*not allowed by policy*). No se ejecutó `npm audit fix` ni se alteraron `package.json`/`package-lock.json`.

### 3.5 Estado Consolidado Final de Hallazgos (`H-01` .. `H-10` de Fase 09)

| ID | Descripción Resumida | Estado Final en Fase 10 | Referencia |
| :--- | :--- | :--- | :--- |
| **H-01** | Secuencia `detalle_factura` (`DEFAULT nextval`) y limpieza FK en sync OT->Factura | **Cerrado (Fase 09.1, revalidado en Fase 10)** | `billingService.ts`, `syncWorkOrderInvoice.ts` |
| **H-02** | Validación temprana UOM decimal (`permite_decimales`) y `RD$ 0.00` solo borrador | **Cerrado (Fase 09.2, revalidado en Fase 10)** | `quoteService.ts`, `quoteRepository.ts`, UI Cotizaciones |
| **H-03** | Reemplazo del `Map` de idempotencia por persistencia PostgreSQL + SHA-256 (`24h`) | **Cerrado (Fase 09.2, migración `056`)** | `migrations/056_*`, `quoteService.ts` |
| **H-04** | Ajustes comerciales supervisados en OT convertidas (exclusión, reserva y sustitución) | **Cerrado (Fases 09.3 y 09.4, migración `057`)** | `migrations/057_*`, `workOrderCommercialAdjustmentService.ts` |
| **H-05** | Credenciales locales en script de ensayo + rotación `7e17b7b` y TLS `db.bikerrd.com:6432` | **Ítem script local cerrado; rotación `7e17b7b` y SSL TLS pendientes en SecOps Pre-Prod** | `scripts/run_real_rehearsal_isolated_db.js`, `FASE_09_1_PLAN_SEGURIDAD_PREPRODUCCION.md` |
| **H-06** | Validación visual Chrome DevTools (`QA-UX-02..04`) y `npm audit` en red restringida | **Pendiente Pre-Producción (`BLOCKED` por entorno offline/Chrome MCP local)** | `FASE_09_1_CHECKLIST_VALIDACION_VISUAL.md` |
| **H-07** | Cabeceras HTTP/CSP, validación `Origin`/CSRF, límites payload y rate limiting | **Headers/CSP, CSRF/Origin y límites cerrados; Rate Limiting distribuido pendiente Infra Vercel** | `next.config.ts`, `src/proxy.ts`, `quoteHttp.ts` |
| **H-08** | Numerador `17` sin relleno a `6` dígitos ni reinicio mensual | **Aceptado (Consistente con ERP `FAC-` y `OT-`)** | `admin.generar_codigo_sistema` |
| **H-09** | Índice `idx_cotizaciones_empresa_fecha_creacion` (`055`) + compresión PDF reportes | **Cerrado (Fase 09.2, migración `055` + `compress: true` + tope `4 MB`)** | `migrations/055_*`, `quoteReportExportService.ts` |
| **H-10** | Asociación accesible `50/50 <label htmlFor>` y script Fase 08 sin debilitar trigger `052` | **Cerrado (Fase 09.1)** | `src/components/quotes/*`, `SearchableSelect.tsx` |

---

## 4. Validaciones Ejecutadas en Fase 10 y Evidencias Empíricas

### 4.1 Suites Funcionales, Monetarias, Concurrencia y Regresión (sobre `bikers_cotizaciones_qa_final_rehearsal`)
Todas las pruebas de escritura se ejecutaron contra `bikers_cotizaciones_qa_final_rehearsal` clonada limpia a `57` migraciones desde `bikers_dbtest`:

1. **`phase091_validate_h01_billing_workshop.js` -> `H-01 REVALIDATION RESULT: PASS`**
   - Factura directa (`#182`, `SAL_VENTA` + `DEV_VENTA`), conversión Cotización -> Factura (`#183`), OT cotizada -> Factura (`#184`, `importes_congelados=true`), OT directa -> limpieza FK `detalle_factura_movimiento` -> resincronización (`#185`), concurrencia `4` facturas + `2` sync OT (`23505=0`), rollback forzado (`0` huérfanos, `seq_last=340 >= max_id=339`).
2. **`phase092_focused_suite.js --post056` -> `PHASE092_FOCUSED_SUITE_ALL_OK`**
   - `A1..A8`: idempotencia persistente `056` multi-proceso en creación (`201`) y emisión (`200`), replay exacto con orden de llaves alterado, conflictos `409` por payload o usuario distinto, atomicidad rollback, expiración/limpieza `24h`, llave inválida (`400`).
   - `B1..B5`: rechazo temprano `422` por decimales en producto `UND` en `/calcular`, `POST`, `PATCH` y `/emitir`, manteniendo decimales válidos en `ML` y `SERVICIO`.
   - `C1..C4`: borradores en `RD$ 0.00` permitidos y bloqueo `422 INVALID_AMOUNT` al emitir sin consumir numerador `17`.
   - `D1..D3`: PDF consolidado comprimido (`/FlateDecode`, `3,227` filas = `959,688` B / `0.96` MB, reducción `93.29%`) y rechazo controlado `422 PAYLOAD_TOO_LARGE` sobre `4,000,000` B (`16,833` filas = `4,714,117` B).
   - `E1..E3`: listado con índice `055`, RBAC `401/403` y aislamiento multiempresa `403/404`.
3. **`phase093_focused_suite.js --post057` -> `[ALL PHASE 09.3 FOCUSED TESTS PASSED 100%]`**
   - `[00..08]`: infraestructura `057` lista en ambos entornos, RBAC `TALLER_AJUSTE_COMERCIAL` (`403` sin permiso, `404` multi-tenant), exclusión parcial/total de servicios y repuestos, bloqueo ante repuestos ya consumidos sin `/reversar`, liberación exacta de reservas, sustitución atómica, facturación mixta (`facId=182, total=6220.57`), bloqueo `OT_SIN_CONCEPTOS_FACTURABLES`, atomicidad ante fallo y carrera concurrente `200`/`409`.
4. **`phase10_security_and_lifecycle_suite.js` -> `[ALL PHASE 10 SECURITY & LIFECYCLE TESTS PASSED 100%]`**
   - `[01]`: rechazo `403 CSRF_ORIGIN_DENIED` ante `Origin: https://evil.example`, `Origin: null`, `Sec-Fetch-Site: cross-site` y `Referer` cruzado en `/api/cotizaciones`, `/email` y `/ajustes-comerciales`; rechazo `413 PAYLOAD_TOO_LARGE` sobre `> 512 KiB`; `page` acotado a `10,000` y `limit` a `100`.
   - `[02]`: ciclo completo Borrador -> Edición -> Emisión -> PDF Modelo 1 A4 (`%PDF-`) -> Correo simulado (`simulated=true, estado_envio=SIMULADA`) -> Aprobación -> Conversión OT (reserva `+2` confirmada en stock) y Conversión directa a Factura; además `EMITIDA -> RECHAZADA`, `APROBADA -> ANULADA` y `EMITIDA vencida -> VENCIDA`.
   - `[03]`: numeración independiente en empresa 2 (`COT-2-202612-2`) e invisibilidad cross-tenant (`404`).
   - `[04]`: reportes `/filtros`, `/resumen`, `/detalle` (`17` cotizaciones procesadas en ensayo) y exportaciones `/exportar?formato=excel` (`12,456` B `PK`) y `/exportar?formato=pdf` (`123,393` B `%PDF-` con `/FlateDecode`).
   - *Nota histórica:* El script heredado `phase08_comprehensive_rehearsal_suite.js` falla en su línea `449` porque intenta emitir una cotización `RD$ 0.00`, conducta bloqueada intencionalmente desde Fase 09.2 (`422 INVALID_AMOUNT`). Sus pruebas de reportes, KPIs y exportaciones vigentes fueron verificadas en el bloque `[04]` de Fase 10.

### 4.2 Verificación Técnica Estática, Build y Servidores Vivos (`bikers_dbtest` Intacta)
- `npx tsc --noEmit`: `exit 0`.
- `npx eslint` sobre todos los archivos `.ts/.tsx/.js/.jsx` del módulo Cotizaciones (`src/app/api/cotizaciones`, `src/lib/quotes`, `src/components/quotes`, `src/hooks/quotes`, `src/app/(dashboard)/quotes`), ajustes taller (`workOrderCommercialAdjustmentService.ts`, `validateOrderState.ts`, `ajustes-comerciales/route.ts`, `WorkOrderCommercialScopeSection.jsx`), `next.config.ts` y `src/proxy.ts`: `exit 0` (`0` errores, `0` advertencias). *(Nota: los archivos históricos `WorkOrderDetailView.jsx` [21 warnings] y `WorkOrderServicesView.jsx` [10 warnings] no fueron editados en Fase 10, y `scripts/run_real_rehearsal_isolated_db.js` mantiene sintaxis CommonJS `require()` propia de script Node utilitario).*
- `npm run build` (`Next.js 16.2.10 Turbopack`): `exit 0` (`Compiled successfully in 23.1s`, `Finished TypeScript in 21.1s`, `60/60` páginas estáticas, `ƒ Proxy (Middleware)`).
- `node "scratch\phase10_live_http_check.js" --next-start` (`exit 0`) y `node "scratch\phase10_live_http_check.js"` sobre `dev:test` (`exit 0`): confirmados en vivo `GET /login` (`200`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, HSTS ausente en HTTP local y emitido con `x-forwarded-proto=https` en modo producción), `/quotes`, `/quotes/new`, `/quotes/reports`, `/work-orders` (`200`, `X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`, `frame-src 'self' blob:`), CSRF vivo `403`, unauth `401`, RBAC `200`/`403` y `bikers_dbtest` final con `0` cotizaciones / `0` ajustes / `0` sesiones residuales.

---

## 5. Runbook de Preparación para Entrega y Pre-Producción (Fuera del Entorno Local)

Las acciones siguientes **no** forman parte de esta ejecución local y deberán aprobarse y ejecutarse en su fase de despliegue correspondiente:

1. **SecOps / Infraestructura (`H-05` — Bloqueante Pre-Producción):**
   - Rotar credenciales productivas históricas asociadas al commit `7e17b7b` y llaves externas en **Vercel Environment Variables**.
   - Renovar el certificado TLS de PgBouncer en `db.bikerrd.com:6432` (`INC-INFRA-2026-SSL-001`) manteniendo `rejectUnauthorized: true`.
2. **Validación en CI/CD y Navegador Real (`H-06` y `QA-DEP-01`):**
   - Ejecutar `npm audit --audit-level=high --json` en entorno con acceso a `registry.npmjs.org` (`0` vulnerabilidades críticas/altas sin mitigación).
   - Completar la revisión visual manual en navegador vivo con [FASE_09_1_CHECKLIST_VALIDACION_VISUAL.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_CHECKLIST_VALIDACION_VISUAL.md) (`1440x900`, `390x844`, Light/Dark, visor `<iframe>` PDF y descargas).
3. **Rate Limiting Distribuido (`H-07.C`):**
   - Configurar limitación de tasa distribuida en Vercel WAF / Edge o Upstash Redis sobre `/login`, `/api/auth/*`, `/api/cotizaciones/[id]/pdf`, `/api/cotizaciones/[id]/email` y `/api/cotizaciones/reportes/exportar`.
4. **Habilitación de Envío Real de Correo (Cuando se apruebe):**
   - Mantener `DISABLE_EXTERNAL_SERVICES=true` / `ENABLE_EMAIL=false` en pruebas y validar remitente SES verificado + variables antes de habilitar transporte externo en producción.
5. **Despliegue de Migraciones (`050..057`):**
   - Tomar respaldo `pg_dump -Fc` verificado antes de ejecutar `plan` / `apply` / `verify` con el runner controlado de migraciones en entorno objetivo, y programar mantenimiento opcional de `SELECT admin.limpiar_cotizacion_idempotencia_expirada(500);`.
6. **Control de Versiones:**
   - Revisar `git status` y autorizar `commit`, `PR` y `merge` de la rama `feature/segurid-crm-taller-ajustes-validaciones` (confirmando que `.env*` y respaldos locales permanecen fuera de Git).
