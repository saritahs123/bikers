# FASE 02.2 — EJECUCIÓN CONTROLADA DE LA MIGRACIÓN 050
## MÓDULO DE COTIZACIONES — SISTEMA RIDELAB RD / BIKERS' FORT CORE

**Fecha de Ejecución:** 1 de Diciembre de 2026  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Ambiente Ejecutado:** Exclusivamente Local (`127.0.0.1:5432` — PostgreSQL 18.6)  
**Bases Involucradas:** `bikers_cotizaciones_rehearsal` (ensayo desechable) y `bikers_dbtest` (pruebas definitivas)  
**Producción / AWS / Vercel:** **INTACTOS — SIN MODIFICACIONES NI CONEXIONES**

---

## 1. RESUMEN EJECUTIVO

Se completó satisfactoriamente la ejecución controlada de la migración [050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql).  
Durante las pruebas reales de concurrencia de dos sesiones en la base de ensayo `bikers_cotizaciones_rehearsal`, se detectó una condición de carrera bajo `READ COMMITTED` entre una emisión concurrente y una eliminación simultánea de detalle; el hallazgo fue corregido en la migración (`FOR SHARE OF c` en `fn_trg_cotizacion_detalle_integridad` y `FOR UPDATE` sobre detalles en `fn_trg_cotizaciones_proteccion`), verificado de nuevo en ensayo limpio, validado con todos los escenarios de rollback y reaplicación, y finalmente aplicado con éxito en **`bikers_dbtest`** en `192ms`.

---

## 2. VERIFICACIÓN DEL AMBIENTE

