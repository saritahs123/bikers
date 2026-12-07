# FASE 07.3 — VALIDACIÓN INTEGRAL, EJECUCIÓN CONTROLADA DE MIGRACIONES 053 Y 054 Y HABILITACIÓN DE CONVERSIONES

**Estado:** COMPLETADA Y HABILITADA EN AMBIENTE LOCAL DE PRUEBAS (`bikers_dbtest`)  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Fecha de cierre:** 2026-12-01  
**Restricciones respetadas:** Sin conexión a producción/RDS/SES/S3/Vercel/PgBouncer; `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`; sin modificar `050`, `051`, `052`, `billingPdfService.ts`, formato PDF, `globals.css` ni guardas de aislamiento; sin iniciar Fase 08.

---

## 1. Resumen Ejecutivo

La Fase 07.3 completó la auditoría de propuestas `053` y `054`, corrigió brechas de inmutabilidad en rutas heredadas de Taller y CRM, ejecutó la batería integral de validación monetaria (`RD$ 0.00`), facturación, taller, rollback, concurrencia/idempotencia multi-conexión, RBAC de 11 roles y regresión sobre una base de ensayo independiente (`bikers_cotizaciones_conversion_final_rehearsal`), promovió y aplicó de forma controlada las migraciones `053` y `054` en `bikers_dbtest` (`54` migraciones aplicadas, `0` pendientes, `0` alteradas) y dejó operativas las capacidades de conversión de cotizaciones a Factura y Orden de Trabajo exclusivamente en el ambiente local de pruebas.

---

## 2. Verificación Inicial del Ambiente Local (`bikers_dbtest`)

- **Host / Puerto / Base / Usuario / Esquema:** `127.0.0.1:5432` · `bikers_dbtest` · `bikers_test` · `admin` (PostgreSQL `18.6 on x86_64-windows`)
- **Banderas activas:** `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`
- **Conteo estructural baseline (pre-053/054):**
  - Tablas en `admin` (`pg_class relkind='r'`): `97`
  - Secuencias en `admin` (`pg_class relkind='S'`): `47` (`information_schema.sequences`: `40`)
  - Funciones en `admin`: `9`
  - Triggers no internos en `admin`: `7`
- **Migraciones aplicadas baseline:** `52` aplicadas/baseline, `0` pendientes, `0` alteradas (`npm run db:test:status` y `npm run db:test:verify` con salida `0`).
  - `050_modulo_cotizaciones.sql`: `651c7fea85b68ad3162ffcba93669d7c338659bcd966456c1c7896599fa626c5`
  - `051_rbac_modulo_cotizaciones.sql`: `d0e38fc23f59f6af863babbbb9be26e6b006f9f1e012cfee757c76d56cbd2ea3`
  - `052_cotizaciones_correo_permisos_y_auditoria.sql`: `48fb90b629f06350e382b16cbb25425e849727961d2fc1ce39cf6c1cc04cbd57`
- **Conteos comerciales intactos pre-ejecución:** `cotizaciones = 0`, `cotizacion_conversion = 0`, `cotizacion_envio_email = 0`, `facturas = 176`, `ordenes_trabajo = 138`, `recepciones = 137`, numerador ID `17` (`empresa_id = 1 -> ultimo_numero = 0, activo = true`; `empresa_id = 2 -> ultimo_numero = 0, activo = true`).

---

## 3. Auditoría de Propuestas, Escrituras en Taller/Facturación y Correcciones Previas

### 3.1 Hallazgos detectados y corregidos antes de promover 053/054

1. **Endpoint anidado `PUT` / `DELETE` de repuestos por servicio (`src/app/api/taller/ordenes/[id]/servicios/[servicioId]/productos/route.ts`):** no validaba `origen_cotizacion` ni impedía modificar cantidad/precio/descuento o eliminar repuestos cotizados antes de tocar `existencias_producto`. **Corrección:** verificación explícita `origen_cotizacion === true` retornando `409 QUOTED_LINE_IMMUTABLE` antes de alterar reservas o líneas.
2. **Actualización general de Orden de Trabajo (`src/app/api/taller/ordenes/[id]/route.ts`):**
   - `PUT` permitía cambiar `cliente_id` (directamente o vía recepción de otro cliente) en OT originada desde cotización (`origen_cotizacion_id IS NOT NULL`). **Corrección:** bloqueo `409 QUOTED_ORDER_CLIENT_IMMUTABLE`.
   - `PUT` con arreglo `body.servicios` intentaba desactivar (`activo = false`) servicios cotizados ausentes en el payload provocando error `500` por trigger SQL. **Corrección:** bloqueo preventivo `409 QUOTED_LINE_IMMUTABLE` y mapeo del error PostgreSQL `P0001 [INMUTABILIDAD 054]` a `409 QUOTED_LINE_IMMUTABLE`.
