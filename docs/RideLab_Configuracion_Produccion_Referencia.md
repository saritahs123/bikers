# INVENTARIO Y REFERENCIA DE CONFIGURACIÓN DE PRODUCCIÓN (AWS / RDS / PGBOUNCER)
# Archivo de Referencia Interna de Infraestructura (ENMASCARADO)
# Proyecto: Ride Lab — Bikers' Fort Core

> [!WARNING]
> Este archivo es una referencia estructural para administración y despliegues supervisados.
> **Política de Seguridad:** Todos los valores sensibles han sido sustituidos por marcadores de posición (`<...>`).
> Los valores reales deben consultarse únicamente en el gestor de secretos corporativo o en el panel de **Vercel Project Settings -> Environment Variables**.
> NUNCA coloque credenciales productivas en archivos `.env.local` o documentos del repositorio.

```ini
# PostgreSQL Producción (AWS RDS / PgBouncer)
DATABASE_URL=postgresql://<DB_USER>:<DB_PASSWORD>@db.bikerrd.com:6432/bikers?sslmode=verify-full
# TUNNEL_DATABASE_URL=postgresql://<DB_USER>:<DB_PASSWORD>@127.0.0.1:15432/bikers?sslmode=require&uselibpqcompat=true
DB_POOL_MAX=2
DB_SCHEMA=admin

# Seguridad y Sesiones
JWT_SECRET=<CONFIGURADO_EN_VERCEL_SECRETS>
SESSION_SECRET=<CONFIGURADO_EN_VERCEL_SECRETS>

# AWS SES
AWS_REGION=us-east-1
AWS_SES_SENDER=<REMITE_CONFIGURADO_EN_VERCEL>

# AWS S3 Producción
AWS_S3_BUCKET=bikers-fort-prod-media
AWS_ACCESS_KEY_ID=<AWS_ACCESS_KEY_ID_EN_VERCEL>
AWS_SECRET_ACCESS_KEY=<AWS_SECRET_ACCESS_KEY_EN_VERCEL>
AWS_S3_PRESIGNED_URL_EXPIRES=300

# TextBee SMS Gateway
TEXTBEE_API_URL=https://api.textbee.dev/api/v1/gateway/send-sms
TEXTBEE_API_KEY=<TEXTBEE_API_KEY_EN_VERCEL>
TEXTBEE_DEVICE_ID=<TEXTBEE_DEVICE_ID_EN_VERCEL>
TEXTBEE_TIMEOUT_MS=25000
CRON_SECRET=<CRON_SECRET_EN_VERCEL>
TEXTBEE_SYNC_SECRET=<TEXTBEE_SYNC_SECRET_EN_VERCEL>

# Public Tracking & Portal Base URL
NEXT_PUBLIC_APP_URL=https://web.bikerrd.com
```