| Parámetro | Valor Confirmado | Evidencia / Herramienta |
|---|---|---|
| **Rama Git** | `feature/segurid-crm-taller-ajustes-validaciones` | `git branch --show-current` |
| **`APP_ENV` / Servicios Externos** | `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_SMS=false`, `ENABLE_EMAIL=false`, `AWS_S3_BUCKET=bikers-test-mock-media` | [.env.test.local](file:///c:/ProyectoE/bikers/.env.test.local) |
| **Identidad de Conexión** | `current_database() = bikers_dbtest`, `current_user = bikers_test`, `inet_server_addr() = 127.0.0.1/32`, `inet_server_port() = 5432` | Consulta directa PostgreSQL |
| **Motor PostgreSQL** | `PostgreSQL 18.6 on x86_64-windows` | `SELECT version()` |
| **Estado Previo de Migraciones** | `49` aplicadas/baseline, `1` pendiente (`050_modulo_cotizaciones.sql`), `0` alteradas | `npm run db:test:status` |

---

## 3. EVIDENCIAS DEL BACKUP PREVENTIVO OBLIGATORIO

* **Ruta local (excluida de Git en `scratch/`):** `C:\ProyectoE\bikers\scratch\backups\bikers_dbtest_20261201_090724.dump`
* **Formato:** Custom format (`pg_dump -Fc`), estructura, datos, funciones, triggers, secuencias y `admin.schema_migrations`
* **Fecha y hora:** `2026-12-01 09:07:24` (hora local)
* **Tamaño:** `1,088,195` bytes (`1.04 MB`)
* **Validación `pg_restore --list`:** Exit code `0` (`1,443` objetos listados)
* **Checksum SHA-256:** `945dde4ff772569825e19c458a1163c53b3f09f92f60d781895806edfc75b4da`

---

## 4. RESULTADO DE LA RESTAURACIÓN EN BASE DESECHABLE

* **Base creada:** `bikers_cotizaciones_rehearsal` en `127.0.0.1:5432` (`OWNER bikers_test`, no preexistente antes del proceso).
* **Restauración `pg_restore --exit-on-error`:** Exit code `0` (`0` errores).
* **Verificación post-restauración:** `91` tablas en `admin`, `49` migraciones aplicadas/baseline, `176` facturas, `114` clientes.
* **Preservación:** La base `bikers_cotizaciones_rehearsal` se mantiene conservada localmente hasta autorización de borrado del propietario.

---

## 5. BASELINE ANTERIOR CAPTURADO (`bikers_dbtest`)

Capturado en `scratch/baseline_bikers_dbtest.json`:
* **Esquema `admin`:** `91` tablas, `41` secuencias (`pg_class WHERE relkind='S'`), `4` funciones, `2` triggers, `963` constraints, `344` índices, `49` migraciones aplicadas/baseline.
* **Conteos comerciales previos:** `empresa=2`, `usuario=62`, `clientes=114`, `bicicletas=95`, `productos=137`, `tipo_servicio=90`, `almacenes=2`, `recepciones=137`, `ordenes_trabajo=138`, `facturas=176`, `detalle_factura=304`, `pagos=144`, `movimientos_inventario=290`.
* **Numeradores previos (`admin.codigo_sistema`):** IDs `1..10, 12..16` (Empresa 1) y `5..10, 12..13` (Empresa 2). Secuencia `codigo_sistema_codigo_sistema_id_seq`: `last_value=11, is_called=true`. Ningún proceso del repositorio consume `nextval()` sobre dicha secuencia (todos insertan ID explícito).
* **Nota sobre numeradores 14, 15 y 16 en `provisionar_codigos_sistema_empresa`:** En el baseline restaurado, dicha función contenía exclusivamente IDs `5..10, 12, 13` (mientras `14, 15, 16` se aprovisionan dinámicamente en `billingService.ts` e `inventoryConstants.ts`). Conforme a la regla de alcance, la migración 050 conservó intactos `5..13` y añadió únicamente el ID `17`.

---

## 6. RESULTADO DE LA MIGRACIÓN EN AMBIENTE DE ENSAYO

* **Prevalidación bloqueante (`scripts/prevalidate_migration_050.sql`):** Aprobada sin colisiones.
* **Ejecución transaccional (`migrationCore.executeMigration`):** Aplicada únicamente `050_modulo_cotizaciones.sql` en `51ms` (`BEGIN ... SQL ... INSERT schema_migrations ... COMMIT`).
* **Validación bloqueante (`scripts/validate_migration_050.sql`):** Aprobada confirmando 5 tablas (`bikers_test`), 5 secuencias, 7 estados, 11 constraints clave, 8 índices explícitos, 4 triggers activos y numerador ID `17` (`COTIZACION`/`COT`, `ultimo_numero=0`) para ambas empresas.

---

## 7. MATRIZ COMPLETA DE PRUEBAS FUNCIONALES (EN `bikers_cotizaciones_rehearsal`)

Ejecutadas mediante [scripts/test_cotizaciones_050_funcional.sql](file:///c:/ProyectoE/bikers/scripts/test_cotizaciones_050_funcional.sql) y la suite integral A–F en base desechable (con `ROLLBACK` transaccional por prueba):

| Grupo | Escenarios Verificados | Resultado | Observación |
|---|---|---|---|
| **A. Numeración** | Generación `COT-1-YYYYMM-1`, independencia `COT-2-YYYYMM-1`, continuidad ante cambio de `periodo` (`-2` sin reinicio), `BORRADOR` no consume consecutivo, `provisionar_codigos_sistema_empresa(999)` crea ID `17`, numeradores `1..16` intactos | **APROBADO (100%)** | `admin.generar_codigo_sistema` reutilizada sin modificaciones |
| **B. Coherencia Monetaria** | Productos, servicios, combinado, descuento manual, por nivel, combinados, ITBIS 18%, cantidades decimales (`1.50`), desc. 100%, rechazo negativos, rechazo `'NaN'`/`'Infinity'`, rechazo ITBIS y total erróneo, rechazo descuadre cabecera-detalle al emitir, redondeo `.005` (`100.05*10%=10.01`) | **APROBADO (100%)** | En Fase 03 el backend debe usar redondeo decimal half-away-from-zero (`ROUND` exacto) en lugar de JS `.toFixed(2)` binario para evitar desvío de 1 centavo en `.005` respecto a PostgreSQL `NUMERIC`; `billingService.ts` no fue modificado |
| **C. Estados y Vigencia** | Creación `BORRADOR`, emisión válida, rechazo emisión vacía, `APROBADA`, `RECHAZADA`, `VENCIDA`, anulación de borrador/emitida/aprobada, bloqueo transiciones inválidas, bloqueo aprobación/conversión vencida preservando `APROBADA` histórica, actor `SISTEMA` (`usuario_id=NULL`) | **APROBADO (100%)** | Trigger valida reglas de ciclo de vida y fechas `America/Santo_Domingo` |
| **D. Inmutabilidad** | Edición detalles en `BORRADOR`, bloqueo modificación comercial post-emisión, bloqueo `INSERT/UPDATE/DELETE` y reasignación de detalles emitidos, bloqueo `UPDATE/DELETE` en historial y conversión, verificación de privilegios efectivos | **APROBADO (100%)** | En local `bikers_test` es dueño del esquema; los triggers aplican incluso sobre el dueño |
| **E. Integridad Multiempresa** | Bloqueo cliente ajeno, bicicleta de otro cliente, producto ajeno, almacén ajeno, producto emp1 + almacén emp2, detalle con `empresa_id` distinto vía FK compuesta, factura emp2, OT emp2; uso legítimo de `tipo_servicio` y `nivel_cliente` | **APROBADO (100%)** | Validación integral sin modificar tablas existentes |
| **F. Conversión 1:1** | Conversión única a Factura y a OT, rechazo duplicado, rechazo sin destino o destino múltiple, bloqueo `CONVERTIDA` sin fila en `cotizacion_conversion` | **APROBADO (100%)** | `uq_cotizacion_conversion_cotizacion` + trigger 1:1 |

---

## 8. RESULTADO DE PRUEBAS DE CONCURRENCIA REAL (2 SESIONES)

1. **Generación concurrente de códigos `COT` (10 llamadas paralelas):** 10 códigos estrictamente distintos (`COT-1-202612-1` .. `COT-1-202612-5` sin duplicados).
2. **Emisión concurrente vs modificación de detalles (Sesión A y Sesión B):**
   - *Hallazgo inicial en ensayo:* Bajo `READ COMMITTED`, Sesión B lograba leer `BORRADOR` antes de que Sesión A confirmara `EMITIDA`.
   - *Corrección aplicada en `050_modulo_cotizaciones.sql`:* `FOR SHARE OF c` al validar la cabecera padre en `fn_trg_cotizacion_detalle_integridad` y `FOR UPDATE` sobre detalles al emitir en `fn_trg_cotizaciones_proteccion`.
   - *Re-verificación:* Sesión B esperó el `COMMIT` de Sesión A y fue **bloqueada automáticamente** por inmutabilidad post-emisión.
3. **Carrera simultánea de conversión (Sesión A Factura vs Sesión B OT sobre misma `APROBADA`):** Sesión A ganó y confirmó `CONVERTIDA`; Sesión B fue bloqueada al esperar el lock (`uq_cotizacion_conversion_cotizacion` / estado no aprobable).

---

## 9. EVIDENCIAS DEL ROLLBACK Y REAPLICACIÓN (EN BASE DESECHABLE)

* **Escenario 1 (con datos comerciales):** Al intentar ejecutar `rollback_050_modulo_cotizaciones.sql` con 1 cotización presente, abortó inmediatamente con `[BLOQUEO DE ROLLBACK] Existen 1 registro(s) en admin.cotizaciones` y conservó las `96` tablas intactas.
* **Escenario 2 (sin datos comerciales tras restauración limpia):**
  - Verificó bloqueo simulado ante migración `> 50` en `schema_migrations`.
  - Ejecutó [rollback_050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/scripts/rollback_050_modulo_cotizaciones.sql) limpiamente.
  - Confirmó regreso exacto a `91` tablas, `49` registros en `schema_migrations`, secuencia `codigo_sistema_codigo_sistema_id_seq` sin retroceso (`last_value=11, is_called=true`), y **SHA-256 idéntico al baseline** tanto de `admin.generar_codigo_sistema` como de `admin.provisionar_codigos_sistema_empresa`.
* **Escenario 3 (reaplicación):** Reaplicada `050_modulo_cotizaciones.sql` en `59ms` y aprobada por `validate_migration_050.sql`.

---

## 10. RESULTADO DE LA EJECUCIÓN DEFINITIVA EN `bikers_dbtest`

1. Servidor `npm run dev:test` detenido temporalmente antes de operar.
2. Confirmada identidad (`bikers_dbtest` / `bikers_test`) y conteos comerciales idénticos al backup preventivo.
3. Ejecutada prevalidación bloqueante (`[OK]`).
4. Ejecutada migración oficial mediante `npm run db:test:migrate`:
   `[OK - APLICADA] 050_modulo_cotizaciones.sql (192ms)`.
5. Ejecutada validación post-migración (`validate_migration_050.sql`): **`[OK]`**.
6. Verificado `0` filas en las 4 tablas transaccionales de cotizaciones (`cotizaciones`, `cotizacion_detalle`, `cotizacion_historial`, `cotizacion_conversion`) y `ultimo_numero = 0` en ID `17` para ambas empresas.
7. Compilación de módulos existentes verificada con `npx tsc --noEmit` (exit code `0`) y servidor reiniciado vía `npm run dev:test` (`http://localhost:3000/login` respondiendo `HTTP 200`).

---

## 11. COMPARATIVA ANTES VS. DESPUÉS (`bikers_dbtest`)

| Métrica en Esquema `admin` | Antes (Baseline) | Después (Post-050) | Variación |
|---|---:|---:|---|
| **Tablas** | 91 | **96** | `+5` nuevas |
| **Secuencias físicas (`pg_class relkind='S'`)** | 41 | **46** | `+5` nuevas |
| **Funciones** | 4 | **8** | `+4` funciones trigger |
| **Triggers activos (no internos)** | 2 | **6** | `+4` triggers |
| **Constraints** | 963 | **1,068** | `+105` |
| **Índices** | 344 | **363** | `+19` (`8` explícitos + PKs/UNIQUEs) |
| **Migraciones aplicadas/baseline** | 49 | **50** | `+1` (`050_modulo_cotizaciones.sql`) |
| **Migraciones pendientes / alteradas** | 1 / 0 | **0 / 0** | Completo |
| **Registros comerciales existentes** | Preservados | **Idénticos (0 cambios)** | Sin alteración |

---

## 12. INVENTARIO DE OBJETOS CREADOS Y PRIVILEGIOS EFECTIVOS

* **Tablas (5, propietario `bikers_test`):** `admin.estado_cotizacion` (`7` estados), `admin.cotizaciones`, `admin.cotizacion_detalle`, `admin.cotizacion_historial`, `admin.cotizacion_conversion`.
* **Secuencias (5, propietario `bikers_test`):** `estado_cotizacion_estado_cotizacion_id_seq`, `cotizaciones_cotizacion_id_seq`, `cotizacion_detalle_cotizacion_detalle_id_seq`, `cotizacion_historial_cotizacion_historial_id_seq`, `cotizacion_conversion_cotizacion_conversion_id_seq`.
* **Funciones y Triggers (4):** `fn_trg_cotizaciones_proteccion` (`trg_cotizaciones_proteccion`), `fn_trg_cotizacion_detalle_integridad` (`trg_cotizacion_detalle_integridad`), `fn_trg_cotizacion_historial_inmutable` (`trg_cotizacion_historial_inmutable`), `fn_trg_cotizacion_conversion_integridad` (`trg_cotizacion_conversion_integridad`).
* **Privilegios Efectivos:** En `bikers_dbtest`, `bikers_test` es propietario de los objetos; la inmutabilidad DML está garantizada por triggers. En producción (roles no propietarios como `biker`), los `GRANT`/`REVOKE` aplicados restringen `estado_cotizacion` a `SELECT` y `cotizacion_historial`/`cotizacion_conversion` a `SELECT, INSERT`.

---

## 13. ESTADO FINAL DE MIGRACIONES Y GIT

* **`npm run db:test:status`:** `Total en migrations/: 50`, `Aplicadas / Baseline: 50`, `Pendientes: 0`, `Alteradas: 0`.
* **Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones` (sin commits, push, merge ni Pull Requests; aislamiento de ambientes preservado intacto).
* **Riesgos pendientes:** Ninguno bloqueante para Fase 03; se mantienen documentadas aparte las incidencias independientes de producción (certificado TLS PgBouncer, rotación histórica Git) y el archivo de ensayo `bikers_cotizaciones_rehearsal` + backup local en `scratch/` hasta autorización de limpieza.

---

## 14. CONCLUSIÓN Y RECOMENDACIÓN PARA FASE 03

La estructura PostgreSQL del Módulo de Cotizaciones ha sido instalada, validada bajo carga concurrente y verificada en `bikers_dbtest` sin regresiones ni pérdida de datos. **El sistema queda listo para iniciar la Fase 03 (Backend Services, APIs REST, Navegación Sidebar entre Taller y Facturación, UI y Matriz RBAC)** previa autorización expresa del propietario.