3. **Eliminación de OT con snapshot (`src/lib/workshop/workOrderDeletionService.ts` / `DELETE /api/taller/ordenes/[id]`):** intentaba eliminar OT originadas desde cotización hasta chocar por FK/trigger con error `500`. **Corrección:** rechazo temprano con `409 QUOTED_WORK_ORDER_IMMUTABLE`.
4. **Endpoint heredado de historial de bicicleta (`src/app/api/crm/bicicletas/[id]/history/route.ts`):** su handler `DELETE` ejecutaba `DELETE FROM admin.orden_servicios` y `DELETE FROM admin.ordenes_trabajo` sin validar cotización origen. **Corrección:** bloqueo `409 QUOTED_WORK_ORDER_IMMUTABLE`.
5. **Sincronización de factura de OT (`src/lib/workshop/syncWorkOrderInvoice.ts`):** la consulta `WHERE orden_trabajo_id = $1` no filtraba `estado <> 'ANULADA'` ni respetaba `importes_congelados = true`. **Corrección:** exclusión de facturas `ANULADA` y omisión segura si `importes_congelados = true`.
6. **Blindaje en Migración 054 y scripts acompañantes (`scripts/proposals/054_cotizaciones_conversion_trazabilidad_y_taller.sql` y `rollback_054_*`):**
   - Se agregó índice único parcial `uq_cotizacion_conversion_empresa_idempotency_key ON admin.cotizacion_conversion (empresa_id, idempotency_key) WHERE idempotency_key IS NOT NULL` para prevenir colisiones concurrentes de misma clave entre cotizaciones distintas de la misma empresa.
   - Se agregó trigger `trg_facturas_cotizada_guard` (`admin.fn_trg_facturas_cotizada_guard()`) sobre `admin.facturas` para bloquear modificaciones de importes/identidades o `DELETE` cuando `importes_congelados = true`, manteniendo habilitados pagos (`registrarPago`), términos (`actualizarTerminosFactura`) y anulaciones (`anularFactura`).
   - Se amplió la lista blanca de bases de ensayo en `prevalidate_migration_053.sql`, `prevalidate_migration_054.sql`, `rollback_053_*` y `rollback_054_*` para admitir `bikers_cotizaciones_conversion_final_rehearsal`.

---

## 4. Política de Inmutabilidad Comercial y Excepciones Documentadas (Secciones 9 y 11)

- **Cotizaciones emitidas/aprobadas/convertidas:** inmutables en PostgreSQL mediante `fn_trg_cotizaciones_proteccion` (`050`).
- **Facturas directas desde cotización:** conservan `origen_cotizacion_id`, `porciento_impuesto` e `importes_congelados = true`; protegidas a nivel DB por `trg_facturas_cotizada_guard`.
- **Órdenes de trabajo desde cotización y líneas cotizadas:** `orden_servicios` y `orden_productos` con `origen_cotizacion = true` están protegidas tanto en API (`409 QUOTED_LINE_IMMUTABLE`) como por triggers DB (`trg_orden_servicios_cotizada_guard` y `trg_orden_productos_cotizada_guard`), permitiendo únicamente el flujo operativo legítimo (asignar mecánico, notas, estados `RECIBIDA -> REPARACION -> HOLD -> LISTA_ENTREGA -> ENTREGADA`, consumo `utilizado = true` / reverso `utilizado = false`, cronómetro de servicio, registro de mano de obra adicional y adición de servicios/repuestos adicionales en líneas nuevas `origen_cotizacion = false`).

### Reglas comerciales verificadas / pendientes de definición operativa

