# RIDE LAB — INVENTARIO TÉCNICO DE VARIABLES DE ENTORNO

**Proyecto:** Ride Lab — Bikers' Fort Core  
**Fecha de Emisión:** 27 de Octubre de 2026  
**Documento:** Inventario Oficial de Configuración y Variables de Entorno  
**Clasificación de Seguridad:** Confidencial / Uso Interno Técnico  

---

## 1. POLÍTICA DE SEGURIDAD Y TRATAMIENTO DE SECRETOS

1. **Principio de Mínima Exposición:** Ninguna contraseña, clave privada, secreto de sesión o token criptográfico se documenta en texto plano en este inventario ni en el repositorio de código.
2. **Marcador de Seguridad:** Todos los valores sensibles están enmascarados bajo el estándar institucional: `[SECRETO — TRANSFERENCIA SEGURA]`.
3. **Estados de Verificación:**
   - **`VERIFICADO`**: Parámetro o valor constatado directamente en el código fuente, catálogo de la base de datos o capturas operativas de DBeaver.
   - **`HISTÓRICO / HEREDADO`**: Parámetro presente en scripts de migración o configuraciones previas que se mantiene por compatibilidad.
   - **`PENDIENTE DE CONFIRMACIÓN`**: Parámetro cuya existencia es requerida por la arquitectura pero cuyo valor en producción depende de la consola administrativa externa (Vercel Dashboard / AWS Console).

---

## 2. INVENTARIO COMPLETO DE VARIABLES DE ENTORNO

