# FASE 06.1 — CORRECCIONES TÉCNICAS DE LA MIGRACIÓN 052 Y SEGURIDAD DEL ENVÍO DE COTIZACIONES
## MÓDULO DE COTIZACIONES — SISTEMA RIDELAB RD / BIKERS' FORT CORE

**Fecha:** 1 de Diciembre de 2026  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Base de Datos Activa (`bikers_dbtest`):** **INTACTA** (`96` tablas, `51/51` migraciones aplicadas/baseline, `0` pendientes, `0` alteradas, `0` cotizaciones, numerador ID `17` en `0`)  
**Estado de Propuesta 052:** **NO EJECUTADA** (resguardada en `scripts/proposals/` hasta autorización expresa)  
**Envío de Correo en Vivo:** **BLOQUEADO (*Fail-Closed*)** (`canSendEmail = false`, `POST /api/cotizaciones/[id]/email` devuelve `403`, `0` envíos externos)

---

## 1. RESUMEN EJECUTIVO

En la **Fase 06.1** se endureció integralmente la propuesta técnica de **Migración 052** para correo electrónico de Cotizaciones, incorporando integridad referencial multiempresa, restricciones de formato y tamaños, máquina de estados protegida por trigger PostgreSQL con conciliación controlada, inmutabilidad de datos originales de solicitud, bloqueo de `DELETE`/`TRUNCATE`, resolución nominal de roles autorizados, prevalidación y postvalidación estrictas, rollback transaccional protegido y un script de pruebas funcionales SQL listo para base desechable.

Adicionalmente se diseñó e implementó sin activar en vivo el adaptador transaccional distribuido [PostgresEmailDeliveryStore](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteEmailStore.ts) (`EmailDeliveryStoreAdapter`) junto con el hash SHA-256 vinculado a la versión documental en [quoteEmailService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteEmailService.ts).

---

## 2. VERIFICACIÓN DEL AMBIENTE E INTEGRIDAD

| Parámetro | Valor Confirmado |
|---|---|
| **Rama Git** | `feature/segurid-crm-taller-ajustes-validaciones` |
| **Variables de Aislamiento** | `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false` |
| **Base Objetivo (`bikers_dbtest`)** | `127.0.0.1:5432`, PostgreSQL `18.6`, usuario `bikers_test`, esquema `admin` |
| **Tablas y Migraciones (`npm run db:test:status`)** | `96` tablas, `51` aplicadas/baseline, `0` pendientes, `0` alteradas |
| **Módulos y Pantallas RBAC** | `19` módulos (`COTIZACIONES` en `orden=3`), `45` pantallas |
| **Integridad Comercial** | `cotizaciones = 0`, `facturas = 176`, numerador ID `17` (`COT`, `202612`) con `ultimo_numero = 0` en empresas `1` y `2` |
| **Migraciones 050 y 051** | Intactas (checksums verificados sin alterar) |

---

## 3. AUDITORÍA RBAC, COMPATIBILIDAD `ACCION` Y PRIVILEGIOS POSTGRESQL

