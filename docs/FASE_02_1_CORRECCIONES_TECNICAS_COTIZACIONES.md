# FASE 02.1.1 — CORRECCIONES FINALES DE LA REVISIÓN EXTERNA
## MÓDULO DE COTIZACIONES — SISTEMA RIDELAB RD / BIKERS' FORT CORE

**Fecha de Emisión:** 1 de Diciembre de 2026  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Documentos de Referencia:**  
- [docs/INCIDENCIA_SEGURIDAD_AISLAMIENTO_AMBIENTES.md](file:///c:/ProyectoE/bikers/docs/INCIDENCIA_SEGURIDAD_AISLAMIENTO_AMBIENTES.md)  
- [docs/FASE_01_AUDITORIA_MODULO_COTIZACIONES.md](file:///c:/ProyectoE/bikers/docs/FASE_01_AUDITORIA_MODULO_COTIZACIONES.md)  
- [docs/FASE_02_DISENO_TECNICO_COTIZACIONES.md](file:///c:/ProyectoE/bikers/docs/FASE_02_DISENO_TECNICO_COTIZACIONES.md)  

> [!IMPORTANT]
> **DECLARACIÓN DE NO EJECUCIÓN Y CUMPLIMIENTO:**  
> Todos los artefactos SQL y documentación de esta Fase 02.1.1 han sido revisados y prevalidados en **modo estricto de solo lectura**. **No se ha ejecutado `050_modulo_cotizaciones.sql`, ni el rollback, ni `setval()`, ni `nextval()`, ni DDL/DML alguno sobre `bikers_dbtest` o producción.**

---

## 1. MATRIZ CONSOLIDADA DE HALLAZGOS DE LA REVISIÓN EXTERNA

| # | Área / Hallazgo | Corrección Implementada | Evidencia / Ubicación | Estado |
|---|---|---|---|---|
| **H-01** | Faltaba `CHECK` de `impuesto_total` vs `base_imponible` y `porciento_impuesto` | Agregado `chk_cotizaciones_impuesto_calculo CHECK (impuesto_total = ROUND(base_imponible * (porciento_impuesto / 100.0), 2))` | [050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql) | Resuelto |
| **H-02** | `'NaN'::numeric` y `'Infinity'::numeric` pasaban `>= 0` en PostgreSQL | Agregado `< 'Infinity'::numeric` en todos los `NUMERIC` de cabecera y detalle (verificado en PG 18.6 que rechaza `NaN` e `Infinity`) | `chk_cotizaciones_importes_finitos_positivos`, `chk_cotizacion_detalle_*` | Resuelto |
| **H-03** | Divergencia JS `toFixed(2)` vs PostgreSQL `ROUND(numeric, 2)` en medio centavo (`.005`) | Documentada causa IEEE-754 y helper determinista escalado para Fase 03; `billingService.ts` permanece intacto | Sección 3.2 de este documento | Resuelto |
| **H-04** | Descuento de nivel por tipo de línea y sumatoria de detalles contra cabecera | Trigger `fn_trg_cotizacion_detalle_integridad` valida `descuento_nivel` por línea; `fn_trg_cotizaciones_proteccion` exige `>= 1` línea y cuadre exacto de sumas al emitir | Triggers en [050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql) | Resuelto |
| **H-05** | Riesgo de colisión silenciosa por `ON CONFLICT DO NOTHING` sobre ID `17` | Agregado bloque previo `DO $$` bloqueante que verifica colisiones de ID `17`, `COTIZACION` y prefijo `COT` antes de insertar | Bloque 0.1 en [050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql) | Resuelto |
| **H-06** | `setval()` no transaccional sobre `admin.codigo_sistema_codigo_sistema_id_seq` | Auditado estado real (`last_value = 11`, `is_called = true`); eliminado `setval()` de la migración 050 por innecesario al usar ID explícito y riesgoso ante `ROLLBACK` | Sección 4.2 de este documento | Resuelto |
| **H-07** | `provisionar_codigos_sistema_empresa(integer)` difería de la función real en BD (`5..10, 12, 13`) | Auditada con `pg_get_functiondef` (`prosecdef=false`, `proconfig=null`, `owner=bikers_test`); actualizada preservando exactamente `5..13` + únicamente `17` con validación previa | Bloque 0.2 y 7 en [050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql) | Resuelto |
| **H-08** | Protección débil de cotizaciones emitidas y sus detalles | Triggers `fn_trg_cotizaciones_proteccion` y `fn_trg_cotizacion_detalle_integridad` bloquean edición de campos comerciales, alteración/borrado/inserción/reasignación de líneas fuera de `BORRADOR` | Bloque 6 en [050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql) | Resuelto |
| **H-09** | `admin.cotizacion_conversion` carecía de trigger inmutable y protección operativa | Agregado `fn_trg_cotizacion_conversion_integridad` bloqueando `UPDATE`/`DELETE` + `REVOKE UPDATE, DELETE, TRUNCATE` | Bloque 6.3 y 9 en [050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql) | Resuelto |
| **H-10** | Vencimiento automático atribuido a un administrador humano | Agregado `origen_actor VARCHAR(20) CHECK IN ('USUARIO','SISTEMA')` y `usuario_id NULL` con `chk_cotizacion_historial_actor` | Tabla 4 en [050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql) | Resuelto |
| **H-11** | Auditoría de alcance multitenant sobre las 9 entidades relacionadas | Verificadas columnas y claves `UNIQUE` de las 9 entidades; protecciones mediante triggers para relaciones cliente/empresa, bicicleta/cliente, producto/almacén/empresa y factura/OT/empresa sin alterar tablas existentes | Sección 7 de este documento | Resuelto |
| **H-12** | Seguridad del rollback (locks, procedencia de numeradores, `schema_migrations`, ambiente) | Adquisición previa de `LOCK TABLE ... ACCESS EXCLUSIVE`, verificación por marca de tiempo de `schema_migrations`, bloqueo por migraciones `> 50` y `WHERE` exacto en `schema_migrations` | [rollback_050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/scripts/rollback_050_modulo_cotizaciones.sql) | Resuelto |
| **H-13** | Idempotencia superficial, `ON CONFLICT DO UPDATE` en catálogo, privilegios de secuencia y `BEGIN/COMMIT` vs `migrationCore.js` | Precheck estructural bloqueante, `ON CONFLICT (codigo) DO NOTHING`, remoción de `USAGE` en secuencia del catálogo para roles operativos, `REVOKE TRUNCATE`, y eliminación de `BEGIN/COMMIT` internos para atomicidad real con `migrationCore.js` | [050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql) | Resuelto |
| **H-14** | Scripts de prevalidación y validación no bloqueantes + falta de suite funcional aislada | Reescritos con bloques `DO $$ ... RAISE EXCEPTION` bloqueantes + creado script separado `test_cotizaciones_050_funcional.sql` (sin ejecutar) | [prevalidate_migration_050.sql](file:///c:/ProyectoE/bikers/scripts/prevalidate_migration_050.sql), [validate_migration_050.sql](file:///c:/ProyectoE/bikers/scripts/validate_migration_050.sql), [test_cotizaciones_050_funcional.sql](file:///c:/ProyectoE/bikers/scripts/test_cotizaciones_050_funcional.sql) | Resuelto |

---

## 2. VERIFICACIÓN DEL AMBIENTE Y CONEXIÓN INICIAL (SOLO LECTURA)

Confirmado mediante `git`, `validate_local_db.js`, `prevalidate_migration_050.sql` y `npm run db:test:status`:
* **Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`
* **Ambiente Aislado:** `APP_ENV=test`, host `127.0.0.1:5432`, base `bikers_dbtest`, usuario `bikers_test`, `PostgreSQL 18.6 on x86_64-windows`
* **Esquema `admin`:** Propietario `bikers_test`, `91 tablas` activas
* **Control de Migraciones (`npm run db:test:status`):** Total en disco `50`, aplicadas/baseline `49`, pendientes `1` (`050_modulo_cotizaciones.sql` — `⏳ PENDIENTE`)

---

## 3. COHERENCIA MONETARIA Y EQUIVALENCIA CON `billingService.ts`

### 3.1. Restricciones en Base de Datos (`NUMERIC` finitos y fórmulas exactas)
Verificado experimentalmente en PostgreSQL 18.6 (solo lectura):
* `'NaN'::numeric >= 0` evalúa **`true`** en PostgreSQL.
* La condición `col >= 0 AND col < 'Infinity'::numeric` evalúa **`false`** para `'NaN'::numeric`, `'Infinity'::numeric` y `'-Infinity'::numeric`, y **`true`** exclusivamente para valores numéricos finitos no negativos.
* La restricción `chk_cotizaciones_impuesto_calculo` exige:
  `impuesto_total = ROUND(base_imponible * (porciento_impuesto / 100.0), 2)`.

### 3.2. Equivalencia de Redondeo JS vs PostgreSQL (Casos Límite `.005`)
* En PostgreSQL 18.6, `ROUND(1.005::numeric, 2) = 1.01` y `ROUND(1.015::numeric, 2) = 1.02` (**redondeo decimal exacto half-away-from-zero**).
* En JavaScript IEEE-754 binario, `(1.005).toFixed(2)` produce `'1.00'` (diferencia de `0.01` respecto a `NUMERIC`) porque `1.005` en binario vale `1.00499999999999989341...`.
* En [billingService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/billingService.ts#L477-L533) *(no modificado en esta fase)* se usa `parseFloat(x.toFixed(2))`. Para evitar rechazos de `CHECK` por discrepancias de 1 centavo en `.005` al implementar el servicio de Cotizaciones en Fase 03, el motor de cálculo backend utilizará redondeo decimal half-away-from-zero determinista (`roundHalfAwayFromZero(val, 2)` basado en `Number.EPSILON` / aritmética entera en centavos o expresión `ROUND(..., 2)` en PostgreSQL) dentro de la **misma transacción atómica** (`BEGIN ... INSERT cab ... INSERT det ... UPDATE cab totales ... COMMIT`).

---

## 4. NUMERADOR CANÓNICO ID 17 Y `provisionar_codigos_sistema_empresa`

### 4.1. Validación Bloqueante Previa
Antes del `INSERT` con `ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING`, el bloque preventivo `0.1` en [050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql) aborta con `RAISE EXCEPTION` si:
1. `codigo_sistema_id = 17` existe asignado a otra `tipo_transaccion`.
2. `COTIZACION` existe bajo otro `codigo_sistema_id`.
3. `prefijo = 'COT'` pertenece a otra transacción.
4. Cualquier registro existente de `COTIZACION` tiene `es_catalogo = true` o `prefijo <> 'COT'`.

### 4.2. Justificación sobre `admin.codigo_sistema_codigo_sistema_id_seq`
* Consulta real en `bikers_dbtest`: `last_value = 11`, `is_called = true` (mientras los IDs `12..16` se insertaron explícitamente en migraciones previas sin tocar la secuencia).
* **Decisión:** Se **elimina `setval()` de la migración 050**, siguiendo exactamente las migraciones `022` y `028`:
  1. Todos los numeradores canónicos usan `codigo_sistema_id` explícito (`17`), sin depender de `DEFAULT nextval(...)`.
  2. En PostgreSQL, `setval()` **no es transaccional**: ante un `ROLLBACK` de la migración 050, el avance de secuencia persistiría como efecto colateral irreversible.
  3. Cualquier sincronización administrativa futura debe hacerse fuera de la migración transaccional, bajo lock exclusivo (`pg_advisory_lock`) y comprobando `GREATEST(CASE WHEN is_called THEN last_value ELSE last_value - 1 END, max_id)`.

### 4.3. Auditoría y Diff Exacto de `admin.provisionar_codigos_sistema_empresa(integer)`
* **Atributos reales verificados vía `pg_proc`:**
  - `owner`: `bikers_test`
  - `prosecdef`: `false` (`SECURITY INVOKER`)
  - `proconfig`: `null` (sin `search_path` forzado)
  - `proacl`: `null` (permisos por defecto heredados)
* **Diff exacto respecto a la definición actual en `bikers_dbtest` (que contiene únicamente IDs `5, 6, 7, 8, 9, 10, 12, 13`):**
```diff
     -- 13: DEVOLUCION_REPUESTO_TALLER
     INSERT INTO admin.codigo_sistema (
         codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
     ) VALUES (
         13, p_empresa_id, 'DEVOLUCION_REPUESTO_TALLER', 'DRT', v_periodo_actual, 0, 6, true, false
     ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;
+
+    -- 17: COTIZACION
+    INSERT INTO admin.codigo_sistema (
+        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
+    ) VALUES (
+        17, p_empresa_id, 'COTIZACION', 'COT', v_periodo_actual, 0, 6, true, false
+    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;
 END;
```
*(No se introducen ni se modifican los numeradores `5..13`, preservando exactamente los existentes y agregando exclusivamente `17: COTIZACION`).*

---

## 5. PROTECCIÓN DE COTIZACIONES, MATRIZ DE TRANSICIONES Y ACTOR DE SISTEMA

* **Matriz Oficial de Transiciones Validada por Trigger (`fn_trg_cotizaciones_proteccion`):**
  - `BORRADOR` → `EMITIDA` | `ANULADA` (solo `BORRADOR` permite edición comercial y `INSERT/UPDATE/DELETE` de líneas en `cotizacion_detalle`; en `BORRADOR`, `codigo_cotizacion`, `fecha_emision` y `fecha_vencimiento` son obligatoriamente `NULL`).
  - `EMITIDA` → `APROBADA` | `RECHAZADA` | `VENCIDA` | `ANULADA` (al emitir requiere `>= 1` línea, sumatoria exacta de cabecera y snapshots; prohíbe aprobar si `clock_timestamp() > fecha_vencimiento`).
  - `APROBADA` → `CONVERTIDA` | `ANULADA` (una `APROBADA` vencida mantiene su estado histórico pero **bloquea la conversión** en trigger de cabecera y conversión; `CONVERTIDA` exige registro único 1:1 en `admin.cotizacion_conversion`).
  - `RECHAZADA`, `VENCIDA`, `CONVERTIDA`, `ANULADA` → Estados terminales (sin transiciones posteriores).
* **Actor de Sistema sin Suplantar Administradores (`admin.cotizacion_historial`):**
  - Columna `origen_actor VARCHAR(20) NOT NULL DEFAULT 'USUARIO'` (`CHECK IN ('USUARIO', 'SISTEMA')`) y `usuario_id INTEGER NULL REFERENCES admin.usuario(usuario_id)`.
  - `chk_cotizacion_historial_actor`: `(origen_actor = 'USUARIO' AND usuario_id IS NOT NULL) OR (origen_actor = 'SISTEMA' AND usuario_id IS NULL)`.
  - Los procesos automáticos de expiración registran eventos con `origen_actor = 'SISTEMA', usuario_id = NULL`, sin atribuir acciones a un administrador humano.
* **Límite Arquitectónico Roles Operativos vs Propietario/Superusuario:**
  - Los triggers activos protegen todas las operaciones DML (`INSERT/UPDATE/DELETE`) incluso frente a roles propietarios cuando no se deshabilitan triggers explícitamente (`session_replication_role`).
  - Las capacidades como `TRUNCATE`, `ALTER TABLE ... DISABLE TRIGGER` o `DROP` dependen del **propietario del objeto** y superusuarios (`postgres`). En producción, donde la app opera con rol no propietario (`biker` distinto de `bikers_admin`/`postgres`), los `REVOKE UPDATE, DELETE, TRUNCATE` impiden además toda operación destructiva a nivel ACL.

---

## 6. INTEGRIDAD MULTIEMPRESA DE LAS 9 ENTIDADES RELACIONADAS

| Entidad Relacionada | Alcance Real Auditado en `bikers_dbtest` | Clave Única Existente | Protección Implementada en Fase 02.1.1 (Sin Alterar Tablas Existentes) |
|---|---|---|---|
| `admin.clientes` | Por empresa (`empresa_id NOT NULL`) | PK `(cliente_id)` | FK a `cliente_id` + trigger `fn_trg_cotizaciones_proteccion` verifica `clientes.empresa_id = NEW.empresa_id`. |
| `admin.bicicletas` | Por cliente (`cliente_id NOT NULL`, sin `empresa_id`) | PK `(bicicleta_id)` | FK a `bicicleta_id` + trigger verifica `bicicletas.cliente_id = NEW.cliente_id` (heredando el aislamiento por empresa). |
| `admin.productos` | Por empresa (`empresa_id NOT NULL`) | PK `(producto_id)` | FK a `producto_id` + trigger `fn_trg_cotizacion_detalle_integridad` verifica `productos.empresa_id = NEW.empresa_id`. |
| `admin.almacenes` | Por empresa (`empresa_id NOT NULL`) | PK `(almacen_id)` | FK a `almacen_id` + trigger `fn_trg_cotizacion_detalle_integridad` verifica `almacenes.empresa_id = NEW.empresa_id`. |
| `admin.tipo_servicio` | Catálogo compartido (sin `empresa_id`) | PK `(tipo_servicio_id)` | FK directa a `admin.tipo_servicio(tipo_servicio_id)`. |
| `admin.nivel_cliente` | Catálogo compartido (sin `empresa_id`) | PK `(nivel_cliente_id)` | FK directa a `admin.nivel_cliente(nivel_cliente_id)` + snapshot histórico en cabecera. |
| `admin.usuario` | Por empresa (`empresa_id NOT NULL`, multiempresa admin permitido) | PK `(usuario_id)` | FK directa a `admin.usuario(usuario_id)` + validación RBAC/empresa en sesión backend. |
| `admin.facturas` | Por empresa (`empresa_id NOT NULL`) | PK `(factura_id)` | FK `ON DELETE RESTRICT` + trigger `fn_trg_cotizacion_conversion_integridad` verifica `facturas.empresa_id = NEW.empresa_id`. |
| `admin.ordenes_trabajo` | Por cliente (`cliente_id NOT NULL`, sin `empresa_id`) | PK `(orden_trabajo_id)` | FK `ON DELETE RESTRICT` + trigger `fn_trg_cotizacion_conversion_integridad` verifica `clientes.empresa_id = NEW.empresa_id` vía `JOIN admin.clientes`. |

---

## 7. ATOMICIDAD CON `migrationCore.js`, PRIVILEGIOS E IDEMPOTENCIA

* **Transacción Única con `migrationCore.js`:** Auditado [src/lib/migrations/migrationCore.js](file:///c:/ProyectoE/bikers/src/lib/migrations/migrationCore.js#L237-L270): el runner envuelve `client.query(migration.content)` + `INSERT INTO admin.schema_migrations` dentro de su propia transacción (`BEGIN` ... `COMMIT`). Se **eliminaron `BEGIN;` y `COMMIT;` internos** de `050_modulo_cotizaciones.sql` para evitar el *commit prematuro* antes del registro en `admin.schema_migrations`.
* **Privilegios Efectivos Verificados:**
  - En `bikers_dbtest`, `bikers_test` es propietario del esquema `admin` (capacidades de dueño por naturaleza de PostgreSQL).
  - Para roles operativos no propietarios (ej. `biker` en producción): se concede `SELECT` sobre `estado_cotizacion` **sin** `USAGE` sobre `estado_cotizacion_estado_cotizacion_id_seq`, `SELECT/INSERT` sobre `cotizacion_historial` y `cotizacion_conversion` **sin** `UPDATE/DELETE/TRUNCATE`, y `USAGE/SELECT` exclusivamente sobre las 4 secuencias transaccionales nuevas.
* **Estado Final de Entregables y Runner (`npm run db:test:status`):**
  1. [docs/FASE_02_1_CORRECCIONES_TECNICAS_COTIZACIONES.md](file:///c:/ProyectoE/bikers/docs/FASE_02_1_CORRECCIONES_TECNICAS_COTIZACIONES.md)
  2. [migrations/050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/050_modulo_cotizaciones.sql) (`⏳ PENDIENTE`, no ejecutada)
  3. [scripts/rollback_050_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/scripts/rollback_050_modulo_cotizaciones.sql) (reubicado y protegido, no ejecutado)
  4. [scripts/prevalidate_migration_050.sql](file:///c:/ProyectoE/bikers/scripts/prevalidate_migration_050.sql) (solo lectura, ejecutado y aprobado)
  5. [scripts/validate_migration_050.sql](file:///c:/ProyectoE/bikers/scripts/validate_migration_050.sql) (bloqueante post-migración, listo para Fase 02.2)
  6. [scripts/test_cotizaciones_050_funcional.sql](file:///c:/ProyectoE/bikers/scripts/test_cotizaciones_050_funcional.sql) (batería funcional positiva/negativa para base desechable, sin ejecutar)
