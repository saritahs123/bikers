# FASE 06.2 — EJECUCIÓN CONTROLADA DE LA MIGRACIÓN 052 Y HABILITACIÓN DEL ENVÍO DE COTIZACIONES POR CORREO ELECTRÓNICO

**Fecha de Ejecución:** 1 de Diciembre de 2026  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Ambiente Ejecutado:** Exclusivamente Local (`127.0.0.1:5432` — PostgreSQL 18.6)  
**Bases Locales Utilizadas:** `bikers_cotizaciones_email_rehearsal` (ensayo independiente) y `bikers_dbtest` (pruebas definitivas)  
**Producción / AWS SES / PgBouncer / Vercel:** **INTACTOS — CERO CORREOS REALES ENVIADOS Y CERO CONEXIONES EXTERNAS**

---

## 1. RESUMEN EJECUTIVO

Se completó satisfactoriamente la **Fase 06.2**, ejecutando de forma controlada la migración [052_cotizaciones_correo_permisos_y_auditoria.sql](file:///c:/ProyectoE/bikers/migrations/052_cotizaciones_correo_permisos_y_auditoria.sql), activando el adaptador persistente transaccional `PostgresEmailDeliveryStore` e integrando el envío de cotizaciones en **modo simulado seguro** dentro del ambiente local de pruebas.

El transporte externo real hacia AWS SES permanece **bloqueado en todos los ambientes** (`APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`) hasta una autorización expresa posterior.

---

## 2. VERIFICACIÓN DEL AMBIENTE E IDENTIDAD DE CONEXIÓN

| Parámetro | Valor Verificado | Estado |
|---|---|---|
| **Rama Git** | `feature/segurid-crm-taller-ajustes-validaciones` | Confirmado (`git branch --show-current`) |
| **`APP_ENV` y protecciones externas** | `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false` | Intactas sin alteración |
| **Identidad PostgreSQL (`bikers_dbtest`)** | `current_database() = bikers_dbtest`, `current_user = bikers_test`, `inet_server_addr() = 127.0.0.1/32`, `inet_server_port() = 5432` | Verificado antes y después |
| **Motor PostgreSQL** | `PostgreSQL 18.6 on x86_64-windows` | Confirmado |
| **Baseline previo** | `96` tablas en `admin`, `51` migraciones aplicadas/baseline, `0` alteradas, `0` cotizaciones, numerador `17` en `ultimo_numero = 0` | Confirmado |

---

## 3. BACKUP PREVENTIVO Y BASE DE ENSAYO INDEPENDIENTE

* **Backup completo (`pg_dump -Fc`):** `C:\ProyectoE\bikers\scratch\backups\bikers_dbtest_pre052_20261201_162229.dump` (excluido de Git en `scratch/`, backups de fases anteriores preservados).
* **Tamaño y objetos:** `1,147,867` bytes (`1.09 MB`), `1,532` objetos verificados con `pg_restore --list` (exit code `0`).
* **Checksum SHA-256:** `548697663216c806b83af7df08a88efb6b57e5262ff9bdaf9c2834ca0e425848`.
* **Base de ensayo creada:** `bikers_cotizaciones_email_rehearsal` (`OWNER bikers_test`, sin afectar ni sobrescribir `bikers_cotizaciones_rehearsal`).
* **Restauración `pg_restore --exit-on-error`:** Exit code `0`, reproduciendo exactamente `96` tablas, `51` migraciones, `45` pantallas, `11` roles, `176` facturas y `0` cotizaciones.

---

## 4. INCORPORACIÓN DE LA MIGRACIÓN 052 Y ARCHIVOS DE SOPORTE

Únicamente la migración [migrations/052_cotizaciones_correo_permisos_y_auditoria.sql](file:///c:/ProyectoE/bikers/migrations/052_cotizaciones_correo_permisos_y_auditoria.sql) fue incorporada a `migrations/` (manteniendo `050` y `051` intactas). Fuera de `migrations/` se ubicaron:

* [scripts/prevalidate_migration_052.sql](file:///c:/ProyectoE/bikers/scripts/prevalidate_migration_052.sql) (actualizado para autorizar `bikers_cotizaciones_email_rehearsal`).
* [scripts/validate_migration_052.sql](file:///c:/ProyectoE/bikers/scripts/validate_migration_052.sql).
* [scripts/rollback_052_cotizaciones_correo_permisos_y_auditoria.sql](file:///c:/ProyectoE/bikers/scripts/rollback_052_cotizaciones_correo_permisos_y_auditoria.sql) (actualizado para autorizar `bikers_cotizaciones_email_rehearsal`).
* [scripts/test_cotizaciones_052_funcional.sql](file:///c:/ProyectoE/bikers/scripts/test_cotizaciones_052_funcional.sql) (ajustado al flujo válido de Migración 050: creación en `BORRADOR`, inserción de detalle y emisión a `EMITIDA`).

El comando `npm run db:test:status` detectó exactamente `52` archivos (`51` aplicados/baseline, `1` pendiente: `052_cotizaciones_correo_permisos_y_auditoria.sql`, `0` alterados).

---

## 5. VALIDACIÓN INTEGRAL EN `bikers_cotizaciones_email_rehearsal`

Todas las pruebas se ejecutaron en `bikers_cotizaciones_email_rehearsal` con transporte simulado (`0` correos reales enviados):

1. **Prevalidación, Migración y Postvalidación SQL:**
   * `prevalidate_migration_052.sql` → `[PREVALIDACIÓN 052 OK]`.
   * Aplicación transaccional con registro `schema_migrations` (`27ms`).
   * `validate_migration_052.sql` → `[VALIDACIÓN 052 OK]`.
   * `test_cotizaciones_052_funcional.sql` → `[TEST FUNCIONAL 052 OK]`.
2. **Pruebas Funcionales de Envío (Sección 10):**
   * Envío simulado de cotizaciones `EMITIDA` y `APROBADA` → `SIMULADA` (`mock-email-...`).
   * Bloqueos `409 STATE_CONFLICT` para `BORRADOR`, `ANULADA`, `RECHAZADA`, `VENCIDA` y `EMITIDA` con vigencia expirada.
   * Destinatario resuelto exclusivamente desde `cliente.correo` autorizado; intento de reemplazo bloqueado con `403 RECIPIENT_OVERRIDE_NOT_AUTHORIZED`.
   * PDF adjunto (`%PDF-`) verificado en MIME sin `nota_interna` ni `costo_unitario`; registro en `admin.cotizacion_envio_email` e historial (`EMAIL_SOLICITADO` + `EMAIL_SIMULADO`); estado comercial conservado; `0` alteraciones en facturas, pagos, OT ni inventario.
3. **Idempotencia Distribuida y Concurrencia Real (Sección 11):**
   * Replay con misma `Idempotency-Key` y mismo payload sin nueva llamada al proveedor.
   * Misma clave y diferente payload → `409 DUPLICATE_CONFLICT`.
   * Dos solicitudes simultáneas con misma `Idempotency-Key` → 1 invocación al proveedor, 1 bloqueo `409` en vuelo.
   * Dos solicitudes simultáneas con claves distintas sobre la misma cotización → exclusión por índice `uq_cotizacion_envio_en_vuelo` (`409`).
   * Simulación de `ETIMEDOUT` → `RESULTADO_INCIERTO` (`504 EMAIL_OUTCOME_UNCERTAIN`), bloqueando reenvíos posteriores.
   * Simulación de error de conexión (`ENOTFOUND`) → `FALLIDA` (`502 EMAIL_SEND_FAILED`), bloqueando reuso automático de clave (`409`).
   * Fallo post-proveedor antes de persistir TX2 → `502 EMAIL_OUTCOME_UNCERTAIN` sin reintento al proveedor, bloqueo en vuelo conservador (`EN_PROCESO` → `RESULTADO_INCIERTO`).
   * Política de cero reintentos automáticos confirmada en el adaptador por defecto de cotizaciones.
4. **Máquina de Estados y Privilegios (Sección 12):**
   * Transiciones permitidas `SOLICITADA → EN_PROCESO → ACEPTADA_PROVEEDOR / SIMULADA / FALLIDA / RESULTADO_INCIERTO`.
   * Bloqueo de mutaciones sobre estados terminales (`INMUTABILIDAD 052`), inmutabilidad de campos originales de solicitud y bloqueo de `DELETE`.
   * Conciliación controlada (`reconcileUncertainEmailAttempt`) exige usuario y evidencia (`motivo` y `metodo`); rechaza conciliaciones vacías (`422`) y no expone endpoints públicos sin RBAC.
   * Privilegios mínimos verificados en `PUBLIC` (sin permisos) y rol operativo `biker` (sin `DELETE`/`TRUNCATE`).
5. **Validación RBAC de 11 Roles y Sidebar (Sección 13):**
   * Matriz exacta aplicada sobre `COTIZACIONES_ENVIAR_CORREO` (`tipo='ACCION'`, `ruta='/quotes/actions/send-email'`):
     * **Permitido (`puede_ver=true, puede_crear=true, puede_editar=false`):** `Administrador General` (1), `Administrador de Empresa` (2), `Supervisor Comercial` (3).
     * **Denegado (`puede_ver=false, puede_crear=false, puede_editar=false`):** `Supervisor de Ruta` (4), `Operador` (5), `Auditor` (6), `Analista Comercial` (7), `Consulta Ejecutiva` (8), `Soporte Técnico` (9), `Preuba` (10), `FELIX` (11, inactivo).
   * Verificados: usuario inexistente/inactivo, usuario sin permiso de envío (`Operador` HTTP `403` en vivo; roles no autorizados `puede_ver=false, puede_crear=false`), aislamiento multiempresa (`validateCompanyAccess`), precedencia de `usuario_permiso_personalizado`, ausencia en Sidebar (`CANONICAL_NAVIGATION`) y preservación tras `syncNavigationToDatabase(true)`.
6. **Seguridad del Correo (Sección 14):**
   * Escape HTML contra XSS (`<script>`, `<img onerror>`), prevención de inyección CRLF en asunto/destinatario (`422`), rechazo de campos prohibidos (`cc`, `bcc`, `from`, `htmlBody`, `credentials`, `pdf_base64`, `total`), límites de PDF (7 MB) y MIME (10 MB), enmascaramiento de correo y bloqueo fail-closed (`403 EXTERNAL_EMAIL_BLOCKED` / `503 ENV_NOT_IDENTIFIED`) fuera del modo test aislado.
7. **Rollback Protegido y Reaplicación (Sección 15):**
   * Bloqueo comprobado ante: registros de envío / resultado incierto, permisos personalizados posteriores, migraciones `> 52` y definición alterada de pantalla.
   * Sobre copia restaurada del backup pre-052: ejecución de `rollback_052_cotizaciones_correo_permisos_y_auditoria.sql` regresó exactamente a `96` tablas, `51` migraciones y SHA-256 idéntico de `matriz_acceso_rol`, `matriz_acceso_pantalla`, `050` y `051`.
   * Reaplicación posterior exitosa (`30ms`) validada con `validate_migration_052.sql` y `test_cotizaciones_052_funcional.sql`.

---

## 6. EJECUCIÓN DEFINITIVA EN `bikers_dbtest` Y COMPARATIVA CON BASELINE

1. Servidor `npm run dev:test` detenido antes de migrar.
2. Identidad y baseline verificados idénticos al backup (`bikers_dbtest` / `bikers_test`).
3. Prevalidación `prevalidate_migration_052.sql` aprobada (`[PREVALIDACIÓN 052 OK]`).
4. Migración ejecutada mediante `npm run db:test:migrate`: únicamente `052_cotizaciones_correo_permisos_y_auditoria.sql` aplicada (`332ms`).
5. Validación `validate_migration_052.sql` aprobada (`[VALIDACIÓN 052 OK]`).

| Métrica en Esquema `admin` (`bikers_dbtest`) | Pre-052 (Baseline) | Post-052 (Final) | Variación |
|---|---:|---:|---|
| **Tablas** | 96 | **97** | `+1` (`admin.cotizacion_envio_email`) |
| **Secuencias físicas** | 46 | **47** | `+1` (`cotizacion_envio_email_envio_email_id_seq`) |
| **Funciones** | 8 | **9** | `+1` (`fn_trg_cotizacion_envio_email_guard`) |
| **Triggers activos** | 6 | **7** | `+1` (`trg_cotizacion_envio_email_guard`) |
| **Índices** | 363 | **369** | `+6` |
| **Constraints** | 1,068 | **1,100** | `+32` |
| **Pantallas/Acciones** | 45 | **46** | `+1` (`COTIZACIONES_ENVIAR_CORREO`, ID `46`) |
| **Migraciones aplicadas/baseline** | 51 | **52** | `+1` (`052`), `0` pendientes, `0` alteradas |
| **Permisos previos (`matriz_acceso_rol` / `matriz_acceso_pantalla` previas)** | Hash baseline | **Idénticos (SHA-256 exacto)** | `0` modificaciones |
| **Cotizaciones / Envíos / Numerador ID 17** | `0` / `0` / `0` | **`0` / `0` / `0`** | Sin datos sintéticos ni consumo de numeradores |

---

## 7. ACTIVACIÓN DE ADAPTADOR PERSISTENTE E INTERFAZ (SECCIONES 18–19)

* [src/lib/quotes/quoteEmailService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteEmailService.ts): separa la capacidad de flujo simulado (`canSimulateEmail=true` solo con `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`) de la autorización de proveedores externos (`canContactExternalProvider=false`, bloqueando el transporte real en todos los ambientes con `403 EXTERNAL_EMAIL_BLOCKED`).
* [src/lib/quotes/quoteDocumentPermissions.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteDocumentPermissions.ts): evalúa `COTIZACIONES_ENVIAR_CORREO` (requiriendo `puede_ver` y `puede_crear`, además de presencia física en `pantalla_sistema` y `admin.cotizacion_envio_email`), manteniendo `canOverrideEmailRecipient` en `false` mientras `puede_editar = false`.
* [src/app/api/cotizaciones/[id]/email/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/[id]/email/route.ts): conecta `authorizeQuoteDocumentOperation("SEND_EMAIL")`, `extractIdempotencyKey`, `readOptionalJsonBody` y `executeQuoteEmailPipeline` con `new PostgresEmailDeliveryStore()`.
* [src/components/quotes/QuoteEmailDialog.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteEmailDialog.tsx): actualizado con título **Enviar cotización por correo**, código de cotización, nombre del cliente, correo electrónico autorizado en modo **Solo lectura**, asunto, mensaje comercial, identificación del PDF adjunto, botón **Cancelar** y botón **Enviar correo**.
* [src/components/quotes/QuoteDocumentActions.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteDocumentActions.tsx): muestra **Enviar por correo** únicamente cuando `canSendEmail`, `emailSendingOperational`, empresa autorizada y estado vigente (`EMITIDA` o `APROBADA` sin vencer) se cumplen.

---

## 8. VERIFICACIÓN POST-CAMBIOS (`npx tsc`, `eslint`, HTTP/SSR LIVE Y AISLAMIENTO)

* `npx tsc --noEmit`: exit code `0`.
* `npx eslint` sobre los archivos modificados de `src/lib/quotes/`, `src/app/api/cotizaciones/[id]/email/route.ts` y `src/components/quotes/`: exit code `0`.
* `node scripts/test_isolation_guard.js`: `100% PASÓ` (AWS SES / TextBee SMS / AWS S3 interceptados localmente).
* Servidor `npm run dev:test` reiniciado en `http://127.0.0.1:3000`:
  * `POST /api/cotizaciones/1/email` sin sesión → `HTTP 401`.
  * `POST /api/cotizaciones/999999/email` con rol `Operador` (no autorizado) → `HTTP 403`.
  * `POST /api/cotizaciones/999999/email` con `Administrador General` sin `Idempotency-Key` → `HTTP 400`.
  * `POST /api/cotizaciones/999999/email` con `Administrador General` e `Idempotency-Key` → `HTTP 404 NOT_FOUND` (RBAC e infraestructura 052 operativos sin insertar datos).
  * Rutas SSR autenticadas (`HTTP 200`): `/quotes`, `/quotes/new`, `/quotes/reports`, `/workshop`, `/billing/invoices`, `/crm/customers`, `/inventory/summary`, `/reports/invoices-daily`, `/settings/security/roles`.
  * Estado final en `bikers_dbtest`: `cotizaciones = 0`, `cotizacion_envio_email = 0`, numerador ID `17` `ultimo_numero = 0`, `0` correos reales enviados.
