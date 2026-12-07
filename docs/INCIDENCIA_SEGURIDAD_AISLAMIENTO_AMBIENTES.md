# INFORME TÉCNICO — AISLAMIENTO PREVENTIVO DE AMBIENTES Y VALIDACIÓN FINAL
## PROYECTO RIDELAB RD / BIKERS' FORT CORE

**Fecha:** 30 de Noviembre de 2026  
**Rol:** Arquitecto Senior de Software & Especialista en Seguridad PostgreSQL / Next.js  
**Estado:** Validación Final Completada (Aislamiento Verificado — Sin Ejecución de Migración 050)  
**Clasificación:** Seguridad Operativa, Protección de Secretos y Aislamiento de Entornos  

---

## 1. RESUMEN EJECUTIVO Y CAUSA RAÍZ

### 1.1. Diagnóstico Inicial
Al ejecutar `npm run dev` localmente e intentar autenticar con `saritahs123@gmail.com`, Next.js leía [.env.local](file:///c:/ProyectoE/bikers/.env.local) por defecto, cuya cadena `DATABASE_URL` apuntaba al pooler productivo `db.bikerrd.com:6432/bikers?sslmode=verify-full`. Debido al certificado SSL vencido del proxy PgBouncer (`CERT_HAS_EXPIRED`), el driver `pg` abortaba la conexión TLS y [src/app/login/actions.ts](file:///c:/ProyectoE/bikers/src/app/login/actions.ts#L121) devolvía `GENERIC_TECH_ERROR` (*"No fue posible iniciar sesión en este momento. Inténtalo nuevamente."*).

---

## 2. RESULTADO DE LA REVISIÓN DE SECRETOS

Se realizó una auditoría completa en archivos locales, `.gitignore`, archivos rastreados por Git (`git ls-files`), zona de staging (`git diff --cached`) e historial de commits (`git log --all -G`), sin imprimir valores sensibles ni reescribir el historial Git:

1. **Corrección en [docs/RideLab_Configuracion_Produccion_Referencia.md](file:///c:/ProyectoE/bikers/docs/RideLab_Configuracion_Produccion_Referencia.md):**
   - Se detectaron credenciales reales (contraseña de BD, llaves AWS IAM, `JWT_SECRET`, `SESSION_SECRET`, `TEXTBEE_API_KEY`, `TEXTBEE_DEVICE_ID`, `CRON_SECRET`, `TEXTBEE_SYNC_SECRET`).
   - Todas las credenciales fueron **eliminadas y sustituidas por marcadores enmascarados** (`<DB_PASSWORD>`, `<CONFIGURADO_EN_VERCEL_SECRETS>`, `<AWS_ACCESS_KEY_ID_EN_VERCEL>`, etc.).
   - No existen valores reales de secretos en el documento ni en el reporte.

2. **Verificación de `.gitignore` y Working Tree:**
   - [.gitignore](file:///c:/ProyectoE/bikers/.gitignore#L34-L36) excluye `.env*` permitiendo únicamente `.env.example` y `.env.test.example`.
   - `git ls-files` confirma que solo `.env.example` y `.env.test.example` están rastreados (ni `.env.local` ni `.env.test.local` están en Git).
   - El área de staging (`git diff --cached`) está vacía.
   - **Hallazgo en archivos rastreados:** [scripts/run_real_rehearsal_isolated_db.js](file:///c:/ProyectoE/bikers/scripts/run_real_rehearsal_isolated_db.js#L16-L51) contiene la contraseña local de pruebas para PostgreSQL local (`127.0.0.1:5432`). No corresponde a producción, pero se recomienda parametrizarla en mantenimiento futuro.

3. **Hallazgo en Historial Git (Requerimiento de Rotación):**
   - El commit histórico `7e17b7b` (`2026-08-12`, `feat(taller): completar flujo operativo de órdenes y servicios`) introdujo credenciales de base de datos en tres archivos bajo `src/app/api/taller/...` y `src/db/migrations/...`.
   - Aunque el commit `ffeb320` (`2026-09-06`, `security: remove hardcoded database credentials`) las removió del árbol actual (`HEAD`), **el historial Git local/remoto conserva el commit `7e17b7b`**.
   - **Acción Obligatoria de Seguridad:** Sin reescribir historial en esta fase, se reporta la necesidad urgente de **rotar**:
     1. La contraseña del usuario productivo `biker` en AWS RDS / PgBouncer.
     2. De forma preventiva, si los secretos que estuvieron temporalmente en `docs/RideLab_Configuracion_Produccion_Referencia.md` salieron del entorno local o si el propietario desea higiene criptográfica completa: rotar las llaves AWS IAM (`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`), `TEXTBEE_API_KEY`, `JWT_SECRET`, `SESSION_SECRET`, `CRON_SECRET` y `TEXTBEE_SYNC_SECRET` desde los paneles respectivos (AWS IAM, TextBee, Vercel Dashboard).

---

## 3. VALIDACIÓN DE LA PROTECCIÓN EN TIEMPO DE EJECUCIÓN (`src/lib/db.ts`)

Se corrigió [src/lib/db.ts](file:///c:/ProyectoE/bikers/src/lib/db.ts) sustituyendo el chequeo basado en `NODE_ENV === "production"` por una política explícita y determinista (`resolveDatabaseEnvironmentPolicy`) con **bloqueo por defecto (Default-Deny)** ante configuraciones ambiguas o contradictorias:

| Contexto de Ejecución | `VERCEL` | `VERCEL_ENV` | `APP_ENV` | `NODE_ENV` | Política Aplicada |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Vercel Production** | `"1"` | `"production"` | No `"test"` | `"production"` | **AUTORIZADO** (`vercel-production`, SSL estricto `rejectUnauthorized: true`). Bloquea si apunta a `127.0.0.1` o `bikers_dbtest`. |
| **Vercel Preview** | `"1"` | `"preview"` | No `"test"` | `"production"` | **AUTORIZADO** (`vercel-preview`, SSL estricto `rejectUnauthorized: true`). Bloquea si apunta a `127.0.0.1` o `bikers_dbtest`. |
| **Vercel Dev (`vercel dev`)** | `"1"` | `"development"` | `"test"` | `"development"` | **SOLO LOCAL TEST** (`127.0.0.1:5432/bikers_dbtest`). Bloquea destinos productivos. |
| **Local Dev / Test / Build / Start** | Ausente | Ausente | `"test"` | `"development"` o `"production"` | **SOLO LOCAL TEST** (`127.0.0.1:5432/bikers_dbtest`, sin SSL). Bloquea `amazonaws.com`, `bikerrd.com`, puertos `6432`/`59083` y variables heredadas `POSTGRES_URL*` / `PG*`. |
| **Local con `NODE_ENV=production` sin `APP_ENV=test`** | Ausente | Ausente | Ausente o `"production"` | `"production"` | **BLOQUEADO POR DEFECTO**. `NODE_ENV=production` por sí solo **NO** autoriza conexiones productivas. |
| **Configuraciones Contradictorias / Ambiguas** | `"1"` sin `VERCEL_ENV` válido, o `VERCEL_ENV=production` sin `VERCEL="1"`, o `VERCEL_ENV=production` + `APP_ENV=test` | Variado | Variado | Variado | **BLOQUEADO POR DEFECTO**. |

---

## 4. RESULTADOS DE LAS PRUEBAS ADICIONALES (SECCIÓN 4)

Ejecutadas mediante la suite controlada [scripts/test_isolation_guard.js](file:///c:/ProyectoE/bikers/scripts/test_isolation_guard.js) y verificación de compilación TypeScript (`npx tsc --noEmit`, código de salida `0`), **sin realizar conexiones reales a producción**:

| # | Escenario Evaluado | Resultado | Evidencia / Comportamiento Verificado |
| :---: | :--- | :---: | :--- |
| 1 | `npm run dev` con configuración local legítima | **PASÓ** | Ejecuta `start_test_server.js`, valida `127.0.0.1:5432`, `bikers_dbtest`, `APP_ENV=test` y `current_database() = bikers_dbtest`; inicia Next.js 16.2.10 en puerto 3000. |
| 2 | `npm run dev:test` con configuración local legítima | **PASÓ** | Comparte el flujo unificado de `start_test_server.js` con validación pre-flight completa. |
| 3 | Ejecución directa de `next dev` | **PASÓ** | [.env.local](file:///c:/ProyectoE/bikers/.env.local) contiene exclusivamente `APP_ENV=test` y `DATABASE_URL` hacia `127.0.0.1:5432/bikers_dbtest`. |
| 4 | Ejecución local con `NODE_ENV=production` | **PASÓ** | Bloqueado por defecto fuera de Vercel (`NODE_ENV=production por sí solo no autoriza conexiones externas o productivas`). |
| 5 | Ejecución local con `DATABASE_URL` productiva | **PASÓ** | Bloqueado tanto en pre-flight (`validate_local_db.js`) como en runtime (`db.ts`) ante `db.bikerrd.com`, `amazonaws.com` o puertos `6432`/`59083`. |
| 6 | Ejecución con variables `POSTGRES_URL` heredadas | **PASÓ** | Bloqueado en `validate_local_db.js` y `db.ts` si `POSTGRES_URL` apunta fuera de `127.0.0.1:5432/bikers_dbtest`; limpiado en `start_test_server.js`. |
| 7 | Ejecución con `APP_ENV` ausente o inválido | **PASÓ** | Bloqueado en runtime (`APP_ENV="NO_DEFINIDO"`) y en pre-flight (`APP_ENV=development` / `production`). |
| 8 | Configuraciones contradictorias / ambiguas | **PASÓ** | Bloqueados: `VERCEL=1` sin `VERCEL_ENV`, `VERCEL_ENV=production` sin `VERCEL=1`, `VERCEL_ENV=production` + `APP_ENV=test`, y `VERCEL_ENV=development` con URL productiva. |
| 9 | Comportamiento esperado de Vercel Production | **PASÓ** | Política autoriza `mode: vercel-production` con `requireSsl: true` (`rejectUnauthorized: true`) preservando despliegues productivos. |
| 10 | Comportamiento esperado de Vercel Preview | **PASÓ** | Política autoriza `mode: vercel-preview` con `requireSsl: true` (`rejectUnauthorized: true`). |
| 11 | Bloqueo efectivo de integraciones externas en local | **PASÓ** | SES (`mock-email-*`), TextBee SMS (`mock-batch-*`) y AWS S3 (`/api/mock-storage/upload` y eliminación simulada) interceptados al 100%. |

---

## 5. VERIFICACIÓN DE AUTENTICACIÓN LOCAL

* **Base de Datos Efectiva:** `SELECT current_database(), current_user` confirmó `bikers_dbtest` / `bikers_test` en PostgreSQL 18.6 local (`127.0.0.1:5432`), con 91 tablas en el esquema `admin`.
* **Existencia vs. Autenticación Real:**
  - Mediante [scripts/test_local_auth_flow.js](file:///c:/ProyectoE/bikers/scripts/test_local_auth_flow.js) (solo lectura) se verificó únicamente la **existencia y vigencia** del registro de usuario (`saritahs123@gmail.com`, `usuario_id = 13`, `estado = ACTIVO`, hash `scrypt` válido, `intentos_fallidos = 0`, `bloqueado_hasta = null`).
  - Esto **no sustituye la autenticación real** de punta a punta: el propietario realizará la prueba final de inicio de sesión directamente desde el navegador web con su contraseña real.

---

## 6. INCIDENCIA INDEPENDIENTE: CERTIFICADO SSL VENCIDO EN PGBOUNCER

* **Incidencia:** `INC-INFRA-2026-SSL-001` — `db.bikerrd.com:6432` presenta `CERT_HAS_EXPIRED`.
* **Seguridad:** No se deshabilitó la validación TLS ni se usó `rejectUnauthorized: false` en producción. La corrección definitiva requiere renovar el certificado TLS en el host PgBouncer / balanceador correspondiente.

---

## 7. ARCHIVOS MODIFICADOS Y CREADOS EN ESTA INTERVENCIÓN

* **Modificados (rastreados):**
  - [package.json](file:///c:/ProyectoE/bikers/package.json)
  - [scripts/start_test_server.js](file:///c:/ProyectoE/bikers/scripts/start_test_server.js)
  - [scripts/validate_local_db.js](file:///c:/ProyectoE/bikers/scripts/validate_local_db.js)
  - [src/lib/db.ts](file:///c:/ProyectoE/bikers/src/lib/db.ts)
* **Modificados / Creados (no rastreados / ignorados):**
  - [.env.local](file:///c:/ProyectoE/bikers/.env.local) (ignorado por Git; apuntando a `bikers_dbtest`)
  - [docs/RideLab_Configuracion_Produccion_Referencia.md](file:///c:/ProyectoE/bikers/docs/RideLab_Configuracion_Produccion_Referencia.md) (enmascarado sin secretos)
  - [docs/INCIDENCIA_SEGURIDAD_AISLAMIENTO_AMBIENTES.md](file:///c:/ProyectoE/bikers/docs/INCIDENCIA_SEGURIDAD_AISLAMIENTO_AMBIENTES.md)
  - [scripts/test_isolation_guard.js](file:///c:/ProyectoE/bikers/scripts/test_isolation_guard.js)
  - [scripts/test_local_auth_flow.js](file:///c:/ProyectoE/bikers/scripts/test_local_auth_flow.js)

---

## 8. RIESGOS PENDIENTES Y ESTADO DE GIT

1. **Rotación de credenciales:** Rotar la contraseña productiva expuesta en el commit histórico `7e17b7b` y, preventivamente, las llaves/secretos que residieron temporalmente en el archivo de referencia local antes de ser enmascarados.
2. **Certificado TLS de PgBouncer (`db.bikerrd.com:6432`):** Pendiente de renovación por infraestructura/DevOps para restaurar el login productivo en Vercel.
3. **Script de ensayo histórico:** [scripts/run_real_rehearsal_isolated_db.js](file:///c:/ProyectoE/bikers/scripts/run_real_rehearsal_isolated_db.js) mantiene credenciales locales (`127.0.0.1`) codificadas para pruebas de ensayo; parametrizar vía variables de entorno posteriormente.
4. **Archivo de rollback de Cotizaciones:** `migrations/050_modulo_cotizaciones_rollback.sql` continúa presente en `migrations/` (mostrándose como pendiente junto a `050_modulo_cotizaciones.sql`); debe reubicarse a `scripts/` en la ejecución de las correcciones de Fase 02.1.

### Estado Final de Git y Confirmación de Migración 050
* **Rama activa:** `feature/segurid-crm-taller-ajustes-validaciones` (sin commits, push, merge ni PRs).
* **Migración 050:** Confirmado mediante `npm run db:test:status` que existen `49` migraciones aplicadas/baseline y que **`050_modulo_cotizaciones.sql` permanece `⏳ PENDIENTE` (SIN EJECUTAR)**. Todos los archivos previos del módulo de Cotizaciones se mantienen intactos.
