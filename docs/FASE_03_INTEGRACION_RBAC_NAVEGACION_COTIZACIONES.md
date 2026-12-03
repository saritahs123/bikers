# FASE 03 — INTEGRACIÓN RBAC, NAVEGACIÓN Y ESTRUCTURA INICIAL
## MÓDULO DE COTIZACIONES — SISTEMA RIDELAB RD / BIKERS' FORT CORE

**Fecha:** 1 de Diciembre de 2026  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Base de Pruebas (`bikers_dbtest`):** **SIN MUTACIONES DE FASE 03** (`051_rbac_modulo_cotizaciones.sql` en estado `PENDIENTE`)  
**Base de Ensayo (`bikers_cotizaciones_rehearsal`):** Validada con ciclo completo forward → validación → idempotencia → rollback → reaplicación  
**Producción / AWS / Vercel:** **INTACTOS — SIN MODIFICACIONES NI CONEXIONES**

---

## 1. RESUMEN EJECUTIVO

Se completó la integración estructural, de navegación y de diseño de seguridad RBAC del módulo independiente **Cotizaciones** en RideLab RD / Bikers' Fort Core, dejando las rutas App Router, la configuración canónica de navegación, los contenedores visuales iniciales compatibles con **Light Mode** y **Dark Mode**, y la propuesta de migración RBAC `051` ensayada en base aislada (`bikers_cotizaciones_rehearsal`).

En estricto cumplimiento de las restricciones de Fase 03:
- No se implementó lógica comercial, formularios operativos, tablas con datos simulados, cálculos monetarios, endpoints `/api/cotizaciones*` ni conversiones.
- **No se ejecutó** la migración `051_rbac_modulo_cotizaciones.sql` sobre `bikers_dbtest`; queda como única migración pendiente (`1 pendiente` / `50 aplicadas`), esperando aprobación explícita de la matriz RBAC por el propietario.

---

## 2. VERIFICACIÓN INICIAL Y FINAL DEL AMBIENTE (`bikers_dbtest`)

| Parámetro | Estado Confirmado | Evidencia |
|---|---|---|
| **Rama Git** | `feature/segurid-crm-taller-ajustes-validaciones` | `git branch --show-current` |
| **Motor / Host** | PostgreSQL `18.6`, `127.0.0.1:5432`, DB `bikers_dbtest`, esquema `admin` | Verificación local |
| **Tablas en `admin`** | `96` tablas | Consulta directa `information_schema.tables` |
| **Estado de Migraciones (`bikers_dbtest`)** | `51` en disco, `50` aplicadas/baseline (`001..050`), `1` pendiente (`051`), `0` alteradas | `npm run db:test:status` |
| **Registros comerciales / RBAC en `bikers_dbtest`** | `admin.cotizaciones = 0`, módulo `COTIZACIONES = 0`, pantallas `COTIZACIONES_% = 0`, numerador `codigo_sistema_id = 17` (`COT`, `202612`, `ultimo_numero = 0` en empresas `1` y `2`) | Verificación solo lectura |

---

## 3. REGISTRO CANÓNICO DEL MÓDULO Y POSICIÓN EN SIDEBAR