1. **Descuentos manuales excepcionales:** siguen bloqueados por `403 MANUAL_DISCOUNT_NOT_AUTHORIZED` para usuarios sin `can_apply_manual_discount` hasta que se apruebe una política comercial de autorización dedicada.
2. **Cotizaciones con descuento del 100% (`total = RD$ 0.00`):** el motor de cotizaciones (`050`) permite calcular y aprobar cotizaciones en `RD$ 0.00`, pero `validarElegibilidadConversion` en `src/lib/quotes/quoteConversionService.ts` rechaza tanto conversión a Factura como a OT con `422 INVALID_AMOUNT` ("La cotización debe tener un total mayor a 0.").
3. **Mano de obra (`orden_servicio_mano_obra`) vs facturación de OT (`crearFactura` / `getOrCreateInvoiceForWorkOrder`):** `crearFactura` factura líneas de `orden_servicios` y repuestos consumidos (`orden_productos` con `utilizado = true`); los registros en `orden_servicio_mano_obra` computan seguimiento operativo/totales internos de OT y no duplican líneas adicionales en la factura generada.
4. **Anulación posterior de factura generada desde cotización:** `POST /api/facturacion/facturas/[id]/anular` revierte inventario mediante `DEV_VENTA`, registra la anulación en `admin.factura_anulacion`, marca `facturas.estado = 'ANULADA'` y conserva la cotización en estado `CONVERTIDA` junto con su registro histórico `cotizacion_conversion` intacto.

---

## 5. Respaldo Preventivo y Base Independiente de Ensayo Final

- **Dump preventivo:** `scratch/backups/bikers_dbtest_pre053_054_20261201_223658.dump`
  - **Tamaño:** `1,167,424` bytes
  - **SHA-256:** `cfc4db1228e47df1a0eaf9b454199ef6a6470eb4fd3b433d5be81b5877a08439`
  - **Verificación `pg_restore --list`:** `1,558` objetos, código de salida `0`.
- **Base de ensayo independiente:** `bikers_cotizaciones_conversion_final_rehearsal` (`OWNER bikers_test`), restaurada con `--no-owner --no-privileges --exit-on-error` (sin tocar ni eliminar `bikers_cotizaciones_conversion_rehearsal`, `bikers_cotizaciones_email_rehearsal`, `bikers_cotizaciones_rehearsal` ni respaldos previos).
- **Paridad baseline confirmada antes de ensayar:** `97` tablas, `47` secuencias, `9` funciones, `7` triggers, `52` migraciones, `0` cotizaciones/conversiones/envíos, `176` facturas, `138` OT, `137` recepciones, numerador 17 `(1->0, 2->0)`, matriz RBAC de 11 roles idéntica.

---

## 6. Resultados de Validación en Base de Ensayo (`bikers_cotizaciones_conversion_final_rehearsal`)

