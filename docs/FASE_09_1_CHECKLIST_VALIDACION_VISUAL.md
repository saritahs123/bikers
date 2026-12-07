# FASE 09.1 — CHECKLIST DE VALIDACIÓN VISUAL MANUAL EN NAVEGADOR REAL (QA-UX-02, QA-UX-03, QA-UX-04)

**Proyecto:** RideLab RD / Bikers — Módulo Cotizaciones  
**Rama:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Fecha:** `2026-12-02`  
**Casos asociados en Matriz QA:** `QA-UX-02`, `QA-UX-03`, `QA-UX-04` (actualmente **`BLOCKED`** por entorno Chrome DevTools MCP)

---

## 1. Propósito y Regla Estricta de Aislamiento

Durante la Fase 09 y Fase 09.1, la automatización en navegador vía subagente Chrome DevTools MCP quedó bloqueada por entorno (`ENOENT: C:\Users\UAPA\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`). Por rigor técnico, `QA-UX-02`, `QA-UX-03` y `QA-UX-04` permanecen marcados como **`BLOCKED`** hasta que el propietario ejecute esta guía visual manualmente.

> [!CAUTION]
> **Prohibición estricta sobre `bikers_dbtest`:**
> - **NUNCA** crear datos semilla de prueba en `bikers_dbtest` (base oficial protegida con `0` cotizaciones y numerador ID `17` en `0`).
> - Para validar estados `EMITIDA`, `APROBADA`, `CONVERTIDA`, vistas `/quotes/[id]`, PDFs embebidos y reportes con datos reales en navegador, apuntar temporalmente `.env.local` a la base aislada `bikers_cotizaciones_qa_final_rehearsal` (o levantar una sesión sobre copia de ensayo en `127.0.0.1:5432`) **O** ejecutar únicamente inspección de vistas vacías y formularios sin confirmar guardado si se usa `bikers_dbtest`.
> - Mantener `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_EMAIL=false`, `ENABLE_SMS=false`.

---

## 2. Preparación de Escenario Local (Sin Contaminar `bikers_dbtest`)

1. Verificar estado limpio de `bikers_dbtest` (`npm run db:test:status`).
2. Confirmar que `bikers_cotizaciones_qa_final_rehearsal` existe en PostgreSQL local (`127.0.0.1:5432`), o cargar datos sintéticos únicamente sobre esa base de ensayo mediante cualquiera de las suites QA de ensayo (ej. `phase091_qa_suite_b.js` genera estados completos en ensayo).
3. Iniciar servidor local de pruebas: `npm run dev:test` (puerto `3000`).
4. Abrir Chrome/Edge en modo normal y modo DevTools (`F12` -> pestaña **Console** y **Network** limpias para detectar cualquier warning/error HTTP `>= 400` inesperado).

---

## 3. Checklist `QA-UX-02` — Flujo Visual Completo en Desktop (`1440 x 900`) — Temas Light y Dark

Validar cada punto tanto en **Modo Claro (Light)** como en **Modo Oscuro (Dark)**:

### 3.1 Listado (`/quotes`)
- [ ] Barra lateral izquierda muestra enlace de **Cotizaciones** para roles autorizados (`Rol 1` SuperAdmin, `Rol 2` Admin Empresa, `Rol 3` Ventas/Recepción, `Rol 6` Auditor solo lectura) y **NO** aparece para `Rol 5` Operador.
- [ ] Contadores/KPIs, filtros (`SearchableSelect` cliente, estado, vencimiento, búsqueda) y tabla se alinean con el diseño de Facturación/Taller.
- [ ] Encabezados de tabla y botones de acción (`Ver detalle`, `Duplicar`, `Emitir`, `Aprobar`, `Convertir`, etc.) tienen contraste legible en Light y Dark sin textos invisibles, desbordes ni botones cortados.
- [ ] Paginación y ordenamiento responden sin parpadeos ni errores de consola.

### 3.2 Nueva Cotización (`/quotes/new`) y Edición de Borrador (`/quotes/[id]`)
- [ ] Selector de cliente (`SearchableSelect`), selector de bicicleta (cuando aplica) y selector de producto/servicio/almacén permiten búsqueda con teclado (`ArrowDown`, `ArrowUp`, `Enter`, `Escape`).
- [ ] Modificación de cantidad, descuento manual (visible/activo solo con permiso, deshabilitado/oculto sin permiso) e impuesto recalcula vista previa consistentemente con `/api/cotizaciones/calcular`.
- [ ] Mensajes de error (ej. sin líneas, sin cliente, cantidad inválida) se muestran claramente en banner con contraste accesible (`role="alert"`).
- [ ] En `/quotes/[id]` según estado (`BORRADOR`, `EMITIDA`, `APROBADA`, `RECHAZADA`, `VENCIDA`, `CONVERTIDA`, `ANULADA`), solo están habilitados los botones coherentes con la máquina de estados.

