# FASE 07.4 — ESTABILIZACIÓN TÉCNICA Y CORRECCIÓN DE COMPILACIÓN

**Estado:** COMPLETADA EN AMBIENTE LOCAL DE PRUEBAS (`bikers_dbtest`)  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Fecha de cierre:** 2026-12-02  
**Restricciones respetadas:** Trabajo exclusivo en ambiente local de pruebas (`APP_ENV=test`, `127.0.0.1:5432/bikers_dbtest`); `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`; cero creación o modificación de migraciones; sin alterar lógica de negocio ni conexión a producción; sin commits/push; sin iniciar Fase 08.

---

## 1. Resumen Ejecutivo

La Fase 07.4 resolvió los hallazgos estáticos y de compilación detectados al cierre de la Fase 07.3:

1. Se eliminó la exportación incompatible con Next.js App Router (`export class AnulacionFacturaError` y `export async function anularFactura`) en `src/app/api/facturacion/facturas/[id]/anular/route.ts`, extrayendo la lógica de negocio intacta hacia `src/lib/billing/invoiceCancellationService.ts`.
2. Se auditó todo el árbol `src/app/**` (`route.*`, `page.*`, `layout.*`), confirmando que no existen otras exportaciones incompatibles con Next.js.
3. Se corrigieron los `12` errores de ESLint (`9` en `src/app/api/crm/bicicletas/[id]/history/route.ts` y `3` en `src/app/api/taller/ordenes/[id]/servicios/[servicioId]/productos/route.ts`), logrando `0` errores y `0` advertencias en todos los archivos del módulo de Cotizaciones, el nuevo servicio de anulación y todos los archivos modificados/añadidos en `src/`.
4. Se ejecutaron satisfactoriamente `npx tsc --noEmit` (salida `0`), ESLint focalizado (salida `0`) y `npm run build` (`Next.js 16.2.10` Turbopack, salida `0`, `60/60` rutas/páginas generadas y validación TypeScript de `.next/types` aprobada).
5. Se validó en runtime sobre la base de ensayo independiente `bikers_cotizaciones_conversion_final_rehearsal` que los flujos de Cotizaciones, Facturación (incluyendo anulación y reverso `DEV_VENTA`), Taller, Historial de Bicicletas e Inventario permanecen íntegros, y se confirmó que `bikers_dbtest` conserva exactamente `54` migraciones aplicadas, `0` pendientes y `0` alteradas sin registros de prueba contaminantes.

---

## 2. Corrección de Exportaciones Incompatibles en Next.js

### 2.1 Refactorización de Anulación de Facturas