| Bloque / Batería | Evidencia Ejecutada | Resultado |
|---|---|---|
| Ciclo `053` y `054` + Rollback limpio + Reaplicación | `scratch/rehearsal_step3_migrations.js` | **PASS** (`053` + `054` aplicadas: `97` tablas, `47` secuencias, `11` funciones, `10` triggers, `54` migraciones; `176` facturas y `138` OT históricas intactas; rollback `053` bloqueado con `054` activo; rollback `054 -> 053` restauró exacto `97/47/9/7/52`; reaplicación limpia OK) |
| Suite Monetaria `RD$ 0.00`, Drift Post-Aprobación y Facturación | `scratch/phase073_part1_routes_monetary_billing.js` | **10/10 PASS (exit `0`)**: ITBIS `0%` y `18%`, cantidades fraccionarias, descuentos manual + nivel diferenciado (`15%/5%`), redondeo `.005`, rechazo `NUMERIC(12,2)` overflow (`PRECISION_INCOMPATIBLE`), política `100% / RD$ 0.00` (`422 INVALID_AMOUNT`), inmunidad ante cambio post-aprobación de precios y nivel cliente, `CONTADO` (`EFECTIVO` con devuelta, `TARJETA`, `TRANSFERENCIA`), `CREDITO`, rechazo `COT`/`NC`/producto inactivo/sin stock, trigger `trg_facturas_cotizada_guard`, pago parcial y términos sobre `CREDITO`, anulación con reverso `DEV_VENTA`, `GET /conversion` y `GET /api/cotizaciones/[id]` |
| Suite Taller, 10 Vectores Bypass, Continuidad, Facturación Mixta, Concurrencia y 11 Roles RBAC | `scratch/phase073_part2_workshop_bypass_concurrency_rbac.js` | **8/8 PASS (exit `0`)**: rechazo producto-solo (`OT_SERVICES_REQUIRED`) y bici ajena; reserva de repuestos; bloqueo `409` en 10 rutas Taller/CRM + triggers DB; ciclo operativo completo sin bloqueos (mecánico, notas, consumir/reversar/reconsmuir, `HOLD`/reanudar, cronómetro, mano de obra, línea adicional, reapertura previa); facturación mixta (`importes_congelados = false`, sin doble descuento/ITBIS/inventario) y pura (`importes_congelados = true`), `PAYMENT_REQUIRED`, bloqueo post-entrega; rollback mid-transacción (`0` huérfanos); carreras multi-conexión (`inv+inv`, `ot+ot`, `inv+ot`, `conv+anular`), expiración (`QUOTE_EXPIRED`), replay `200`, conflicto `409` por payload o clave en otra cotización; 11 roles (`1` y `2` permitidos, `3..11` `403` en POST), `usuario_permiso_personalizado` DENY/GRANT, aislamiento Empresa 2, spoofing `400/403`, y bloqueo real de `rollback_054` con datos (`BLOQUEO ROLLBACK 054`) |
| Regresión Fases 04, 05, 06, 06.1, 06.2 y Aislamiento | `test_phase04_calculation_and_validation.js`, `phase073_regression_f05_f06.js`, `test_phase061_email_store_unit.js`, `scripts/test_isolation_guard.js` | **PASS (exit `0`)**: `6/6` cálculo/validación Fase 04, listado `200`, PDF `78,682` bytes sobre `CONVERTIDA`, bloqueo email `409` en `CONVERTIDA` y `200 SIMULADO` en elegible, `2/2` pipeline correo Fase 06.1 y `100%` pruebas de aislamiento |
| Calidad Estática (`TypeScript`, `ESLint`, `Next Build`) | `npx tsc --noEmit`, `npx eslint` (19 archivos conversión/parche), `npx next build --webpack` | **`tsc` exit `0`**, **`eslint` sobre los 19 archivos de conversión/parches exit `0`**. En `npx next build --webpack`, la compilación de chunks completó en `34.1s` pero la validación automática de tipos de rutas de Next.js falló por una exportación previa no-HTTP (`export class AnulacionFacturaError`) preexistente en el archivo no alterado `src/app/api/facturacion/facturas/[id]/anular/route.ts` (y el build por defecto con Turbopack falló en sandbox Windows por junction `os error 80`). Asimismo, `history/route.ts` y `servicios/[servicioId]/productos/route.ts` conservan 12 errores preexistentes de ESLint en líneas previas no modificadas. |

---

## 7. Promoción y Ejecución Controlada en `bikers_dbtest` (Secciones 22–25)

1. **Promoción:** se promovieron exclusivamente `migrations/053_rbac_conversion_cotizaciones.sql` y `migrations/054_cotizaciones_conversion_trazabilidad_y_taller.sql`; los scripts auxiliares (`prevalidate_*`, `validate_*`, `rollback_*`, `test_*`) se ubicaron fuera de `migrations/`, en `scripts/`.
2. **Prevalidación y Ejecución:** con el servidor detenido temporalmente (`task-1879`), `prevalidate_migration_053.sql` y la prevalidación de columnas no en conflicto de `054` aprobaron; `npm run db:test:migrate` aplicó:
   - `053_rbac_conversion_cotizaciones.sql` (`47ms`)
   - `054_cotizaciones_conversion_trazabilidad_y_taller.sql` (`153ms`)
3. **Validación Post-Migración sobre `bikers_dbtest`:**
   - `scripts/validate_migration_053.sql`: `[VALIDACIÓN 053 OK] Acciones RBAC de conversión y matriz de 11 roles confirmadas.`
   - `scripts/validate_migration_054.sql`: `[VALIDACIÓN 054 OK] Columnas, restricciones, índices y triggers de 054 verificados.`
   - `npm run db:test:status`: `54` en `migrations/`, `54` aplicadas/baseline, `0` pendientes, `0` alteradas.
   - `npm run db:test:verify`: checksums y secuencia cronológica verificados sin inconsistencias.