1. **Roles reales resueltos por identidad nominal en `admin.rol_funcional`:**
   - En `bikers_dbtest` los roles autorizados corresponden actualmente a `1 = Administrador General`, `2 = Administrador de Empresa` y `3 = Supervisor Comercial`. Para evitar suposiciones frágiles entre ambientes, [052_cotizaciones_correo_permisos_y_auditoria.sql](file:///c:/ProyectoE/bikers/scripts/proposals/052_cotizaciones_correo_permisos_y_auditoria.sql) resuelve estos tres roles por nombre normalizado (`UPPER(TRIM(TRANSLATE(nombre, ...)))`) y estado `ACTIVO`.
2. **Registro de acción oculta (`COTIZACIONES_ENVIAR_CORREO`) y compatibilidad con `navigationSync`:**
   - `admin.pantalla_sistema.tipo` es `VARCHAR NOT NULL` sin `CHECK` restrictivo; el valor `'ACCION'` es válido y compatible.
   - Al inspeccionar [navigationSync.ts](file:///c:/ProyectoE/bikers/src/lib/navigationSync.ts) (líneas `242–244`) y [Sidebar.tsx](file:///c:/ProyectoE/bikers/src/components/layout/Sidebar.tsx) (líneas `70–89`), se verificó que:
     - `Sidebar.tsx` renderiza únicamente ítems de `CANONICAL_NAVIGATION` sin `hiddenInSidebar`, por lo que `COTIZACIONES_ENVIAR_CORREO` (`ruta = '/quotes/actions/send-email'`) **nunca** aparecerá en el menú lateral.
     - `syncNavigationToDatabase` **jamás elimina ni sobrescribe** registros manuales/adicionales creados en BD fuera de `CANONICAL_NAVIGATION`.
     - [GET /api/matriz-acceso-rol](file:///c:/ProyectoE/bikers/src/app/api/matriz-acceso-rol/route.ts) lista todas las filas activas de `admin.pantalla_sistema`, permitiendo administrar `COTIZACIONES_ENVIAR_CORREO` y `usuario_permiso_personalizado` directamente desde Seguridad.
3. **Privilegios PostgreSQL reales y mínimo privilegio:**
   - Propietario real de tablas en `bikers_dbtest`: `bikers_test`; roles contemplados dinámicamente en script: `biker`, `bikers_test` y `bikers_admin`.
   - En la propuesta `052`: `REVOKE ALL FROM PUBLIC`, `GRANT SELECT, INSERT`, `GRANT UPDATE` limitado exclusivamente a las columnas `(estado_envio, provider_message_id, error_code, es_simulado, evidencia_conciliacion, usuario_conciliacion, fecha_actualizacion)`, `GRANT USAGE, SELECT` únicamente sobre `admin.cotizacion_envio_email_envio_email_id_seq`, y `REVOKE DELETE, TRUNCATE` explícito para roles no propietarios (además de trigger bloqueante en `DELETE`).

### 3.1 Matriz de Permisos Documentales (Acción `COTIZACIONES_ENVIAR_CORREO` + `COTIZACIONES_DETALLE`)
| Rol Funcional (Nombre Real) | Ver / Previsualizar PDF | Descargar / Imprimir PDF (`puede_exportar`) | Enviar Cotización por Correo (Propuesta `052`) | Modificar Destinatario (`puede_editar`) | Estado Actual Pre-052 |
|---|---|---|---|---|---|
| **Administrador General** | Sí | Sí | **Sí** (`puede_crear=true`) | **No** (`false`) | Correo bloqueado `403` |
| **Administrador de Empresa** | Sí | Sí | **Sí** (`puede_crear=true`) | **No** (`false`) | Correo bloqueado `403` |
| **Supervisor Comercial** | Sí | Sí | **Sí** (`puede_crear=true`) | **No** (`false`) | Correo bloqueado `403` |
| **Auditor / Analista Comercial / Consulta Ejecutiva** | Sí | Sí | **No** (`false`) | **No** (`false`) | Correo bloqueado `403` |
| **Supervisor de Ruta / Operador / Soporte Técnico / Otros** | No | No | **No** (`false`) | **No** (`false`) | Todo bloqueado `403` |

---

## 4. DISEÑO DE `admin.cotizacion_envio_email`, MÁQUINA DE ESTADOS E IDEMPOTENCIA DISTRIBUIDA

### 4.1 Diagrama de Estados del Envío y Conciliación
```mermaid
stateDiagram-v2
    [*] --> SOLICITADA: "Registro inicial"
    [*] --> EN_PROCESO: "Inserción atómica en TX1"
    SOLICITADA --> EN_PROCESO: "Adquisición de envío"
    SOLICITADA --> FALLIDA: "Validación o rechazo previo"
    SOLICITADA --> RESULTADO_INCIERTO: "Fallo antes de concluir"
    EN_PROCESO --> ACEPTADA_PROVEEDOR: "SES aceptó (es_simulado=false)"
    EN_PROCESO --> SIMULADA: "Modo test aislado (es_simulado=true)"
    EN_PROCESO --> FALLIDA: "Rechazo explícito SES (sin envío)"
    EN_PROCESO --> RESULTADO_INCIERTO: "Timeout / fallo DB post-SES / abandono >5m"
    RESULTADO_INCIERTO --> ACEPTADA_PROVEEDOR: "Conciliación con evidencia + usuario"
    RESULTADO_INCIERTO --> SIMULADA: "Conciliación con evidencia + usuario"
    RESULTADO_INCIERTO --> FALLIDA: "Conciliación con evidencia + usuario"
    ACEPTADA_PROVEEDOR --> [*]
    SIMULADA --> [*]
    FALLIDA --> [*]
```

### 4.2 Tratamiento de Solicitudes Abandonadas, Fallo Post-SES y Exclusión de Duplicados
- **Separación TX -> Red -> TX ([quoteEmailService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteEmailService.ts) & [quoteEmailStore.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteEmailStore.ts)):**
  1. **TX1 (corta, sin llamadas de red):** Bloquea si existe algún `RESULTADO_INCIERTO` sin conciliar en esa cotización (`409`); realiza `INSERT ... ON CONFLICT (empresa_id, cotizacion_id, idempotency_key) DO NOTHING` en estado `EN_PROCESO` y registra evento `EMAIL_SOLICITADO`. El índice parcial único `uq_cotizacion_envio_en_vuelo(empresa_id, cotizacion_id) WHERE estado_envio IN ('SOLICITADA', 'EN_PROCESO')` excluye en paralelo incluso claves diferentes (`409`). Si la clave ya existía: mismo `payload_hash` + estado `ACEPTADA_PROVEEDOR`/`SIMULADA` devuelve `REPLAY` sin contactar SES; `payload_hash` distinto o estado en vuelo/fallido/incierto retorna `409`. Libera el lock de PostgreSQL al finalizar TX1.
  2. **Llamada externa a AWS SES sin transacción abierta ni reintentos automáticos.**
  3. **TX2 (corta):** Confirma estado final (`ACEPTADA_PROVEEDOR` / `SIMULADA` / `FALLIDA` / `RESULTADO_INCIERTO`) + inserta evento en `admin.cotizacion_historial`. Si SES aceptó pero TX2 falla, se retorna `502 EMAIL_OUTCOME_UNCERTAIN` sin reenviar automáticamente.
- **Abandono en `EN_PROCESO` (caída de Serverless):** `markAbandonedInFlightAttemptsAsUncertain(olderThanMinutes = 5)` pasa registros colgados a `RESULTADO_INCIERTO` (`error_code = 'ABANDONED_IN_FLIGHT_TIMEOUT'`), liberando el bloqueo parcial sin reenviar correo hasta que `reconcileUncertainEmailAttempt` aporte `usuario_conciliacion` + `evidencia_conciliacion` (`motivo` y `metodo`).
- **Hash vinculado a versión documental (`buildStableDocumentVersionRef` + `computeEmailPayloadHash`):** SHA-256 de 64 hexadecimales calculado sobre `cotizacion_id`, `destinatario`, `subject`, `textBody` y un digest estable del documento (`codigo_cotizacion`, `estado_codigo`, fechas, totales, líneas, observaciones y términos).
- **Límite y privacidad:** No se guardan cuerpos HTML/texto ni PDFs binarios en `admin.cotizacion_envio_email`, solo `destinatario_enmascarado`, `archivo_adjunto`, `mime_type='application/pdf'`, `tamano_documento_bytes <= 7MB` y `tamano_mime_bytes <= 10MB`. `ACEPTADA_PROVEEDOR` no se interpreta como entrega garantizada al buzón final ni garantiza *exactly-once* ante fallos externos.

---

## 5. PRESERVACIÓN DEL PDF Y BRECHAS DOCUMENTADAS

- Se mantiene intacto el diseño PDF A4 estandarizado de Fase 06 ([quotePdfService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quotePdfService.ts)), sin alterar [billingPdfService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/billingPdfService.ts) ni el formato de Facturación.
- Brechas heredadas de la migración `050` mantenidas transparentes sin alterar el modelo sin aprobación:
  - `snapshot_cliente` no almacena `direccion` (en cotizaciones históricas se muestra `"No incluida en snapshot"`).
  - `admin.cotizaciones` no almacena `snapshot_bicicleta` JSONB (`QuotePdfBicycleData` marca `from_current_reference: true` para no presentar datos actuales de bicicleta como snapshot histórico inmutable).

---

## 6. INVENTARIO DE ARCHIVOS CREADOS Y MODIFICADOS EN FASE 06.1

| Archivo | Estado | Propósito |
|---|---|---|
| [052_cotizaciones_correo_permisos_y_auditoria.sql](file:///c:/ProyectoE/bikers/scripts/proposals/052_cotizaciones_correo_permisos_y_auditoria.sql) | Modificado (en `scripts/proposals/`) | Propuesta endurecida con prevalidación, restricciones, triggers, máquina de estados, roles nominales y privilegios mínimos |
| [prevalidate_migration_052.sql](file:///c:/ProyectoE/bikers/scripts/proposals/prevalidate_migration_052.sql) | Modificado | Prevalidación bloqueante de solo lectura |
| [validate_migration_052.sql](file:///c:/ProyectoE/bikers/scripts/proposals/validate_migration_052.sql) | Modificado | Validación post-migración de tabla, propietario, índices, trigger, cobertura RBAC y ausencia de privilegios indebidos |
| [rollback_052_cotizaciones_correo_permisos_y_auditoria.sql](file:///c:/ProyectoE/bikers/scripts/proposals/rollback_052_cotizaciones_correo_permisos_y_auditoria.sql) | Modificado | Rollback transaccional protegido con locks, verificación de origen, bloqueo ante datos o migraciones posteriores y sin `DROP CASCADE` |
| [test_cotizaciones_052_funcional.sql](file:///c:/ProyectoE/bikers/scripts/test_cotizaciones_052_funcional.sql) | Creado (sin ejecutar) | Batería SQL funcional preparada para validar sobre base desechable una vez autorizada 052 |
| [quoteEmailStore.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteEmailStore.ts) | Creado | Adaptador persistente `PostgresEmailDeliveryStore`, recuperación de `EN_PROCESO` abandonados y conciliación auditada |
| [quoteEmailService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteEmailService.ts) | Modificado | Hash SHA-256 con versión documental, validación de tamaño MIME completo (`<= 10MB`), formato `Idempotency-Key` y firma de store persistente |
| [FASE_06_1_CORRECCIONES_MIGRACION_052.md](file:///c:/ProyectoE/bikers/docs/FASE_06_1_CORRECCIONES_MIGRACION_052.md) | Creado | Informe técnico completo de Fase 06.1 |

---

## 7. EVIDENCIAS REALES DE COMPILACIÓN Y PRUEBAS EJECUTADAS

| Verificación | Resultado Real | Notas |
|---|---|---|
| `npx tsc --noEmit` | **Exit 0** (`0` errores) | Incluye `quoteEmailStore.ts` y `quoteEmailService.ts` |
| `npx eslint` (Cotizaciones completo) | **Exit 0** (`0` errores, `0` warnings) | Todos los `.ts`, `.tsx` y API routes |
| `prevalidate_migration_052.sql` (solo lectura en `bikers_dbtest`) | **PASS** | `NOTICE: [PREVALIDACIÓN 052 OK] Prerrequisitos verificados para ejecutar 052.` |
| `test_phase061_email_store_unit.js` | **2/2 PASS** | Hash con versión documental (`64 hex`), validación formato `Idempotency-Key`, límite MIME `10MB` y orden `1_DB_RESERVE -> 2_EXTERNAL_SES_SIMULATED -> 3_DB_FINALIZE` |
| `test_phase06_email_simulated.js` | **6/6 PASS** | Simulado mock SES: aislamiento, bloqueo `403`, anti-CRLF/whitelist/XSS, replay/conflicto `409`, timeout incierto sin reenvío |
| `test_phase06_pdf_and_samples.js` (`rehearsal`) | **4/4 PASS** | PDF A4 comparativo, 5 páginas, sin logo en empresa 2, cero `nota_interna`/costos, IDOR `null`, numerador intacto |
| `test_phase06_live_http_security_and_regression.js` (`localhost:3000`) | **5/5 PASS** | `401`, `403` Rol 5, `400/404/403`, `/email` `403` *fail-closed* y `200 OK` en 10 rutas existentes |
| Regresión Fases 04 & 05 (`rehearsal`) | **6/6 + 8/8 + 6/6 PASS** | Cálculo, concurrencia, UI flows, `npm run db:test:status` `51/51` aplicados, `0` pendientes, `0` alteradas |
| **Pendiente de aprobación para ejecutar** | `052`, `validate_052`, `test_cotizaciones_052_funcional.sql` y `rollback_052` | No ejecutados intencionalmente conforme a Secciones 13 y 15 |

---

## 8. CRITERIO DE CIERRE

El entorno `bikers_dbtest` conserva exactamente **`96` tablas, `51` migraciones aplicadas/baseline, `0` pendientes, `0` alteradas, `0` cotizaciones, numerador ID `17` intacto (`0`) y `0` envíos reales**. Se detiene la ejecución **a la espera de aprobación expresa** antes de mover/ejecutar la Migración `052` o habilitar el envío por correo electrónico.
