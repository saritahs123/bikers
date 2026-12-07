# FASE 06 — GENERACIÓN DE PDF Y ENVÍO DE CORREO ELECTRÓNICO
## MÓDULO DE COTIZACIONES — SISTEMA RIDELAB RD / BIKERS' FORT CORE

**Fecha:** 1 de Diciembre de 2026  
**Rama Git:** `feature/segurid-crm-taller-ajustes-validaciones`  
**Base de Datos Activa (`bikers_dbtest`):** **INTACTA** (`0` cotizaciones, `0` detalles, numerador ID `17` en `0`, `51/51` migraciones aplicadas/baseline, `0` pendientes)  
**Base de Ensayo Funcional (`bikers_cotizaciones_rehearsal`):** **PRESERVADA E ÍNTEGRA**  
**Producción / AWS SES / S3 / Vercel / PgBouncer / `billingService.ts` / `billingPdfService.ts` / Taller / `globals.css` / `050` y `051`:** **INTACTOS — SIN MODIFICACIONES**

---

## 1. RESUMEN EJECUTIVO

Se completó la **Fase 06** del módulo de Cotizaciones respetando íntegramente las directrices de estandarización documental, seguridad RBAC y aislamiento de ambientes:

1. **Habilitado e integrado en vivo (PDF A4 corporativo):**
   - Generación en memoria del documento PDF A4 de cotizaciones en [quotePdfService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quotePdfService.ts) mediante `jsPDF` y `jspdf-autotable`, reproduciendo fielmente la estructura, paleta (`#047857`, `#059669`, `#1e293b`, `#64748b`, `#e2e8f0`), dimensiones, márgenes, tarjetas redondeadas, tipografía y pie de página del formato oficial vigente de Facturación A4 (`generateInvoiceModel1Pdf`).
   - Endpoint seguro [GET /api/cotizaciones/[id]/pdf](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/[id]/pdf/route.ts) con soporte `disposition=inline` y `disposition=attachment`, cabeceras `private, no-store`, `X-Content-Type-Options: nosniff`, nombres sanitizados (`Cotizacion_COT-...pdf` / `Cotizacion_Borrador.pdf`), sin exposición de costos ni `nota_interna`.
   - Integración completa en [QuoteDetailView.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteDetailView.tsx) mediante [QuoteDocumentActions.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteDocumentActions.tsx), visor modal sobre fondo blanco [QuotePdfPreview.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuotePdfPreview.tsx) con liberación explícita de Blob URLs, descarga e impresión, y soporte extendido de bitácora en [QuoteHistoryTimeline.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteHistoryTimeline.tsx).