4. **Estado exacto post-ejecución de `bikers_dbtest`:**
   - `tablas = 97`, `secuencias = 47`, `funciones = 11`, `triggers = 10`
   - `cotizaciones = 0`, `cotizacion_conversion = 0`, `cotizacion_envio_email = 0`
   - `facturas = 176` (`origen_cotizacion_id` / `importes_congelados = 0`), `ordenes_trabajo = 138` (`origen_cotizacion_id = 0`), `recepciones = 137`
   - Numerador ID `17`: `empresa_id = 1 -> 0` (`activo = true`), `empresa_id = 2 -> 0` (`activo = true`)
   - Matriz RBAC `053`: solo roles `1` (`Administrador General`) y `2` (`Administrador de Empresa`) tienen `puede_ver = true, puede_crear = true` en `COTIZACIONES_CONVERTIR_FACTURA` y `COTIZACIONES_CONVERTIR_ORDEN`.
5. **Reinicio del servidor y verificación en vivo:**
   - Servidor reiniciado fuera de bloqueo sandbox (`npm run dev:test`, `✓ Ready in 586ms` en `http://localhost:3000`, `APP_ENV=test`, `bikers_dbtest`, SMS/Email desactivados, S3 simulado).
   - Verificación `checkConversionInfraReady()` contra `bikers_dbtest`: `{ ready: true, rbacReady: true, schema054Ready: true, missingItems: [] }`.
   - `getQuoteConversionCapabilitiesForUser(1)` (Rol 1): `conversionInfraReady = true`, `canConvertToInvoice = true`, `canConvertToWorkOrder = true`.
   - `getQuoteConversionCapabilitiesForUser(349)` (Rol 5 Operador): `conversionInfraReady = true`, `canConvertToInvoice = false`, `canConvertToWorkOrder = false`.
   - Sondeo HTTP en vivo (`probe_same_command_server.js`, salida `0`): `GET /login -> 200`, `GET /quotes -> 307`, `GET /quotes/new -> 307`, `GET /quotes/1 -> 307`, `GET /api/cotizaciones -> 401`, `GET /api/cotizaciones/1/conversion -> 401`, `POST /api/cotizaciones/1/convertir-factura -> 401`, `POST /api/cotizaciones/1/convertir-orden-trabajo -> 401`.

---

## 8. Validación Visual de Interfaz y Bloqueo de Efectos Externos (Secciones 26–27)

- **Efectos externos:** confirmados bloqueados en local (`DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`, `tests`/`rehearsal` interceptaron correo, SMS y S3 localmente sin envíos reales).
- **Interfaz UI:** mediante revisión directa de `QuoteDetailView.tsx`, `QuoteConvertInvoiceDialog.tsx` y `QuoteConvertWorkOrderDialog.tsx` se verificó que los botones y modales de conversión están condicionados a `conversionCapabilities.conversionInfraReady === true` y a los privilegios RBAC compuestos, utilizando tokens semánticos adaptativos para modo claro/oscuro (`bg-card`, `bg-surface`, `bg-surface-subtle`, `border-border`, `text-foreground`, `text-primary`) y rejillas responsivas (`grid-cols-1 sm:grid-cols-2`, `grid-cols-2 sm:grid-cols-4`).
- **Limitación de verificación visual en navegador:** no se ejecutó captura automática en Chrome mediante DevTools MCP debido a que no había instancia Chrome con depuración remota activa (`DevToolsActivePort ENOENT` observada en el subagente de navegador). Se recomienda inspección visual manual en `http://localhost:3000/quotes` (Claro/Oscuro, Desktop/Móvil) iniciando sesión en el ambiente local.

---

## 9. Cierre y Estado Final

Las migraciones `053` y `054` quedan aplicadas y verificadas en `bikers_dbtest`, las conversiones de cotizaciones a Factura y Orden de Trabajo están habilitadas en el ambiente local de pruebas con integridad transaccional, contable, RBAC y operativa comprobada, y **no se ha iniciado la Fase 08 ni se ha tocado producción**.
