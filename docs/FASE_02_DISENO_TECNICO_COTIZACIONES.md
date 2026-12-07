# FASE 02 — DISEÑO TÉCNICO, MIGRACIONES Y CONTRATOS DE DATOS
## MÓDULO DE COTIZACIONES — SISTEMA BIKERS / RIDELAB RD

**Fecha de Emisión:** 30 de Noviembre de 2026  
**Autor:** Arquitecto Senior de Software  
**Sistema:** RideLab RD (Bikers' Fort Core)  
**Ambiente:** Diseño para PostgreSQL 18 / Next.js 16 (Turbopack) / TypeScript  
**Documento Previo Obligatorio:** `docs/FASE_01_AUDITORIA_MODULO_COTIZACIONES.md`  
**Estado de Ejecución:** **DISEÑO Y SCRIPTS PREPARADOS — NINGÚN SCRIPT EJECUTADO**

---

## 1. RESUMEN EJECUTIVO Y ALCANCE DE LA FASE 02

En cumplimiento estricto de las decisiones funcionales aprobadas por el propietario del proyecto, se ha completado el **Diseño Técnico Definitivo**, los **Contratos de Datos e Interfaces TypeScript**, y los **Scripts Oficiales de Migración y Rollback** para el módulo **Cotizaciones**.

### Decisiones de Arquitectura Consolidadas:
1. **Ciclo de Vigencia Dinámico:** 15 días calendario por defecto calculados a partir de la fecha de emisión efectiva (`fecha_emision` con zona horaria `America/Santo_Domingo`), permitiendo ajuste manual durante la preparación del borrador.
2. **Ubicación en el Sidebar y Orden Canónico:** Módulo independiente de primer nivel ubicado entre Taller y Facturación con orden entero `orden = 3` (reordenando la jerarquía para respetar el tipo de dato `INTEGER` de `admin.modulo_sistema.orden`).
3. **Bicicleta Opcional vs. Obligatoria:** Opcional al crear una cotización; estrictamente obligatoria al convertirla en Orden de Trabajo.
4. **Respeto a Validaciones de Taller:** Kilometraje y observaciones de recepción adoptan las reglas existentes de `receptionOrderService.ts` sin introducir restricciones forzadas.
5. **Cero Afectación Financiera o de Inventario:** Aislamiento absoluto de stock (`admin.existencias_producto`), libro de movimientos (`admin.movimientos_inventario`), cobros (`admin.pagos`) y cuentas por cobrar.

> [!IMPORTANT]
> **DECLARACIÓN DE NO EJECUCIÓN:**  
> Se confirma expresamente que **ningún script SQL ha sido ejecutado**. La base de datos local `bikers_dbtest` y el entorno de producción permanecen intactos. Los archivos generados se presentan para revisión y aprobación previa.

---

## 2. VERIFICACIÓN DEL AMBIENTE Y SECUENCIA DE MIGRACIONES

### 2.1 Verificación de Entorno Local
- **Base de Datos Conectada:** `bikers_dbtest` (verificado vía `current_database()`).
- **Host y Puerto:** `127.0.0.1:5432` (PostgreSQL 18.6 x64).
- **Usuario:** `bikers_test`.
- **Rama Git Actual:** `feature/segurid-crm-taller-ajustes-validaciones`.
- **Estado de Git:** Limpio de modificaciones sobre archivos de código fuente.

### 2.2 Secuencia de Migraciones y Siguiente Número Disponible
Se inspeccionaron los últimos archivos de migración en el directorio `migrations/`:
- `047_usuario_rol_adicional_sequence_and_constraints.sql`
- `048_nivel_cliente_descuentos_diferenciados.sql`
- `049_relocate_client_levels_to_config.sql`

**Resultado:** El siguiente número correlativo libre y disponible es **`050`**.  
Se asigna el archivo: `migrations/050_modulo_cotizaciones.sql`.

---

## 3. DIAGRAMA ENTIDAD-RELACIÓN DEFINITIVO (MERMAID)

```mermaid
erDiagram
    empresa ||--o{ cotizaciones : "emite"
    clientes ||--o{ cotizaciones : "solicita"
    bicicletas ||--o{ cotizaciones : "asocia_opcional"
    estado_cotizacion ||--o{ cotizaciones : "estado_actual"
    nivel_cliente ||--o{ cotizaciones : "descuento_aplicado"
    
    cotizaciones ||--o{ cotizacion_detalle : "contiene_lineas"
    productos ||--o{ cotizacion_detalle : "cotiza_producto"
    tipo_servicio ||--o{ cotizacion_detalle : "cotiza_servicio"
    almacenes ||--o{ cotizacion_detalle : "almacen_sugerido"
    
    cotizaciones ||--o{ cotizacion_historial : "bitacora_eventos"
    usuario ||--o{ cotizacion_historial : "usuario_accion"
    
    cotizaciones ||--o| cotizacion_conversion : "traza_conversion_unica"
    facturas ||--o| cotizacion_conversion : "factura_generada"
    ordenes_trabajo ||--o| cotizacion_conversion : "orden_generada"
    usuario ||--o{ cotizacion_conversion : "usuario_conversion"
```

---

## 4. DICCIONARIO DE DATOS COMPLETO (5 TABLAS)

### 4.1 Tabla: `admin.estado_cotizacion`
Catálogo de estados de ciclo de vida. Evita dependencias de IDs numéricos mediante el uso de códigos mnemotécnicos únicos.

| Columna | Tipo de Dato | Nulo | Default | Descripción |
|---|---|:---:|---|---|
| `estado_cotizacion_id` | `SERIAL` | NO | `nextval(...)` | Clave primaria. |
| `codigo` | `VARCHAR(30)` | NO | none | Código único inmutable (`BORRADOR`, `EMITIDA`, etc.). |
| `nombre` | `VARCHAR(50)` | NO | none | Nombre legible para la interfaz de usuario. |
| `descripcion` | `VARCHAR(255)` | SÍ | none | Explicación del estado en el flujo operativo. |
| `color_badge` | `VARCHAR(20)` | SÍ | `'slate'` | Color semántico Tailwind para badges visuales. |
| `orden_visual` | `INTEGER` | NO | `0` | Secuencia de presentación en filtros. |
| `activo` | `BOOLEAN` | NO | `true` | Indicador de disponibilidad operativa. |
| `fecha_creacion` | `TIMESTAMPTZ` | NO | `clock_timestamp()` | Fecha de registro del estado. |

**Constraints:**
- `PRIMARY KEY (estado_cotizacion_id)`
- `UNIQUE (codigo)`

---

### 4.2 Tabla: `admin.cotizaciones`
Cabecera maestra que preserva los datos comerciales, snapshot de partes interesadas y control estricto de vigencia.

| Columna | Tipo de Dato | Nulo | Default | Descripción |
|---|---|:---:|---|---|
| `cotizacion_id` | `SERIAL` | NO | `nextval(...)` | Clave primaria autoincremental. |
| `empresa_id` | `INTEGER` | NO | none | FK hacia `admin.empresa(empresa_id)`. |
| `codigo_cotizacion` | `VARCHAR(50)` | SÍ | none | Código oficial generado al emitir (ej: `COT-1-202611-25`). Nulo en borrador. |
| `cliente_id` | `INTEGER` | NO | none | FK hacia `admin.clientes(cliente_id)`. |
| `bicicleta_id` | `INTEGER` | SÍ | none | FK hacia `admin.bicicletas(bicicleta_id)`. Opcional en cotización. |
| `estado_cotizacion_id` | `INTEGER` | NO | none | FK hacia `admin.estado_cotizacion(estado_cotizacion_id)`. |
| `fecha_emision` | `TIMESTAMPTZ` | SÍ | none | Fecha/hora formal de emisión (NULL mientras sea BORRADOR). |
| `fecha_vencimiento` | `TIMESTAMPTZ` | SÍ | none | Fecha/hora de expiración comercial (NULL en BORRADOR). |
| `dias_vigencia` | `INTEGER` | NO | `15` | Días de validez desde la emisión (1 a 180 días). |
| `subtotal_bruto` | `NUMERIC(14,2)` | NO | `0.00` | Suma de importes brutos (`cantidad * precio_unitario`). |
| `descuento_manual` | `NUMERIC(14,2)` | NO | `0.00` | Suma de descuentos manuales otorgados a líneas. |
| `descuento_nivel` | `NUMERIC(14,2)` | NO | `0.00` | Suma de descuentos por nivel de cliente aplicados. |
| `descuento_total` | `NUMERIC(14,2)` | NO | `0.00` | Total de descuentos concedidos (`manual + nivel`). |
| `base_imponible` | `NUMERIC(14,2)` | NO | `0.00` | Base neta para cálculo de ITBIS (`subtotal_bruto - descuento_total`). |
| `porciento_impuesto` | `NUMERIC(5,2)` | NO | `18.00` | Tasa de ITBIS legal aplicable (18.00%). |
| `impuesto_total` | `NUMERIC(14,2)` | NO | `0.00` | ITBIS calculado (`base_imponible * 0.18`). |
| `total` | `NUMERIC(14,2)` | NO | `0.00` | Importe neto total cotizado (`base_imponible + impuesto_total`). |
| `nivel_cliente_id` | `INTEGER` | SÍ | none | FK hacia `admin.nivel_cliente(nivel_cliente_id)`. |
| `porciento_descuento_servicio` | `NUMERIC(5,2)` | SÍ | `0.00` | % de descuento por nivel en servicios vigente al cotizar. |
| `porciento_descuento_producto` | `NUMERIC(5,2)` | SÍ | `0.00` | % de descuento por nivel en productos vigente al cotizar. |
| `snapshot_cliente` | `JSONB` | SÍ | none | Copia inmutable de datos fiscales y contacto del cliente al emitir. |
| `snapshot_empresa` | `JSONB` | SÍ | none | Copia inmutable de datos corporativos de la empresa al emitir. |
| `terminos_condiciones` | `TEXT` | SÍ | none | Cláusulas de validez, formas de pago y garantías impresas en PDF. |
| `observaciones_cliente` | `TEXT` | SÍ | none | Notas visibles en el presupuesto entregado al cliente. |
| `nota_interna` | `TEXT` | SÍ | none | Anotaciones privadas de uso exclusivo para el personal del taller/tienda. |
| `activo` | `BOOLEAN` | NO | `true` | Indicador de borrado lógico. |
| `usuario_creacion` | `INTEGER` | NO | none | FK hacia `admin.usuario(usuario_id)` creador. |
| `fecha_creacion` | `TIMESTAMPTZ` | NO | `clock_timestamp()` | Momento de apertura del registro. |
| `usuario_modificacion` | `INTEGER` | SÍ | none | FK hacia `admin.usuario(usuario_id)` que modificó. |
| `fecha_modificacion` | `TIMESTAMPTZ` | SÍ | none | Momento de última actualización. |

**Constraints:**
- `PRIMARY KEY (cotizacion_id)`
- `UNIQUE (empresa_id, codigo_cotizacion)`
- `CHECK (dias_vigencia > 0 AND dias_vigencia <= 180)`
- `CHECK (fecha_emision IS NULL OR fecha_vencimiento IS NULL OR fecha_vencimiento >= fecha_emision)`
- `CHECK (subtotal_bruto >= 0 AND descuento_manual >= 0 AND descuento_nivel >= 0 AND descuento_total >= 0 AND base_imponible >= 0 AND impuesto_total >= 0 AND total >= 0)`
- `CHECK (descuento_total <= subtotal_bruto)`

---

### 4.3 Tabla: `admin.cotizacion_detalle`
Partidas individuales cotizadas con separación conceptual de inventario y mano de obra.

| Columna | Tipo de Dato | Nulo | Default | Descripción |
|---|---|:---:|---|---|
| `cotizacion_detalle_id` | `SERIAL` | NO | `nextval(...)` | Clave primaria. |
| `cotizacion_id` | `INTEGER` | NO | none | FK hacia `admin.cotizaciones(cotizacion_id) ON DELETE CASCADE`. |
| `tipo_linea` | `VARCHAR(20)` | NO | none | `'PRODUCTO'` o `'SERVICIO'`. |
| `producto_id` | `INTEGER` | SÍ | none | FK hacia `admin.productos(producto_id)` (solo si es PRODUCTO). |
| `tipo_servicio_id` | `INTEGER` | SÍ | none | FK hacia `admin.tipo_servicio(tipo_servicio_id)` (solo si es SERVICIO). |
| `almacen_id` | `INTEGER` | SÍ | none | FK hacia `admin.almacenes(almacen_id)` sugerido (solo para productos). |
| `codigo` | `VARCHAR(50)` | NO | none | Código histórico snapshot del ítem al cotizar. |
| `descripcion` | `VARCHAR(255)` | NO | none | Descripción histórica snapshot del ítem al cotizar. |
| `cantidad` | `NUMERIC(12,2)` | NO | `1.00` | Unidades o fracciones cotizadas. |
| `precio_unitario` | `NUMERIC(14,2)` | NO | `0.00` | Precio sin impuestos vigente al cotizar. |
| `costo_unitario` | `NUMERIC(14,2)` | SÍ | `0.00` | Costo de adquisición de referencia (protegido por RBAC). |
| `importe_bruto` | `NUMERIC(14,2)` | NO | `0.00` | Importe bruto de línea (`cantidad * precio_unitario`). |
| `descuento_manual` | `NUMERIC(14,2)` | NO | `0.00` | Descuento específico manual de línea. |
| `descuento_nivel` | `NUMERIC(14,2)` | NO | `0.00` | Descuento proporcional por nivel de cliente. |
| `descuento_total` | `NUMERIC(14,2)` | NO | `0.00` | Descuento total de la línea (`manual + nivel`). |
| `subtotal_neto` | `NUMERIC(14,2)` | NO | `0.00` | Importe neto de línea (`importe_bruto - descuento_total`). |
| `orden_visual` | `INTEGER` | NO | `0` | Orden de renglón en pantalla y PDF. |

**Constraints:**
- `PRIMARY KEY (cotizacion_detalle_id)`
- `CHECK (tipo_linea IN ('PRODUCTO', 'SERVICIO'))`
- `CHECK ((tipo_linea = 'PRODUCTO' AND producto_id IS NOT NULL AND tipo_servicio_id IS NULL) OR (tipo_linea = 'SERVICIO' AND tipo_servicio_id IS NOT NULL AND producto_id IS NULL AND almacen_id IS NULL))`
- `CHECK (cantidad > 0)`
- `CHECK (precio_unitario >= 0 AND costo_unitario >= 0)`
- `CHECK (importe_bruto >= 0)`
- `CHECK (descuento_manual >= 0 AND descuento_nivel >= 0 AND descuento_total >= 0 AND descuento_total <= importe_bruto)`
- `CHECK (subtotal_neto >= 0)`

---

### 4.4 Tabla: `admin.cotizacion_historial`
Bitácora de solo inserción (insert-only) para auditoría comercial y cumplimiento normativo.

| Columna | Tipo de Dato | Nulo | Default | Descripción |
|---|---|:---:|---|---|
| `cotizacion_historial_id` | `SERIAL` | NO | `nextval(...)` | Clave primaria. |
| `empresa_id` | `INTEGER` | NO | none | FK hacia `admin.empresa(empresa_id)`. |
| `cotizacion_id` | `INTEGER` | NO | none | FK hacia `admin.cotizaciones(cotizacion_id) ON DELETE CASCADE`. |
| `estado_anterior_id` | `INTEGER` | SÍ | none | FK hacia `admin.estado_cotizacion` anterior. |
| `estado_nuevo_id` | `INTEGER` | NO | none | FK hacia `admin.estado_cotizacion` resultante. |
| `tipo_evento` | `VARCHAR(50)` | NO | none | Código del evento (`CREACION`, `EMISION`, `APROBACION`, etc.). |
| `usuario_id` | `INTEGER` | NO | none | FK hacia `admin.usuario(usuario_id)` responsable. |
| `fecha_evento` | `TIMESTAMPTZ` | NO | `clock_timestamp()` | Estampa de tiempo exacta. |
| `motivo` | `VARCHAR(255)` | SÍ | none | Justificación formal de la acción. |
| `observaciones` | `TEXT` | SÍ | none | Comentarios detallados. |
| `metadatos` | `JSONB` | SÍ | none | Resumen de diferencias o parámetros del evento. |

**Constraints:**
- `PRIMARY KEY (cotizacion_historial_id)`

---

### 4.5 Tabla: `admin.cotizacion_conversion`
Trazabilidad transaccional hacia documentos generados con garantía de conversión única.

| Columna | Tipo de Dato | Nulo | Default | Descripción |
|---|---|:---:|---|---|
| `cotizacion_conversion_id` | `SERIAL` | NO | `nextval(...)` | Clave primaria. |
| `empresa_id` | `INTEGER` | NO | none | FK hacia `admin.empresa(empresa_id)`. |
| `cotizacion_id` | `INTEGER` | NO | none | FK hacia `admin.cotizaciones(cotizacion_id)`. |
| `tipo_conversion` | `VARCHAR(30)` | NO | none | `'FACTURA'` o `'ORDEN_TRABAJO'`. |
| `factura_id` | `INTEGER` | SÍ | none | FK hacia `admin.facturas(factura_id)`. |
| `orden_trabajo_id` | `INTEGER` | SÍ | none | FK hacia `admin.ordenes_trabajo(orden_trabajo_id)`. |
| `usuario_conversion` | `INTEGER` | NO | none | FK hacia `admin.usuario(usuario_id)` que convirtió. |
| `fecha_conversion` | `TIMESTAMPTZ` | NO | `clock_timestamp()` | Momento exacto de conversión. |
| `observaciones` | `TEXT` | SÍ | none | Notas de la conversión. |

**Constraints:**
- `PRIMARY KEY (cotizacion_conversion_id)`
- `UNIQUE (cotizacion_id)` **(Garantiza una única conversión por cotización)**
- `UNIQUE (factura_id)` **(Garantiza que una factura no provenga de múltiples cotizaciones)**
- `UNIQUE (orden_trabajo_id)` **(Garantiza que una OT no provenga de múltiples cotizaciones)**
- `CHECK ((tipo_conversion = 'FACTURA' AND factura_id IS NOT NULL AND orden_trabajo_id IS NULL) OR (tipo_conversion = 'ORDEN_TRABAJO' AND orden_trabajo_id IS NOT NULL AND factura_id IS NULL))`

---

## 5. MATRIZ DE TRANSICIÓN DE ESTADOS Y REGLAS DE NEGOCIO

| Estado Origen | Estado Destino | Acción / Disparador | ¿Permite Edición? | Regla de Negocio / Restricción |
|---|---|---|:---:|---|
| *Nuevo* | **`BORRADOR`** | Guardar Borrador | SÍ | `codigo_cotizacion`, `fecha_emision` y `fecha_vencimiento` permanecen nulos. |
| `BORRADOR` | **`EMITIDA`** | Emitir formalmente | NO | Asigna `codigo_cotizacion` vía `admin.generar_codigo_sistema`, estampa `fecha_emision = NOW()`, calcula `fecha_vencimiento = fecha_emision + make_interval(days => dias_vigencia)` y guarda snapshots JSONB. |
| `BORRADOR` | **`ANULADA`** | Descartar Borrador | NO | Se cancela sin haber consumido número correlativo formal. |
| `EMITIDA` | **`APROBADA`** | Aprobación Cliente | NO | Registra aceptación del cliente. Habilita la opción de conversión a Factura o a OT. |
| `EMITIDA` | **`RECHAZADA`** | Rechazo Cliente | NO | Requiere registrar motivo de rechazo (precio, tiempo, etc.). No se puede convertir. |
| `EMITIDA` | **`VENCIDA`** | Expiración de Fecha | NO | La fecha actual supera `fecha_vencimiento`. Bloquea la conversión directa. Requiere duplicar en un nuevo borrador si se desea reactivar. |
| `EMITIDA` | **`ANULADA`** | Cancelación Admin | NO | Anulación con justificación administrativa registrada en `admin.cotizacion_historial`. |
| `APROBADA` | **`CONVERTIDA`** | Convertir a Factura u OT | NO | Ejecución atómica en `admin.cotizacion_conversion`. Impide cualquier modificación posterior. |
| `APROBADA` | **`ANULADA`** | Cancelación previa | NO | Solo si aún no ha sido convertida. |

---

## 6. MOTOR DE CÁLCULO Y CASOS DE PRUEBA DE EXACTITUD CENTAVO A CENTAVO

Para asegurar consistencia total con Facturación, se implementará una función pura en `src/lib/quotes/quoteCalculation.ts` que replica con precisión idéntica el algoritmo de [src/lib/billing/billingService.ts](file:///c:/ProyectoE/bikers/src/lib/billing/billingService.ts#L477-L533):

### Algoritmo Formal de Cálculo:
```typescript
export interface LineaCalculada {
  lineaBruto: number;
  descManual: number;
  descNivel: number;
  descTotal: number;
  subtotalNeto: number;
}

export function calcularTotalesCotizacion(params: {
  lineas: Array<{
    tipo_linea: "PRODUCTO" | "SERVICIO";
    cantidad: number;
    precio_unitario: number;
    descuento_manual?: number;
  }>;
  porcientoDescuentoServicio?: number;
  porcientoDescuentoProducto?: number;
  porcientoImpuesto?: number;
}) {
  const pctSrv = Math.min(100, Math.max(0, params.porcientoDescuentoServicio || 0));
  const pctPrd = Math.min(100, Math.max(0, params.porcientoDescuentoProducto || 0));
  const pctImp = params.porcientoImpuesto !== undefined ? params.porcientoImpuesto : 18.00;

  let subtotalBruto = 0;
  let descuentoManualTotal = 0;
  let descuentoNivelTotal = 0;

  const lineasCalculadas: LineaCalculada[] = [];

  for (const item of params.lineas) {
    const cant = Math.max(0, Number(item.cantidad || 0));
    const prec = Math.max(0, Number(item.precio_unitario || 0));
    const descMan = Math.max(0, Number(item.descuento_manual || 0));

    const lineaBruto = parseFloat((cant * prec).toFixed(2));
    const descManualVal = Math.min(lineaBruto, parseFloat(descMan.toFixed(2)));
    const baseTrasDescManual = Math.max(0, parseFloat((lineaBruto - descManualVal).toFixed(2)));

    const pctAplicable = item.tipo_linea === "SERVICIO" ? pctSrv : pctPrd;
    let descNivelVal = 0.00;
    if (pctAplicable > 0 && baseTrasDescManual > 0) {
      descNivelVal = parseFloat((baseTrasDescManual * (pctAplicable / 100)).toFixed(2));
      descNivelVal = Math.min(baseTrasDescManual, descNivelVal);
    }

    const descTotalVal = parseFloat((descManualVal + descNivelVal).toFixed(2));
    const subtotalNetoVal = Math.max(0, parseFloat((lineaBruto - descTotalVal).toFixed(2)));

    subtotalBruto += lineaBruto;
    descuentoManualTotal += descManualVal;
    descuentoNivelTotal += descNivelVal;

    lineasCalculadas.push({
      lineaBruto,
      descManual: descManualVal,
      descNivel: descNivelVal,
      descTotal: descTotalVal,
      subtotalNeto: subtotalNetoVal
    });
  }

  subtotalBruto = parseFloat(subtotalBruto.toFixed(2));
  descuentoManualTotal = parseFloat(descuentoManualTotal.toFixed(2));
  descuentoNivelTotal = parseFloat(descuentoNivelTotal.toFixed(2));
  const descuentoTotal = parseFloat((descuentoManualTotal + descuentoNivelTotal).toFixed(2));
  const baseImponible = Math.max(0, parseFloat((subtotalBruto - descuentoTotal).toFixed(2)));

  const impuestoTotal = parseFloat((baseImponible * (pctImp / 100)).toFixed(2));
  const total = parseFloat((baseImponible + impuestoTotal).toFixed(2));

  return {
    subtotalBruto,
    descuentoManualTotal,
    descuentoNivelTotal,
    descuentoTotal,
    baseImponible,
    porcientoImpuesto: pctImp,
    impuestoTotal,
    total,
    lineasCalculadas
  };
}
```

### Casos de Prueba de Verificación (Exactitud Demostrada):
1. **Caso Mixto (Producto + Servicio) con Nivel de Cliente (10% Servicio, 5% Producto):**
   - Línea 1 (Servicio): 1 Mantenimiento General @ RD$ 2,500.00. Descuento manual = 0.
     - `lineaBruto`: 2,500.00
     - `descNivel` (10%): 250.00
     - `subtotalNeto`: 2,250.00
   - Línea 2 (Producto): 2 Cadena Shimano @ RD$ 1,800.00 c/u = RD$ 3,600.00. Descuento manual = 100.00.
     - `lineaBruto`: 3,600.00
     - `descManual`: 100.00
     - Base restante: 3,500.00
     - `descNivel` (5% de 3,500): 175.00
     - `descTotal`: 275.00
     - `subtotalNeto`: 3,325.00
   - **Totales Consolidados:**
     - Subtotal Bruto: RD$ 6,100.00
     - Descuento Manual: RD$ 100.00
     - Descuento Nivel: RD$ 425.00
     - Descuento Total: RD$ 525.00
     - Base Imponible: RD$ 5,575.00
     - ITBIS (18% de 5,575.00): RD$ 1,003.50
     - Total Cotización: **RD$ 6,578.50**
   *(Este resultado replica con precisión milimétrica la liquidación generada en una factura directa en `billingService.ts`)*.

---

## 7. INTEGRACIÓN RBAC Y ORDEN DEL SIDEBAR

### 7.1 Reordenamiento Canónico de Módulos (`admin.modulo_sistema.orden`)
Dado que `admin.modulo_sistema.orden` es de tipo `INTEGER`, se define la siguiente secuencia entera para ubicar Cotizaciones formalmente entre Taller y Facturación:

| Módulo ID Canónico | Código de Módulo | Nombre | Orden Anterior | Nuevo Orden Canónico |
|---|---|---|:---:|:---:|
| `home` | `DASHBOARD` | HOME | 1 | **1** |
| `taller` | `TALLER` | TALLER | 2 | **2** |
| **`cotizaciones`** | **`COTIZACIONES`** | **COTIZACIONES** | *Nuevo* | **3** |
| `facturacion` | `FACTURACIÓN` | FACTURACIÓN | 3 | **4** |
| `crm` | `CRM` | CRM | 4 | **5** |
| `inventario` | `INVENTARIO` | INVENTARIO | 5 | **6** |
| `reportes` | `REPORTES` | REPORTES | 6 | **7** |
| `seguridad` | `SEGURIDAD` | SEGURIDAD | 7 | **8** |
| `configuracion` | `CONFIGURACIÓN` | CONFIGURACIÓN | 8 | **9** |

### 7.2 Propuesta Canónica en `src/config/navigationConfig.ts`
```typescript
{
  id: "cotizaciones",
  codigo: "COTIZACIONES",
  nombre: "COTIZACIONES",
  icono: "request_quote",
  orden: 3,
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

### 7.3 Matriz de Permisos por Rol Recomendada (Para posterior configuración en UI de Seguridad)
| Rol Funcional | puede_ver | puede_crear | puede_editar | puede_aprobar | puede_cerrar | puede_eliminar | puede_exportar |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| **Super Administrador** | SÍ | SÍ | SÍ | SÍ | SÍ | SÍ | SÍ |
| **Administrador / Gerente** | SÍ | SÍ | SÍ | SÍ | SÍ | SÍ | SÍ |
| **Jefe de Taller** | SÍ | SÍ | SÍ | SÍ | SÍ | NO | SÍ |
| **Cajero / Ventas** | SÍ | SÍ | SÍ | NO | NO | NO | SÍ |
| **Mecánico** | SÍ | NO | NO | NO | NO | NO | NO |

---

## 8. CONTRATOS DE DATOS E INTERFACES TYPESCRIPT (`quoteTypes.ts`)

```typescript
export type TipoLineaCotizacion = "PRODUCTO" | "SERVICIO";

export type CodigoEstadoCotizacion = 
  | "BORRADOR" 
  | "EMITIDA" 
  | "APROBADA" 
  | "RECHAZADA" 
  | "VENCIDA" 
  | "CONVERTIDA" 
  | "ANULADA";

export interface LineaCotizacionInput {
  tipo_linea: TipoLineaCotizacion;
  producto_id?: number | null;
  tipo_servicio_id?: number | null;
  almacen_id?: number | null;
  codigo: string;
  descripcion: string;
  cantidad: number;
  precio_unitario: number;
  descuento_manual?: number;
  costo_unitario?: number | null;
}

export interface CrearCotizacionInput {
  cliente_id: number;
  bicicleta_id?: number | null;
  dias_vigencia?: number; // Default 15
  porciento_impuesto?: number; // Default 18.00
  terminos_condiciones?: string | null;
  observaciones_cliente?: string | null;
  nota_interna?: string | null;
  lineas: LineaCotizacionInput[];
  emitir_inmediatamente?: boolean; // Si true, pasa directo a EMITIDA
}

export interface ActualizarBorradorInput {
  cotizacion_id: number;
  cliente_id?: number;
  bicicleta_id?: number | null;
  dias_vigencia?: number;
  terminos_condiciones?: string | null;
  observaciones_cliente?: string | null;
  nota_interna?: string | null;
  lineas?: LineaCotizacionInput[];
}

export interface ConvertirCotizacionInput {
  cotizacion_id: number;
  tipo_conversion: "FACTURA" | "ORDEN_TRABAJO";
  observaciones?: string;
  // Parámetros específicos si la conversión es a FACTURA:
  condicion_venta?: "CONTADO" | "CREDITO";
  tipo_pago_id?: number; // Requerido si es CONTADO
  monto_recibido?: number;
  // Parámetros específicos si la conversión es a ORDEN DE TRABAJO:
  bicicleta_id?: number; // Obligatoria si la cotización no tenía bicicleta
  kilometraje_ingreso?: number;
  mecanico_id?: number;
  prioridad_id?: number;
  diagnostico_inicial?: string;
}

export interface CotizacionListQuery {
  search?: string;
  estado?: CodigoEstadoCotizacion | "TODOS";
  cliente_id?: number;
  fecha_desde?: string;
  fecha_hasta?: string;
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: "ASC" | "DESC";
}
```

---

## 9. CONTRATOS DE ENDPOINTS API REST (PROPUESTOS)

| Método | Endpoint | Pantalla / Uso | Permiso Requerido | Descripción |
|---|---|---|---|---|
| `GET` | `/api/cotizaciones` | Consulta | `puede_ver` | Lista paginada con filtros por estado, cliente y fechas. |
| `POST` | `/api/cotizaciones` | Crear Cotización | `puede_crear` | Crea un borrador o emite una nueva cotización. |
| `GET` | `/api/cotizaciones/[id]` | Detalle / Edición | `puede_ver` | Retorna cabecera, líneas, bitácora y estado de conversión. |
| `PUT` | `/api/cotizaciones/[id]` | Modificar Borrador | `puede_editar` | Actualiza un borrador existente (bloqueado si está EMITIDA). |
| `POST` | `/api/cotizaciones/[id]/emitir` | Emisión | `puede_crear` / `puede_editar` | Pasa de BORRADOR a EMITIDA y genera código formal `COT-X`. |
| `POST` | `/api/cotizaciones/[id]/aprobar` | Aprobación | `puede_aprobar` | Marca como APROBADA y autoriza posterior conversión. |
| `POST` | `/api/cotizaciones/[id]/rechazar` | Rechazo | `puede_cerrar` | Marca como RECHAZADA con motivo obligatorio. |
| `POST` | `/api/cotizaciones/[id]/anular` | Anulación | `puede_eliminar` | Anula formalmente la cotización con justificación. |
| `POST` | `/api/cotizaciones/[id]/duplicar` | Duplicar | `puede_crear` | Copia líneas y cliente hacia un nuevo borrador independiente. |
| `POST` | `/api/cotizaciones/[id]/convertir`| Conversión | `puede_aprobar` + Destino | Transacción atómica de conversión hacia Factura u OT. |
| `GET` | `/api/cotizaciones/reportes` | Reportes | `puede_ver` | Agregaciones, métricas KPI y tasa de conversión. |

---

## 10. PLAN DE PRUEBAS DE VALIDACIÓN (FASE 03 / QA)

1. **Casos de Creación y Edición de Borradores:**
   - Crear cotización con cliente sin bicicleta -> Éxito (Estado BORRADOR, fechas nulas, código nulo).
   - Modificar líneas en estado BORRADOR -> Éxito (Totales se recalculan, historial registra EDICION).
2. **Casos de Emisión y Vigencia:**
   - Emitir borrador -> Éxito (Código `COT-1-YYYYMM-X` asignado, `fecha_emision = NOW()`, `fecha_vencimiento = NOW() + 15 días`).
   - Intentar modificar cotización en estado EMITIDA -> Error HTTP 400 (Inmutable).
3. **Casos de Motor de Cálculo y Descuentos:**
   - Ítem de servicio con 10% de descuento por nivel -> Verificado en `subtotal_neto`.
   - Ítem de producto con 5% de descuento por nivel y descuento manual -> Descuento manual aplicado en primer lugar; descuento por nivel aplicado sobre el remanente.
   - Cálculo de ITBIS del 18% exacto sobre la base imponible neta -> Comprobación centavo a centavo con Facturación.
4. **Casos de Reglas de Taller e Inventario:**
   - Verificar que al crear o emitir una cotización **NO** se creen registros en `admin.movimientos_inventario`.
   - Verificar que `existencias_producto.cantidad_disponible` no sufra variaciones.
5. **Casos de Conversión Atómica:**
   - Convertir cotización aprobada sin bicicleta a Orden de Trabajo sin indicar bicicleta -> Error 400 (Bicicleta obligatoria).
   - Convertir cotización aprobada con bicicleta a Orden de Trabajo -> Éxito (Crea Recepción + Orden de Trabajo de forma atómica; cotización pasa a `CONVERTIDA`).
   - Intentar convertir dos veces la misma cotización -> Error HTTP 409 (Bloqueado por `UNIQUE(cotizacion_id)` en `admin.cotizacion_conversion`).
   - Convertir cotización aprobada a Factura al Contado -> Éxito (Invoca `crearFactura`, valida existencias reales, descuenta stock de productos y asocia `factura_id`).
6. **Casos de Aislamiento Multiempresa:**
   - Sesión de Empresa 1 intenta consultar cotización de Empresa 2 -> Error HTTP 403 / 404 (Fail-Closed).

---

## 11. TABLA COMPARATIVA: MODELO PRELIMINAR (FASE 01) VS. MODELO DEFINITIVO (FASE 02)

| Aspecto de Diseño | Modelo Preliminar (Fase 01) | Modelo Definitivo (Fase 02) | Justificación de la Mejora |
|---|---|---|---|
| **Restricción de Conversión Única** | `UNIQUE(cotizacion_id, factura_id)` y `UNIQUE(cotizacion_id, orden_trabajo_id)` | **`UNIQUE(cotizacion_id)`** en `admin.cotizacion_conversion` | La propuesta de Fase 01 permitía que una cotización se convirtiera en una factura Y ADEMÁS en una orden de trabajo. La Fase 02 garantiza exclusividad absoluta (una cotización solo puede convertirse una única vez). |
| **Tabla de Historial Comercial** | Omitida en el borrador DDL preliminar | **`admin.cotizacion_historial`** incorporada formalmente | Exigida por el propietario para auditar cada evento comercial de forma especializada (complementando a `registro_actividad`). |
| **Momento de Asignación de Código** | Inmediato en creación | **Condicionado a la Emisión Formal** | Evita quemar o consumir consecutivos legales de numeración con borradores que luego sean descartados o borrados. |
| **Vigencia y Expiración** | Campo de fecha simple | **`fecha_emision` + `fecha_vencimiento` (nulos en borrador) + `dias_vigencia`** | Respeta la decisión funcional: la vigencia inicia exclusivamente cuando la cotización es emitida. |
| **Snapshot de Datos Comerciales** | No contemplado | **`snapshot_cliente` y `snapshot_empresa` (JSONB)** | Permite reimprimir el PDF de una cotización de hace 3 meses exactamente con los datos de contacto y RNC que tenían en ese momento. |
| **Orden de Módulo en Sidebar** | Propuesto como `3.5` (Decimal) | **Orden `3` (Entero)** reordenando secuencialmente los módulos siguientes | `admin.modulo_sistema.orden` es de tipo `INTEGER`. La propuesta `3.5` habría fallado con error de tipo de dato en PostgreSQL. |

---

## 12. ESTADO FINAL DE LOS ENTREGABLES

1. 📄 **Documentación Técnica:** `docs/FASE_02_DISENO_TECNICO_COTIZACIONES.md` (Completado).
2. 📄 **Script SQL de Migración:** `migrations/050_modulo_cotizaciones.sql` (Preparado para revisión — **NO EJECUTADO**).
3. 📄 **Script SQL de Rollback:** `migrations/050_modulo_cotizaciones_rollback.sql` (Preparado para revisión — **NO EJECUTADO**).
4. 📄 **Script SQL de Validación:** `scripts/validate_migration_050.sql` (Preparado para revisión — **NO EJECUTADO**).

---
*Fin del Informe Técnico de la Fase 02 — En espera de revisión y autorización del Propietario del Proyecto.*
