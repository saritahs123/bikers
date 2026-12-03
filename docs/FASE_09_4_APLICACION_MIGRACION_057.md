# FASE 09.4 — APLICACIÓN CONTROLADA DE MIGRACIÓN 057 EN `bikers_dbtest`

## 1. Resumen Ejecutivo

Con autorización expresa del propietario y utilizando exclusivamente el ambiente local de pruebas (`APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`, `127.0.0.1:5432/bikers_dbtest`), se promovió al directorio oficial `migrations/` y se aplicó de forma controlada mediante el runner oficial la migración:

- [057_taller_ajustes_comerciales_supervisados.sql](file:///c:/ProyectoE/bikers/migrations/057_taller_ajustes_comerciales_supervisados.sql)

La aplicación superó todos los controles previos (guardas de aislamiento, respaldo preventivo verificado, prevalidación, plan de ejecución), todas las validaciones posteriores (`57` aplicadas, `0` pendientes, `0` alteradas, `99` tablas, matriz RBAC cerrada), el cierre limpio de los 3 errores de tipado en [validateOrderState.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/validateOrderState.ts), las pruebas focalizadas en base de ensayo, compilación TypeScript/ESLint/Build y los sondeos HTTP en vivo sobre `dev:test` sin generar datos comerciales en `bikers_dbtest`.

---

## 2. Guardas de Aislamiento, Respaldo Preventivo y Estado Inicial

### 2.1 Verificación de ambiente y línea base previa
- **Entorno verificado:** `.env.test.local` con `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`, conexión exclusiva a `127.0.0.1:5432/bikers_dbtest` (`bikers_test`, `PostgreSQL 18.6`).
- **Línea base previa (`db:test:status` y `db:test:verify`):**
  - `56` migraciones aplicadas/baseline (`001` a `056`), `0` pendientes, `0` alteradas.
  - `98` tablas, `48` secuencias, `12` funciones en schema `admin`.
  - Registros base intactos: `0` cotizaciones, `176` facturas, `138` órdenes de trabajo, `sum_stock_actual = 1307.00`, `sum_stock_reservado = 0.00`.
- **Verificación de `dev:test` detenido:** puerto TCP `3000` libre antes de iniciar la promoción.

### 2.2 Respaldo preventivo (`pg_dump -Fc`)
- **Comando ejecutado:** `pg_dump -h 127.0.0.1 -p 5432 -U bikers_test -Fc -f bikers_dbtest_pre057_2026-12-03T03-15-03-794Z.dump bikers_dbtest`
- **Archivo generado (fuera del repositorio):** `C:\Users\UAPA\.gemini\antigravity\brain\a29e17e9-7b26-44bc-8a61-22c832c2853e\scratch\backups\bikers_dbtest_pre057_2026-12-03T03-15-03-794Z.dump`
- **Tamaño:** `1,194,041` bytes.
- **Verificación (`pg_restore --list`):** exit code `0`, `1,591` entradas TOC confirmadas incluyendo `ordenes_trabajo`, `cotizaciones` y `schema_migrations`.

---

## 3. Promoción y Aplicación Controlada de Migración 057

1. **Promoción oficial:** copia íntegra byte por byte de [scripts/proposals/057_taller_ajustes_comerciales_supervisados.sql](file:///c:/ProyectoE/bikers/scripts/proposals/057_taller_ajustes_comerciales_supervisados.sql) hacia [migrations/057_taller_ajustes_comerciales_supervisados.sql](file:///c:/ProyectoE/bikers/migrations/057_taller_ajustes_comerciales_supervisados.sql) (`24,974` bytes, sin modificar `001`–`056`).
2. **Prevalidación ([prevalidate_migration_057.sql](file:///c:/ProyectoE/bikers/scripts/proposals/prevalidate_migration_057.sql)):** `[PREVAL 057 OK] Prerrequisitos verificados para TALLER_AJUSTE_COMERCIAL, extensión de OT y admin.orden_trabajo_ajuste_comercial.`
3. **Planificación (`npm run db:test:plan`):** `1` migración pendiente (`057_taller_ajustes_comerciales_supervisados.sql`, checksum `f9773d1e94da1b2e...`, `DROP: Ninguna`).
4. **Ejecución oficial (`npm run db:test:migrate`):** `[OK - APLICADA] 057_taller_ajustes_comerciales_supervisados.sql (231ms)`.
5. **Postvalidación ([validate_migration_057.sql](file:///c:/ProyectoE/bikers/scripts/proposals/validate_migration_057.sql)):** `[VALIDATE 057 OK] Acción RBAC (pantalla_id=49), 14 columnas en OT, bitácora y triggers validados correctamente.`

---

## 4. Estado Final de `bikers_dbtest` y Habilitación RBAC / Infraestructura

### 4.1 Estado de migraciones y objetos (`db:test:status` y `db:test:verify`)
- **Migraciones en disco vs BD:** `57` en `migrations/`, **`57` aplicadas/baseline**, **`0` pendientes**, **`0` alteradas**.
- **Integridad:** checksums y orden secuencial verificados (`✅ Inmutabilidad confirmada`).
- **Objetos en schema `admin`:**
  - `99` tablas base (`98 + admin.orden_trabajo_ajuste_comercial`).
  - `49` secuencias (`48 + orden_trabajo_ajuste_comercial_ajuste_comercial_id_seq`).
  - `13` funciones (`12 + admin.fn_trg_ajuste_comercial_integridad()` y actualización de `admin.fn_trg_ot_linea_cotizada_guard()`).
- **Preservación de datos base tras aplicación (0 escrituras comerciales en `bikers_dbtest`):**
  - `cotizaciones = 0`, `facturas = 176`, `ordenes_trabajo = 138`, `orden_trabajo_ajuste_comercial = 0`, `sum_stock_actual = 1307.00`, `sum_stock_reservado = 0.00`.

### 4.2 Verificación RBAC para `TALLER_AJUSTE_COMERCIAL` (`pantalla_id=49`, `tipo='ACCION'`)
Matriz consultada directamente en `admin.matriz_acceso_pantalla`:
- **Autorizados (`puede_ver=true, puede_crear=true, puede_editar=true, puede_aprobar=true, puede_eliminar=false`):**
  - Rol `1`: `Administrador General`
  - Rol `2`: `Administrador de Empresa`
- **Denegados (`false` en todos los privilegios):**
  - Roles `3` (`Supervisor Comercial`), `4` (`Supervisor de Ruta`), `5` (`Operador`), `6` (`Auditor`), `7` (`Analista Comercial`), `8` (`Consulta Ejecutiva`), `9` (`Soporte Técnico`), `10` (`Preuba`) y `11` (`FELIX`).

---

## 5. Calidad de Código, Build Final y Sondeos en Vivo

### 5.1 Corrección segura de tipado en `validateOrderState.ts` y warnings históricos
- En [validateOrderState.ts](file:///c:/ProyectoE/bikers/src/lib/workshop/validateOrderState.ts), siguiendo la directriz de calidad, se eliminaron los **3** errores preexistentes `@typescript-eslint/no-explicit-any` sin alterar la lógica en tiempo de ejecución:
  - Interfaces explícitas `OrderInRepairRecord` e `IncompleteServiceRecord` y unión discriminada `StateValidationResult` (`isValid: true` con `order` no nulo vs `isValid: false` con `response`).
  - Comprobación segura en `isServiceClosed`: `(CLOSED_SERVICE_STATUS_CODES as readonly string[]).includes(trimmedUpper)`.
- **Warnings históricos documentados (sin limpieza masiva):** en los componentes UI legados tocados previamente se conservan **0** errores de ESLint y los siguientes warnings preexistentes en líneas ajenas a esta fase:
  - [WorkOrderDetailView.jsx](file:///c:/ProyectoE/bikers/src/components/workshop/WorkOrderDetailView.jsx): `21` warnings históricos (`@typescript-eslint/no-unused-vars` y `react-hooks/exhaustive-deps`).
  - [WorkOrderServicesView.jsx](file:///c:/ProyectoE/bikers/src/components/workshop/WorkOrderServicesView.jsx): `10` warnings históricos (`@typescript-eslint/no-unused-vars`).

### 5.2 Resultados tras la última edición de código
1. **`npx tsc --noEmit`:** exit code `0` (**0 errores**).
2. **`npx eslint` (17 archivos TS/JSX modificados/nuevos incluyendo `validateOrderState.ts`):** exit code `0` (**0 errores y 0 advertencias**).
3. **Suite focalizada en base de ensayo (`bikers_cotizaciones_qa_final_rehearsal`, `node scratch/phase093_focused_suite.js --post057`):** exit code `0` (`[ALL PHASE 09.3 FOCUSED TESTS PASSED 100%]`), verificando:
   - `[00]` `checkWorkOrderAdjustmentInfraReady`: `true` en ensayo y **`true` en `bikers_dbtest`**.
   - `[01]`–`[08]` conversión cotización → OT, RBAC `401`/`403`, multiempresa `404`, validaciones `400`/`422`, exclusión total/parcial/restauración de servicios, bloqueo con cronómetro abierto, bloqueo tras `/consumir` + desbloqueo vía `/reversar`, liberación exacta de reserva, bloqueo de auto-consumo y consumo manual sobre excluidas, prorrateo `BigInt` exacto (`25→8.33`, `40→20`), sustitución atómica y en 2 pasos, bloqueo de cierre/facturación con 0 facturables (`409 OT_SIN_CONCEPTOS_FACTURABLES`), inmutabilidad de cotización origen, atomismo ante rollback por falta de stock y carrera real en 2 procesos OS (`main=200, worker=409`).
4. **Build único final (`npm run build`):** tras limpiar caché previa de `.next`, compilación exitosa en `17.8s`, TypeScript en `34.5s`, **60/60** rutas/páginas generadas sin errores.
5. **Reinicio de `dev:test` y sondeos HTTP en vivo contra `bikers_dbtest` (`127.0.0.1:3000`, cero escrituras comerciales):**
   - No autenticado: `GET /work-orders` → `307`, `GET /quotes` → `307`, `GET /api/taller/ordenes/1/ajustes-comerciales` → `401`, `POST /api/taller/ordenes/1/ajustes-comerciales` → `401`.
   - Autenticado Admin (sesión transitoria limpiada en `finally`):
     - `GET /api/taller/ordenes/[id]` → `200` con `permisos.infra_ajustes_ready = true` y `permisos.rbac_ajustar_comercial = true`.
     - `GET /api/taller/ordenes/[id]/ajustes-comerciales` → `200` con `infra_ready = true` y `rbac_ajustar_comercial = true`.
     - `POST /api/taller/ordenes/[id]/ajustes-comerciales` con motivo inválido corto (`"abc"`) → `400 (MOTIVO_INVALIDO)` comprobando paso de controles `503` y `403` sin ejecutar transacciones ni escrituras en BD.
   - Autenticado no-Admin (`Operador`, rol `5`): `POST /api/taller/ordenes/[id]/ajustes-comerciales` → `403`.
   - Integridad post-sondeo en `bikers_dbtest`: `cotizaciones = 0`, `facturas = 176`, `ordenes_trabajo = 138`, `ajustes_comerciales = 0`, `transient_sessions = 0`.

---

## 6. Siguiente Paso

La migración **`057_taller_ajustes_comerciales_supervisados.sql`** y la funcionalidad de ajustes comerciales supervisados quedan habilitadas y verificadas en el ambiente local de pruebas (`bikers_dbtest`). Se detiene la ejecución en espera de autorización expresa del propietario para iniciar la **Fase 10**.