Se incorporó el módulo independiente `COTIZACIONES` en [navigationConfig.ts](file:///c:/ProyectoE/bikers/src/config/navigationConfig.ts) entre `TALLER` (`orden: 2`) y `FACTURACIÓN` (`orden: 4`), desplazando limpiamente el orden visual de los módulos posteriores:

| Orden | `codigo` | Nombre Visible | Icono Material (`Sidebar.tsx`) | Estado |
|---:|---|---|---|---|
| 1 | `DASHBOARD` | `DASHBOARD` | `dashboard` | Existente |
| 2 | `TALLER` | `TALLER` | `build` | Existente |
| **3** | **`COTIZACIONES`** | **`COTIZACIONES`** | **`description`** (equivalente a `FileText`) | **Nuevo (Fase 03)** |
| 4 | `FACTURACIÓN` | `FACTURACIÓN` | `receipt_long` | Reordenado `3 → 4` |
| 5 | `CRM` | `CRM` | `group` | Reordenado `4 → 5` |
| 6 | `INVENTARIO` | `INVENTARIO` | `inventory_2` | Reordenado `5 → 6` |
| 7 | `REPORTES` | `REPORTES` | `bar_chart` | Reordenado `6 → 7` |
| 8 | `CONFIGURACIÓN` | `CONFIGURACIÓN` | `settings` | Reordenado `7 → 8` |
| 9 | `SEGURIDAD` | `SEGURIDAD` | `verified_user` | Reordenado `8 → 9` |

---

## 4. REGISTRO DE LAS 4 PANTALLAS Y RUTAS APP ROUTER

| Orden | Código (`pantalla_sistema`) | Nombre | Ruta App Router | Tipo | Visible en Sidebar | Guard Server-Side |
|---:|---|---|---|---|---|---|
| 1 | `COTIZACIONES_CREAR` | `CREAR COTIZACIÓN` | `/quotes/new` | `PANTALLA` | Sí | `ProtectedServerPage` (`requiredAction="puede_crear"`) |
| 2 | `COTIZACIONES_CONSULTA` | `CONSULTA DE COTIZACIONES` | `/quotes` | `PANTALLA` | Sí | `ProtectedServerPage` (`puede_ver`) |
| 3 | `COTIZACIONES_REPORTE` | `REPORTE DE COTIZACIONES` | `/quotes/reports` | `REPORTE` | Sí | `ProtectedServerPage` (`puede_ver`) |
| 4 | `COTIZACIONES_DETALLE` | `DETALLE DE COTIZACIÓN` | `/quotes/[id]` | `PANTALLA` | **No** (`hiddenInSidebar: true`) | `ProtectedServerPage` (`puede_ver`) |

---

## 5. AJUSTES EN NAVEGACIÓN, RESOLUCIÓN DE RUTAS Y FALLBACK

1. **Soporte de pantallas ocultas en Sidebar (`hiddenInSidebar`)** en [navigationConfig.ts](file:///c:/ProyectoE/bikers/src/config/navigationConfig.ts) y [Sidebar.tsx](file:///c:/ProyectoE/bikers/src/components/layout/Sidebar.tsx):
   - Permite que `COTIZACIONES_DETALLE` (`/quotes/[id]`) exista como pantalla RBAC oficial sin aparecer como enlace directo en el menú lateral.
   - Al navegar en `/quotes/[id]`, `isSubmenuActive` resalta `CONSULTA DE COTIZACIONES` (`/quotes`) sin confundirse con `/quotes/new` o `/quotes/reports`.
2. **Coincidencia exacta antes de prefijo en `matchScreenByPath`**:
   - En [navigationConfig.ts](file:///c:/ProyectoE/bikers/src/config/navigationConfig.ts#L560-L598), las rutas estáticas (`/quotes/new`, `/quotes/reports`, `/quotes`) y dinámicas (`/quotes/[id]`) se evalúan antes del prefijo amplio `pathname.startsWith(screen.ruta + "/")`, evitando colisiones entre `/quotes/[id]` y `/quotes`.
3. **Exclusión de rutas dinámicas en aterrizaje automático (`resolveDefaultAuthorizedPath`)**:
   - En [workshop-session.ts](file:///c:/ProyectoE/bikers/src/lib/workshop-session.ts#L731-L746), se añade `lowerRuta.includes("[")` para garantizar que `/quotes/[id]` nunca sea elegido como ruta inicial por defecto.

---

## 6. CONTENEDORES VISUALES INICIALES (LIGHT MODE / DARK MODE)

Se creó [QuoteModuleShell.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteModuleShell.tsx) reutilizando variables CSS semánticas del sistema (`bg-card`, `bg-surface-subtle`, `border-border`, `text-foreground`, `text-foreground-secondary`, `text-foreground-muted`, `bg-primary-muted`, `text-primary`) combinadas con acentos oliva/lima y naranja característicos de RideLab RD (alineados con los mockups de referencia y compatibles con Light y Dark Mode).

Las cuatro páginas Next.js 16 implementadas envuelven su contenido con [ProtectedServerPage.tsx](file:///c:/ProyectoE/bikers/src/components/auth/ProtectedServerPage.tsx):
- [page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/page.tsx) (`/quotes`)
- [page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/new/page.tsx) (`/quotes/new`)
- [page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/%5Bid%5D/page.tsx) (`/quotes/[id]`, con `await params` siguiendo Next.js 16)
- [page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/reports/page.tsx) (`/quotes/reports`)

Confirmación de alcance: **0 formularios, 0 tablas de resultados, 0 filas o KPIs ficticios y 0 botones de acciones comerciales simuladas.**

---

## 7. ARTEFACTOS SQL RBAC CREADOS (SIN EJECUTAR EN `bikers_dbtest`)

- Migración propuesta: [051_rbac_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/migrations/051_rbac_modulo_cotizaciones.sql)
- Prevalidación read-only: [prevalidate_migration_051.sql](file:///c:/ProyectoE/bikers/scripts/prevalidate_migration_051.sql)
- Validación post-migración bloqueante: [validate_migration_051.sql](file:///c:/ProyectoE/bikers/scripts/validate_migration_051.sql)
- Reversión controlada: [rollback_051_rbac_modulo_cotizaciones.sql](file:///c:/ProyectoE/bikers/scripts/rollback_051_rbac_modulo_cotizaciones.sql)

---

## 8. MATRIZ RBAC PROPUESTA POR MÓDULO (`admin.matriz_acceso_rol`)

Se aplica principio de mínimo privilegio y política Fail-Closed (`false` por defecto para roles no autorizados, `ON CONFLICT DO NOTHING`):

| `rol_funcional_id` | Rol | `ver` | `crear` | `editar` | `inactivar` | `exportar` | `importar` | `aprobar` | `asignar` | `mover` | `cerrar` | `reabrir` | `eliminar` |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | Administrador General | `true` | `true` | `true` | `true` | `true` | `true` | `true` | `true` | `true` | `true` | `true` | `true` |
| 2 | Administrador de Empresa | `true` | `true` | `true` | `true` | `true` | `false` | `true` | `false` | `false` | `true` | `true` | `false` |
| 3 | Supervisor Comercial | `true` | `true` | `true` | `false` | `true` | `false` | `true` | `false` | `false` | `true` | `false` | `false` |
| 4 | Supervisor de Ruta | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` |
| 5 | Operador | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` |
| 6 | Auditor | `true` | `false` | `false` | `false` | `true` | `false` | `false` | `false` | `false` | `false` | `false` | `false` |
| 7 | Analista Comercial | `true` | `false` | `false` | `false` | `true` | `false` | `false` | `false` | `false` | `false` | `false` | `false` |
| 8 | Consulta Ejecutiva | `true` | `false` | `false` | `false` | `true` | `false` | `false` | `false` | `false` | `false` | `false` | `false` |
| 9 | Soporte Técnico | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` |
| 10 | Preuba (`ACTIVO`) | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` |
| 11 | FELIX (`INACTIVO`) | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | `false` |

---

## 9. MATRIZ RBAC PROPUESTA POR PANTALLA (`admin.matriz_acceso_pantalla`)

Resumen por pantalla de acciones habilitadas por rol (todas las columnas no listadas quedan en `false`):

- **`COTIZACIONES_CREAR` (`/quotes/new`, `requiredAction: puede_crear`)**:
  - Rol `1`: `ver`, `crear`, `editar`, `exportar`, `aprobar`, `eliminar`
  - Rol `2`: `ver`, `crear`, `editar`, `exportar`
  - Rol `3`: `ver`, `crear`, `editar`
  - Roles `6, 7, 8` y `4, 5, 9, 10, 11`: **DENEGADA (`ver=false, crear=false`)**
- **`COTIZACIONES_CONSULTA` (`/quotes`) y `COTIZACIONES_DETALLE` (`/quotes/[id]`)**:
  - Rol `1`: `ver`, `crear`, `editar`, `inactivar`, `exportar`, `aprobar`, `cerrar`, `reabrir`, `eliminar`
  - Rol `2`: `ver`, `crear`, `editar`, `inactivar`, `exportar`, `aprobar`, `cerrar`, `reabrir`
  - Rol `3`: `ver`, `crear`, `editar`, `exportar`, `aprobar`, `cerrar`
  - Roles `6, 7, 8`: `ver`, `exportar` (solo lectura/exportación)
  - Roles `4, 5, 9, 10, 11`: **DENEGADAS** (Fail-Closed)
- **`COTIZACIONES_REPORTE` (`/quotes/reports`)**:
  - Roles `1, 2, 3, 6, 7, 8`: `ver`, `exportar` (todas las acciones de escritura en `false`)
  - Roles `4, 5, 9, 10, 11`: **DENEGADA**

---

## 10. BRECHA RBAC DETECTADA PARA FASE 04 (NO MUTADA EN FASE 03)

Las 12 acciones booleanas actuales de `admin.matriz_acceso_rol` / `admin.matriz_acceso_pantalla` (`puede_ver`..`puede_eliminar`) **no modelan directamente**:
1. **Visualización de costos internos** (`costo_unitario`, margen comercial).
2. **Aplicación de descuentos manuales excepcionales** fuera del nivel del cliente.

Siguiendo la política de no reutilizar acciones incompatibles, **no se sobrecargaron flags existentes** en Fase 03. Se propone evaluar en Fase 04 una extensión explícita (por ejemplo `puede_ver_costos` / `puede_aplicar_descuento_manual` o permisos granulares dedicados) y, para conversiones documentales, exigir verificación cruzada contra `FACTURACION_NUEVA.puede_crear` y `TALLER_RECEPCIONES.puede_crear` / `TALLER_ORDENES.puede_crear`.

---

## 11. ENSAYO DE MIGRACIÓN 051 EN BASE AISLADA (`bikers_cotizaciones_rehearsal`)

Ejecutado íntegramente sobre `bikers_cotizaciones_rehearsal` (sin tocar `bikers_dbtest`):

1. `scripts/prevalidate_migration_051.sql`: **OK** (`roles_totales = 11`, `ultima_migracion = 50`).
2. `migrations/051_rbac_modulo_cotizaciones.sql` vía `migrationCore.executeMigration`: **OK (`25ms`)**.
3. `scripts/validate_migration_051.sql`: **OK** (`COTIZACIONES` entre `TALLER(2)` y `FACTURACION(4)`, `4` pantallas activas, `11` registros en `matriz_acceso_rol`, `44` registros en `matriz_acceso_pantalla`, Fail-Closed verificado para roles `4/5/9` y denegación de `COTIZACIONES_CREAR` para `6/7/8`).
4. Prueba transaccional de no-duplicación (re-ejecución SQL dentro de `BEGIN...ROLLBACK`): **`mods = 1`, `screens = 4`, `mod_rows = 11`, `scr_rows = 44`**.
5. `scripts/rollback_051_rbac_modulo_cotizaciones.sql`: **OK** (`mods = 0`, `screens = 0`, `mig51_rows = 0`, `orden_facturacion = 3`, `orden_seguridad = 8`, `max_seq = 50`).
6. Reaplicación limpia + `validate_migration_051.sql`: **OK (`7ms`)**, `totalOnDisk: 51, totalApplied: 51, totalPending: 0, totalTampered: 0` en `bikers_cotizaciones_rehearsal`.

---

## 12. PRUEBAS DE SEGURIDAD, COMPILACIÓN Y LINT

| Verificación | Alcance | Resultado |
|---|---|---|
| **Tests unitarios `navigationConfig.ts` + RBAC en `bikers_cotizaciones_rehearsal`** | Orden canónico `1..9`, `matchScreenByPath`, `getRequiredActionForScreen`, permisos roles `1,2,3`, lectura `6,7,8`, Fail-Closed `4,5,9,10,11` | **7/7 PASS** |
| **TypeScript (`npx tsc --noEmit`)** | Proyecto completo | **Exit code 0** (0 errores) |
| **ESLint (`npx eslint ...`)** | 8 archivos TS/TSX modificados y creados | **Exit code 0** (0 errores/warnings) |
| **Protección HTTP sin sesión (`http://localhost:3000`)** | `/quotes`, `/quotes/new`, `/quotes/1`, `/quotes/reports` | **Todos `307 -> /login`** + `AccessDeniedView` en `ProtectedServerPage` |

---

## 13. EVIDENCIA DE DIFFS EN CÓDIGO MODIFICADO

```diff
diff --git a/src/components/layout/Sidebar.tsx b/src/components/layout/Sidebar.tsx
--- a/src/components/layout/Sidebar.tsx
+++ b/src/components/layout/Sidebar.tsx
@@ -66,8 +66,11 @@ function SidebarContent({
       // Denegación por defecto: sólo permitido si el módulo está explícitamente en true
       const hasMenuPerm = Boolean(navPerms.modules?.[menuKey]);
 
-      // Filtrar pantallas hijas con Fail-Closed
+      // Filtrar pantallas hijas con Fail-Closed (y excluir pantallas ocultas como vistas [id])
       const visibleScreens = menu.screens.filter(screen => {
+        if (screen.hiddenInSidebar) {
+          return false;
+        }
         // Check screen override first
@@ -166,6 +169,14 @@ function SidebarContent({
     if (subHref.startsWith("/reports/")) {
       return pathname.startsWith(subHref);
     }
+    if (subHref === "/quotes") {
+      return (
+        pathname === "/quotes" ||
+        (pathname.startsWith("/quotes/") &&
+          pathname !== "/quotes/new" &&
+          !pathname.startsWith("/quotes/reports"))
+      );
+    }
     if (subHref.includes("?")) {
       return currentFullUrl === subHref;
     }

diff --git a/src/lib/workshop-session.ts b/src/lib/workshop-session.ts
--- a/src/lib/workshop-session.ts
+++ b/src/lib/workshop-session.ts
@@ -728,9 +728,10 @@ export async function resolveDefaultAuthorizedPath(usuarioId: number | string):
           continue;
         }
 
-        // Descartar rutas de creación, edición, eliminación o auxiliares
+        // Descartar rutas de creación, edición, eliminación, detalle dinámico o auxiliares
         const lowerRuta = ruta.toLowerCase();
         if (
+          lowerRuta.includes("[") ||
           lowerRuta.includes("/new") ||
```

*(En [navigationConfig.ts](file:///c:/ProyectoE/bikers/src/config/navigationConfig.ts) se agregó `hiddenInSidebar?: boolean`, el bloque `COTIZACIONES` en `orden: 3` con sus 4 pantallas, el reordenamiento `4..9` y la resolución prioritaria de rutas exactas/dinámicas `[id]` en `matchScreenByPath`.)*

---

## 14. CONSIDERACIONES TÉCNICAS RESERVADAS PARA FASE 04

Para cuando el propietario autorice iniciar la implementación comercial de Fase 04:
1. **Equivalencia aritmética JS / PostgreSQL:** Implementar redondeo bancario/centavo consistente entre TypeScript y los `CHECK` de `050_modulo_cotizaciones.sql` (incluyendo casos de medio centavo, ITBIS por nivel y descuentos 100%).
2. **Orden determinístico de bloqueos + reintentos `40P01`:** En transacciones que toquen cabecera `cotizaciones`, detalles `cotizacion_detalle` y `codigo_sistema`, fijar orden canónico de locks (`cabecera → detalles → numerador`) y retry idempotente ante `deadlock_detected` (`40P01`).
3. **Conversión atómica:** Ejecutar conversión a Factura o Recepción/Orden de Taller en transacción única con verificación de estado `APROBADA` + permisos cruzados.
4. **Actor de sistema para expiración:** Asignar actor de sistema auditable en procesos automáticos de vencimiento de cotizaciones.
5. **Protección de snapshots históricos:** Garantizar que cambios posteriores en precios de catálogo, niveles de cliente o datos fiscales no alteren cotizaciones ya emitidas o cerradas.

---

## 15. CONCLUSIÓN Y SOLICITUD DE APROBACIÓN PARA APLICAR `051` EN `bikers_dbtest`

- **Estado de `bikers_dbtest`:** Íntegro (`96` tablas, `50` migraciones aplicadas, `0` alteradas, `1` pendiente: `051_rbac_modulo_cotizaciones.sql`, `0` cotizaciones registradas, numerador `COT` en `0`).
- **Siguiente paso bloqueado a la espera de autorización del propietario:**
  1. Revisar y aprobar las matrices RBAC propuestas en `migrations/051_rbac_modulo_cotizaciones.sql`.
  2. Autorizar la ejecución de `npm run db:test:migrate` para aplicar `051_rbac_modulo_cotizaciones.sql` sobre `bikers_dbtest`.
  3. Una vez aplicada `051`, validar visualmente el Sidebar y las 4 vistas en Light Mode y Dark Mode con usuarios reales autenticados antes de pasar a la Fase 04.