### 3.3 Reporte de Cotizaciones (`/quotes/reports`)
- [ ] Tarjetas resumen (`Total`, `Emitidas`, `Aprobadas`, `Convertidas`, tasas), gráficos de distribución y tabla detalle cargan correctamente en Light y Dark sin recortes de etiquetas en SVG/Chart.
- [ ] Cambio de rango de fechas (`Últimos 7 días`, `Últimos 30 días`, rango personalizado) actualiza indicadores y tabla.

---

## 4. Checklist `QA-UX-03` — Vista Responsiva Mobile (`390 x 844`) — Light y Dark

Con DevTools (`Ctrl+Shift+M`) configurado en **`390 x 844`**:

- [ ] **Listado `/quotes`:** Sin scroll horizontal de página completa (`document.documentElement.scrollWidth <= window.innerWidth`); la tabla se desplaza suavemente dentro de su contenedor `overflow-x-auto`.
- [ ] **Formulario `/quotes/new`:** Campos apilados en columna única legible; dropdowns de `SearchableSelect` no se salen fuera de la pantalla derecha ni quedan recortados detrás de otros contenedores.
- [ ] **Detalle `/quotes/[id]`:** Cabecera, botones de acción (`Emitir`, `Aprobar`, `PDF`, `Enviar Correo`, `Convertir`) y diálogos modales caben dentro del viewport `390px` y permiten hacer scroll interno si exceden la altura vertical (`max-h-[90vh]`).
- [ ] **Reportes `/quotes/reports`:** Tarjetas KPI, filtros y gráficos se adaptan sin solapamiento de etiquetas ni desbordes.

---

## 5. Checklist `QA-UX-04` — Modales, Accesibilidad Post-09.1, Vista Previa PDF y Descargas en Navegador

### 5.1 Verificación de Accesibilidad Aplicada en Fase 09.1 (`H-10`)
- [ ] **Asociación `htmlFor`/`id` (`50/50` etiquetas):** En `/quotes`, `/quotes/new`, `/quotes/reports` y en todos los diálogos (`QuoteActionDialog`, `QuoteEmailDialog`, `QuoteConvertInvoiceDialog`, `QuoteConvertWorkOrderDialog`), hacer **clic sobre el texto de cada etiqueta `<label>`** y verificar que enfoca/abre automáticamente el control correspondiente (input, select, textarea o botón `SearchableSelect`).
- [ ] **Navegación por teclado en Modales:** Al abrir `QuoteActionDialog`, `QuoteEmailDialog`, `QuoteConvertInvoiceDialog` y `QuoteConvertWorkOrderDialog`:
  - Presionar **`Tab`** / **`Shift+Tab`** y confirmar foco inicial útil y foco visible.
  - Presionar **`Escape`** y verificar que el diálogo se cierra limpiamente (salvo cuando hay una petición en vuelo con `submitting=true`, evitando doble envío).
  - Confirmar botón cerrar `<X>` con lector o inspector (`aria-label`).

### 5.2 Flujo Documental Real en Navegador (PDF, Envío Simulado y Exportación Reporte)
- [ ] **Vista previa e impresión PDF individual (`/quotes/[id]`):** Abrir vista previa modal con `<iframe>`, confirmar renderizado legible del PDF A4 con logotipo e importes exactos y probar descarga de archivo `.pdf` sin error CORS ni blob vacío.
- [ ] **Diálogo de Envío por Correo (`QuoteEmailDialog`):** Confirmar que en modo local indica envío simulado / deshabilitado (`ENABLE_EMAIL=false`), valida asunto/mensaje y registra historial sin errores de red.
- [ ] **Diálogo de Conversión a Factura (`QuoteConvertInvoiceDialog`):** Validar selección de Tipo de Factura, Condición (`CONTADO`/`CREDITO`), método de pago/devuelta cuando es contado y asignación de almacén cuando el detalle no lo predefine.
- [ ] **Diálogo de Conversión a Orden de Trabajo (`QuoteConvertWorkOrderDialog`):** Validar selección de bicicleta del cliente, prioridad/mecánico y almacén de repuestos.
- [ ] **Exportación desde Reportes (`/quotes/reports`):** Descargar ambos archivos desde la interfaz web (**Excel `.xlsx`** y **PDF `.pdf`**), abrirlos en Excel / visor PDF y verificar coincidencia visual exacta con los KPIs en pantalla.

---

## 6. Registro de Aprobación Manual del Propietario

Completar al finalizar la revisión visual:

| Caso | Fecha Ejecución | Revisor | Navegador / SO | Resultado (`PASS`/`FAIL`) | Observaciones / Capturas |
|---|---|---|---|---|---|
| `QA-UX-02` | `____-__-__` | ____________ | Chrome/Edge v___ | `[ ] PASS  [ ] FAIL` | ________________________ |
| `QA-UX-03` | `____-__-__` | ____________ | Viewport `390x844` | `[ ] PASS  [ ] FAIL` | ________________________ |
| `QA-UX-04` | `____-__-__` | ____________ | PDF/Modales/a11y | `[ ] PASS  [ ] FAIL` | ________________________ |