2. **Implementado en código y probado en modo simulado, con bloqueo operativo *fail-closed* pendiente de Migración 052 (Correo):**
   - Infraestructura completa de plantillas HTML/texto escapadas contra XSS ([quoteEmailTemplates.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteEmailTemplates.ts)), pipeline de envío MIME/SES con `SendRawEmailCommand` reutilizando [email.ts](file:///c:/ProyectoE/bikers/src/lib/email.ts) ([quoteEmailService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteEmailService.ts)), endpoint [POST /api/cotizaciones/[id]/email](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/[id]/email/route.ts) y modal [QuoteEmailDialog.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteEmailDialog.tsx).
   - **Bloqueo intencional documentado (Secciones 11, 16, 17, 18 y 28):** La auditoría confirmó que `admin.matriz_acceso_pantalla` no posee un permiso dedicado para envío comercial por correo (sin reutilizar indebidamente `puede_ver`/`puede_aprobar`/`puede_editar`) y que `admin` no cuenta aún con una tabla transaccional persistente (`admin.cotizacion_envio_email`) para idempotencia distribuida y conciliación en Vercel Serverless. Por ello, `canSendEmail` permanece **en `false` (*fail-closed*)**, el botón de envío por correo no se expone en vivo y `POST /api/cotizaciones/[id]/email` devuelve `403` hasta que el propietario apruebe y autorice la ejecución de la **propuesta de Migración 052** preparada fuera de `migrations/` en [scripts/proposals/](file:///c:/ProyectoE/bikers/scripts/proposals/052_cotizaciones_correo_permisos_y_auditoria.sql).

---

## 2. VERIFICACIÓN DEL AMBIENTE E ISOLACIÓN

| Parámetro | Estado Inicial / Final |
|---|---|
| **Rama Git** | `feature/segurid-crm-taller-ajustes-validaciones` (sin commit/push/merge) |
| **Ambiente** | `APP_ENV=test`, `DISABLE_EXTERNAL_SERVICES=true`, `ENABLE_SMS=false`, `ENABLE_EMAIL=false` |
| **PostgreSQL Local (`bikers_dbtest`)** | `127.0.0.1:5432`, PostgreSQL `18.6`, usuario `bikers_test`, esquema `admin`, `96` tablas |
| **Migraciones (`npm run db:test:status`)** | `51` aplicadas/baseline, `0` pendientes, `0` alteradas (*Tampered*) |
| **RBAC en `bikers_dbtest`** | `19` módulos, `45` pantallas, `11` roles, `132` matriz rol, `346` matriz pantalla |
| **Integridad Comercial (`bikers_dbtest`)** | `cotizaciones = 0`, `cotizacion_detalle = 0`, `facturas = 176`, numerador ID `17` (`COT`, `202612`) en `0` |
| **Pruebas de aislamiento (`test_isolation_guard.js`)** | `100%` PASS (SES, TextBee y S3 interceptados; producción bloqueada por defecto) |

---

## 3. AUDITORÍA DE INFRAESTRUCTURA EXISTENTE (PDF Y CORREO)

### 3.1 Generación de PDF de Facturación (`src/lib/billing/billingPdfService.ts`)
- **Librería instalada:** `jspdf` (`^4.2.1`) y `jspdf-autotable` (`^5.0.8`), generación pura en memoria del lado de aplicación sin capturas de navegador.
- **Identificación real del formato A4 vigente:** Al inspeccionar [billingPdfService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/billingPdfService.ts), [InvoicePrintSelectorModal.jsx](file:///c:/ProyectoE/bikers/src/components/billing/InvoicePrintSelectorModal.jsx) e [InvoiceDetailModal.jsx](file:///c:/ProyectoE/bikers/src/components/billing/InvoiceDetailModal.jsx), se verificó que:
  - `generateInvoiceModel1Pdf` (líneas `191–788`) corresponde a **Modelo 1 — Factura Estándar (A4)** (`210x297mm`, márgenes `14mm`).
  - `generateInvoiceModel2Pdf` (líneas `1183–1206`) corresponde a **Modelo 2 — Ticket POS Térmico (`80mm`)**.
  - Por tanto, el estándar A4 reproducido para Cotizaciones corresponde exactamente a `generateInvoiceModel1Pdf`.
- **Logotipo e identidad multiempresa:** La tabla `admin.empresa` almacena `nombre_comercial`, `alias`, `rnc`, `direccion`, `telefono`, `email`, `logotipo_url` y `public_portal_url`. En `bikers_dbtest`, la empresa `1` posee `logotipo_url` en formato `data:image/jpeg;base64,...`, mientras la empresa `2` (`Taller SD TEST`) tiene `logotipo_url = null`. En lugar de hardcodear `COMPANY_LOGO_BASE64`, `resolveSafeCompanyLogoDataUri` valida únicamente Data URIs raster locales (`png/jpeg/jpg`) y utiliza encabezado textual limpio cuando falta logotipo, rechazando cualquier URL externa arbitraria.

### 3.2 Infraestructura de Correo (`src/lib/email.ts`)
- **Transporte existente:** `@aws-sdk/client-ses` (`^3.1104.0`) mediante `getSESClient()` y `getSenderEmail()` en [email.ts](file:///c:/ProyectoE/bikers/src/lib/email.ts).
- **Aislamiento incorporado:** Cuando `APP_ENV === "test"`, `DISABLE_EXTERNAL_SERVICES === "true"` o `ENABLE_EMAIL === "false"`, `getSESClient()` devuelve un interceptor simulado que retorna `{ MessageId: "mock-email-..." }` sin tráfico externo.
- **Adjuntos PDF:** `src/lib/email.ts` solo importaba `SendEmailCommand` (sin adjuntos binarios directos). `quoteEmailService.ts` reutiliza el mismo `getSESClient()` / `getSenderEmail()` empleando `SendRawEmailCommand` del paquete `@aws-sdk/client-ses` ya instalado para construir un mensaje RFC 2822 / MIME `multipart/mixed` + `multipart/alternative` con PDF adjunto en memoria.

---

## 4. BRECHAS TÉCNICAS DOCUMENTADAS EN EL MODELO ACTUAL (`050` / `051`)

1. **Snapshot histórico parcial (`050_modulo_cotizaciones.sql`):**
   - `admin.cotizaciones.snapshot_cliente` guarda `nombre_completo`, `identificacion`, `telefono_principal`, `correo` y datos de nivel de cliente, pero **no incluye `direccion`**. Para documentos emitidos históricos no se sustituye con el catálogo actual (muestra `"No incluida en snapshot"` cuando no existe).
   - `admin.cotizaciones` almacena `bicicleta_id`, pero **no cuenta con columna `snapshot_bicicleta` JSONB**; `QuotePdfBicycleData` refleja `from_current_reference: true` documentando explícitamente la brecha sin maquillar datos actuales como snapshot histórico.
2. **Ausencia de permiso dedicado para envío de correo (`051_rbac_modulo_cotizaciones.sql`):**
   - `admin.matriz_acceso_pantalla` cuenta con 12 banderas (`puede_ver`, `puede_crear`, `puede_editar`, `puede_inactivar`, `puede_exportar`, `puede_importar`, `puede_aprobar`, `puede_asignar`, `puede_mover`, `puede_cerrar`, `puede_reabrir`, `puede_eliminar`).
   - `puede_exportar` coincide con la semántica oficial de descarga/impresión (Reportes, CRM, Inventario, Facturación), por lo cual habilita `canDownloadPdf` y `canPrintPdf`. Sin embargo, ningún permiso existente separa inequívocamente **"Enviar cotización por correo"** ni **"Modificar destinatario"**, por lo que ambos quedan bloqueados (*fail-closed*) hasta aprobar Migración `052`.
3. **Idempotencia distribuida y conciliación de correo:**
   - La caché TTL en memoria de Fase 04 no garantiza idempotencia entre instancias Serverless de Vercel, ni `admin.cotizacion_historial` (append-only) soporta mutaciones de estado de entrega (`SOLICITADA -> EN_PROCESO -> ACEPTADA_PROVEEDOR / FALLIDA / RESULTADO_INCIERTO`). Se diseñó `admin.cotizacion_envio_email` en la propuesta `052`.

---

## 5. ARQUITECTURA Y ARCHIVOS CREADOS / MODIFICADOS

### 5.1 Backend Documental (`src/lib/quotes/` y `src/app/api/cotizaciones/[id]/`)
| Archivo | Propósito |
|---|---|
| [quotePdfTypes.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quotePdfTypes.ts) | DTOs de documento PDF, capacidades documentales y resultados de envío |
| [quoteDocumentPermissions.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteDocumentPermissions.ts) | Autorización RBAC documental (`VIEW_PDF`, `PRINT_PDF`, `DOWNLOAD_PDF`, `SEND_EMAIL` *fail-closed*) |
| [quotePdfRepository.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quotePdfRepository.ts) | Consulta SQL multitenant segura (sin `costo_unitario` ni `nota_interna`), logos seguros y bitácora PDF |
| [quotePdfService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quotePdfService.ts) | Generador PDF A4 estandarizado sobre `generateInvoiceModel1Pdf` (multi-página, marcas de agua translúcidas) |
| [quoteEmailTemplates.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteEmailTemplates.ts) | Plantillas HTML + texto plano escapadas contra XSS, sin datos internos ni URLs no autorizadas |
| [quoteEmailService.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteEmailService.ts) | Pipeline RFC 2822/MIME + `SendRawEmailCommand`, validación whitelist, anti-CRLF, política de destinatario y estados |
| [quoteErrors.ts](file:///c:/ProyectoE/bikers/src/lib/quotes/quoteErrors.ts) | Códigos tipados agregados (`ENV_NOT_IDENTIFIED`, `EXTERNAL_EMAIL_BLOCKED`, `IDEMPOTENCY_KEY_REQUIRED`, etc.) |
| [pdf/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/%5Bid%5D/pdf/route.ts) | `GET /api/cotizaciones/[id]/pdf?disposition=inline\|attachment` |
| [email/route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/%5Bid%5D/email/route.ts) | `POST /api/cotizaciones/[id]/email` con bloqueo *fail-closed* `403` hasta Migración 052 |
| [route.ts](file:///c:/ProyectoE/bikers/src/app/api/cotizaciones/%5Bid%5D/route.ts) | Respuesta GET ampliada aditivamente con `documentCapabilities` |

### 5.2 Frontend (`src/components/quotes/` y `src/app/(dashboard)/quotes/[id]/`)
| Archivo | Propósito |
|---|---|
| [QuoteDocumentActions.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteDocumentActions.tsx) | Botonera de Vista previa PDF, Imprimir y Descargar PDF (omite Correo mientras `canSendEmail` esté bloqueado) |
| [QuotePdfPreview.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuotePdfPreview.tsx) | Modal visor A4 sobre fondo blanco con descarga, impresión y revocación segura de Blob URLs |
| [QuoteEmailDialog.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteEmailDialog.tsx) | Modal completo de envío con destinatario precargado, asunto/mensaje editables, adjunto bloqueado e `Idempotency-Key` |
| [QuoteHistoryTimeline.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteHistoryTimeline.tsx) | Representación diferenciada de eventos PDF y estados de envío sin mezclar transiciones comerciales |
| [QuoteDetailView.tsx](file:///c:/ProyectoE/bikers/src/components/quotes/QuoteDetailView.tsx) | Integración en el detalle sin alterar `/quotes` (Fase 05.1), `/quotes/new` ni `/quotes/reports` |
| [page.tsx](file:///c:/ProyectoE/bikers/src/app/(dashboard)/quotes/%5Bid%5D/page.tsx) | Inyección server-side de `serverDocumentCapabilities` junto a `ProtectedServerPage` |

---

## 6. COMPARACIÓN VISUAL FACTURA A4 VS COTIZACIÓN A4 Y EVIDENCIAS

| Elemento | Factura Modelo 1 (`billingPdfService.ts`) | Cotización A4 (`quotePdfService.ts`) |
|---|---|---|
| **Formato / Márgenes** | A4 vertical (`210x297mm`), margen `14mm`, ancho útil `182mm` | Idéntico |
| **Paleta** | `#047857`, `#059669`, `#1e293b`, `#64748b`, `#e2e8f0`, blanco | Idéntica |
| **Encabezado** | Logo izquierda + datos empresa; derecha `FACTURA` `22pt` + metadatos + badge estado | Logo por empresa (`logotipo_url` o texto) + datos; derecha `COTIZACIÓN` `22pt` + código/emisión/vencimiento/vigencia/responsable + badge |
| **Tarjetas Cliente / Bici** | 2 tarjetas paralelas si tiene OT+Bicicleta, 1 tarjeta 2 cols en venta directa | 2 tarjetas paralelas si tiene Bicicleta (`COTIZADO A` / `BICICLETA ASOCIADA`), 1 tarjeta 2 cols si no tiene |
| **Tabla de Líneas** | `theme: "plain"`, cabecera `[248, 250, 252]`, `showHead: "everyPage"` | Idéntica estética + `rowPageBreak: "avoid"` y 9 columnas (`#`, `CÓDIGO`, `TIPO`, `DESCRIPCIÓN`, `CANT.`, `P. UNIT.`, `BRUTO`, `DESC.`, `NETO`) |
| **Resumen Monetario** | `PAGOS & OBSERVACIONES` + `RESUMEN FINANCIERO` (`TOTAL FACTURADO`, Pagado, Balance) | `OBSERVACIONES Y TÉRMINOS` (flujo multipágina si es extenso, sin `nota_interna`) + `RESUMEN FINANCIERO` (`TOTAL COTIZADO`, sin NCF ni pagos) |
| **Aviso y Pie de Página** | Gracias + legal + `Página i de N` + marca `ANULADA` | Aviso comercial obligatorio (*"propuesta comercial, no factura..."*) + Gracias + contacto + `Página i de N` + marcas translúcidas `BORRADOR — NO EMITIDA` / `ANULADA` |

### Archivos de Evidencia Real Generados (`docs/evidencias_fase06/`, datos sintéticos)
- Comparativo Factura A4: [comparativo_factura_modelo1_a4.pdf](file:///c:/ProyectoE/bikers/docs/evidencias_fase06/comparativo_factura_modelo1_a4.pdf)
- Cotización Emitida: [cotizacion_emitida_ejemplo.pdf](file:///c:/ProyectoE/bikers/docs/evidencias_fase06/cotizacion_emitida_ejemplo.pdf)
- Cotización Borrador (sin logo, sin bicicleta, marca de agua): [cotizacion_borrador_ejemplo.pdf](file:///c:/ProyectoE/bikers/docs/evidencias_fase06/cotizacion_borrador_ejemplo.pdf)
- Cotización Multipágina (`5` páginas con `rowPageBreak: "avoid"` y términos extensos): [cotizacion_multipagina_ejemplo.pdf](file:///c:/ProyectoE/bikers/docs/evidencias_fase06/cotizacion_multipagina_ejemplo.pdf)
- Cotización Anulada: [cotizacion_anulada_ejemplo.pdf](file:///c:/ProyectoE/bikers/docs/evidencias_fase06/cotizacion_anulada_ejemplo.pdf)
- Plantilla HTML de Correo: [cotizacion_correo_ejemplo.html](file:///c:/ProyectoE/bikers/docs/evidencias_fase06/cotizacion_correo_ejemplo.html)

---

## 7. PROPUESTA DE MIGRACIÓN 052 (NO EJECUTADA / PENDIENTE DE APROBACIÓN)

Ubicada fuera de `migrations/` en `scripts/proposals/` (manteniendo `migrations/` en `51` aplicadas, `0` pendientes):
- DDL propuesto: [052_cotizaciones_correo_permisos_y_auditoria.sql](file:///c:/ProyectoE/bikers/scripts/proposals/052_cotizaciones_correo_permisos_y_auditoria.sql)
- Prevalidación: [prevalidate_migration_052.sql](file:///c:/ProyectoE/bikers/scripts/proposals/prevalidate_migration_052.sql)
- Validación posterior: [validate_migration_052.sql](file:///c:/ProyectoE/bikers/scripts/proposals/validate_migration_052.sql)
- Rollback protegido: [rollback_052_cotizaciones_correo_permisos_y_auditoria.sql](file:///c:/ProyectoE/bikers/scripts/proposals/rollback_052_cotizaciones_correo_permisos_y_auditoria.sql)

### Matriz de Permisos Documentales (Vigente vs Propuesta 052)
| Rol Funcional | Ver PDF (`puede_ver`) | Descargar/Imprimir (`puede_exportar`) | Enviar Correo (Actual `051`) | Enviar Correo (Propuesto `052`) | Editar Destinatario |
|---|---|---|---|---|---|
| **1. Administrador General** | Sí | Sí | Bloqueado (*fail-closed*) | Sí | No (por defecto bloqueado) |
| **2. Administrador de Empresa** | Sí | Sí | Bloqueado (*fail-closed*) | Sí | No (por defecto bloqueado) |
| **3. Supervisor Comercial** | Sí | Sí | Bloqueado (*fail-closed*) | Sí | No |
| **6, 7, 8 (Auditor / Analista / Ejecutiva)** | Sí | Sí | Bloqueado (*fail-closed*) | **No** (solo lectura) | No |
| **4, 5, 9, 10, 11 (Operativos / Sin acceso)** | No | No | Bloqueado (*fail-closed*) | **No** | No |

---

## 8. RESULTADOS DE PRUEBAS, COMPILACIÓN Y REGRESIÓN

| Batería / Comando | Resultado | Alcance y Evidencia |
|---|---|---|
| `npx tsc --noEmit` | **Exit 0** | `0` errores en todo el proyecto tras la última edición |
| `npx eslint` (Cotizaciones completo) | **Exit 0** | `0` errores, `0` advertencias |
| `test_phase06_pdf_and_samples.js` (`rehearsal`) | **4/4 PASS** | PDF comparativo Factura/Cotización, 5 págs, multiempresa sin logo, bloqueo URLs externas, RBAC PDF, 0 `nota_interna`/costos, IDOR empresa 2 `null`, numerador intacto |
| `test_phase06_email_simulated.js` (simulado + mock SES) | **6/6 PASS** | `verifySafeEmailEnvironment`, bloqueo `403` sin 052, anti-CRLF/whitelist/override, bloqueo estados no enviables, MIME+PDF+XSS escape, replay idempotente, conflicto `409`, timeout incierto sin reenvío |
| `test_phase06_live_http_security_and_regression.js` (`localhost:3000`) | **5/5 PASS** | `401` sin sesión, `403` Rol 5 sobre `/pdf` y `/email`, `400`/`404`/`403` cross-company, `/email` `403` *fail-closed*, regresión `200 OK` en 10 rutas (Cotizaciones + Taller, Facturación, CRM, Inventario, Reportes, Seguridad) |
| Regresión Fases 04 & 05 (`rehearsal`) | **6/6 + 8/8 + 6/6 PASS** | Sin regresiones en motor de cálculo, concurrencia, UI flows ni ajustes Fase 05.1 |
| Inspección Visual Directa de PDFs (`read_file`) | **Verificado** | Revisión visual de las imágenes renderizadas de Factura A4, Cotización Emitida, Borrador, Anulada y 5 páginas |
| Browser Chrome DevTools MCP | **Bloqueado (`ENOENT`)** | Persiste ausencia de `DevToolsActivePort` al no tener Chrome local con `chrome://inspect/#remote-debugging` |
| `npm run db:test:status` & `bikers_dbtest` | **Intacta** | `51/51` aplicadas, `0` pendientes, `0` alteradas, `96` tablas, `0` cotizaciones, numerador `17` = `0`, `0` envíos externos reales |

---

## 9. RECOMENDACIÓN PARA FASE 07 Y CIERRE

1. Revisar visualmente los 6 archivos generados en [docs/evidencias_fase06/](file:///c:/ProyectoE/bikers/docs/evidencias_fase06/) y las pantallas en `http://localhost:3000`.
2. Si se desea habilitar el botón y endpoint de envío por correo electrónico en el módulo: aprobar expresamente la ejecución de la propuesta `052` (creación de `admin.cotizacion_envio_email` + acción RBAC `COTIZACIONES_ENVIAR_CORREO`), tras lo cual bastará conectar `EmailDeliveryStoreAdapter` a dicha tabla y habilitar el permiso en `quoteDocumentPermissions.ts`.
3. **Se detiene la ejecución aquí en espera de revisión y aprobación expresa antes de iniciar la Fase 07 (Integración de Cotizaciones con Taller y Facturación).**