| Variable | Propósito / Función Real | Ambientes Aplicables | Valor Documentable / Máscara | Estado de Verificación | Archivo o Fuente en Repositorio |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **DATABASE_URL** | Cadena de conexión principal hacia PostgreSQL (PgBouncer en prod, directo en local/test). | Local, Test, Vercel (Prod/Preview) | `postgresql://biker:[SECRETO]@[HOST]:[PUERTO]/bikers?sslmode=require` (o `disable` en test local) | `VERIFICADO` | `src/lib/db.ts`, `.env.example`, `.env.test.example` |
| **PROD_DATABASE_URL** | Cadena de conexión directa para el ejecutor supervisado de migraciones en producción. | Producción (Supervisado) | `postgresql://biker:[SECRETO]@bikerdb.ce9k4wu26igr.us-east-1.rds.amazonaws.com:5432/bikers?sslmode=require` | `VERIFICADO` | `scripts/db_prod_supervised_runner.js` |
| **TARGET_DATABASE_URL** | Sobrescritura explícita de destino para pruebas y ensayos en bases de datos aisladas. | Rehearsal / Ensayo | URL dinámica a base de ensayo local o réplica | `VERIFICADO` | `scripts/db_prod_supervised_runner.js` |
| **DB_SCHEMA** | Esquema de base de datos multitenant principal de la aplicación. | Local, Test, Producción | `admin` | `VERIFICADO` | `src/lib/db.ts`, `.env.test.example` |
| **DB_POOL_MAX** | Límite máximo de conexiones por pool de Node.js (optimizado para serverless). | Local, Test, Producción | `2` (en Vercel / serverless), `5` (en modo test) | `VERIFICADO` | `src/lib/db.ts`, `.env.test.example` |
| **DATABASE_SSL_CA** | Certificado CA en formato PEM para validación SSL del motor PostgreSQL. | Vercel (Prod/Preview) | `[SECRETO — CERTIFICADO CA PEM]` | `PENDIENTE DE CONFIRMACIÓN` | `src/lib/db.ts` |
| **DATABASE_SSL_CERT** | Certificado público del cliente para autenticación mutua TLS (mTLS). | Vercel (Prod/Preview) | `[SECRETO — CERTIFICADO CLIENTE PEM]` | `PENDIENTE DE CONFIRMACIÓN` | `src/lib/db.ts` |
| **DATABASE_SSL_KEY** | Clave privada del cliente para autenticación mutua TLS (mTLS). | Vercel (Prod/Preview) | `[SECRETO — TRANSFERENCIA SEGURA]` | `PENDIENTE DE CONFIRMACIÓN` | `src/lib/db.ts` |
| **ALLOWED_PROD_HOSTS** | Lista blanca de hostnames autorizados para ejecución supervisada en producción. | Producción (Runner) | `bikerdb.ce9k4wu26igr.us-east-1.rds.amazonaws.com` | `VERIFICADO` | `scripts/db_prod_supervised_runner.js` |
| **ALLOWED_PROD_DBS** | Lista blanca de nombres de bases de datos autorizadas en producción. | Producción (Runner) | `bikers, bikers_prod` | `VERIFICADO` | `scripts/db_prod_supervised_runner.js` |
| **ALLOWED_PROD_USERS** | Lista blanca de usuarios autorizados para tareas de migración en producción. | Producción (Runner) | `biker, bikers_admin, postgres` | `VERIFICADO` | `scripts/db_prod_supervised_runner.js` |
| **RDS_CA_PATH** | Ruta física al archivo de certificado CA de AWS RDS (`global-bundle.pem`). | Runner / DBeaver | `C:\...\Certificado aws\global-bundle.pem` | `VERIFICADO` | `scripts/db_prod_supervised_runner.js` |
| **NODE_ENV** | Indicador de compilación y optimización de Node.js y Next.js. | Todos | `development` / `production` / `test` | `VERIFICADO` | `package.json`, `next.config.ts`, `src/lib/db.ts` |
| **APP_ENV** | Identificador de entorno de aplicación (controla guardas de seguridad en runtime). | Local, Test, Producción | `test` / `production` / `development` | `VERIFICADO` | `src/lib/db.ts`, `scripts/start_test_server.js` |
| **VERCEL_ENV** | Variable inyectada por Vercel para identificar el contexto de ejecución. | Vercel (Prod/Preview/Dev) | `production` / `preview` / `development` | `VERIFICADO` | `src/lib/storage/s3.ts` |
| **VERCEL_URL** | URL autogenerada por Vercel para el despliegue activo. | Vercel (Preview/Prod) | `[deployment-hash].vercel.app` | `VERIFICADO` | `src/lib/tracking/workOrderTrackingService.ts` |
| **VERCEL_PROJECT_PRODUCTION_URL** | Dominio canónico asignado por Vercel al proyecto. | Vercel (Producción) | `web.bikerrd.com` (o subdominio vercel.app) | `PENDIENTE DE CONFIRMACIÓN` | `src/lib/tracking/workOrderTrackingService.ts` |
| **NEXT_PUBLIC_APP_URL** | URL base pública de la aplicación para enlaces de tracking, correos y portal. | Todos | `https://web.bikerrd.com` (Prod) / `http://localhost:3000` (Dev/Test) | `VERIFICADO` | `.env.example`, `.env.test.example`, `src/lib/storage/s3.ts` |
| **APP_PUBLIC_URL** | Alternativa de lectura para la URL base pública de tracking. | Vercel (Prod/Preview) | `https://web.bikerrd.com` | `HISTÓRICO / HEREDADO` | `src/lib/tracking/workOrderTrackingService.ts` |
| **APP_URL** | Fallback de URL de aplicación para redirecciones y callbacks. | Todos | `https://web.bikerrd.com` | `HISTÓRICO / HEREDADO` | `src/lib/tracking/workOrderTrackingService.ts` |
| **JWT_SECRET** | Secreto simétrico para firma y validación de tokens JWT de sesión. | Todos | `[SECRETO — TRANSFERENCIA SEGURA]` | `VERIFICADO` | `src/lib/s3.ts`, `.env.test.example` |
| **SESSION_SECRET** | Secreto criptográfico para firma y cifrado de cookies de sesión HTTP-only. | Todos | `[SECRETO — TRANSFERENCIA SEGURA]` | `VERIFICADO` | `src/lib/s3.ts`, `.env.test.example` |
| **TEST_AUTH_SESSION_TOKEN** | Token estático de sesión para autenticación en suites de prueba automatizadas. | Modo Test Aislado | Token de prueba temporal (solo lectura en test) | `VERIFICADO` | `src/lib/userAuth.ts`, `src/lib/workshop-session.ts` |
| **AWS_REGION** | Región geográfica de los servicios de infraestructura de AWS. | Todos | `us-east-1` | `VERIFICADO` | `src/lib/storage/s3.ts`, `src/lib/email.ts` |
| **AWS_S3_BUCKET** | Nombre del bucket S3 para almacenamiento de fotos, adjuntos y firmas. | Todos | `bikers-fort-prod-media` (Prod) / `bikers-test-mock-media` (Test) | `VERIFICADO` | `src/lib/storage/s3.ts`, `.env.example` |
| **AWS_S3_BUCKET_NAME** | Nombre alternativo del bucket S3 para compatibilidad histórica. | Todos | `bikers-fort-prod-media` | `HISTÓRICO / HEREDADO` | `src/lib/storage/s3.ts` |
| **AWS_ACCESS_KEY_ID** | Identificador de clave de acceso IAM con permisos para S3 y SES. | Local, Vercel | `[SECRETO — TRANSFERENCIA SEGURA]` | `VERIFICADO` | `src/lib/storage/s3.ts`, `src/lib/email.ts` |
| **AWS_SECRET_ACCESS_KEY** | Clave de acceso secreta IAM asociada a AWS_ACCESS_KEY_ID. | Local, Vercel | `[SECRETO — TRANSFERENCIA SEGURA]` | `VERIFICADO` | `src/lib/storage/s3.ts`, `src/lib/email.ts` |
| **AWS_S3_PRESIGNED_URL_EXPIRES** | Tiempo de vida útil en segundos para URLs prefirmadas de S3 (60s a 900s). | Todos | `300` (5 minutos) | `VERIFICADO` | `src/lib/storage/s3.ts`, `.env.example` |
| **AWS_SES_SENDER** | Dirección de correo electrónico verificada como remitente en AWS SES. | Local, Vercel | `fhernandez@smarttestingrd.com` | `VERIFICADO` | `src/lib/email.ts`, `.env.test.example` |
| **ENABLE_EMAIL** | Flag de control para habilitar o deshabilitar el despacho de correos SES. | Test, Local | `false` (en test) / `true` (en prod) | `VERIFICADO` | `src/lib/email.ts`, `scripts/start_test_server.js` |
| **DISABLE_SES_EMAIL** | Flag de bloqueo explícito para interceptar llamadas al cliente SES en tests. | Test Aislado | `true` (en test) | `VERIFICADO` | `scripts/start_test_server.js` |
| **TEXTBEE_API_URL** | URL base del endpoint de despacho de mensajes SMS de TextBee Gateway. | Todos | `https://api.textbee.dev/api/v1/gateway/send-sms` | `VERIFICADO` | `src/lib/notifications/textBeeSmsService.ts` |
| **TEXTBEE_API_KEY** | Clave de autenticación API proporcionada por TextBee. | Local, Vercel | `[SECRETO — TRANSFERENCIA SEGURA]` | `VERIFICADO` | `src/lib/notifications/textBeeSmsService.ts` |
| **TEXTBEE_DEVICE_ID** | Identificador del dispositivo móvil Android / SIM gateway en TextBee. | Local, Vercel | `[SECRETO — TRANSFERENCIA SEGURA]` | `VERIFICADO` | `src/lib/notifications/textBeeSmsService.ts` |
| **TEXTBEE_TIMEOUT_MS** | Tiempo límite en milisegundos para peticiones HTTP salientes a TextBee. | Todos | `25000` (25 segundos; rango: 5000-60000) | `VERIFICADO` | `src/lib/notifications/textBeeSmsService.ts` |
| **TEXTBEE_WEBHOOK_SECRET** | Firma secreta para validación de autenticidad en webhooks de TextBee. | Vercel (Producción) | `[SECRETO — TRANSFERENCIA SEGURA]` | `VERIFICADO` | `.env.example` |
| **TEXTBEE_SYNC_SECRET** | Token de autorización para la ruta cron de sincronización de estados SMS. | Vercel (Producción) | `[SECRETO — TRANSFERENCIA SEGURA]` | `VERIFICADO` | `src/app/api/internal/notifications/textbee/sync/route.ts` |
| **ENABLE_SMS** | Flag de control para habilitar o deshabilitar el despacho de mensajes SMS. | Test, Local | `false` (en test) / `true` (en prod) | `VERIFICADO` | `src/lib/notifications/textBeeSmsService.ts` |
| **DISABLE_SMS_GATEWAY** | Flag de bloqueo explícito para interceptar llamadas a la API de SMS en tests. | Test Aislado | `true` (en test) | `VERIFICADO` | `scripts/start_test_server.js` |
| **CRON_SECRET** | Secreto Bearer para autenticación de tareas programadas invocadas por Vercel Cron. | Vercel (Producción) | `[SECRETO — TRANSFERENCIA SEGURA]` | `VERIFICADO` | `src/app/api/internal/storage/s3-cleanup/route.ts` |
| **DISABLE_EXTERNAL_SERVICES** | Flag maestro de seguridad para neutralizar cualquier salida a internet en pruebas. | Test Aislado | `true` (en test) | `VERIFICADO` | `src/lib/email.ts`, `src/lib/storage/s3.ts`, `scripts/start_test_server.js` |
| **DISABLE_S3_STORAGE** | Flag de seguridad para desactivar llamadas a buckets de AWS S3 en modo test. | Test Aislado | `true` (en test) | `VERIFICADO` | `scripts/start_test_server.js` |

---

## 3. RESUMEN DE CRON JOBS EN VERCEL (`vercel.json`)

| Ruta Interna Protegida | Frecuencia Cron | Propósito Operativo | Secreto Requerido |
| :--- | :--- | :--- | :--- |
| `/api/internal/storage/s3-cleanup` | `*/10 * * * *` (Cada 10 minutos) | Limpieza de registros y archivos temporales huérfanos en cola S3. | `CRON_SECRET` |
| `/api/internal/notifications/textbee/sync` | `* * * * *` (Cada minuto) | Sincronización de acuses de recibo y estado de entrega de SMS en TextBee. | `TEXTBEE_SYNC_SECRET` o `CRON_SECRET` |

---
*Fin del Inventario Técnico de Variables de Entorno — Ride Lab.*
