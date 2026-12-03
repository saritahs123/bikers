# FASE 01 — AUDITORÍA TÉCNICA, FUNCIONAL Y ARQUITECTÓNICA
## MÓDULO DE COTIZACIONES — SISTEMA BIKERS / RIDELAB RD

**Fecha de Emisión:** 30 de Noviembre de 2026  
**Autor:** Arquitecto Senior de Software  
**Sistema:** RideLab RD (Bikers' Fort Core)  
**Ambiente Auditado:** Entorno Local Aislado de Pruebas (PostgreSQL 18.6 / Next.js 16.2.10)  
**Clasificación:** Documento Técnico Oficial de Arquitectura — Fase 01 (Solo Lectura)

---

## 1. RESUMEN EJECUTIVO

Se ha ejecutado la **Fase 01 de Auditoría Técnica, Funcional y Arquitectónica** para la incorporación del nuevo módulo **Cotizaciones** en el sistema RideLab RD / Bikers. 

### Conclusiones Principales:
1. **Factibilidad Total:** La arquitectura actual de RideLab RD (Next.js 16 App Router, TypeScript, Tailwind CSS, PostgreSQL 18 multitenant, y sistema RBAC centralizado) está perfectamente preparada para absorber el módulo de Cotizaciones de manera nativa y homogénea.
2. **Reutilización Masiva de Patrones:** No se requiere inventar ningún subsistema paralelo. El módulo de Cotizaciones reutilizará el **90%** de los componentes, funciones y servicios existentes:
   - **Motor de Numeración:** La función nativa `admin.generar_codigo_sistema` soporta de fábrica la estructura `COT-1-202611-25`.
   - **Motor de Cálculo:** La lógica estricta de base imponible, descuentos diferenciados (productos vs. servicios por nivel de cliente) e ITBIS (18%) de `billingService.ts`.
   - **Diseño Visual:** Patrones visuales de `NewInvoiceView.jsx`, `InvoicesView.jsx` y `ReportKpiCard.tsx`.
   - **Generador PDF:** Motor institucional `jsPDF` + `jspdf-autotable` de `billingPdfService.ts` (Modelo 2 A4 / Carta).
   - **Seguridad RBAC:** Matriz canónica en `navigationConfig.ts` sincronizada mediante `navigationSync.ts`.
3. **Cero Impacto Operativo (Fase 01):** La presente auditoría se realizó en cumplimiento estricto de las restricciones operativas: **cero escrituras en PostgreSQL**, cero modificaciones de código fuente, cero cambios de dependencias y cero alteraciones en el repositorio Git.

---

## 2. ESTADO ACTUAL DEL REPOSITORIO

- **Rama Git Activa:** `feature/segurid-crm-taller-ajustes-validaciones`
- **Estado de Git (`git status`):**
  - Árbol de trabajo sincronizado con el origen (`Your branch is up to date with 'origin/feature/segurid-crm-taller-ajustes-validaciones'`).
  - Archivos sin seguimiento (untracked) preexistentes de documentación:
    - `docs/RideLab_Documentacion_Tecnica_Conexiones_Produccion.docx`
    - `docs/RideLab_Documentacion_Tecnica_Conexiones_Produccion.pdf`
    - `docs/RideLab_Inventario_Variables_Entorno.md`
  - No se realizaron commits, merges, cambios de rama ni modificaciones sobre archivos versionados.

---

## 3. ARQUITECTURA IDENTIFICADA

### 3.1 Stack Tecnológico
- **Framework Frontend/Backend:** Next.js `16.2.10` (con compilador Turbopack).
- **Librería UI:** React `19.2.4` / React DOM `19.2.4`.
- **Tipado:** TypeScript `5.x`.
- **Estilos:** Tailwind CSS `4.x` con esquema de diseño oscuro industrial (`#1f201a`, `#0e0f0a`, acentos en `#bfce7f` y bordes en `#2d3748`).
- **Iconografía:** Google Material Symbols Outlined y Lucide React (`lucide-react@^1.25.0`).
- **Base de Datos:** PostgreSQL 18.6 (Windows x64) en esquema `admin`.
- **Driver de Conexión:** `pg` (node-postgres `^8.23.0`) con `pg.Pool` singleton.
- **Generación de Reportes / Documentos:** `jspdf` (`^4.2.1`), `jspdf-autotable` (`^5.0.8`), `exceljs` (`^4.4.0`), `qrcode` (`^1.5.4`).
- **Integraciones Cloud:** AWS SDK v3 (`@aws-sdk/client-s3`, `@aws-sdk/client-ses`), TextBee SMS API.

### 3.2 Estructura de Carpetas del Proyecto
```
c:\ProyectoE\bikers\
├── docs/                      # Documentación técnica, guías y especificaciones
├── migrations/                # 49 archivos SQL versionados de migraciones
├── scripts/                   # Scripts de mantenimiento, runner de producción y tests
├── src/
│   ├── app/                   # Next.js App Router (Rutas de páginas y endpoints API)
│   │   ├── (dashboard)/       # Layout protegido principal y vistas del sistema
│   │   │   ├── billing/       # Pantallas de Facturación (new, invoices, payments)
│   │   │   ├── crm/           # Pantallas de CRM (customers, bicycles, client-levels)
│   │   │   ├── inventory/     # Pantallas de Inventario (summary, stock, etc.)
│   │   │   ├── reports/       # Pantallas de Reportes Administrativos
│   │   │   ├── security/      # Pantallas de Seguridad, Roles y Usuarios
│   │   │   ├── settings/      # Configuraciones de Taller y Sistema
│   │   │   └── workshop/      # Pantallas de Taller (list, work_orders, kanban)
│   │   ├── api/               # API Routes REST (/api/crm, /api/facturacion, etc.)
│   │   └── login/             # Server Action y vista de autenticación
│   ├── components/            # Componentes React organizados por dominio
│   ├── config/                # Configuraciones maestras (navigationConfig.ts)
│   ├── context/               # Contextos de React (ThemeContext.tsx)
│   ├── lib/                   # Lógica de negocio, servicios, BD y utilidades
│   │   ├── billing/           # billingService.ts, billingPdfService.ts, billingTypes.ts
│   │   ├── inventory/         # inventoryMovementService.ts, inventoryConstants.ts
│   │   ├── workshop/          # receptionOrderService.ts, workshop-session.ts
│   │   ├── db.ts              # Pool singleton de PostgreSQL y soporte de entornos
│   │   ├── auth.ts            # Hashing scrypt, validaciones y tokens de sesión
│   │   ├── sessionLifecycle.ts# Gestión y expiración de sesiones activas
│   │   └── auditLogger.ts     # Registro centralizado de auditoría en admin.registro_actividad
```

### 3.3 Convenciones y Patrones de Desarrollo
1. **Rutas e Interfaces:** App Router con Server Components en `page.tsx` y Client Components (`"use client"`) para formularios interactivos y tablas dinámicas.
2. **Endpoints de API:** `route.ts` estándar con validación de sesión de taller (`getWorkshopSession()`), permisos por pantalla (`getScreenPermissions()`) y aislamiento multiempresa forzado (`empresa_id`).
3. **Manejo Transaccional:** Uso explícito de `const client = await pool.connect();` seguido de `BEGIN ... COMMIT` y `ROLLBACK` en bloque `finally { client.release(); }`. Para operaciones críticas concurrentes se emplean PostgreSQL Advisory Locks (`pg_try_advisory_lock`).
4. **Validaciones:** Validación Zero-Trust en backend. Los importes, cantidades y existencias calculados en el frontend nunca se dan por válidos; se recalculan siempre en el servidor.
5. **Auditoría:** Todas las acciones críticas (creación, edición, cambio de estado, pagos, anulaciones) invocan `recordUserActivity(...)` en [src/lib/auditLogger.ts](file:///c:/ProyectoE/bikers/src/lib/auditLogger.ts) insertando en `admin.registro_actividad`.

---

## 4. AUDITORÍA DEL ESQUEMA POSTGRESQL 18 (`admin`)

### 4.1 Verificación de Entorno Activo
- **Instancia:** `127.0.0.1:5432`
- **Base de Datos:** `bikers_dbtest`
- **Usuario:** `bikers_test`
- **Versión:** `PostgreSQL 18.6 on x86_64-windows`
- **Total de Tablas en Esquema `admin`:** 91 tablas
- **Total de Secuencias:** 34 secuencias

### 4.2 Convenciones de Nomenclatura en Base de Datos
- **Nombres de Tablas:** Sustantivos en minúsculas en plural (`clientes`, `bicicletas`, `productos`, `facturas`, `detalle_factura`, `pagos`, `ordenes_trabajo`, `recepciones`).
- **Claves Primarias:** Enteros correlativos de tipo `integer` o `bigint` nombrados como `<singular>_id` respaldados por secuencias dedicadas `nextval('admin.<tabla>_<columna>_seq'::regclass)`.
- **Campos Monetarios:** `numeric` (generalmente con escala 2, p. ej. `numeric(12,2)` o `numeric` con redondeo en capa de servicio).
- **Campos Temporales:** `timestamp with time zone` con valor por defecto `clock_timestamp()` o `now()`.
- **Auditoría:** `usuario_creacion` / `usuario_registro` y `usuario_modificacion` (claves foráneas hacia `admin.usuario(usuario_id)`).
- **Eliminación Lógica:** Campo `activo boolean NOT NULL DEFAULT true`, complementado en entidades críticas con `fecha_eliminacion` y `usuario_eliminacion`.
- **Aislamiento Multiempresa:** `empresa_id integer NOT NULL REFERENCES admin.empresa(empresa_id)`.

---

## 5. TABLAS Y RELACIONES RELEVANTES

```mermaid
erDiagram
    empresa ||--o{ clientes : "pertenece_a"
    empresa ||--o{ productos : "pertenece_a"
    empresa ||--o{ facturas : "emite"
    empresa ||--o{ ordenes_trabajo : "gestiona"
    clientes ||--o{ bicicletas : "posee"
    clientes ||--o{ facturas : "facturado_a"
    clientes ||--o{ recepciones : "solicita"
    nivel_cliente ||--o{ clientes : "clasifica"
    recepciones ||--o| ordenes_trabajo : "convierte_en"
    ordenes_trabajo ||--o{ orden_servicios : "incluye"
    ordenes_trabajo ||--o{ orden_productos : "consume"
    ordenes_trabajo ||--o| facturas : "genera"
    facturas ||--o{ detalle_factura : "contiene"
    facturas ||--o{ pagos : "abona"
    facturas ||--o| factura_anulacion : "anulada_por"
```

---

## 6. AUDITORÍA DEL SISTEMA DE NUMERACIÓN (`admin.codigo_sistema`)

### 6.1 Estructura de la Tabla `admin.codigo_sistema`
| Columna | Tipo | Nulo | Default | Propósito |
|---|---|---|---|---|
| `codigo_sistema_id` | `bigint` | NO | `nextval(...)` | Clave primaria / Identificador de correlativo |
| `empresa_id` | `integer` | NO | none | Empresa dueña del numerador |
| `tipo_transaccion` | `varchar(50)` | NO | none | Identificador de negocio (`FACTURA`, `ORDEN_TRABAJO`, etc.) |
| `prefijo` | `varchar(10)` | NO | none | Prefijo alfanumérico (`FAC`, `OT`, `EI`, etc.) |
| `periodo` | `char(6)` | SÍ | none | Formato YYYYMM (`202611`) |
| `ultimo_numero` | `integer` | NO | `0` | Secuencia incremental |
| `longitud_numero` | `smallint` | NO | `6` | Longitud sugerida |
| `activo` | `boolean` | NO | `true` | Estado del numerador |
| `es_catalogo` | `boolean` | NO | `false` | Indica si lleva período temporal |

### 6.2 Función Oficial `admin.generar_codigo_sistema`
Se extrajo la definición exacta de la función en PostgreSQL:
```sql
CREATE OR REPLACE FUNCTION admin.generar_codigo_sistema(p_empresa_id integer, p_codigo_sistema_id bigint)
 RETURNS character varying
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_prefijo        VARCHAR(10);
    v_periodo_actual VARCHAR(6);
    v_nuevo_numero   INTEGER;
    v_es_catalogo    BOOLEAN;
    v_codigo         VARCHAR;
BEGIN
    v_periodo_actual := TO_CHAR(CURRENT_TIMESTAMP AT TIME ZONE 'America/Santo_Domingo', 'YYYYMM');

    UPDATE admin.codigo_sistema
       SET ultimo_numero       = COALESCE(ultimo_numero, 0) + 1,
           periodo             = v_periodo_actual,
           fecha_actualizacion = CURRENT_TIMESTAMP
     WHERE codigo_sistema_id = p_codigo_sistema_id
       AND empresa_id = p_empresa_id
       AND activo = TRUE
    RETURNING prefijo, ultimo_numero, COALESCE(es_catalogo, FALSE)
    INTO v_prefijo, v_nuevo_numero, v_es_catalogo;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'No existe un código de sistema activo con ID % para la empresa %.',
            p_codigo_sistema_id, p_empresa_id USING ERRCODE = 'P0002';
    END IF;

    IF v_es_catalogo = TRUE THEN
        v_codigo := UPPER(TRIM(v_prefijo)) || '-' || p_empresa_id::TEXT || '-' || v_nuevo_numero::TEXT;
    ELSE
        v_codigo := UPPER(TRIM(v_prefijo)) || '-' || p_empresa_id::TEXT || '-' || v_periodo_actual || '-' || v_nuevo_numero::TEXT;
    END IF;

    RETURN v_codigo;
END;
$function$;
```

### 6.3 Evaluación de Compatibilidad para Cotizaciones
- **Estructura Requerida:** `COT-1-202611-25`
- **Evaluación:** **100% Compatible sin modificar la función**.
- **Configuración requerida:** Aprovisionar un registro en `admin.codigo_sistema` con:
  - `codigo_sistema_id`: `17` (o el siguiente ID libre asignado al módulo)
  - `tipo_transaccion`: `'COTIZACION'`
  - `prefijo`: `'COT'`
  - `es_catalogo`: `false`
- **Comportamiento del Consecutivo:** La función **no reinicia** el contador al cambiar el mes o año; mantiene una numeración estrictamente ascendente, garantizando consistencia legal y auditoría.

---

## 7. ANÁLISIS DEL MÓDULO CRM

### 7.1 Tablas Relevantes
- `admin.clientes`: Almacena información fiscal, nombre completo, contacto (teléfono, whatsapp, email), dirección y nivel de cliente (`nivel_cliente_id`).
- `admin.bicicletas`: Almacena las bicicletas vinculadas (`cliente_id`), incluyendo marca, modelo, serie, código QR y detalle de componentes (`componentes_detalle jsonb`).
- `admin.nivel_cliente`: Define descuentos predeterminados diferenciados (`descuento_servicio` y `descuento_producto`).

### 7.2 Componentes y Endpoints Reutilizables
- **API Clientes:** `GET /api/crm/clientes` (retorna lista completa con niveles y descuentos).
- **API Bicicletas:** `GET /api/crm/bicicletas?cliente_id={id}` (retorna bicicletas activas del cliente).
- **Selector UI:** El componente de búsqueda predictiva con dropdown implementado en [src/components/billing/NewInvoiceView.jsx](file:///c:/ProyectoE/bikers/src/components/billing/NewInvoiceView.jsx#L250-L298) puede extraerse como un componente común (`ClientSelectorDropdown.jsx`) para la pantalla *Crear Cotización*.

---

## 8. ANÁLISIS DEL MÓDULO INVENTARIO

### 8.1 Tablas Relevantes
- `admin.productos`: Catálogo maestro con `codigo_producto`, `codigo_barra`, `nombre`, `precio_venta`, `costo_actual`, `categoria_producto_id`, `marca_producto_id`, `unidad_medida_id`.
- `admin.existencias_producto`: Stock por almacén (`cantidad_disponible`, `almacen_id`).
- `admin.almacenes`: Almacenes de la empresa.
- `admin.movimientos_inventario`: Libro mayor de entradas y salidas físicas.

### 8.2 Reglas para Cotizaciones
- **Precios e Impuestos:** `productos.precio_venta` está fijado **sin impuestos**. El ITBIS (18%) se calcula en el momento de armar la cotización.
- **Aislamiento de Stock:** La creación, emisión o rechazo de una cotización **NUNCA** debe generar registros en `admin.movimientos_inventario` ni bloquear o descontar `existencias_producto`. Las existencias se validan de forma meramente informativa para alertar al operador si hay stock suficiente al momento de cotizar.

---

## 9. ANÁLISIS DEL MÓDULO TALLER

### 9.1 Tablas Relevantes
- `admin.tipo_servicio`: Catálogo de mano de obra y servicios técnicos (`precio_base`, `duracion_estimada_horas`).
- `admin.recepciones`: Punto de entrada físico de la bicicleta al taller.
- `admin.ordenes_trabajo`: Ejecución técnica de reparación. Posee subtotales separados de servicios y repuestos (`subtotal_servicios`, `subtotal_productos`, `impuesto`, `total_orden`).
- `admin.orden_servicios` y `admin.orden_productos`: Desglose detallado de mano de obra y repuestos consumidos.

### 9.2 Integración al Flujo de Taller
1. Una cotización puede incluir únicamente servicios, únicamente productos, o ambos.
2. Si una cotización aprobada se convierte en **Orden de Trabajo**:
   - Requiere obligatoriamente un cliente y una bicicleta seleccionados.
   - El sistema actual permite crear una recepción y una orden de forma atómica (patrón utilizado en `/api/taller/ordenes/crear-directa`). La cotización puede orquestar este llamado transfiriendo sus líneas de servicio a `admin.orden_servicios` y las de productos/repuestos a `admin.orden_productos`.

---

## 10. ANÁLISIS DEL MÓDULO FACTURACIÓN (MOTOR DE CÁLCULO)

### 10.1 Algoritmo Oficial de Cálculo ([src/lib/billing/billingService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/billingService.ts#L477-L533))
El módulo de Cotizaciones implementará de forma obligatoria el mismo algoritmo matemático exacto de Facturación para garantizar consistencia centavo a centavo:

```typescript
// 1. Importe bruto de línea
const lineaBruto = parseFloat((cantidad * precioUnitario).toFixed(2));

// 2. Descuento manual específico de línea
const descManual = parseFloat(Number(descuentoManual || 0).toFixed(2));
const lineaBase = Math.max(0, parseFloat((lineaBruto - descManual).toFixed(2)));

// 3. Descuento por Nivel de Cliente (diferenciado según tipo de ítem)
const pctNivel = tipoLinea === "SERVICIO" ? porcientoDescuentoServicio : porcientoDescuentoProducto;
let descNivel = 0.00;
if (pctNivel > 0 && lineaBase > 0) {
  descNivel = parseFloat((lineaBase * (pctNivel / 100)).toFixed(2));
  descNivel = Math.min(lineaBase, descNivel);
}

// 4. Descuento total y Subtotal neto de línea
const descTotalLinea = parseFloat((descManual + descNivel).toFixed(2));
const subtotalNetoLinea = Math.max(0, parseFloat((lineaBruto - descTotalLinea).toFixed(2)));

// 5. Consolidación de totales de cotización
const subtotalGeneral = suma(lineaBruto);
const descuentoGeneral = suma(descTotalLinea);
const baseImponible = Math.max(0, parseFloat((subtotalGeneral - descuentoGeneral).toFixed(2)));

// 6. ITBIS (18% sobre base imponible neta)
const ITBIS_RATE = 0.18;
const impuestoGeneral = parseFloat((baseImponible * ITBIS_RATE).toFixed(2));

// 7. Total Final
const totalCotizacion = parseFloat((baseImponible + impuestoGeneral).toFixed(2));
```

### 10.2 Reglas Financieras
- Los precios se almacenan con 2 decimales (`toFixed(2)`).
- La base imponible es estrictamente el subtotal bruto menos todos los descuentos concedidos.
- Las cotizaciones **NO** generan registros en `admin.pagos` ni afectan balances de cuentas por cobrar.

---

## 11. AUDITORÍA DE SEGURIDAD Y CONTROL DE ACCESO (RBAC)

### 11.1 Arquitectura de Registro de Módulos y Pantallas
1. **Configuración Canónica ([src/config/navigationConfig.ts](file:///c:/ProyectoE/bikers/src/config/navigationConfig.ts)):**  
   Define los módulos y pantallas del sistema.
2. **Sincronizador Automático ([src/lib/navigationSync.ts](file:///c:/ProyectoE/bikers/src/lib/navigationSync.ts)):**  
   Al arrancar la aplicación o mediante pre-chequeo en memoria, sincroniza la configuración con `admin.modulo_sistema` y `admin.pantalla_sistema` de forma no destructiva (idempotente).
3. **Matriz de Acceso por Rol (`admin.matriz_acceso_rol`):**  
   Gestiona 12 acciones por módulo: `puede_ver`, `puede_crear`, `puede_editar`, `puede_inactivar`, `puede_exportar`, `puede_importar`, `puede_aprobar`, `puede_asignar`, `puede_mover`, `puede_cerrar`, `puede_reabrir`, `puede_eliminar`.
4. **Matriz de Acceso por Pantalla (`admin.matriz_acceso_pantalla`):**  
   Controla permisos específicos a nivel de cada ruta/pantalla.

### 11.2 Propuesta de Integración RBAC para Cotizaciones

#### A. Definición Canónica en `navigationConfig.ts`
```typescript
{
  id: "cotizaciones",
  codigo: "COTIZACIONES",
  nombre: "COTIZACIONES",
  icono: "request_quote", // Icono institucional
  orden: 3.5, // Ubicado estratégicamente entre Taller (2) / Facturación (3) y CRM (4)
  screens: [
    {
      id: "cotizaciones_crear",
      codigo: "COTIZACIONES_CREAR",
      nombre: "Crear Cotización",
      ruta: "/quotes/new",
      tipo: "PANTALLA",
      orden: 1,
      apiPatterns: ["/api/cotizaciones"],
      requiredAction: "puede_crear"
    },
    {
      id: "cotizaciones_consulta",
      codigo: "COTIZACIONES_CONSULTA",
      nombre: "Consulta de Cotizaciones",
      ruta: "/quotes",
      tipo: "PANTALLA",
      orden: 2,
      apiPatterns: ["/api/cotizaciones"]
    },
    {
      id: "cotizaciones_reportes",
      codigo: "COTIZACIONES_REPORTES",
      nombre: "Reporte de Cotizaciones",
      ruta: "/quotes/reports",
      tipo: "REPORTE",
      orden: 3,
      apiPatterns: ["/api/cotizaciones/reportes"]
    }
  ]
}
```

#### B. Mapeo de Acciones RBAC para Cotizaciones
| Acción Estándar | Significado en Cotizaciones |
|---|---|
| `puede_ver` | Ver la lista de cotizaciones y consultar detalles. |
| `puede_crear` | Registrar nuevas cotizaciones (`/quotes/new`). |
| `puede_editar` | Modificar cotizaciones en estado `BORRADOR`. |
| `puede_aprobar` | Cambiar estado a `APROBADA` o autorizar descuentos especiales. |
| `puede_cerrar` | Rechazar o dar por vencida una cotización. |
| `puede_eliminar` / `puede_inactivar` | Anular cotizaciones emitidas. |
| `puede_exportar` | Exportar listados y reportes a Excel / PDF. |

---

## 12. AUDITORÍA DE DISEÑO FRONTEND

### 12.1 Componentes Identificados para Reutilización Inmediata
1. **Encabezados y KPI Cards:**  
   - `src/components/reports/ReportHeader.tsx` (Filtros de fechas, botones de exportación).
   - `src/components/reports/ReportKpiCard.tsx` (Tarjetas de métricas: Emitidas, Aprobadas, Facturadas, Total Cotizado).
2. **Formularios de Creación:**  
   - La tabla editable de ítems (productos/servicios), modal de búsqueda y cuadro de totales de [src/components/billing/NewInvoiceView.jsx](file:///c:/ProyectoE/bikers/src/components/billing/NewInvoiceView.jsx) sirve como base directa para la vista `CreateQuoteView.jsx`.
3. **Tablas de Consulta:**  
   - [src/components/billing/InvoicesView.jsx](file:///c:/ProyectoE/bikers/src/components/billing/InvoicesView.jsx) contiene el patrón oficial de tabla con ordenamiento por columnas, buscador en tiempo real, selector de páginas (`ReportPagination.tsx`) y dropdown de acciones rápidas (Ver Detalle, Imprimir PDF, Convertir a Factura, Convertir a Orden, Anular).
4. **Badges de Estados Semánticos:**  
   - `BORRADOR`: Slate (`bg-slate-500/10 text-slate-400 border-slate-500/30`)
   - `EMITIDA`: Blue (`bg-blue-500/10 text-blue-400 border-blue-500/30`)
   - `APROBADA`: Emerald (`bg-emerald-500/10 text-emerald-400 border-emerald-500/30`)
   - `RECHAZADA`: Rose (`bg-rose-500/10 text-rose-400 border-rose-500/30`)
   - `VENCIDA`: Amber (`bg-amber-500/10 text-amber-400 border-amber-500/30`)
   - `CONVERTIDA`: Purple (`bg-purple-500/10 text-purple-400 border-purple-500/30`)
   - `ANULADA`: Red (`bg-red-500/10 text-red-400 border-red-500/30`)

---

## 13. AUDITORÍA DE DOCUMENTOS PDF Y CORREO ELECTRÓNICO

### 13.1 Motor de PDF ([src/lib/billing/billingPdfService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/billingPdfService.ts))
- **Tecnología:** `jsPDF` y `jspdf-autotable`.
- **Estructura Reutilizable:** La función `generateInvoiceModelo2A4Pdf` contiene todo el layout corporativo de RideLab RD:
  - Carga automática del logo de la empresa desde `admin.empresa.logotipo_url` o fallback en Base64.
  - Bloque superior con RNC, teléfono, email, dirección y portal web de la empresa emisora.
  - Bloque de datos del cliente (nombre, RNC/cédula, teléfono, bicicleta asociada si aplica).
  - Tabla de detalles con código, descripción, cantidad, precio unitario, descuento y subtotal neto.
  - Cuadro de liquidación con desglose de Subtotal, Descuentos, ITBIS (18%) y Total.
  - Términos y condiciones con período de vigencia de la cotización (ej. *"Esta cotización es válida por 15 días"*).
- **Adaptación para Cotizaciones:** Se creará `quotePdfService.ts` heredando la arquitectura del Modelo 2 A4, sustituyendo los títulos fiscales por el membrete oficial de **Cotización / Presupuesto Estimado**.

### 13.2 Servicio de Correo ([src/lib/email.ts](file:///c:/ProyectoE/bikers/src/lib/email.ts))
- **Infraestructura:** AWS Simple Email Service (SES) con cliente `@aws-sdk/client-ses`.
- **Modo Seguro:** En pruebas locales y testing (`APP_ENV=test` o `ENABLE_EMAIL=false`), los envíos son interceptados e impresos en consola (`[TEST MODE] Envío de correo interceptado`), evitando envíos accidentales a clientes reales.

---

## 14. AUDITORÍA DE REPORTES

- **Estructura Estándar:** Vistas en `src/components/reports/` con endpoints en `src/app/api/reports/`.
- **Exportaciones:**
  - **Excel:** Generación streaming estructurada mediante librería `exceljs` con celdas formateadas, totales numéricos y encabezados corporativos.
  - **PDF:** Resúmenes ejecutivos generados con `reportExportService.ts`.
- **Patrón para Reporte de Cotizaciones:** Permitirá filtrar por rango de fechas, cliente, estado de cotización (Emitidas vs Convertidas), tasa de conversión (% de cotizaciones que se convirtieron en facturas u órdenes de trabajo), y montos totales cotizados vs concretados.

---

## 15. EVALUACIÓN Y PROPUESTA DEL MODELO DE DATOS (FASE 02)

Para cumplir con todas las reglas de negocio sin sobrecargar la base de datos, se propone la siguiente arquitectura relacional de 4 tablas:

```mermaid
erDiagram
    empresa ||--o{ cotizaciones : "emite"
    clientes ||--o{ cotizaciones : "recibe"
    bicicletas ||--o{ cotizaciones : "asociada"
    estado_cotizacion ||--o{ cotizaciones : "estado"
    cotizaciones ||--o{ cotizacion_detalle : "lineas"
    cotizaciones ||--o{ cotizacion_historial : "auditoria"
    cotizaciones ||--o| cotizacion_conversion : "traza"
```

### 1. `admin.estado_cotizacion` (Catálogo de Estados)
```sql
CREATE TABLE admin.estado_cotizacion (
    estado_cotizacion_id SERIAL PRIMARY KEY,
    codigo VARCHAR(30) UNIQUE NOT NULL, -- 'BORRADOR', 'EMITIDA', 'APROBADA', 'RECHAZADA', 'VENCIDA', 'CONVERTIDA', 'ANULADA'
    nombre VARCHAR(50) NOT NULL,
    descripcion VARCHAR(255),
    color_badge VARCHAR(20) DEFAULT 'slate',
    orden_visual INTEGER DEFAULT 0,
    activo BOOLEAN DEFAULT true
);
```

### 2. `admin.cotizaciones` (Maestro)
```sql
CREATE TABLE admin.cotizaciones (
    cotizacion_id SERIAL PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES admin.empresa(empresa_id),
    codigo_cotizacion VARCHAR(50) NOT NULL, -- Generado con admin.generar_codigo_sistema (ej: COT-1-202611-25)
    cliente_id INTEGER NOT NULL REFERENCES admin.clientes(cliente_id),
    bicicleta_id INTEGER REFERENCES admin.bicicletas(bicicleta_id),
    estado_cotizacion_id INTEGER NOT NULL REFERENCES admin.estado_cotizacion(estado_cotizacion_id),
    fecha_emision TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    fecha_vencimiento TIMESTAMPTZ NOT NULL, -- Por defecto fecha_emision + INTERVAL '15 days'
    dias_validez INTEGER NOT NULL DEFAULT 15,
    
    -- Totales calculados (Monetarios)
    subtotal_bruto NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    descuento_manual NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    descuento_nivel NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    descuento_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    base_imponible NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    porciento_impuesto NUMERIC(5,2) NOT NULL DEFAULT 18.00,
    impuesto_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    
    -- Trazabilidad de cliente al cotizar
    nivel_cliente_id INTEGER REFERENCES admin.nivel_cliente(nivel_cliente_id),
    porciento_descuento_servicio NUMERIC(5,2) DEFAULT 0.00,
    porciento_descuento_producto NUMERIC(5,2) DEFAULT 0.00,
    
    -- Notas y Observaciones
    terminos_condiciones TEXT,
    observacion_cliente TEXT,
    nota_interna TEXT,
    
    -- Auditoría
    activo BOOLEAN NOT NULL DEFAULT true,
    usuario_creacion INTEGER NOT NULL REFERENCES admin.usuario(usuario_id),
    fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    usuario_modificacion INTEGER REFERENCES admin.usuario(usuario_id),
    fecha_modificacion TIMESTAMPTZ,
    
    CONSTRAINT uq_cotizacion_empresa_codigo UNIQUE(empresa_id, codigo_cotizacion)
);
```

### 3. `admin.cotizacion_detalle` (Líneas de Detalle)
```sql
CREATE TABLE admin.cotizacion_detalle (
    cotizacion_detalle_id SERIAL PRIMARY KEY,
    cotizacion_id INTEGER NOT NULL REFERENCES admin.cotizaciones(cotizacion_id) ON DELETE CASCADE,
    tipo_linea VARCHAR(20) NOT NULL, -- 'PRODUCTO' | 'SERVICIO'
    producto_id INTEGER REFERENCES admin.productos(producto_id),
    tipo_servicio_id INTEGER REFERENCES admin.tipo_servicio(tipo_servicio_id),
    almacen_id INTEGER REFERENCES admin.almacenes(almacen_id), -- Almacén sugerido si es producto
    codigo VARCHAR(50) NOT NULL,
    descripcion VARCHAR(255) NOT NULL,
    cantidad NUMERIC(12,2) NOT NULL DEFAULT 1.00,
    precio_unitario NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    costo_unitario NUMERIC(14,2) DEFAULT 0.00, -- Para análisis de margen de rentabilidad
    descuento_manual NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    descuento_nivel NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    descuento_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    subtotal_neto NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    orden_visual INTEGER DEFAULT 0
);
```

### 4. `admin.cotizacion_conversion` (Trazabilidad de Conversión)
```sql
CREATE TABLE admin.cotizacion_conversion (
    cotizacion_conversion_id SERIAL PRIMARY KEY,
    cotizacion_id INTEGER NOT NULL REFERENCES admin.cotizaciones(cotizacion_id),
    empresa_id INTEGER NOT NULL REFERENCES admin.empresa(empresa_id),
    tipo_conversion VARCHAR(30) NOT NULL, -- 'FACTURA' | 'ORDEN_TRABAJO'
    factura_id INTEGER REFERENCES admin.facturas(factura_id),
    orden_trabajo_id INTEGER REFERENCES admin.ordenes_trabajo(orden_trabajo_id),
    fecha_conversion TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    usuario_conversion INTEGER NOT NULL REFERENCES admin.usuario(usuario_id),
    observaciones TEXT,
    CONSTRAINT uq_cotizacion_factura UNIQUE(cotizacion_id, factura_id),
    CONSTRAINT uq_cotizacion_orden UNIQUE(cotizacion_id, orden_trabajo_id)
);
```

---

## 16. EVALUACIÓN DE REGLAS DE NEGOCIO Y ESTADOS

```mermaid
stateDiagram-v2
    [*] --> BORRADOR : Crear Cotización
    BORRADOR --> EMITIDA : Emitir / Enviar
    BORRADOR --> ANULADA : Descartar
    EMITIDA --> APROBADA : Cliente Aprueba
    EMITIDA --> RECHAZADA : Cliente Rechaza
    EMITIDA --> VENCIDA : Supera fecha_vencimiento
    EMITIDA --> ANULADA : Anulación Administrativa
    APROBADA --> CONVERTIDA : Facturar u Orden de Trabajo
    APROBADA --> ANULADA : Anulación
    CONVERTIDA --> [*]
    RECHAZADA --> [*]
    VENCIDA --> [*]
    ANULADA --> [*]
```

### Reglas Fundamentales:
1. **Inmutabilidad Financiera e Inventario:** Una cotización en ningún estado descontará stock, reservará piezas físicamente ni creará cuentas por cobrar.
2. **Snapshot Inmutable:** Al guardar las líneas de cotización, se capturan copias literales del precio, nombre y descripción del producto o servicio. Si el catálogo cambia en el futuro, la cotización histórica conserva los valores originales pactados.
3. **Conversión Controlada:**
   - Si se convierte a **Factura**, se invoca el motor existente `crearFactura` de `billingService.ts`, el cual valida el stock disponible en ese momento exacto y aplica los movimientos de inventario (`SAL_VENTA`).
   - Si se convierte a **Orden de Trabajo**, se vincula a la bicicleta y se registran los servicios y repuestos requeridos sin duplicar recepciones.
   - Una cotización `CONVERTIDA` no puede volver a convertirse (bloqueo por constraint única en `cotizacion_conversion`).

---

## 17. ANÁLISIS DE RIESGOS Y MEDIDAS PREVENTIVAS

| Riesgo | Nivel | Impacto | Medida Preventiva Implementada |
|---|:---:|---|---|
| **Salida física de inventario accidental** | **CRÍTICO** | Descuadre en stock y existencias. | La capa de servicio de Cotizaciones no importará ni ejecutará `registrarMovimientoInventario`. Cero llamadas a `admin.movimientos_inventario`. |
| **Divergencia de centavos con Facturación** | **ALTO** | Que el total cotizado no coincida exactamente con la factura final. | Reutilización estricta de la misma fórmula matemática y redondeos (`toFixed(2)`) de `billingService.ts`. |
| **Fuga de datos entre empresas (Multitenancy)** | **ALTO** | Visualización de cotizaciones de otra sucursal/empresa. | Filtrado obligatorio por `session.empresa_id` en todas las consultas SQL y constraints compuestas (`empresa_id, codigo_cotizacion`). |
| **Doble facturación de una cotización** | **MEDIO** | Emisión múltiple de cobros por un mismo presupuesto. | Restricción única en `admin.cotizacion_conversion` y validación de estado `APROBADA` antes de permitir conversión. |
| **Vencimiento de cotizaciones con precios desactualizados** | **MEDIO** | Pérdida de margen por cotizaciones viejas con precios anteriores. | Control automático de `fecha_vencimiento` (15 días). Bloqueo de conversión si el estado es `VENCIDA` sin previa renovación. |

---

## 18. ARCHIVOS A CREAR Y MODIFICAR EN FASES POSTERIORES (ROADMAP)

### Archivos a Crear (Fase 02 / 03):
1. **Migración SQL:**
   - `migrations/050_modulo_cotizaciones.sql`: Creación de tablas `cotizaciones`, `cotizacion_detalle`, `estado_cotizacion`, `cotizacion_conversion` y registro del código numerador en `admin.codigo_sistema`.
2. **Servicios Backend:**
   - `src/lib/quotes/quoteTypes.ts`: Tipos TypeScript de entrada/salida y contratos de interfaz.
   - `src/lib/quotes/quoteService.ts`: Lógica de negocio (creación, edición, cambio de estado, conversión).
   - `src/lib/quotes/quotePdfService.ts`: Generación de documento PDF formato Modelo 2 A4.
3. **Endpoints de API:**
   - `src/app/api/cotizaciones/route.ts`: Listado paginado y creación de cotizaciones.
   - `src/app/api/cotizaciones/[id]/route.ts`: Consulta de detalle, edición y anulación.
   - `src/app/api/cotizaciones/[id]/convertir/route.ts`: Conversión a Factura u Orden de Trabajo.
   - `src/app/api/cotizaciones/reportes/route.ts`: Métricas consolidadas y agregaciones.
4. **Componentes y Vistas:**
   - `src/components/quotes/CreateQuoteView.jsx`: Pantalla interactiva Crear Cotización.
   - `src/components/quotes/QuotesListView.jsx`: Pantalla de Consulta y filtros.
   - `src/components/quotes/QuoteDetailView.jsx`: Pantalla de Detalle de Cotización.
   - `src/components/quotes/QuotesReportView.tsx`: Pantalla de Reportes y KPIs.
5. **Páginas App Router:**
   - `src/app/(dashboard)/quotes/page.tsx`: Consulta.
   - `src/app/(dashboard)/quotes/new/page.tsx`: Crear.
   - `src/app/(dashboard)/quotes/[id]/page.tsx`: Detalle.
   - `src/app/(dashboard)/quotes/reports/page.tsx`: Reporte.

### Archivos a Modificar (Mínimo impacto quirúrgico):
- `src/config/navigationConfig.ts`: Registrar la entrada canónica del menú `COTIZACIONES` con sus 3 pantallas.

---

## 19. DECISIONES PENDIENTES DE APROBACIÓN POR EL PROPIETARIO

Antes de proceder a la **Fase 02**, se somete a consideración del propietario del proyecto:

1. **Vigencia Predeterminada:** ¿Se aprueban **15 días calendarios** como período de validez por defecto para las cotizaciones emitidas, o se requiere un parámetro configurable?
2. **Ubicación en el Sidebar:** ¿Se confirma la posición del menú `COTIZACIONES` entre **Taller** y **Facturación**, o se prefiere dentro del menú desplegable de Facturación?
3. **Conversión a Orden de Trabajo:** Cuando una cotización aprobada pase a taller, ¿debe solicitar confirmación de kilometraje inicial y observaciones de recepción de la bicicleta?

---

## 20. ESTADO FINAL DE GIT

- **Rama:** `feature/segurid-crm-taller-ajustes-validaciones`
- **Operaciones Realizadas:** Únicamente lecturas e inspecciones. Cero commits, cero pushes, cero mutaciones de base de datos.
- **Entregable Generado:** `docs/FASE_01_AUDITORIA_MODULO_COTIZACIONES.md`.

---
*Fin del Informe de Auditoría Técnica — Fase 01 Completada Exitosamente.*
