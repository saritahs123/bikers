# FASE 09.1 — PLAN DE SEGURIDAD Y ENDURECIMIENTO PRE-PRODUCCIÓN

**Proyecto:** RideLab RD / Bikers  
**Rama:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Fecha:** `2026-12-02`  
**Hallazgos cubiertos:** `H-05` (`P1 — Infra/SecOps`), `H-06`/`QA-DEP-01` (`P2 — Dependencias`), `H-07` (`P2 — Headers HTTP, CSRF y Rate Limiting`)  
**Estado:** **PLAN DE ACCIÓN DOCUMENTADO — SIN CAMBIOS EN INFRAESTRUCTURA PRODUCTIVA, PGBOUNCER, VERCEL NI DEPENDENCIAS**

---

## 1. Remediación de Infraestructura y Credenciales Históricas (`H-05` — Bloqueante de Salida a Producción)

Referencia directa: [INCIDENCIA_SEGURIDAD_AISLAMIENTO_AMBIENTES.md](file:///c:/ProyectoE/bikers/docs/INCIDENCIA_SEGURIDAD_AISLAMIENTO_AMBIENTES.md#L86-L118) y [db.ts](file:///c:/ProyectoE/bikers/src/lib/db.ts#L168-L217).

### 1.1 Acciones Obligatorias Previas a Producción

| # | Riesgo / Incidencia | Evidencia Actual Verificada | Acción Requerida (SecOps / DevOps / Propietario) | Criterio de Cierre |
|---|---|---|---|---|
| **1** | **Exposición histórica de credenciales de BD productiva (`7e17b7b`)** | El commit histórico `7e17b7b` contuvo credenciales de BD; adicionalmente existieron secretos temporales previos al enmascarado de `RideLab_Configuracion_Produccion_Referencia.md`. | 1. Rotar inmediatamente contraseña del usuario PostgreSQL de producción y del usuario PgBouncer.<br>2. Rotar llaves de servicio asociadas que hayan residido en el historial o archivos previos (`SES`, `S3`, `TextBee`, tokens internos).<br>3. Actualizar variables en **Vercel Dashboard (Production / Preview)** sin almacenarlas en Git.<br>4. Confirmar invalidación de credenciales anteriores intentando autenticación rechazada. | Credenciales previas revocadas; aplicación conecta solo con credenciales nuevas desde env vars de Vercel. |
| **2** | **Certificado TLS vencido en PgBouncer productivo (`INC-INFRA-2026-SSL-001`)** | `db.bikerrd.com:6432` reportó `CERT_HAS_EXPIRED`. [db.ts](file:///c:/ProyectoE/bikers/src/lib/db.ts#L198-L205) exige correctamente `ssl: { rejectUnauthorized: true, ca?, cert?, key? }` en modos `vercel-production` y `vercel-preview` y **prohíbe** desactivar la verificación de certificado. | 1. Renovar el certificado TLS/SSL en el host PgBouncer / RDS Proxy / balanceador `db.bikerrd.com:6432`.<br>2. Si usa CA privada o intermedia de RDS/empresa, configurar `DATABASE_SSL_CA` en Vercel.<br>3. Validar cadena completa desde red externa con `openssl s_client -connect db.bikerrd.com:6432 -starttls postgres` (o handshake TLS directo si aplica). | Handshake TLS válido, fecha de expiración futura y login productivo exitoso en Vercel sin modificar `rejectUnauthorized: true`. |
| **3** | **Credenciales locales codificadas en [run_real_rehearsal_isolated_db.js](file:///c:/ProyectoE/bikers/scripts/run_real_rehearsal_isolated_db.js)** | Aunque apunta únicamente a `127.0.0.1` (`bikers_test` / ensayos locales), mantiene una cadena literal en el script de ensayo. | Parametrizar `SUPERUSER_URL` y `DATABASE_URL` exclusivamente desde variables de entorno locales / `.env.test.local` en limpieza técnica aprobada. | Cero cadenas de conexión literales en scripts versionados del repositorio. |
| **4** | **Aislamiento de Runtime ya Activo (`db.ts`)** | `resolveDatabaseEnvironmentPolicy` aplica *default-deny* si `APP_ENV !== "test"` fuera de Vercel o ante contradicciones (`NODE_ENV=production` local sin `VERCEL=1`), validado `100% PASS` en [test_isolation_guard.js](file:///c:/ProyectoE/bikers/scripts/test_isolation_guard.js). | Mantener sin debilitar durante el despliegue; verificar en Vercel que `VERCEL=1`, `VERCEL_ENV=production|preview` y ausencia de `APP_ENV=test` están correctamente configurados. | Pruebas de humo post-despliegue en Preview antes de promover a Production. |

---

## 2. Evaluación de Dependencias (`QA-DEP-01` — `BLOCKED` por Entorno Offline Restringido)

### 2.1 Resultado Empírico en Fase 09 y Reintento en Fase 09.1
- Al ejecutar `npm audit --json` en ambiente local de pruebas (Fase 09 y reintento directo en Fase 09.1):
  - En sandbox: `HTTP 403 Forbidden - POST https://registry.npmjs.org/-/npm/v1/security/advisories/bulk` (`403 Forbidden - ... is not allowed by policy`).
  - Por diseño de seguridad del entorno restringido, el acceso saliente a `registry.npmjs.org` está bloqueado.
- **Estado oficial en Matriz QA:** **`BLOCKED`** (no modificado artificialmente ni actualizado `package.json` / `package-lock.json` en Fase 09.1).

### 2.2 Runbook de Desbloqueo Pre-Producción
Ejecutar en CI/CD o máquina con acceso autorizado al registro npm (sin modificar `bikers_dbtest`):
```bash
npm ci --ignore-scripts
npm audit --audit-level=high --json > docs/evidencias_fase09_1/npm_audit_ci.json
```
**Criterio de paso antes de Producción:**
1. **`0` vulnerabilidades `critical` o `high` sin mitigación** en dependencias de runtime (Next.js `16.2.10`, `pg`, `jspdf`, `jspdf-autotable`, `exceljs`, `@aws-sdk/client-s3`, `bcryptjs`, etc.).
2. En caso de existir vulnerabilidades explotables en producción, aprobar plan puntual de actualización + re-ejecución de `tsc`, `eslint`, `npm run build` y batería de regresión antes de liberar.

---

## 3. Plan de Endurecimiento HTTP: Seguridad de Cabeceras, CSRF/Origin y Rate Limiting (`H-07`)

### 3.1 Línea Base Empírica Verificada en Vivo (Fase 09.1)
Inspección directa de [src/proxy.ts](file:///c:/ProyectoE/bikers/src/proxy.ts#L1-L9), [next.config.ts](file:///c:/ProyectoE/bikers/next.config.ts#L1-L26) y sondeo HTTP real sobre `http://127.0.0.1:3000/login`:

- **`src/proxy.ts`:** actualmente retorna `NextResponse.next()` sin inyectar cabeceras de seguridad ni aplicar *rate limiting*.
- **`next.config.ts`:** configura únicamente `images.remotePatterns`, sin bloque `async headers()`.
- **Sondeo en vivo `/login` (`HTTP 200`):**
  - `Content-Security-Policy`: `null` *(ausente)*
  - `X-Frame-Options`: `null` *(ausente)*
  - `X-Content-Type-Options`: `null` *(ausente)*
  - `Referrer-Policy`: `null` *(ausente)*
  - `Strict-Transport-Security`: `null` *(ausente)*
- **Sesión ([login/actions.ts](file:///c:/ProyectoE/bikers/src/app/login/actions.ts#L244-L254)):** emite cookie `session_token` con `httpOnly: true`, `sameSite: "lax"` y `secure: process.env.NODE_ENV === "production"`.

### 3.2 Controles Recomendados Previos al Pase a Producción

#### A. Cabeceras HTTP de Seguridad (en `next.config.ts` / `src/proxy.ts` o capa Edge de Vercel)
| Cabecera | Valor Recomendado | Objetivo | Cuidado de Compatibilidad en Bikers |
|---|---|---|---|
| `X-Content-Type-Options` | `nosniff` | Evitar *MIME sniffing*. | Sin fricción conocida. |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Evitar fuga de tokens en URL (ej. `/seguimiento/[token]`) a dominios externos. | Crítico para rutas públicas `/seguimiento/[token]`. |
| `X-Frame-Options` / CSP `frame-ancestors` | `SAMEORIGIN` (en rutas autenticadas) y `DENY` en `/login`; evitar `DENY` en `/api/cotizaciones/[id]/pdf` si se previsualiza vía `<iframe src="blob:...">` o endpoint directo embebido. | Mitigar *clickjacking*. | El visor PDF usa `<iframe>` en mismo origen (`/quotes/[id]`); debe ser `SAMEORIGIN`, **no** `DENY` sobre endpoints PDF embebibles si se referencian directo, además de `blob:` permitido en `frame-src`. |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` | Deshabilitar APIs de navegador innecesarias. | Verificar si recepción usa cámara en móvil en checklist visual antes de activar globalmente. |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` *(solo cuando `NODE_ENV === "production"` sobre HTTPS real)* | Forzar HTTPS estricto en producción. | **Nunca** aplicar en `http://127.0.0.1:3000`. |
| `Content-Security-Policy` | Desplegar primero en modo `Content-Security-Policy-Report-Only` y pasar a enforce tras pruebas visuales (`default-src 'self'; img-src 'self' data: blob: https://*.amazonaws.com https://lh3.googleusercontent.com https://images.unsplash.com; frame-src 'self' blob:; connect-src 'self' https://*.amazonaws.com; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'` ajustado por nonce en Next.js). | Mitigar impacto de XSS y carga de recursos no autorizados. | Crucial verificar scripts/estilos de Next.js 16 Turbopack + visores PDF `blob:` en pruebas visuales (`QA-UX-04`) antes de habilitar modo bloqueante. |

#### B. Protección Explícita Anti-CSRF / Validación de `Origin`
- Aunque `sameSite: "lax"` bloquea la mayoría de envíos cross-site con cuerpo `POST`/`PUT`/`PATCH`/`DELETE`, las peticiones `GET` (no mutables) no deben mutar estado y es recomendable reforzar `POST`/`PUT`/`PATCH`/`DELETE` en `/api/*` validando que `Origin` (o `Referer` en su ausencia) pertenezca a los orígenes permitidos de la aplicación cuando esté presente la cookie `session_token`, manteniendo `SameSite=Lax` o evaluando `Strict` si no rompe enlaces entrantes.

#### C. Limitación de Tasa (*Rate Limiting*) Distribuida Pre-Producción
Los siguientes endpoints consumen alto CPU/memoria/BD o representan superficie de fuerza bruta:

| Ruta / Grupo | Riesgo | Cuota Sugerida (Ajustable por Negocio) | Backend Requerido en Serverless |
|---|---|---|---|
| `POST /api/auth/*` y `/login` | Fuerza bruta de credenciales | `5–10` intentos / minuto por IP + correo | Redis distribuido (Upstash / Vercel KV / Edge Rate Limit); **no** usar `Map` en memoria. |
| `GET /api/cotizaciones/reportes/exportar` (`pdf` / `excel`) | Agotamiento de memoria / timeouts generando PDF multi-página | `10` exportaciones / minuto por usuario | Almacén distribuido + respuesta controlada HTTP `429 Retry-After`. |
| `GET /api/cotizaciones/[id]/pdf` | Saturación CPU por generación A4 repetida | `30` solicitudes / minuto por usuario | Idem + caché efímero por versión opcional. |
| `POST /api/cotizaciones/[id]/email` | Abuso de cuota SES / spam al cliente | Complementar `Idempotency-Key` + límite de `10` envíos / 5 min por usuario | Almacén distribuido + auditoría persistente en `admin.cotizacion_envio_email`. |

---

## 4. Secuencia Recomendada Pre-Producción

1. Completar revisión visual manual del propietario usando [FASE_09_1_CHECKLIST_VALIDACION_VISUAL.md](file:///c:/ProyectoE/bikers/docs/FASE_09_1_CHECKLIST_VALIDACION_VISUAL.md).
2. Ejecutar `npm audit --audit-level=high --json` desde entorno autorizado con red (`QA-DEP-01`).
3. Ejecutar rotación de credenciales `7e17b7b` + renovación de certificado TLS en `db.bikerrd.com:6432` (`H-05`).
4. Decidir aprobación comercial de propuestas pendientes (`055` índice `NULLS LAST`, `056` idempotencia persistente, PDF compression/limit, Taller `H-04` y UOM/RD$0 `H-02`).
5. Aplicar endurecimiento HTTP (`headers()`, validación `Origin`, rate limiting en Vercel/Redis) y verificar en entorno **Staging/Preview** antes de promoción final a Producción.