- **Problema previo (Fase 07.3):** `src/app/api/facturacion/facturas/[id]/anular/route.ts` exportaba símbolos distintos a handlers HTTP/configuración de ruta (`export class AnulacionFacturaError`, `export async function anularFactura`, además de interfaces exportadas), provocando fallo en la validación de `.next/types` de `next build`.
- **Solución aplicada (preservando 100 % la lógica de negocio):**
  - Se creó [invoiceCancellationService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/invoiceCancellationService.ts) conteniendo `BILLING_ADVISORY_LOCK_ID`, `AnularFacturaBody`, `AnulacionFacturaError`, `AnulacionFacturaResult` y `anularFactura(...)` extraídos sin alteraciones funcionales.
  - Se actualizó [route.ts](file:///c:/ProyectoE/bikers/src/app/api/facturacion/facturas/[id]/anular/route.ts) para importar `{ anularFactura, AnularFacturaBody, AnulacionFacturaError }` desde `@/lib/billing/invoiceCancellationService` y exportar exclusivamente `export const dynamic = "force-dynamic";` y `export async function POST(...)`.
  - Se conservaron en `anular/route.ts` la autenticación con `getWorkshopSession()` y las verificaciones RBAC `getScreenPermissions("FACTURACION_FACTURAS", session.usuario_id)` / `!perms.puede_aprobar` (de las que también dependen inspecciones estáticas en `scripts/test_phase4_rbac_deep.js` y `scripts/test_phase5_critical_privileges.js`).
- **Búsqueda de referencias:** la búsqueda en `src/` confirmó `0` importaciones externas hacia `anular/route.ts` (`src/lib/billing/billingService.ts` declara su propia función interna homónima `anularFactura`).

### 2.2 Auditoría Global de Exportaciones en `src/app/**`

- Escaneo de todos los archivos `route.{ts,tsx,js,jsx}`, `page.{ts,tsx,js,jsx}` y `layout.{ts,tsx,js,jsx}` bajo `src/app`:
  - `page.*` y `layout.*`: `0` exportaciones no permitidas.
  - `route.*`: `0` exportaciones incompatibles tras el refactor (el único caso especial hallado es `src/app/api/taller/ordenes/[id]/productos/[productoId]/route.ts:580` con `export { POST } from "./consumir/route";`, que corresponde a un re-export válido de método HTTP `POST`).
- Validado de forma definitiva mediante el chequeo completo de rutas en `npm run build` (salida `0`).

---

## 3. Corrección de los 12 Errores de ESLint

### 3.1 [history/route.ts](file:///c:/ProyectoE/bikers/src/app/api/crm/bicicletas/[id]/history/route.ts) — `9` errores corregidos

| Línea original | Regla infringida | Corrección aplicada |
|---|---|---|
| `94` (`o: any`) | `@typescript-eslint/no-explicit-any` | Definición de interfaz `ParentOrderHistoryRow` y tipado explícito `query<ParentOrderHistoryRow>(...)`; callback `(o) => o.orden_trabajo_id`. |
| `95` (`let subServicesMap: Record<number, any[]>`) | `prefer-const` y `@typescript-eslint/no-explicit-any` (`2` errores) | Definición de `SubServiceHistoryItem` y `SubServiceHistoryRow` (`query<SubServiceHistoryRow>(...)`), pasando a `const subServicesMap: Record<number, SubServiceHistoryItem[]> = {}`. |
| `144` (`arr: any`) | `@typescript-eslint/no-explicit-any` | Parámetro tipado como `arr: unknown`. |
| `147` (`n: any`) | `@typescript-eslint/no-explicit-any` | Type guard `(n): n is string => typeof n === 'string' && n.trim() !== ''`. |
| `164` (`r: any`) | `@typescript-eslint/no-explicit-any` | Inferencia desde `ParentOrderHistoryRow`: `(r) => { ... }`. |
| `201`, `386`, `458` (`error: any`) | `@typescript-eslint/no-explicit-any` (`3` errores) | Sustitución por `catch (error: unknown)` en los handlers `GET`, `POST` y `DELETE`. |

### 3.2 [productos/route.ts](file:///c:/ProyectoE/bikers/src/app/api/taller/ordenes/[id]/servicios/[servicioId]/productos/route.ts) — `3` errores corregidos

| Línea original | Regla infringida | Corrección aplicada |
|---|---|---|
| `252`, `430`, `625` (`err: any`) | `@typescript-eslint/no-explicit-any` (`3` errores) | Sustitución por `catch (err: unknown)` en los handlers `POST`, `DELETE` y `PUT` (mantiene idéntico el rollback, logging y respuesta HTTP `500`). |

---

## 4. Resultados de TypeScript, ESLint y Build Completo de Next.js

| Verificación | Comando ejecutado | Resultado | Detalle observado |
|---|---|---|---|
| TypeScript | `npx tsc --noEmit` | **APROBADO** (`exit 0`) | `0` errores de compilación/tipos tras todas las ediciones finales. |
| ESLint (archivos estabilizados) | `npx eslint` sobre `invoiceCancellationService.ts`, `anular/route.ts`, `history/route.ts` y `servicios/[servicioId]/productos/route.ts` | **APROBADO** (`exit 0`) | `0` errores, `0` advertencias. |
| ESLint (18 archivos modificados/añadidos en `src/`) | `scratch/check_modified_eslint.js` (`git status --porcelain src/` -> `eslint`) | **APROBADO** (`exit 0`) | `0` errores, `0` advertencias en los `18` archivos. |
| ESLint (módulo Cotizaciones completo) | `npx eslint` sobre `65` archivos en `src/` que coinciden con `(quotes\|cotizaciones)` | **APROBADO** (`exit 0`) | `0` errores, `0` advertencias. |
| ESLint (repositorio completo `npm run lint`) | `npm run lint` (`eslint .`) | **`exit 1` (preexistentes fuera de alcance)** | `1449` hallazgos (`1011` errores, `438` advertencias) en `302` archivos heredados (`scratch/`, `tests/` y otros módulos legacy de `src/`: `424` errores / `336` advertencias). **0 problemas** en Cotizaciones, anulación de facturas y archivos tocados en esta fase. No se modificaron archivos heredados fuera de alcance. |
| Next.js Build (dentro de sandbox Windows) | `npm run build` (`BypassSandbox: false`) | Bloqueo ambiental sandbox (`exit 1`) | `TurbopackInternalError: failed to create junction point ... os error 80` dentro del sandbox de Windows. |
| Next.js Build completo | `npm run build` (`Next.js 16.2.10` Turbopack, `BypassSandbox: true`, caché `.next` limpia) | **APROBADO** (`exit 0`) | `✓ Compiled successfully in 13.5s`, `Finished TypeScript in 18.6s`, `✓ Generating static pages using 11 workers (60/60) in 815ms`. Todas las rutas de API y vistas App Router generadas sin errores. |

---

## 5. Pruebas Funcionales, de Regresión y Estabilidad Runtime

Todas las pruebas con escritura se ejecutaron exclusivamente contra la base de ensayo independiente `bikers_cotizaciones_conversion_final_rehearsal` y pruebas unitarias/aislamiento en memoria, sin escribir registros de prueba en `bikers_dbtest`.

| Batería / Script | Alcance validado | Resultado | Evidencia clave |
|---|---|---|---|
| `node scripts/test_isolation_guard.js` | Guardas de aislamiento BD local, precedencia `.env.local`, bloqueo de SES/SMS/S3 reales | **APROBADO** (`exit 0`) | 100 % de bloques 1, 2 y 3 aprobados (`SIMULADO`). |
| `test_phase04_calculation_and_validation.js` | Motor decimal monetario, descuentos diferenciados, DTO y máquina de estados | **APROBADO** (`exit 0`) | `ALL 6 UNIT TESTS PASSED`. |
| `test_phase061_email_store_unit.js` | Hash SHA-256 determinístico y separación transaccional del envío de correo | **APROBADO** (`exit 0`) | `ALL 2 FASE 06.1 PIPELINE & HASH CHECKS PASSED!`. |
| `phase073_part1_routes_monetary_billing.js` | Infraestructura 053/054, cálculo `RD$ 0.00`, congelación post-aprobación, facturación y **anulación post-conversión (`C4`)** | **APROBADO** (`exit 0`) | `10 checks passed!` (`FAC-1-202612-656`, `657`, `659`, triggers `trg_facturas_cotizada_guard` y anulación `DEV_VENTA` verificados). |
| `phase073_part2_workshop_bypass_concurrency_rbac.js` | Reglas de Taller, 10 vectores bypass Workshop/CRM + triggers SQL (`P0001`), ciclo completo de OT cotizada, facturación mixta/pura, concurrencia, matriz RBAC de 11 roles y rollback bloqueado 054 | **APROBADO** (`exit 0`) | `8 checks passed!` |
| `phase073_regression_f05_f06.js` | Listado Fase 05, PDF Fase 06, guarda `409` en `CONVERTIDA` y envío simulado Fase 06.2 | **APROBADO** (`exit 0`) | `listStatus: 200`, `totalListed: 10`, `pdfBytes: 78682`, `emailConvertedGuardStatus: 409`, `emailEligibleStatus: 200`, `emailMode: "SIMULADO"`. |
| `phase074_stabilized_routes_runtime.js` | Verificación runtime específica de las 3 rutas estabilizadas (`anular/route.ts` + `invoiceCancellationService.ts`, `bicicletas/[id]/history/route.ts`, `servicios/[servicioId]/productos/route.ts`) | **APROBADO** (`exit 0`) | `ALL 5 CHECKS PASSED`: exportaciones `["POST", "dynamic"]`; `AnulacionFacturaError -> 404 NOT_FOUND`; `history GET` (`bike=32, rows=5` con `subServicesMap` y `formatMecanicos`) y `POST catch(unknown) -> 500`; `servicios/[servicioId]/productos` `POST+PUT+DELETE+catch(unknown)` en OT no cotizada (`ot=509, serv=603, op=394`). |

---

## 6. Estado de `bikers_dbtest` y Verificación en Vivo

- **Migraciones (`npm run db:test:status` y `npm run db:test:verify`):**
  - Base objetivo: `127.0.0.1:5432/bikers_dbtest` (`APP_ENV=test`).
  - Total en `migrations/`: `54` · Aplicadas/Baseline: `54` · Pendientes: `0` · Alteradas (`Tampered`): `0`.
  - Checksums y orden secuencial verificados sin inconsistencias (`exit 0`).
  - `git diff --stat -- migrations/ package.json .env*`: `0` cambios en `migrations/` ni `.env*`.
- **Conteos e infraestructura en `bikers_dbtest` (`phase073_live_readonly_check.js`):**
  - `checkConversionInfraReady()`: `{ ready: true, rbacReady: true, schema054Ready: true, missingItems: [] }`.
  - `cotizaciones = 0`, `cotizacion_conversion = 0`, `cotizacion_envio_email = 0`.
  - `facturas = 176`, `ordenes_trabajo = 138`, `recepciones = 137`.
  - Numerador ID `17`: `empresa_id = 1 -> ultimo_numero = 0 (activo = true)`, `empresa_id = 2 -> ultimo_numero = 0 (activo = true)`.
- **Servidor en vivo (`npm run dev:test`, `http://localhost:3000`, `✓ Ready in 727ms`):**
  - `GET /login -> 200`, `GET /quotes -> 307`, `GET /api/cotizaciones -> 401`, `GET /api/cotizaciones/1/conversion -> 401`, `POST /api/cotizaciones/1/convertir-factura -> 401`, `POST /api/cotizaciones/1/convertir-orden-trabajo -> 401`.
  - Sondeo directo de rutas estabilizadas sin sesión: `POST /api/facturacion/facturas/1/anular -> 401`, `GET /api/crm/bicicletas/1/history -> 401`, `POST /api/taller/ordenes/1/servicios/1/productos -> 401`.

---

## 7. Cierre

La estabilización técnica y de compilación correspondiente a la Fase 07.4 queda concluida y verificada en el ambiente local de pruebas (`npm run build` completo en verde, `tsc` en verde, rutas estabilizadas libres de errores ESLint y funcionales sin regresiones, y `bikers_dbtest` intacta con `54` migraciones aplicadas). No se ha iniciado la Fase 08.
