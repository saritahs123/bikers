/**
-- ============================================================================
-- MODULE: Facturación (FAC-1 — Modelo de Datos y Motor Base)
-- FILE: src/lib/billing/billingService.ts
--
-- REGLAS ARQUITECTÓNICAS Y DE NEGOCIO FUNDAMENTALES:
--
-- 1. REGLA OT SIN DOBLE SALIDA INVENTARIO (Sección 17):
--    Los repuestos de una Orden de Trabajo (OT) ya fueron consumidos físicamente
--    en taller mediante el movimiento SAL_ORDEN (tipo_movimiento_id = 2 / CRT).
--    Al facturar una Orden de Trabajo (tipo_factura = 'ORDEN_TRABAJO'), las líneas
--    de tipo 'REPUESTO' representan cobro financiero y NO deben generar un
--    movimiento físico de SAL_VENTA adicional en admin.movimientos_inventario.
--
-- 2. REGLA VENTA DIRECTA (Sección 16):
--    En facturas de 'VENTA_DIRECTA', las líneas de tipo 'PRODUCTO' generarán
--    en la fase FAC-2 la salida física de inventario SAL_VENTA (ID 3 / SV).
--
-- 3. REGLA OT FACTURABLE (Sección 18):
--    La integración con Taller solo permite facturar órdenes cuyo estado actual sea
--    'LISTA_ENTREGA' y que no posean una factura activa previa (estado <> 'ANULADA').
--
-- 4. REGLA 2 MODELOS DE IMPRESIÓN PDF (Secciones 22 y 23):
--    Facturación utilizará exclusivamente los 2 modelos de impresión existentes en
--    Despacho de Órdenes de Trabajo (MODELO 1: Ticket Térmico 80mm y MODELO 2: Factura Carta/A4).
--    NO crear un tercer diseño. En la fase FAC-4 se reutilizarán ambos templates,
--    mismo logo, mismos datos de empresa, misma tipografía, colores, márgenes y estructura visual,
--    sin duplicar motor de PDF innecesariamente. La factura podrá elegir entre MODELO 1 y MODELO 2.
--
-- 5. REGLA PAGOS MÚLTIPLES Y CONSISTENCIA FINANCIERA (Secciones 11 y 12):
--    Una factura puede recibir múltiples pagos fraccionados o combinados (efectivo,
--    tarjeta, transferencia). Cada monto debe ser mayor a 0 y la suma de pagos activos
--    no puede exceder el total de la factura. monto_pagado y balance_pendiente se
--    mantienen atómicamente consistentes con los registros en admin.pagos.
--
-- 6. REGLA MULTITENANT (Sección 20):
--    empresa_id es OBLIGATORIO en todas las operaciones, validaciones e índices.
--    Nunca se permite acceder, alterar, pagar o anular facturas de otra empresa.
--
-- 7. REGLA TRANSACCIONALIDAD ATÓMICA (Sección 15):
--    Toda operación de creación de factura, registro de pagos y anulación se ejecuta
--    en una única transacción PostgreSQL (BEGIN ... COMMIT), abortando con ROLLBACK
--    total ante cualquier error o inconsistencia.
--
-- 8. REGLA SNAPSHOT INMUTABLE (Sección 9):
--    admin.detalle_factura almacena codigo, descripcion, precio_unitario, cantidad,
--    descuento y subtotal como evidencia histórica inmutable, protegiendo los
--    estados contables frente a futuros cambios en el catálogo de productos o servicios.
-- ============================================================================
*/

import { PoolClient } from "pg";
import { getPool } from "@/lib/db";
import {
  CODIGO_SISTEMA_FACTURA,
  CrearFacturaInput,
  ActualizarTerminosFacturaInput,
  PagoInicialInput,
  RegistrarPagoInput,
  AnularFacturaInput,
  FacturaRow,
  DetalleFacturaRow,
  PagoRow,
  FacturaCompletaResult,
  EstadoFactura,
  CondicionVenta,
  GetOrCreateInvoiceForWorkOrderInput,
  LineaFacturaInput,
  CrearFacturaDesdeCotizacionInput
} from "./billingTypes";
import { QuoteError } from "@/lib/quotes/quoteErrors";
import {
  MAX_NUMERIC_12_2_SCALED,
  assertExactMonetaryMatch,
  parseDecimalToScale2Exact,
  roundBigIntHalfAwayFromZero,
  scaled2ToSafeNumber
} from "@/lib/quotes/quoteMonetary";
import { registrarMovimientoInventario } from "@/lib/inventory/inventoryMovementService";
import { INVENTORY_SYSTEM_CODES, generarCodigoMovimiento } from "@/lib/inventory/inventoryConstants";
import {
  ensureReversalTraceabilitySchema,
  registrarDetalleFacturaMovimiento
} from "./inventoryReversalTraceability";

const BILLING_ADVISORY_LOCK_ID = 7005;

/**
 * Retorna el conjunto de columnas existentes en una tabla de admin en minúsculas.
 */
async function getTableColumns(client: PoolClient, tableName: string): Promise<Set<string>> {
  const res = await client.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'admin' AND table_name = $1`,
    [tableName]
  );
  return new Set((res.rows || []).map((r: { column_name: string }) => String(r.column_name).toLowerCase()));
}

/**
 * Asegura de forma idempotente que el código de sistema ID 14 (FACTURA / FAC)
 * esté aprovisionado en admin.codigo_sistema para la empresa indicada.
 */
export async function ensureEmpresaBillingCodeProvisioned(
  client: PoolClient,
  empresaId: number
): Promise<void> {
  const sql = `
    INSERT INTO admin.codigo_sistema (
      empresa_id,
      codigo_sistema_id,
      tipo_transaccion,
      prefijo,
      periodo,
      ultimo_numero,
      longitud_numero,
      activo,
      es_catalogo,
      fecha_creacion,
      fecha_actualizacion
    ) VALUES (
      $1,
      $2,
      'FACTURA',
      'FAC',
      TO_CHAR(CURRENT_TIMESTAMP AT TIME ZONE 'America/Santo_Domingo', 'YYYYMM'),
      0,
      6,
      true,
      false,
      NOW(),
      NOW()
    )
    ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;
  `;
  await client.query(sql, [empresaId, CODIGO_SISTEMA_FACTURA]);
}

/**
 * Genera el código correlativo de factura usando admin.generar_codigo_sistema(p_empresa_id, 14).
 * Resultado esperado: FAC-<empresa_id>-<periodo>-<secuencia> (ej. FAC-1-202609-1).
 */
export async function generarCodigoFactura(
  client: PoolClient,
  empresaId: number
): Promise<string> {
  await ensureEmpresaBillingCodeProvisioned(client, empresaId);

  try {
    const res = await client.query(
      `SELECT admin.generar_codigo_sistema($1, $2) AS codigo`,
      [Number(empresaId), CODIGO_SISTEMA_FACTURA]
    );

    if (res.rows && res.rows.length > 0 && res.rows[0].codigo) {
      return String(res.rows[0].codigo);
    }
  } catch (err) {
    console.warn("Error calling admin.generar_codigo_sistema, fallback to locked sequential:", err);
  }

  // Fallback transaccional idempotente en caso de función de BD no disponible
  const periodo = new Date().toISOString().slice(0, 7).replace("-", "");
  const seqRes = await client.query(`
    UPDATE admin.codigo_sistema
    SET ultimo_numero = ultimo_numero + 1,
        fecha_actualizacion = NOW()
    WHERE empresa_id = $1 AND codigo_sistema_id = $2
    RETURNING prefijo, ultimo_numero
  `, [empresaId, CODIGO_SISTEMA_FACTURA]);

  if (seqRes.rows && seqRes.rows.length > 0) {
    const row = seqRes.rows[0];
    return `${row.prefijo || "FAC"}-${empresaId}-${periodo}-${row.ultimo_numero}`;
  }

  const countRes = await client.query(
    `SELECT COUNT(*)::int + 1 AS next_seq FROM admin.facturas WHERE empresa_id = $1`,
    [empresaId]
  );
  return `FAC-${empresaId}-${periodo}-${countRes.rows[0]?.next_seq || 1}`;
}

interface CalculatedInvoiceLine {
  lineaBruto: number;
  descManual: number;
  descNivel: number;
  descTotal: number;
  subtotalNeto: number;
  cotizacion_detalle_id?: number | null;
  origen_cotizacion?: boolean;
}

interface PreparedInvoiceTotals {
  subtotalGeneral: number;
  descuentoGeneral: number;
  descuentoNivelTotal: number;
  descuentoServicioTotal: number;
  descuentoProductoTotal: number;
  impuestoGeneral: number;
  totalFactura: number;
  porcientoImpuesto: number | null;
  nivelClienteId: number | null;
  nivelClienteNombre: string | null;
  porcientoDescuentoServicio: number;
  porcientoDescuentoProducto: number;
  porcientoDescuentoNivelLegacy: number | null;
  origenCotizacionId?: number | null;
  importesCongelados?: boolean;
  exactTotalScale2?: bigint;
}

interface QuotedOtContext {
  origen_cotizacion_id: number;
  nivel_cliente_cotizado_id: number | null;
  porciento_desc_servicio_cotizado: number;
  porciento_desc_producto_cotizado: number;
  porciento_impuesto_cotizado: number | null;
}

interface QuotedOtLineMeta {
  cotizacion_detalle_id: number | null;
  origen_cotizacion: boolean;
  descuento_manual_cotizado: string | number;
  descuento_nivel_cotizado: string | number;
  precio_unitario_cotizado: string | number | null;
  subtotal_db: string | number | null;
}

async function persistPreparedInvoice(params: {
  client: PoolClient;
  empresa_id: number;
  usuario_id: number;
  tipoFactura: { tipo_factura_id: number; codigo: string; nombre: string };
  cliente_id: number | null;
  orden_trabajo_id: number | null;
  fecha_factura?: string | Date;
  fecha_vencimiento?: string | Date | null;
  observacion?: string | null;
  condicion_venta?: CondicionVenta;
  pagos_iniciales?: PagoInicialInput[];
  lineas: LineaFacturaInput[];
  calculatedLines: CalculatedInvoiceLine[];
  totals: PreparedInvoiceTotals;
}): Promise<FacturaCompletaResult> {
  const {
    client,
    empresa_id,
    usuario_id,
    tipoFactura,
    cliente_id,
    orden_trabajo_id,
    fecha_factura,
    fecha_vencimiento,
    observacion,
    lineas,
    calculatedLines,
    totals
  } = params;

  const condicionVenta: CondicionVenta =
    params.condicion_venta ||
    (params.pagos_iniciales && params.pagos_iniciales.length > 0 ? "CONTADO" : "CREDITO");

  const pagosValidados: PagoInicialInput[] = [];
  let montoPagadoInicial = 0;

  if (condicionVenta === "CREDITO") {
    if (params.pagos_iniciales && params.pagos_iniciales.length > 0) {
      throw new Error("Una factura a crédito no admite pagos iniciales en su emisión.");
    }
    montoPagadoInicial = 0;
  } else {
    if (!params.pagos_iniciales || params.pagos_iniciales.length === 0) {
      throw new Error("Debe seleccionar un tipo de pago para ventas al contado.");
    }

    const rawP = params.pagos_iniciales[0];
    if (!rawP.tipo_pago_id || rawP.tipo_pago_id <= 0) {
      throw new Error("Debe seleccionar un tipo de pago válido para ventas al contado.");
    }

    const tpRes = await client.query<{ codigo: string; nombre: string }>(
      `SELECT codigo, nombre FROM admin.tipo_pago WHERE tipo_pago_id = $1`,
      [rawP.tipo_pago_id]
    );
    if (!tpRes.rows || tpRes.rows.length === 0) {
      throw new Error(`El tipo de pago #${rawP.tipo_pago_id} no existe o no está activo.`);
    }
    const tipoPagoCodigo = String(tpRes.rows[0].codigo || "EFECTIVO").toUpperCase();
    if (tipoPagoCodigo === "CREDITO") {
      throw new Error("El tipo de pago CREDITO no es válido para una venta al contado.");
    }

    let montoRecibido = Number(
      rawP.monto_recibido != null ? rawP.monto_recibido : rawP.monto || totals.totalFactura
    );
    if (isNaN(montoRecibido) || montoRecibido <= 0) {
      montoRecibido = totals.totalFactura;
    }

    let montoDevuelta = 0;
    if (tipoPagoCodigo === "EFECTIVO") {
      if (totals.exactTotalScale2 !== undefined) {
        const recScaled = parseDecimalToScale2Exact(
          montoRecibido,
          "monto_recibido",
          MAX_NUMERIC_12_2_SCALED
        );
        if (recScaled < totals.exactTotalScale2) {
          throw new Error(
            `El monto recibido en efectivo (RD$ ${montoRecibido.toFixed(2)}) no puede ser menor al total de la factura (RD$ ${totals.totalFactura.toFixed(2)}).`
          );
        }
        montoDevuelta = scaled2ToSafeNumber(recScaled - totals.exactTotalScale2, "monto_devuelta");
      } else {
        if (montoRecibido < totals.totalFactura) {
          throw new Error(
            `El monto recibido en efectivo (RD$ ${montoRecibido.toFixed(2)}) no puede ser menor al total de la factura (RD$ ${totals.totalFactura.toFixed(2)}).`
          );
        }
        montoDevuelta = parseFloat((montoRecibido - totals.totalFactura).toFixed(2));
      }
    } else {
      montoRecibido = totals.totalFactura;
      montoDevuelta = 0;
    }

    pagosValidados.push({
      tipo_pago_id: rawP.tipo_pago_id,
      monto: totals.totalFactura,
      monto_recibido: montoRecibido,
      monto_devuelta: montoDevuelta,
      referencia: rawP.referencia ? rawP.referencia.trim() : null,
      observacion: rawP.observacion ? rawP.observacion.trim() : null,
      fecha_pago: rawP.fecha_pago || new Date()
    });

    montoPagadoInicial = totals.totalFactura;
  }

  const balancePendiente =
    totals.exactTotalScale2 !== undefined && condicionVenta === "CONTADO"
      ? 0
      : totals.exactTotalScale2 !== undefined && condicionVenta === "CREDITO"
        ? totals.totalFactura
        : Math.max(0, parseFloat((totals.totalFactura - montoPagadoInicial).toFixed(2)));
  const estadoInicial: EstadoFactura = condicionVenta === "CONTADO" ? "PAGADA" : "PENDIENTE";

  let fechaVencimientoObj: Date | null = null;
  if (fecha_vencimiento) {
    const fv = new Date(fecha_vencimiento);
    if (isNaN(fv.getTime())) {
      throw new Error("La fecha de vencimiento proporcionada no es válida.");
    }
    const ff = fecha_factura ? new Date(fecha_factura) : new Date();
    const fvDateOnly = new Date(fv.getFullYear(), fv.getMonth(), fv.getDate());
    const ffDateOnly = new Date(ff.getFullYear(), ff.getMonth(), ff.getDate());
    if (fvDateOnly < ffDateOnly) {
      throw new Error("La fecha de vencimiento no puede ser anterior a la fecha de emisión de la factura.");
    }
    fechaVencimientoObj = fv;
  }

  const codigoFactura = await generarCodigoFactura(client, empresa_id);
  const maxFacRes = await client.query(
    `SELECT COALESCE(MAX(factura_id), 0) + 1 AS next_id FROM admin.facturas`
  );
  const facturaId = Number(maxFacRes.rows[0]?.next_id) || 1;

  const facCols = await getTableColumns(client, "facturas");
  facCols.add("empresa_id");

  const facData: Record<string, unknown> = {
    factura_id: facturaId,
    empresa_id,
    codigo_factura: codigoFactura,
    numero_factura: codigoFactura,
    tipo_factura_id: tipoFactura.tipo_factura_id,
    condicion_venta: condicionVenta,
    cliente_id: cliente_id || null,
    orden_trabajo_id: orden_trabajo_id || null,
    origen_cotizacion_id: totals.origenCotizacionId ?? null,
    importes_congelados: Boolean(totals.importesCongelados),
    porciento_impuesto: totals.porcientoImpuesto ?? 0,
    fecha_factura: fecha_factura || new Date(),
    fecha_vencimiento: fechaVencimientoObj,
    subtotal: totals.subtotalGeneral,
    descuento: totals.descuentoGeneral,
    descuento_total: totals.descuentoGeneral,
    nivel_cliente_id: totals.nivelClienteId,
    porciento_descuento_nivel: totals.porcientoDescuentoNivelLegacy,
    descuento_nivel: totals.descuentoNivelTotal,
    porciento_descuento_servicio: totals.nivelClienteId ? totals.porcientoDescuentoServicio : null,
    porciento_descuento_producto: totals.nivelClienteId ? totals.porcientoDescuentoProducto : null,
    descuento_servicio: totals.descuentoServicioTotal,
    descuento_producto: totals.descuentoProductoTotal,
    impuesto: totals.impuestoGeneral,
    impuesto_total: totals.impuestoGeneral,
    total: totals.totalFactura,
    total_factura: totals.totalFactura,
    monto_pagado: montoPagadoInicial,
    balance_pendiente: balancePendiente,
    estado: estadoInicial,
    observacion: observacion ? observacion.trim() : null,
    usuario_creacion_id: usuario_id,
    usuario_registro: usuario_id,
    fecha_creacion: new Date(),
    fecha_registro: new Date()
  };

  const validFacEntries = Object.entries(facData).filter(([col]) => facCols.has(col));
  const facColNames = validFacEntries.map(([col]) => col).join(", ");
  const facPlaceholders = validFacEntries.map((_, idx) => `$${idx + 1}`).join(", ");
  const facValues = validFacEntries.map(([, val]) => val);

  const facRes = await client.query(
    `INSERT INTO admin.facturas (${facColNames}) VALUES (${facPlaceholders}) RETURNING *`,
    facValues
  );

  const facturaRow: FacturaRow = facRes.rows[0] || {};
  if (!facturaRow.codigo_factura) {
    facturaRow.codigo_factura = (facturaRow.numero_factura as string) || `FAC-${facturaId}`;
  }
  facturaRow.factura_id = facturaId;
  facturaRow.condicion_venta = condicionVenta;
  facturaRow.fecha_vencimiento = fechaVencimientoObj;
  facturaRow.nivel_cliente_id = totals.nivelClienteId;
  facturaRow.porciento_descuento_nivel = totals.porcientoDescuentoNivelLegacy;
  facturaRow.descuento_nivel = totals.descuentoNivelTotal;
  facturaRow.porciento_descuento_servicio = totals.nivelClienteId ? totals.porcientoDescuentoServicio : null;
  facturaRow.porciento_descuento_producto = totals.nivelClienteId ? totals.porcientoDescuentoProducto : null;
  facturaRow.descuento_servicio = totals.descuentoServicioTotal;
  facturaRow.descuento_producto = totals.descuentoProductoTotal;
  facturaRow.nivel_cliente_nombre = totals.nivelClienteNombre;
  facturaRow.porciento_impuesto = totals.porcientoImpuesto ?? 0;
  facturaRow.origen_cotizacion_id = totals.origenCotizacionId ?? null;
  facturaRow.importes_congelados = Boolean(totals.importesCongelados);

  const lineasProducto = lineas.filter((l) => l.tipo_linea === "PRODUCTO");
  if (lineasProducto.length > 0) {
    for (let idx = 0; idx < lineasProducto.length; idx++) {
      const lp = lineasProducto[idx];
      if (!lp.producto_id || !lp.almacen_id) {
        throw new Error(`El producto en la línea #${idx + 1} (${lp.descripcion}) debe tener producto y almacén asignados.`);
      }
    }

    const lineasOrdenadas = [...lineasProducto].sort((a, b) => {
      if (a.producto_id! !== b.producto_id!) {
        return a.producto_id! - b.producto_id!;
      }
      return (a.almacen_id || 0) - (b.almacen_id || 0);
    });

    let codigoMovimientoOp: string | null = null;
    try {
      codigoMovimientoOp = await generarCodigoMovimiento(
        client,
        empresa_id,
        INVENTORY_SYSTEM_CODES.SALIDA_VENTA
      );
    } catch (errMov) {
      console.warn("Could not generate movement code via function:", errMov);
    }

    for (const lp of lineasOrdenadas) {
      const movRes = await registrarMovimientoInventario({
        client,
        empresaId: empresa_id,
        usuarioId: usuario_id,
        tipoMovimientoCodigo: "SAL_VENTA",
        productoId: lp.producto_id!,
        almacenId: lp.almacen_id!,
        cantidad: Number(lp.cantidad),
        referencia: codigoFactura,
        codigoMovimiento: codigoMovimientoOp,
        observacion: `Venta Factura ${codigoFactura} (${tipoFactura.codigo})`
      });

      lp.movimiento_inventario_id = movRes.movimientoId;
      if (lp.costo_unitario == null) {
        lp.costo_unitario = movRes.costoUnitario;
      }
    }
  }

  if (orden_trabajo_id) {
    for (const linea of lineas) {
      if (!linea.movimiento_inventario_id && linea.producto_id && linea.tipo_linea !== "SERVICIO") {
        try {
          const movOtRes = await client.query<{ movimiento_inventario_id: number; costo_unitario: number }>(
            `SELECT mi.movimiento_inventario_id, mi.costo_unitario
             FROM admin.movimientos_inventario mi
             JOIN admin.tipo_movimiento_inventario tm ON mi.tipo_movimiento_id = tm.tipo_movimiento_id
             WHERE mi.empresa_id = $1
               AND mi.producto_id = $2
               AND (
                 ($3::int IS NOT NULL AND mi.orden_producto_id = $3::int)
                 OR ($4::int IS NOT NULL AND mi.orden_trabajo_id = $4::int)
               )
               AND tm.naturaleza = 'SALIDA'
               AND NOT EXISTS (
                 SELECT 1 FROM admin.movimientos_inventario rev
                 WHERE rev.movimiento_origen_id = mi.movimiento_inventario_id
               )
             ORDER BY
               (CASE WHEN $3::int IS NOT NULL AND mi.orden_producto_id = $3::int THEN 0 ELSE 1 END),
               mi.movimiento_inventario_id DESC
             LIMIT 1;`,
            [empresa_id, linea.producto_id, linea.orden_producto_id || null, orden_trabajo_id]
          );
          if (movOtRes.rows && movOtRes.rows.length > 0) {
            linea.movimiento_inventario_id = movOtRes.rows[0].movimiento_inventario_id;
            if (linea.costo_unitario == null && movOtRes.rows[0].costo_unitario != null) {
              linea.costo_unitario = Number(movOtRes.rows[0].costo_unitario);
            }
          }
        } catch (otMovErr) {
          console.warn("Could not query existing OT inventory movement:", otMovErr);
        }
      }
    }
  }

  const insertedDetalles: DetalleFacturaRow[] = [];
  const detCols = await getTableColumns(client, "detalle_factura");

  for (let idx = 0; idx < lineas.length; idx++) {
    const linea = lineas[idx];
    const calc = calculatedLines[idx];
    const cant = Number(linea.cantidad);
    const prec = Number(linea.precio_unitario);
    const descTotalLinea = calc ? calc.descTotal : Number(linea.descuento || 0);
    const sub = calc ? calc.subtotalNeto : Math.max(0, parseFloat(((cant * prec) - descTotalLinea).toFixed(2)));

    // detalle_factura_id se genera atómicamente vía DEFAULT nextval('admin.detalle_factura_detalle_factura_id_seq') (Migración 010)
    const detData: Record<string, unknown> = {
      factura_id: facturaId,
      almacen_id: linea.almacen_id || null,
      tipo_linea: linea.tipo_linea,
      tipo_detalle: linea.tipo_linea === "REPUESTO" ? "PRODUCTO" : linea.tipo_linea,
      producto_id: linea.producto_id || null,
      servicio_id: linea.orden_servicio_id || linea.tipo_servicio_id || null,
      tipo_servicio_id: linea.tipo_servicio_id || null,
      orden_servicio_id: linea.orden_servicio_id || null,
      orden_producto_id: linea.orden_producto_id || null,
      cotizacion_detalle_id: calc?.cotizacion_detalle_id ?? null,
      origen_cotizacion: Boolean(calc?.origen_cotizacion),
      descuento_manual: calc ? calc.descManual : 0,
      descuento_nivel: calc ? calc.descNivel : 0,
      movimiento_inventario_id: linea.movimiento_inventario_id || null,
      codigo: linea.codigo ? linea.codigo.trim() : null,
      descripcion: linea.descripcion.trim(),
      cantidad: cant,
      precio_unitario: prec,
      descuento: descTotalLinea,
      subtotal: sub,
      costo_unitario: linea.costo_unitario != null ? Number(linea.costo_unitario) : null,
      usuario_creacion_id: usuario_id,
      usuario_registro: usuario_id,
      fecha_creacion: new Date(),
      fecha_registro: new Date()
    };

    const validDetEntries = Object.entries(detData).filter(([col]) => detCols.has(col));
    const detColNames = validDetEntries.map(([col]) => col).join(", ");
    const detPlaceholders = validDetEntries.map((_, idx2) => `$${idx2 + 1}`).join(", ");
    const detValues = validDetEntries.map(([, val]) => val);

    const detRes = await client.query(
      `INSERT INTO admin.detalle_factura (${detColNames}) VALUES (${detPlaceholders}) RETURNING *`,
      detValues
    );
    const insertedDetalleRow = detRes.rows[0];
    const insertedDetalleId = Number(insertedDetalleRow?.detalle_factura_id);
    insertedDetalles.push(insertedDetalleRow);

    if (linea.movimiento_inventario_id && linea.tipo_linea !== "SERVICIO" && !linea.orden_servicio_id) {
      try {
        await registrarDetalleFacturaMovimiento(
          client,
          insertedDetalleId,
          linea.movimiento_inventario_id,
          cant,
          usuario_id
        );
      } catch (traceErr) {
        console.warn("Could not register detalle_factura_movimiento:", traceErr);
      }
    }
  }

  const insertedPagos: PagoRow[] = [];
  if (pagosValidados.length > 0) {
    const pagoCols = await getTableColumns(client, "pagos");
    const maxPagoRes = await client.query(`SELECT COALESCE(MAX(pago_id), 0) AS max_id FROM admin.pagos`);
    let nextPagoId = Number(maxPagoRes.rows[0]?.max_id) || 0;

    for (const p of pagosValidados) {
      nextPagoId += 1;
      const pagoData: Record<string, unknown> = {
        pago_id: nextPagoId,
        factura_id: facturaId,
        tipo_pago_id: p.tipo_pago_id,
        monto: Number(p.monto),
        monto_pago: Number(p.monto),
        monto_recibido: p.monto_recibido != null ? Number(p.monto_recibido) : Number(p.monto),
        monto_devuelta: p.monto_devuelta != null ? Number(p.monto_devuelta) : 0,
        referencia: p.referencia ? p.referencia.trim() : null,
        observacion: p.observacion ? p.observacion.trim() : null,
        fecha_pago: p.fecha_pago || new Date(),
        estado: "APLICADO",
        usuario_id,
        usuario_registro: usuario_id,
        fecha_creacion: new Date(),
        fecha_registro: new Date()
      };

      const validPagoEntries = Object.entries(pagoData).filter(([col]) => pagoCols.has(col));
      const pagoColNames = validPagoEntries.map(([col]) => col).join(", ");
      const pagoPlaceholders = validPagoEntries.map((_, idx2) => `$${idx2 + 1}`).join(", ");
      const pagoValues = validPagoEntries.map(([, val]) => val);

      const pagoRes = await client.query(
        `INSERT INTO admin.pagos (${pagoColNames}) VALUES (${pagoPlaceholders}) RETURNING *, monto_pago AS monto`,
        pagoValues
      );
      const rPago = pagoRes.rows[0] || {};
      insertedPagos.push({
        ...rPago,
        monto: Number(rPago.monto_pago != null ? rPago.monto_pago : p.monto),
        monto_pago: Number(rPago.monto_pago != null ? rPago.monto_pago : p.monto)
      });
    }
  }

  if (orden_trabajo_id) {
    await client.query(
      `UPDATE admin.ordenes_trabajo
       SET facturado = true,
           fecha_facturacion = NOW(),
           usuario_facturacion_id = $2
       WHERE orden_trabajo_id = $1`,
      [orden_trabajo_id, usuario_id]
    );
  }

  facturaRow.tipo_factura_codigo = tipoFactura.codigo;
  facturaRow.tipo_factura_nombre = tipoFactura.nombre;

  return {
    factura: facturaRow,
    detalles: insertedDetalles,
    pagos: insertedPagos
  };
}

/**
 * Crea una factura en una sola transacción atómica (BEGIN ... COMMIT / ROLLBACK).
 * Inserta cabecera, líneas de detalle con snapshot inmutable y pagos iniciales si se proveen.
 */
export async function crearFactura(
  input: CrearFacturaInput,
  externalClient?: PoolClient
): Promise<FacturaCompletaResult> {
  const pool = getPool();
  const client = externalClient || (await pool.connect());
  const isInternalTransaction = !externalClient;

  try {
    if (isInternalTransaction) {
      await client.query("BEGIN");
    }

    // 0. Concurrencia segura: Lock consultivo a nivel de transacción para facturación
    await client.query("SELECT pg_advisory_xact_lock($1)", [BILLING_ADVISORY_LOCK_ID]);

    try {
      await ensureReversalTraceabilitySchema(client);
    } catch (eTrace) {
      console.warn("Could not ensure reversal traceability schema:", eTrace);
    }

    // 1. Validaciones básicas de entrada y Multitenancy
    if (!input.empresa_id || input.empresa_id <= 0) {
      throw new Error("El ID de empresa (empresa_id) es obligatorio y debe ser válido.");
    }
    if (!input.tipo_factura_id || input.tipo_factura_id <= 0) {
      throw new Error("El tipo de factura (tipo_factura_id) es obligatorio.");
    }
    if (!input.usuario_id || input.usuario_id <= 0) {
      throw new Error("El usuario creador (usuario_id) es obligatorio.");
    }
    if (!input.lineas || !Array.isArray(input.lineas) || input.lineas.length === 0) {
      throw new Error("La factura debe contener al menos una línea de detalle.");
    }

    // 2. Validación de Tipo de Factura
    const tfRes = await client.query(`
      SELECT tipo_factura_id, codigo, nombre
      FROM admin.tipo_factura
      WHERE tipo_factura_id = $1
    `, [input.tipo_factura_id]);

    if (!tfRes.rows || tfRes.rows.length === 0) {
      throw new Error(`El tipo de factura #${input.tipo_factura_id} no existe o no está activo.`);
    }
    const tipoFactura = tfRes.rows[0];

    // 3. Regla OT Facturable (Sección 6, 14, 15, 17 y 18):
    // Impedir más de una factura activa por OT, validar estado LISTA_ENTREGA y pertenencia
    let otQuotedContext: QuotedOtContext | null = null;
    if (input.orden_trabajo_id) {
      const otCols = await getTableColumns(client, "ordenes_trabajo");
      const hasOtQuoteCols =
        otCols.has("origen_cotizacion_id") &&
        otCols.has("porciento_impuesto_cotizado");

      const otRes = await client.query(`
        SELECT ot.orden_trabajo_id, ot.codigo_orden, ot.cliente_id, c.empresa_id,
               ot.estado_orden_id,
               eot.codigo AS estado_codigo, eot.nombre AS estado_nombre
               ${hasOtQuoteCols ? `, ot.origen_cotizacion_id, ot.nivel_cliente_cotizado_id, ot.porciento_desc_servicio_cotizado, ot.porciento_desc_producto_cotizado, ot.porciento_impuesto_cotizado` : ""}
        FROM admin.ordenes_trabajo ot
        JOIN admin.clientes c ON ot.cliente_id = c.cliente_id
        LEFT JOIN admin.estado_orden_trabajo eot ON ot.estado_orden_id = eot.estado_orden_id
        WHERE ot.orden_trabajo_id = $1
        FOR UPDATE OF ot
      `, [input.orden_trabajo_id]);

      if (!otRes.rows || otRes.rows.length === 0) {
        throw new Error(`La Orden de Trabajo #${input.orden_trabajo_id} no existe.`);
      }

      const ot = otRes.rows[0];
      if (ot.empresa_id && Number(ot.empresa_id) !== Number(input.empresa_id)) {
        throw new Error("La Orden de Trabajo no pertenece a la empresa de la sesión.");
      }

      if (hasOtQuoteCols && ot.origen_cotizacion_id != null) {
        otQuotedContext = {
          origen_cotizacion_id: Number(ot.origen_cotizacion_id),
          nivel_cliente_cotizado_id: ot.nivel_cliente_cotizado_id != null ? Number(ot.nivel_cliente_cotizado_id) : null,
          porciento_desc_servicio_cotizado: Number(ot.porciento_desc_servicio_cotizado ?? 0),
          porciento_desc_producto_cotizado: Number(ot.porciento_desc_producto_cotizado ?? 0),
          porciento_impuesto_cotizado: ot.porciento_impuesto_cotizado != null ? Number(ot.porciento_impuesto_cotizado) : null
        };
      }

      // Validar que la orden esté en estado LISTA_ENTREGA (Sección 2 y 14)
      const estadoCod = String(ot.estado_codigo || "").toUpperCase();
      const estadoId = Number(ot.estado_orden_id);
      if (estadoCod !== "LISTA_ENTREGA" && estadoId !== 7) {
        const errEstado: Error & { code?: string } = new Error(
          `La Orden de Trabajo ${ot.codigo_orden || `#${input.orden_trabajo_id}`} no puede facturarse en estado '${ot.estado_nombre || ot.estado_codigo}'. Solo órdenes en estado 'LISTA_ENTREGA' son facturables.`
        );
        errEstado.code = "OT_ESTADO_INVALIDO";
        throw errEstado;
      }

      // Validar factura activa duplicada para esta OT (Sección 3 y 15)
      const existingFacRes = await client.query(`
        SELECT f.factura_id,
               COALESCE(f.numero_factura, f.factura_id::text) AS codigo_factura,
               f.numero_factura,
               f.estado
        FROM admin.facturas f
        WHERE f.orden_trabajo_id = $1 AND f.empresa_id = $2 AND f.estado <> 'ANULADA'
        FOR UPDATE OF f
      `, [input.orden_trabajo_id, input.empresa_id]);

      if (existingFacRes.rows && existingFacRes.rows.length > 0) {
        const facEx = existingFacRes.rows[0];
        const errObj: Error & { code?: string } = new Error(
          `La Orden de Trabajo ${ot.codigo_orden || `#${input.orden_trabajo_id}`} ya tiene una factura activa: ${facEx.codigo_factura} (Estado: ${facEx.estado}).`
        );
        errObj.code = "OT_YA_FACTURADA";
        throw errObj;
      }

      // Si la factura proviene de una OT, el cliente DEBE ser el cliente de la OT (Sección 6)
      if (ot.cliente_id) {
        if (input.cliente_id && Number(input.cliente_id) !== Number(ot.cliente_id)) {
          const errCli: Error & { code?: string } = new Error(
            `No se permite cambiar el cliente. La factura de la OT ${ot.codigo_orden || `#${input.orden_trabajo_id}`} debe permanecer ligada al cliente de la orden.`
          );
          errCli.code = "CLIENTE_OT_INCONSISTENTE";
          throw errCli;
        }
        input.cliente_id = ot.cliente_id;
      }
    }

    // 3.1. Proteger y reconstruir líneas SERVICIO y REPUESTO desde la OT oficial (Sección 13, 14, 15)
    let quotedLineMetadata: Array<QuotedOtLineMeta | null> = [];
    if (input.orden_trabajo_id) {
      const osCols = await getTableColumns(client, "orden_servicios");
      const opCols = await getTableColumns(client, "orden_productos");
      const hasSrvQuoteCols =
        Boolean(otQuotedContext) &&
        osCols.has("origen_cotizacion") &&
        osCols.has("descuento_manual_cotizado") &&
        osCols.has("descuento_nivel_cotizado") &&
        osCols.has("precio_unitario_cotizado");
      const hasSrvExclCol = osCols.has("excluida_alcance");
      const hasSrvAdjCols =
        hasSrvQuoteCols &&
        osCols.has("descuento_manual_ajustado") &&
        osCols.has("descuento_nivel_ajustado");

      const hasProdQuoteCols =
        Boolean(otQuotedContext) &&
        opCols.has("origen_cotizacion") &&
        opCols.has("descuento_manual_cotizado") &&
        opCols.has("descuento_nivel_cotizado") &&
        opCols.has("precio_unitario_cotizado");
      const hasProdExclCol = opCols.has("excluida_alcance");
      const hasProdAdjCols =
        hasProdQuoteCols &&
        opCols.has("descuento_manual_ajustado") &&
        opCols.has("descuento_nivel_ajustado");

      const srvSql = `
        SELECT
          os.orden_servicio_id,
          os.tipo_servicio_id,
          COALESCE(os.codigo_servicio, 'SRV-' || LPAD(os.orden_servicio_id::text, 4, '0')) AS codigo,
          COALESCE(ts.nombre, 'Servicio de Taller') AS descripcion,
          COALESCE(os.cantidad, 1)::numeric AS cantidad,
          COALESCE(os.precio_unitario, 0)::numeric AS precio_unitario,
          COALESCE(os.valor_descuento, 0)::numeric AS descuento,
          COALESCE(
            NULLIF(os.subtotal, 0),
            ROUND((COALESCE(os.cantidad, 1) * COALESCE(os.precio_unitario, 0)) - COALESCE(os.valor_descuento, 0), 2)
          )::numeric AS subtotal
          ${hasSrvQuoteCols ? `, os.cotizacion_detalle_id, COALESCE(os.origen_cotizacion, false) AS origen_cotizacion, ${hasSrvAdjCols ? "COALESCE(os.descuento_manual_ajustado, os.descuento_manual_cotizado, 0)" : "COALESCE(os.descuento_manual_cotizado, 0)"}::numeric AS descuento_manual_cotizado, ${hasSrvAdjCols ? "COALESCE(os.descuento_nivel_ajustado, os.descuento_nivel_cotizado, 0)" : "COALESCE(os.descuento_nivel_cotizado, 0)"}::numeric AS descuento_nivel_cotizado, os.precio_unitario_cotizado::numeric AS precio_unitario_cotizado` : ""}
        FROM admin.orden_servicios os
        LEFT JOIN admin.tipo_servicio ts ON os.tipo_servicio_id = ts.tipo_servicio_id
        WHERE os.orden_trabajo_id = $1 AND (os.activo IS DISTINCT FROM false)
          ${hasSrvExclCol ? "AND COALESCE(os.excluida_alcance, false) = false" : ""}
        ORDER BY os.orden_servicio_id ASC;
      `;
      const srvRes = await client.query<{
        orden_servicio_id: number;
        tipo_servicio_id: number | null;
        codigo: string;
        descripcion: string;
        cantidad: string | number;
        precio_unitario: string | number;
        descuento: string | number;
        subtotal: string | number;
        cotizacion_detalle_id?: number | null;
        origen_cotizacion?: boolean;
        descuento_manual_cotizado?: string | number;
        descuento_nivel_cotizado?: string | number;
        precio_unitario_cotizado?: string | number | null;
      }>(srvSql, [input.orden_trabajo_id]);

      const partSql = `
        SELECT
          op.orden_producto_id,
          op.producto_id,
          op.almacen_id,
          COALESCE(p.codigo_producto, 'PRD-' || LPAD(op.producto_id::text, 4, '0')) AS codigo,
          COALESCE(p.nombre, 'Repuesto #' || op.producto_id::text) AS descripcion,
          COALESCE(op.cantidad, 1)::numeric AS cantidad,
          COALESCE(op.precio_unitario, 0)::numeric AS precio_unitario,
          COALESCE(op.valor_descuento, 0)::numeric AS descuento,
          COALESCE(
            NULLIF(op.subtotal, 0),
            ROUND((COALESCE(op.cantidad, 1) * COALESCE(op.precio_unitario, 0)) - COALESCE(op.valor_descuento, 0), 2)
          )::numeric AS subtotal,
          COALESCE(ep.costo_promedio, p.costo_actual, 0)::numeric AS costo_unitario
          ${hasProdQuoteCols ? `, op.cotizacion_detalle_id, COALESCE(op.origen_cotizacion, false) AS origen_cotizacion, ${hasProdAdjCols ? "COALESCE(op.descuento_manual_ajustado, op.descuento_manual_cotizado, 0)" : "COALESCE(op.descuento_manual_cotizado, 0)"}::numeric AS descuento_manual_cotizado, ${hasProdAdjCols ? "COALESCE(op.descuento_nivel_ajustado, op.descuento_nivel_cotizado, 0)" : "COALESCE(op.descuento_nivel_cotizado, 0)"}::numeric AS descuento_nivel_cotizado, op.precio_unitario_cotizado::numeric AS precio_unitario_cotizado` : ""}
        FROM admin.orden_productos op
        LEFT JOIN admin.productos p ON op.producto_id = p.producto_id
        LEFT JOIN admin.existencias_producto ep ON (ep.producto_id = op.producto_id AND ep.almacen_id = op.almacen_id)
        WHERE op.orden_trabajo_id = $1 AND op.utilizado = true
          ${hasProdExclCol ? "AND COALESCE(op.excluida_alcance, false) = false" : ""}
        ORDER BY op.orden_producto_id ASC;
      `;
      const partRes = await client.query<{
        orden_producto_id: number;
        producto_id: number;
        almacen_id: number | null;
        codigo: string;
        descripcion: string;
        cantidad: string | number;
        precio_unitario: string | number;
        descuento: string | number;
        subtotal: string | number;
        costo_unitario: string | number | null;
        cotizacion_detalle_id?: number | null;
        origen_cotizacion?: boolean;
        descuento_manual_cotizado?: string | number;
        descuento_nivel_cotizado?: string | number;
        precio_unitario_cotizado?: string | number | null;
      }>(partSql, [input.orden_trabajo_id]);

      // Extraer productos adicionales manuales ingresados por el usuario
      const manualProducts = (input.lineas || []).filter(
        (l) => l.tipo_linea === "PRODUCTO" && !l.orden_servicio_id && !l.orden_producto_id
      );

      input.lineas = [
        ...srvRes.rows.map((s) => ({
          tipo_linea: "SERVICIO" as const,
          tipo_servicio_id: s.tipo_servicio_id ? Number(s.tipo_servicio_id) : null,
          orden_servicio_id: Number(s.orden_servicio_id),
          producto_id: null,
          almacen_id: null,
          codigo: s.codigo,
          descripcion: s.descripcion,
          cantidad: Number(s.cantidad),
          precio_unitario: hasSrvQuoteCols && s.origen_cotizacion && s.precio_unitario_cotizado != null
            ? Number(s.precio_unitario_cotizado)
            : Number(s.precio_unitario),
          descuento: Number(s.descuento || 0),
          costo_unitario: null
        })),
        ...partRes.rows.map((r) => ({
          tipo_linea: "REPUESTO" as const,
          producto_id: Number(r.producto_id),
          orden_producto_id: Number(r.orden_producto_id),
          almacen_id: r.almacen_id ? Number(r.almacen_id) : null,
          tipo_servicio_id: null,
          orden_servicio_id: null,
          codigo: r.codigo,
          descripcion: r.descripcion,
          cantidad: Number(r.cantidad),
          precio_unitario: hasProdQuoteCols && r.origen_cotizacion && r.precio_unitario_cotizado != null
            ? Number(r.precio_unitario_cotizado)
            : Number(r.precio_unitario),
          descuento: Number(r.descuento || 0),
          costo_unitario: r.costo_unitario != null ? Number(r.costo_unitario) : null
        })),
        ...manualProducts
      ];

      if (input.lineas.length === 0) {
        let hasExcludedLinesInOt = false;
        if (hasSrvExclCol || hasProdExclCol) {
          const exclCheckRes = await client.query<{ found: number }>(`
            SELECT 1 AS found
            WHERE ${hasSrvExclCol ? "EXISTS (SELECT 1 FROM admin.orden_servicios WHERE orden_trabajo_id = $1 AND COALESCE(excluida_alcance, false) = true)" : "false"}
               OR ${hasProdExclCol ? "EXISTS (SELECT 1 FROM admin.orden_productos WHERE orden_trabajo_id = $1 AND COALESCE(excluida_alcance, false) = true)" : "false"}
            LIMIT 1
          `, [input.orden_trabajo_id]);
          hasExcludedLinesInOt = exclCheckRes.rows.length > 0;
        }
        if (otQuotedContext !== null || hasExcludedLinesInOt) {
          const errEmpty: Error & { code?: string } = new Error(
            `La orden de trabajo #${input.orden_trabajo_id} no posee conceptos ejecutados o consumidos facturables tras los ajustes comerciales aplicados.`
          );
          errEmpty.code = "OT_SIN_CONCEPTOS_FACTURABLES";
          throw errEmpty;
        }
      }

      if (hasSrvQuoteCols || hasProdQuoteCols) {
        quotedLineMetadata = [
          ...srvRes.rows.map((s) =>
            hasSrvQuoteCols && s.origen_cotizacion
              ? {
                  cotizacion_detalle_id: s.cotizacion_detalle_id != null ? Number(s.cotizacion_detalle_id) : null,
                  origen_cotizacion: true,
                  descuento_manual_cotizado: s.descuento_manual_cotizado ?? 0,
                  descuento_nivel_cotizado: s.descuento_nivel_cotizado ?? 0,
                  precio_unitario_cotizado: s.precio_unitario_cotizado ?? s.precio_unitario,
                  subtotal_db: s.subtotal
                }
              : null
          ),
          ...partRes.rows.map((r) =>
            hasProdQuoteCols && r.origen_cotizacion
              ? {
                  cotizacion_detalle_id: r.cotizacion_detalle_id != null ? Number(r.cotizacion_detalle_id) : null,
                  origen_cotizacion: true,
                  descuento_manual_cotizado: r.descuento_manual_cotizado ?? 0,
                  descuento_nivel_cotizado: r.descuento_nivel_cotizado ?? 0,
                  precio_unitario_cotizado: r.precio_unitario_cotizado ?? r.precio_unitario,
                  subtotal_db: r.subtotal
                }
              : null
          ),
          ...manualProducts.map(() => null)
        ];
      }
    }

    // 3.2. Consultar Nivel de Cliente y Porcentajes de Descuento Diferenciados (Zero-Trust Backend)
    let nivelClienteId: number | null = null;
    let porcientoDescuentoServicio = 0.00;
    let porcientoDescuentoProducto = 0.00;
    let porcientoDescuentoNivelLegacy: number | null = null;
    let nivelClienteNombre: string | null = null;

    if (input.cliente_id) {
      const cliRes = await client.query<{
        cliente_id: number;
        nivel_cliente_id: number | null;
        nivel_nombre: string | null;
        descuento_servicio: number | string | null;
        descuento_producto: number | string | null;
        nivel_activo: boolean | null;
      }>(
        `SELECT c.cliente_id, c.nivel_cliente_id, nc.nombre AS nivel_nombre,
                nc.descuento_servicio, nc.descuento_producto, nc.activo AS nivel_activo
         FROM admin.clientes c
         LEFT JOIN admin.nivel_cliente nc ON c.nivel_cliente_id = nc.nivel_cliente_id
         WHERE c.cliente_id = $1 AND c.empresa_id = $2 AND c.fecha_eliminacion IS NULL`,
        [input.cliente_id, input.empresa_id]
      );

      if (cliRes.rows && cliRes.rows.length > 0) {
        const cRow = cliRes.rows[0];
        if (cRow.nivel_cliente_id) {
          nivelClienteId = Number(cRow.nivel_cliente_id);
          nivelClienteNombre = cRow.nivel_nombre || null;
          // Validar que el nivel esté activo para otorgar descuentos
          if (cRow.nivel_activo) {
            porcientoDescuentoServicio = Math.min(100, Math.max(0, Number(cRow.descuento_servicio || 0)));
            porcientoDescuentoProducto = Math.min(100, Math.max(0, Number(cRow.descuento_producto || 0)));
            // Si los porcentajes difieren, NO se asigna un porcentaje único artificial: se almacena null
            porcientoDescuentoNivelLegacy = porcientoDescuentoServicio === porcientoDescuentoProducto
              ? porcientoDescuentoServicio
              : null;
          }
        }
      }
    }

    // 4. Calcular Totales de Líneas con validación rigurosa y descuentos diferenciados
    let subtotalGeneral = 0;
    let descuentoManualTotal = 0;
    let descuentoServicioTotal = 0;
    let descuentoProductoTotal = 0;
    let descuentoNivelTotal = 0;
    let descuentoGeneral = 0;
    let impuestoGeneral = 0.00;
    let totalFactura = 0.00;
    let porcientoImpuestoAplicado: number | null =
      input.porciento_impuesto !== undefined && input.porciento_impuesto !== null
        ? Math.max(0, Number(input.porciento_impuesto))
        : null;
    let importesCongelados = false;
    let exactTotalScale2: bigint | undefined;

    const calculatedLines: CalculatedInvoiceLine[] = [];
    const hasQuotedOtLines =
      Boolean(otQuotedContext) && quotedLineMetadata.some((m) => Boolean(m?.origen_cotizacion));

    if (otQuotedContext) {
      let subtotalGeneralScaled = BigInt(0);
      let descuentoManualTotalScaled = BigInt(0);
      let descuentoServicioTotalScaled = BigInt(0);
      let descuentoProductoTotalScaled = BigInt(0);
      let hasNonQuotedLines = false;

      for (let i = 0; i < input.lineas.length; i++) {
        const linea = input.lineas[i];
        if (!linea.descripcion || !linea.descripcion.trim()) {
          throw new Error(`La línea #${i + 1} debe contener una descripción válida.`);
        }
        if (!["SERVICIO", "PRODUCTO", "REPUESTO"].includes(linea.tipo_linea)) {
          throw new Error(`Tipo de línea no reconocido o no admitido en la línea #${i + 1}: ${linea.tipo_linea}`);
        }

        const cant = Number(linea.cantidad);
        const prec = Number(linea.precio_unitario);
        const descManual = Number(linea.descuento || 0);

        if (isNaN(cant) || cant <= 0) {
          throw new Error(`La cantidad de la línea #${i + 1} (${linea.descripcion}) debe ser mayor a 0.`);
        }
        if (isNaN(prec) || prec < 0) {
          throw new Error(`El precio unitario de la línea #${i + 1} (${linea.descripcion}) no puede ser negativo.`);
        }
        if (isNaN(descManual) || descManual < 0) {
          throw new Error(`El descuento de la línea #${i + 1} (${linea.descripcion}) no puede ser negativo.`);
        }

        const qMeta = quotedLineMetadata[i] || null;
        if (qMeta && qMeta.origen_cotizacion) {
          const cantScaled = parseDecimalToScale2Exact(cant, `lineas[${i}].cantidad`, MAX_NUMERIC_12_2_SCALED);
          const precScaled = parseDecimalToScale2Exact(
            qMeta.precio_unitario_cotizado ?? prec,
            `lineas[${i}].precio_unitario`,
            MAX_NUMERIC_12_2_SCALED
          );
          const lineaBrutoScaled = roundBigIntHalfAwayFromZero(cantScaled * precScaled, BigInt(100));
          const descManualScaled = parseDecimalToScale2Exact(
            qMeta.descuento_manual_cotizado,
            `lineas[${i}].descuento_manual_cotizado`,
            MAX_NUMERIC_12_2_SCALED
          );
          const descNivelScaled = parseDecimalToScale2Exact(
            qMeta.descuento_nivel_cotizado,
            `lineas[${i}].descuento_nivel_cotizado`,
            MAX_NUMERIC_12_2_SCALED
          );
          const descTotalScaled = descManualScaled + descNivelScaled;
          if (descTotalScaled > lineaBrutoScaled) {
            throw new Error(`El descuento cotizado de la línea #${i + 1} (${linea.descripcion}) supera su importe bruto.`);
          }
          const lineaSubtotalNetoScaled = lineaBrutoScaled - descTotalScaled;

          subtotalGeneralScaled += lineaBrutoScaled;
          descuentoManualTotalScaled += descManualScaled;
          if (linea.tipo_linea === "SERVICIO") {
            descuentoServicioTotalScaled += descNivelScaled;
          } else {
            descuentoProductoTotalScaled += descNivelScaled;
          }

          calculatedLines.push({
            lineaBruto: scaled2ToSafeNumber(lineaBrutoScaled, `lineas[${i}].bruto`),
            descManual: scaled2ToSafeNumber(descManualScaled, `lineas[${i}].desc_manual`),
            descNivel: scaled2ToSafeNumber(descNivelScaled, `lineas[${i}].desc_nivel`),
            descTotal: scaled2ToSafeNumber(descTotalScaled, `lineas[${i}].desc_total`),
            subtotalNeto: scaled2ToSafeNumber(lineaSubtotalNetoScaled, `lineas[${i}].subtotal_neto`),
            cotizacion_detalle_id: qMeta.cotizacion_detalle_id,
            origen_cotizacion: true
          });
        } else {
          hasNonQuotedLines = true;
          const cantScaled = parseDecimalToScale2Exact(cant, `lineas[${i}].cantidad`, MAX_NUMERIC_12_2_SCALED);
          const precScaled = parseDecimalToScale2Exact(prec, `lineas[${i}].precio_unitario`, MAX_NUMERIC_12_2_SCALED);
          const lineaBrutoScaled = roundBigIntHalfAwayFromZero(cantScaled * precScaled, BigInt(100));
          const descManualScaled = parseDecimalToScale2Exact(descManual, `lineas[${i}].descuento`, MAX_NUMERIC_12_2_SCALED);
          if (descManualScaled > lineaBrutoScaled) {
            throw new Error(`El descuento manual de la línea #${i + 1} (${linea.descripcion}) no puede superar su importe bruto.`);
          }
          const lineaBaseScaled = lineaBrutoScaled - descManualScaled;
          const pctAplicable = linea.tipo_linea === "SERVICIO" ? porcientoDescuentoServicio : porcientoDescuentoProducto;
          const pctScaled = parseDecimalToScale2Exact(pctAplicable, `lineas[${i}].pct_nivel`, MAX_NUMERIC_12_2_SCALED);
          let descNivelScaled =
            pctScaled > BigInt(0) && lineaBaseScaled > BigInt(0)
              ? roundBigIntHalfAwayFromZero(lineaBaseScaled * pctScaled, BigInt(10000))
              : BigInt(0);
          if (descNivelScaled > lineaBaseScaled) {
            descNivelScaled = lineaBaseScaled;
          }
          const descTotalScaled = descManualScaled + descNivelScaled;
          const lineaSubtotalNetoScaled = lineaBrutoScaled - descTotalScaled;

          subtotalGeneralScaled += lineaBrutoScaled;
          descuentoManualTotalScaled += descManualScaled;
          if (linea.tipo_linea === "SERVICIO") {
            descuentoServicioTotalScaled += descNivelScaled;
          } else {
            descuentoProductoTotalScaled += descNivelScaled;
          }

          calculatedLines.push({
            lineaBruto: scaled2ToSafeNumber(lineaBrutoScaled, `lineas[${i}].bruto`),
            descManual: scaled2ToSafeNumber(descManualScaled, `lineas[${i}].desc_manual`),
            descNivel: scaled2ToSafeNumber(descNivelScaled, `lineas[${i}].desc_nivel`),
            descTotal: scaled2ToSafeNumber(descTotalScaled, `lineas[${i}].desc_total`),
            subtotalNeto: scaled2ToSafeNumber(lineaSubtotalNetoScaled, `lineas[${i}].subtotal_neto`),
            cotizacion_detalle_id: null,
            origen_cotizacion: false
          });
        }
      }

      const descuentoNivelTotalScaled = descuentoServicioTotalScaled + descuentoProductoTotalScaled;
      const descuentoGeneralScaled = descuentoManualTotalScaled + descuentoNivelTotalScaled;
      const subtotalNetoScaled =
        subtotalGeneralScaled > descuentoGeneralScaled
          ? subtotalGeneralScaled - descuentoGeneralScaled
          : BigInt(0);

      let impuestoGeneralScaled = BigInt(0);
      if (input.porciento_impuesto !== undefined && input.porciento_impuesto !== null) {
        const pctImp = Math.max(0, Number(input.porciento_impuesto));
        porcientoImpuestoAplicado = pctImp;
        const pctImpScaled = parseDecimalToScale2Exact(pctImp, "porciento_impuesto", MAX_NUMERIC_12_2_SCALED);
        impuestoGeneralScaled =
          pctImpScaled > BigInt(0) && subtotalNetoScaled > BigInt(0)
            ? roundBigIntHalfAwayFromZero(subtotalNetoScaled * pctImpScaled, BigInt(10000))
            : BigInt(0);
      } else if (input.impuesto !== undefined && input.impuesto !== null && Number(input.impuesto) > 0) {
        impuestoGeneralScaled = parseDecimalToScale2Exact(input.impuesto, "impuesto", MAX_NUMERIC_12_2_SCALED);
      } else if (otQuotedContext.porciento_impuesto_cotizado !== null) {
        porcientoImpuestoAplicado = Math.max(0, Number(otQuotedContext.porciento_impuesto_cotizado));
        const pctImpScaled = parseDecimalToScale2Exact(
          porcientoImpuestoAplicado,
          "porciento_impuesto_cotizado",
          MAX_NUMERIC_12_2_SCALED
        );
        impuestoGeneralScaled =
          pctImpScaled > BigInt(0) && subtotalNetoScaled > BigInt(0)
            ? roundBigIntHalfAwayFromZero(subtotalNetoScaled * pctImpScaled, BigInt(10000))
            : BigInt(0);
      }

      const totalFacturaScaled = subtotalNetoScaled + impuestoGeneralScaled;
      subtotalGeneral = scaled2ToSafeNumber(subtotalGeneralScaled, "subtotal_general");
      descuentoManualTotal = scaled2ToSafeNumber(descuentoManualTotalScaled, "descuento_manual");
      descuentoServicioTotal = scaled2ToSafeNumber(descuentoServicioTotalScaled, "descuento_servicio");
      descuentoProductoTotal = scaled2ToSafeNumber(descuentoProductoTotalScaled, "descuento_producto");
      descuentoNivelTotal = scaled2ToSafeNumber(descuentoNivelTotalScaled, "descuento_nivel");
      descuentoGeneral = scaled2ToSafeNumber(descuentoGeneralScaled, "descuento_general");
      impuestoGeneral = scaled2ToSafeNumber(impuestoGeneralScaled, "impuesto_general");
      totalFactura = scaled2ToSafeNumber(totalFacturaScaled, "total_factura");
      exactTotalScale2 = totalFacturaScaled;
      importesCongelados = hasQuotedOtLines && !hasNonQuotedLines;

      if (hasQuotedOtLines && !hasNonQuotedLines && otQuotedContext.nivel_cliente_cotizado_id != null) {
        nivelClienteId = otQuotedContext.nivel_cliente_cotizado_id;
        porcientoDescuentoServicio = otQuotedContext.porciento_desc_servicio_cotizado;
        porcientoDescuentoProducto = otQuotedContext.porciento_desc_producto_cotizado;
        porcientoDescuentoNivelLegacy =
          porcientoDescuentoServicio === porcientoDescuentoProducto
            ? porcientoDescuentoServicio
            : null;
      }
    } else {
      for (let i = 0; i < input.lineas.length; i++) {
        const linea = input.lineas[i];
        if (!linea.descripcion || !linea.descripcion.trim()) {
          throw new Error(`La línea #${i + 1} debe contener una descripción válida.`);
        }

        // Validación estricta de tipos de línea admitidos
        if (!["SERVICIO", "PRODUCTO", "REPUESTO"].includes(linea.tipo_linea)) {
          throw new Error(`Tipo de línea no reconocido o no admitido en la línea #${i + 1}: ${linea.tipo_linea}`);
        }

        const cant = Number(linea.cantidad);
        const prec = Number(linea.precio_unitario);
        const descManual = Number(linea.descuento || 0);

        if (isNaN(cant) || cant <= 0) {
          throw new Error(`La cantidad de la línea #${i + 1} (${linea.descripcion}) debe ser mayor a 0.`);
        }
        if (isNaN(prec) || prec < 0) {
          throw new Error(`El precio unitario de la línea #${i + 1} (${linea.descripcion}) no puede ser negativo.`);
        }
        if (isNaN(descManual) || descManual < 0) {
          throw new Error(`El descuento de la línea #${i + 1} (${linea.descripcion}) no puede ser negativo.`);
        }

        const lineaBruto = parseFloat((cant * prec).toFixed(2));
        if (descManual > lineaBruto) {
          throw new Error(`El descuento manual de la línea #${i + 1} (${linea.descripcion}) no puede superar su importe bruto.`);
        }

        // Precedencia: 1. Descuento manual de línea; 2. Descuento de nivel sobre la base restante
        const lineaBase = Math.max(0, parseFloat((lineaBruto - descManual).toFixed(2)));

        const pctAplicable = linea.tipo_linea === "SERVICIO"
          ? porcientoDescuentoServicio
          : porcientoDescuentoProducto;

        let descNivelLinea = 0.00;
        if (pctAplicable > 0 && lineaBase > 0) {
          descNivelLinea = parseFloat((lineaBase * (pctAplicable / 100)).toFixed(2));
          descNivelLinea = Math.min(lineaBase, descNivelLinea);
        }

        const descTotalLinea = parseFloat((descManual + descNivelLinea).toFixed(2));
        const lineaSubtotalNeto = Math.max(0, parseFloat((lineaBruto - descTotalLinea).toFixed(2)));

        subtotalGeneral += lineaBruto;
        descuentoManualTotal += descManual;
        if (linea.tipo_linea === "SERVICIO") {
          descuentoServicioTotal += descNivelLinea;
        } else {
          descuentoProductoTotal += descNivelLinea;
        }

        calculatedLines.push({
          lineaBruto,
          descManual,
          descNivel: descNivelLinea,
          descTotal: descTotalLinea,
          subtotalNeto: lineaSubtotalNeto
        });
      }

      subtotalGeneral = parseFloat(subtotalGeneral.toFixed(2));
      descuentoManualTotal = parseFloat(descuentoManualTotal.toFixed(2));
      descuentoServicioTotal = parseFloat(descuentoServicioTotal.toFixed(2));
      descuentoProductoTotal = parseFloat(descuentoProductoTotal.toFixed(2));
      descuentoNivelTotal = parseFloat((descuentoServicioTotal + descuentoProductoTotal).toFixed(2));
      descuentoGeneral = parseFloat((descuentoManualTotal + descuentoNivelTotal).toFixed(2));
      const subtotalNeto = Math.max(0, parseFloat((subtotalGeneral - descuentoGeneral).toFixed(2)));

      // Cálculo de Impuesto
      if (input.porciento_impuesto !== undefined && input.porciento_impuesto !== null && Number(input.porciento_impuesto) > 0) {
        const pctImp = Math.max(0, Number(input.porciento_impuesto));
        impuestoGeneral = parseFloat((subtotalNeto * (pctImp / 100)).toFixed(2));
      } else if (input.impuesto !== undefined && input.impuesto !== null && Number(input.impuesto) > 0) {
        impuestoGeneral = parseFloat(Number(input.impuesto).toFixed(2));
      }

      totalFactura = parseFloat((subtotalNeto + impuestoGeneral).toFixed(2));
    }

    if (totalFactura <= 0) {
      throw new Error("El total de la factura debe ser mayor a 0.");
    }

    const result = await persistPreparedInvoice({
      client,
      empresa_id: input.empresa_id,
      usuario_id: input.usuario_id,
      tipoFactura,
      cliente_id: input.cliente_id || null,
      orden_trabajo_id: input.orden_trabajo_id || null,
      fecha_factura: input.fecha_factura,
      fecha_vencimiento: input.fecha_vencimiento,
      observacion: input.observacion,
      condicion_venta: input.condicion_venta,
      pagos_iniciales: input.pagos_iniciales,
      lineas: input.lineas,
      calculatedLines,
      totals: {
        subtotalGeneral,
        descuentoGeneral,
        descuentoNivelTotal,
        descuentoServicioTotal,
        descuentoProductoTotal,
        impuestoGeneral,
        totalFactura,
        porcientoImpuesto: porcientoImpuestoAplicado,
        nivelClienteId,
        nivelClienteNombre,
        porcientoDescuentoServicio,
        porcientoDescuentoProducto,
        porcientoDescuentoNivelLegacy,
        origenCotizacionId: otQuotedContext ? otQuotedContext.origen_cotizacion_id : null,
        importesCongelados,
        exactTotalScale2
      }
    });

    if (isInternalTransaction) {
      await client.query("COMMIT");
    }

    return result;

  } catch (err) {
    if (isInternalTransaction) {
      await client.query("ROLLBACK").catch(() => {});
    }
    console.error("Error en crearFactura:", err);
    throw err;
  } finally {
    if (isInternalTransaction) {
      client.release();
    }
  }
}

/**
 * Emite una factura directamente desde una cotización aprobada y bloqueada FOR UPDATE,
 * preservando importes exactos con aritmética decimal BigInt (diferencia RD$ 0.00),
 * generando salida SAL_VENTA únicamente para líneas PRODUCTO (nunca SERVICIO),
 * soportando CONTADO y CREDITO sin alterar el flujo estándar de crearFactura.
 */
export async function crearFacturaDesdeCotizacionAprobada(
  input: CrearFacturaDesdeCotizacionInput,
  client: PoolClient
): Promise<FacturaCompletaResult> {
  if (!client) {
    throw new QuoteError("INTERNAL_ERROR", "La emisión desde cotización requiere una transacción activa.", 500);
  }
  if (!input.empresa_id || input.empresa_id <= 0) {
    throw new QuoteError("VALIDATION_ERROR", "empresa_id es obligatorio.", 422);
  }
  if (!input.usuario_id || input.usuario_id <= 0) {
    throw new QuoteError("VALIDATION_ERROR", "usuario_id es obligatorio.", 422);
  }
  if (!input.tipo_factura_id || input.tipo_factura_id <= 0) {
    throw new QuoteError("INVALID_INVOICE_TYPE", "El tipo de factura es obligatorio.", 422);
  }
  if (!input.cotizacion_lineas || input.cotizacion_lineas.length === 0) {
    throw new QuoteError("VALIDATION_ERROR", "La cotización no contiene líneas facturables.", 422);
  }

  const hdr = input.cotizacion_header;

  // Orden global de locks (Paso 2): Advisory lock de facturación tras lock de cotizaciones
  await client.query("SELECT pg_advisory_xact_lock($1)", [BILLING_ADVISORY_LOCK_ID]);

  try {
    await ensureReversalTraceabilitySchema(client);
  } catch (eTrace) {
    console.warn("Could not ensure reversal traceability schema:", eTrace);
  }

  // 1. Validar tipo de factura (prohíbe COT y NC)
  const tfCols = await getTableColumns(client, "tipo_factura");
  const tfRes = await client.query<{
    tipo_factura_id: number;
    codigo: string;
    nombre: string;
    estado?: string | null;
    activo?: boolean;
  }>(
    `SELECT tipo_factura_id, codigo, nombre${tfCols.has("estado") ? ", estado" : ""}${tfCols.has("activo") ? ", activo" : ""}
     FROM admin.tipo_factura
     WHERE tipo_factura_id = $1`,
    [input.tipo_factura_id]
  );
  if (!tfRes.rows || tfRes.rows.length === 0) {
    throw new QuoteError("INVALID_INVOICE_TYPE", `El tipo de factura #${input.tipo_factura_id} no existe.`, 422);
  }
  const tipoFactura = tfRes.rows[0];
  if (
    (tfCols.has("activo") && tipoFactura.activo === false) ||
    (tfCols.has("estado") && tipoFactura.estado != null && String(tipoFactura.estado).toUpperCase() !== "ACTIVO")
  ) {
    throw new QuoteError("INVALID_INVOICE_TYPE", `El tipo de factura '${tipoFactura.nombre}' está inactivo.`, 422);
  }
  const tfCodigo = String(tipoFactura.codigo || "").trim().toUpperCase();
  if (tfCodigo === "COT" || tfCodigo === "NC" || tfCodigo === "COTIZACION" || tfCodigo === "NOTA_CREDITO") {
    throw new QuoteError(
      "INVALID_INVOICE_TYPE",
      `El tipo de documento '${tfCodigo}' no es válido para emitir una factura comercial.`,
      422
    );
  }

  // 2. Validar cliente activo
  const cliCols = await getTableColumns(client, "clientes");
  const cliRes = await client.query<{
    cliente_id: number;
    activo?: boolean | null;
    fecha_eliminacion?: Date | null;
  }>(
    `SELECT cliente_id, fecha_eliminacion
            ${cliCols.has("activo") ? ", activo" : ""}
     FROM admin.clientes
     WHERE cliente_id = $1 AND empresa_id = $2`,
    [hdr.cliente_id, input.empresa_id]
  );
  if (!cliRes.rows || cliRes.rows.length === 0 || cliRes.rows[0].fecha_eliminacion != null) {
    throw new QuoteError("CLIENT_INACTIVE", "El cliente de la cotización no existe o fue eliminado.", 422);
  }
  if (cliCols.has("activo") && cliRes.rows[0].activo === false) {
    throw new QuoteError("CLIENT_INACTIVE", "El cliente de la cotización se encuentra inactivo.", 422);
  }

  // 3. Revalidar importes línea por línea y total con BigInt dentro de límites NUMERIC(12,2)
  let subtotalBrutoScaled = BigInt(0);
  let descManualTotalScaled = BigInt(0);
  let descServicioTotalScaled = BigInt(0);
  let descProductoTotalScaled = BigInt(0);

  const invoiceLines: LineaFacturaInput[] = [];
  const calculatedLines: CalculatedInvoiceLine[] = [];

  for (let i = 0; i < input.cotizacion_lineas.length; i++) {
    const line = input.cotizacion_lineas[i];
    if (line.tipo_linea !== "SERVICIO" && line.tipo_linea !== "PRODUCTO") {
      throw new QuoteError("VALIDATION_ERROR", `Tipo de línea no soportado en detalle #${i + 1}.`, 422);
    }

    const cantScaled = parseDecimalToScale2Exact(line.cantidad, `cotizacion_lineas[${i}].cantidad`, MAX_NUMERIC_12_2_SCALED);
    if (cantScaled <= BigInt(0)) {
      throw new QuoteError("VALIDATION_ERROR", `La cantidad de la línea #${i + 1} debe ser mayor a 0.`, 422);
    }
    const precScaled = parseDecimalToScale2Exact(line.precio_unitario, `cotizacion_lineas[${i}].precio_unitario`, MAX_NUMERIC_12_2_SCALED);
    const descManualScaled = parseDecimalToScale2Exact(line.descuento_manual_monto, `cotizacion_lineas[${i}].descuento_manual`, MAX_NUMERIC_12_2_SCALED);
    const descNivelScaled = parseDecimalToScale2Exact(line.descuento_nivel_monto, `cotizacion_lineas[${i}].descuento_nivel`, MAX_NUMERIC_12_2_SCALED);

    const lineaBrutoScaled = roundBigIntHalfAwayFromZero(cantScaled * precScaled, BigInt(100));
    if (lineaBrutoScaled > MAX_NUMERIC_12_2_SCALED) {
      throw new QuoteError(
        "PRECISION_INCOMPATIBLE",
        `El importe bruto de la línea #${i + 1} excede NUMERIC(12,2) de Facturación.`,
        422
      );
    }

    const descTotalLineScaled = descManualScaled + descNivelScaled;
    assertExactMonetaryMatch(
      line.descuento_total_monto,
      scaled2ToSafeNumber(descTotalLineScaled, `cotizacion_lineas[${i}].descuento_total`),
      `cotizacion_lineas[${i}].descuento_total`
    );

    if (descTotalLineScaled > lineaBrutoScaled) {
      throw new QuoteError("PRECISION_INCOMPATIBLE", `Los descuentos de la línea #${i + 1} superan su importe bruto.`, 422);
    }
    const lineaSubtotalNetoScaled = lineaBrutoScaled - descTotalLineScaled;
    assertExactMonetaryMatch(
      line.subtotal_neto,
      scaled2ToSafeNumber(lineaSubtotalNetoScaled, `cotizacion_lineas[${i}].subtotal_neto`),
      `cotizacion_lineas[${i}].subtotal_neto`
    );

    if (line.tipo_linea === "PRODUCTO") {
      if (!line.producto_id || !line.almacen_id) {
        throw new QuoteError(
          "WAREHOUSE_INVALID",
          `La línea de producto #${i + 1} (${line.descripcion}) requiere producto_id y almacen_id válidos.`,
          422
        );
      }

      const prodCheck = await client.query<{ estado: string | null }>(
        `SELECT COALESCE(estado, 'ACTIVO') AS estado
         FROM admin.productos
         WHERE producto_id = $1 AND empresa_id = $2`,
        [line.producto_id, input.empresa_id]
      );
      if (!prodCheck.rows || prodCheck.rows.length === 0 || String(prodCheck.rows[0].estado || "").toUpperCase() !== "ACTIVO") {
        throw new QuoteError(
          "PRODUCT_INACTIVE",
          `El producto '${line.descripcion}' (#${line.producto_id}) no existe o está inactivo.`,
          422
        );
      }

      const almCheck = await client.query<{ estado: string | null }>(
        `SELECT estado
         FROM admin.almacenes
         WHERE almacen_id = $1 AND empresa_id = $2`,
        [line.almacen_id, input.empresa_id]
      );
      if (!almCheck.rows || almCheck.rows.length === 0 || String(almCheck.rows[0].estado || "").toUpperCase() !== "ACTIVO") {
        throw new QuoteError(
          "WAREHOUSE_INVALID",
          `El almacén #${line.almacen_id} no pertenece a la empresa o está inactivo.`,
          422
        );
      }
    }

    subtotalBrutoScaled += lineaBrutoScaled;
    descManualTotalScaled += descManualScaled;
    if (line.tipo_linea === "SERVICIO") {
      descServicioTotalScaled += descNivelScaled;
    } else {
      descProductoTotalScaled += descNivelScaled;
    }

    invoiceLines.push({
      tipo_linea: line.tipo_linea,
      almacen_id: line.tipo_linea === "PRODUCTO" ? line.almacen_id : null,
      producto_id: line.tipo_linea === "PRODUCTO" ? line.producto_id : null,
      tipo_servicio_id: line.tipo_linea === "SERVICIO" ? line.tipo_servicio_id : null,
      orden_servicio_id: null,
      orden_producto_id: null,
      codigo: line.codigo || (line.tipo_linea === "SERVICIO" ? "SRV-COT" : "PRD-COT"),
      descripcion: line.descripcion,
      cantidad: scaled2ToSafeNumber(cantScaled, `cotizacion_lineas[${i}].cantidad`),
      precio_unitario: scaled2ToSafeNumber(precScaled, `cotizacion_lineas[${i}].precio_unitario`),
      descuento: scaled2ToSafeNumber(descManualScaled, `cotizacion_lineas[${i}].descuento_manual`),
      costo_unitario: line.costo_unitario_snapshot != null ? Number(line.costo_unitario_snapshot) : null
    });

    calculatedLines.push({
      lineaBruto: scaled2ToSafeNumber(lineaBrutoScaled, `cotizacion_lineas[${i}].linea_bruto`),
      descManual: scaled2ToSafeNumber(descManualScaled, `cotizacion_lineas[${i}].desc_manual`),
      descNivel: scaled2ToSafeNumber(descNivelScaled, `cotizacion_lineas[${i}].desc_nivel`),
      descTotal: scaled2ToSafeNumber(descTotalLineScaled, `cotizacion_lineas[${i}].desc_total`),
      subtotalNeto: scaled2ToSafeNumber(lineaSubtotalNetoScaled, `cotizacion_lineas[${i}].subtotal_neto`),
      cotizacion_detalle_id: line.cotizacion_detalle_id,
      origen_cotizacion: true
    });
  }

  const descNivelTotalScaled = descServicioTotalScaled + descProductoTotalScaled;
  const descTotalScaled = descManualTotalScaled + descNivelTotalScaled;
  if (descTotalScaled > subtotalBrutoScaled) {
    throw new QuoteError("PRECISION_INCOMPATIBLE", "Los descuentos totales exceden el subtotal bruto.", 422);
  }
  const subtotalNetoScaled = subtotalBrutoScaled - descTotalScaled;

  const pctImpScaled = parseDecimalToScale2Exact(hdr.impuesto_porcentaje ?? 0, "impuesto_porcentaje", MAX_NUMERIC_12_2_SCALED);
  const impuestoScaled =
    pctImpScaled > BigInt(0) && subtotalNetoScaled > BigInt(0)
      ? roundBigIntHalfAwayFromZero(subtotalNetoScaled * pctImpScaled, BigInt(10000))
      : BigInt(0);
  const totalScaled = subtotalNetoScaled + impuestoScaled;

  if (totalScaled > MAX_NUMERIC_12_2_SCALED || subtotalBrutoScaled > MAX_NUMERIC_12_2_SCALED) {
    throw new QuoteError(
      "PRECISION_INCOMPATIBLE",
      "Los totales de la cotización superan el límite NUMERIC(12,2) de Facturación.",
      422
    );
  }
  if (totalScaled <= BigInt(0)) {
    throw new QuoteError("INVALID_AMOUNT", "El total de la factura generada debe ser mayor a 0.", 422);
  }

  // Verificar coincidencia RD$ 0.00 respecto a cabecera cotizada
  assertExactMonetaryMatch(hdr.subtotal_bruto, scaled2ToSafeNumber(subtotalBrutoScaled, "subtotal_bruto"), "cabecera.subtotal_bruto");
  assertExactMonetaryMatch(hdr.descuento_manual_monto, scaled2ToSafeNumber(descManualTotalScaled, "descuento_manual"), "cabecera.descuento_manual");
  assertExactMonetaryMatch(hdr.descuento_nivel_monto, scaled2ToSafeNumber(descNivelTotalScaled, "descuento_nivel"), "cabecera.descuento_nivel");
  assertExactMonetaryMatch(hdr.descuento_total, scaled2ToSafeNumber(descTotalScaled, "descuento_total"), "cabecera.descuento_total");
  assertExactMonetaryMatch(hdr.impuesto_total, scaled2ToSafeNumber(impuestoScaled, "impuesto_total"), "cabecera.impuesto_total");
  assertExactMonetaryMatch(hdr.total, scaled2ToSafeNumber(totalScaled, "total"), "cabecera.total");

  // 4. Validar condición de venta y pago
  const condicionVenta: CondicionVenta = input.condicion_venta === "CREDITO" ? "CREDITO" : "CONTADO";
  if (condicionVenta === "CREDITO") {
    if (input.pagos_iniciales && input.pagos_iniciales.length > 0) {
      throw new QuoteError("VALIDATION_ERROR", "Una factura a crédito no puede registrar pagos iniciales.", 422);
    }
  } else {
    if (!input.pagos_iniciales || input.pagos_iniciales.length === 0) {
      throw new QuoteError("VALIDATION_ERROR", "Debe proporcionar los datos de pago para emitir la factura al contado.", 422);
    }
    const tpId = Number(input.pagos_iniciales[0]?.tipo_pago_id);
    if (!Number.isInteger(tpId) || tpId <= 0) {
      throw new QuoteError("VALIDATION_ERROR", "Debe seleccionar una forma de pago válida.", 422);
    }
    const tpCols = await getTableColumns(client, "tipo_pago");
    const tpCheck = await client.query<{ codigo: string; estado?: string | null; activo?: boolean }>(
      `SELECT codigo${tpCols.has("estado") ? ", estado" : ""}${tpCols.has("activo") ? ", activo" : ""} FROM admin.tipo_pago WHERE tipo_pago_id = $1`,
      [tpId]
    );
    if (
      !tpCheck.rows ||
      tpCheck.rows.length === 0 ||
      (tpCols.has("activo") && tpCheck.rows[0].activo === false) ||
      (tpCols.has("estado") && tpCheck.rows[0].estado != null && String(tpCheck.rows[0].estado).toUpperCase() !== "ACTIVO")
    ) {
      throw new QuoteError("VALIDATION_ERROR", `La forma de pago #${tpId} no existe o está inactiva.`, 422);
    }
    if (String(tpCheck.rows[0].codigo || "").toUpperCase() === "CREDITO") {
      throw new QuoteError("VALIDATION_ERROR", "La forma de pago CREDITO no puede usarse en condición CONTADO.", 422);
    }
  }

  const pctServNum = Number(hdr.porciento_descuento_servicio ?? 0);
  const pctProdNum = Number(hdr.porciento_descuento_producto ?? 0);
  const pctLegacyNum = pctServNum === pctProdNum ? pctServNum : null;

  return persistPreparedInvoice({
    client,
    empresa_id: input.empresa_id,
    usuario_id: input.usuario_id,
    tipoFactura: {
      tipo_factura_id: Number(tipoFactura.tipo_factura_id),
      codigo: String(tipoFactura.codigo),
      nombre: String(tipoFactura.nombre)
    },
    cliente_id: hdr.cliente_id,
    orden_trabajo_id: null,
    fecha_factura: input.fecha_factura,
    fecha_vencimiento: input.fecha_vencimiento,
    observacion: input.observacion ?? `Factura generada desde cotización aprobada ${hdr.codigo_cotizacion}`,
    condicion_venta: condicionVenta,
    pagos_iniciales: input.pagos_iniciales,
    lineas: invoiceLines,
    calculatedLines,
    totals: {
      subtotalGeneral: scaled2ToSafeNumber(subtotalBrutoScaled, "subtotal_general"),
      descuentoGeneral: scaled2ToSafeNumber(descTotalScaled, "descuento_general"),
      descuentoNivelTotal: scaled2ToSafeNumber(descNivelTotalScaled, "descuento_nivel"),
      descuentoServicioTotal: scaled2ToSafeNumber(descServicioTotalScaled, "descuento_servicio"),
      descuentoProductoTotal: scaled2ToSafeNumber(descProductoTotalScaled, "descuento_producto"),
      impuestoGeneral: scaled2ToSafeNumber(impuestoScaled, "impuesto_general"),
      totalFactura: scaled2ToSafeNumber(totalScaled, "total_factura"),
      porcientoImpuesto: scaled2ToSafeNumber(pctImpScaled, "porciento_impuesto"),
      nivelClienteId: hdr.nivel_cliente_id,
      nivelClienteNombre: hdr.nivel_cliente_nombre ?? null,
      porcientoDescuentoServicio: pctServNum,
      porcientoDescuentoProducto: pctProdNum,
      porcientoDescuentoNivelLegacy: pctLegacyNum,
      origenCotizacionId: hdr.cotizacion_id,
      importesCongelados: true,
      exactTotalScale2: totalScaled
    }
  });
}

/**
 * Obtiene la factura activa de una Orden de Trabajo o la crea automáticamente
 * si aún no existe (FIX-FAC-TALLER-1).
 * Reutiliza íntegramente crearFactura garantizando:
 * - 0 movimientos adicionales de inventario para repuestos consumidos (tipo_linea = REPUESTO)
 * - Mismo motor transaccional
 * - Manejo robusto de concurrencia e idempotencia
 */
export async function getOrCreateInvoiceForWorkOrder(
  input: GetOrCreateInvoiceForWorkOrderInput,
  externalClient?: PoolClient
): Promise<{ factura: FacturaRow; created: boolean }> {
  const pool = getPool();
  const client = externalClient || (await pool.connect());
  const isInternalTransaction = !externalClient;

  try {
    if (isInternalTransaction) {
      await client.query("BEGIN");
    }

    // 1. Bloquear la Orden de Trabajo PRIMERO para prevenir deadlocks con ajustes/consumos concurrentes
    const otCols = await getTableColumns(client, "ordenes_trabajo");
    const hasOtOrigin = otCols.has("origen_cotizacion_id");
    const otRes = await client.query(`
      SELECT ot.orden_trabajo_id, ot.codigo_orden, ot.cliente_id, c.empresa_id,
             ot.estado_orden_id, eot.codigo AS estado_codigo, eot.nombre AS estado_nombre
             ${hasOtOrigin ? ", ot.origen_cotizacion_id" : ""}
      FROM admin.ordenes_trabajo ot
      JOIN admin.clientes c ON ot.cliente_id = c.cliente_id
      LEFT JOIN admin.estado_orden_trabajo eot ON ot.estado_orden_id = eot.estado_orden_id
      WHERE ot.orden_trabajo_id = $1
      FOR UPDATE OF ot
    `, [input.orden_trabajo_id]);

    if (!otRes.rows || otRes.rows.length === 0) {
      throw new Error(`La Orden de Trabajo #${input.orden_trabajo_id} no existe.`);
    }

    const ot = otRes.rows[0];

    // 2. Verificar si ya existe una factura activa para esta orden (Sección 9)
    const facCols = await getTableColumns(client, "facturas");
    const colCondicion = facCols.has("condicion_venta") ? "f.condicion_venta" : "'CONTADO'";
    const existingFacRes = await client.query(`
      SELECT f.factura_id,
             f.empresa_id,
             COALESCE(f.codigo_factura, f.numero_factura, f.factura_id::text) AS codigo_factura,
             f.numero_factura,
             f.estado,
             ${colCondicion} AS condicion_venta,
             COALESCE(f.total, f.total_factura, 0)::numeric AS total,
             COALESCE(f.total_factura, f.total, 0)::numeric AS total_factura,
             COALESCE(f.monto_pagado, 0)::numeric AS monto_pagado,
             COALESCE(f.balance_pendiente, 0)::numeric AS balance_pendiente
      FROM admin.facturas f
      WHERE f.orden_trabajo_id = $1 AND f.empresa_id = $2 AND f.estado <> 'ANULADA'
      ORDER BY f.factura_id DESC
      LIMIT 1
      FOR UPDATE OF f
    `, [input.orden_trabajo_id, input.empresa_id]);

    if (existingFacRes.rows && existingFacRes.rows.length > 0) {
      const existing = existingFacRes.rows[0] as FacturaRow;
      if (isInternalTransaction) {
        await client.query("COMMIT");
      }
      return {
        factura: {
          ...existing,
          total: Number(existing.total || existing.total_factura || 0),
          total_factura: Number(existing.total_factura || existing.total || 0),
          monto_pagado: Number(existing.monto_pagado || 0),
          balance_pendiente: Number(existing.balance_pendiente ?? 0),
          condicion_venta: (existing.condicion_venta as CondicionVenta) || "CONTADO"
        },
        created: false
      };
    }

    const osCols = await getTableColumns(client, "orden_servicios");
    const opCols = await getTableColumns(client, "orden_productos");
    const hasOsExcl = osCols.has("excluida_alcance");
    const hasOpExcl = opCols.has("excluida_alcance");

    // 3. Consultar servicios activos no excluidos
    const servicesRes = await client.query(`
      SELECT
        os.orden_servicio_id,
        os.tipo_servicio_id,
        COALESCE(os.codigo_servicio, 'SRV-' || LPAD(os.orden_servicio_id::text, 4, '0')) AS codigo,
        COALESCE(ts.nombre, 'Servicio de Taller') AS descripcion,
        COALESCE(os.cantidad, 1)::numeric AS cantidad,
        COALESCE(os.precio_unitario, 0)::numeric AS precio_unitario,
        COALESCE(os.valor_descuento, 0)::numeric AS descuento,
        COALESCE(
          NULLIF(os.subtotal, 0),
          ROUND((COALESCE(os.cantidad, 1) * COALESCE(os.precio_unitario, 0)) - COALESCE(os.valor_descuento, 0), 2)
        )::numeric AS subtotal
      FROM admin.orden_servicios os
      LEFT JOIN admin.tipo_servicio ts ON os.tipo_servicio_id = ts.tipo_servicio_id
      WHERE os.orden_trabajo_id = $1 AND (os.activo IS DISTINCT FROM false)
        ${hasOsExcl ? "AND COALESCE(os.excluida_alcance, false) = false" : ""}
      ORDER BY os.orden_servicio_id ASC
    `, [input.orden_trabajo_id]);

    // 4. Consultar repuestos estrictamente utilizados (utilizado = true) y no excluidos (Sección 6)
    const partsRes = await client.query(`
      SELECT
        op.orden_producto_id,
        op.producto_id,
        op.almacen_id,
        COALESCE(p.codigo_producto, 'PRD-' || LPAD(op.producto_id::text, 4, '0')) AS codigo,
        COALESCE(p.nombre, 'Repuesto #' || op.producto_id::text) AS descripcion,
        COALESCE(op.cantidad, 1)::numeric AS cantidad,
        COALESCE(op.precio_unitario, 0)::numeric AS precio_unitario,
        COALESCE(op.valor_descuento, 0)::numeric AS descuento,
        COALESCE(
          NULLIF(op.subtotal, 0),
          ROUND((COALESCE(op.cantidad, 1) * COALESCE(op.precio_unitario, 0)) - COALESCE(op.valor_descuento, 0), 2)
        )::numeric AS subtotal
      FROM admin.orden_productos op
      LEFT JOIN admin.productos p ON op.producto_id = p.producto_id
      WHERE op.orden_trabajo_id = $1
        AND op.utilizado = true
        ${hasOpExcl ? "AND COALESCE(op.excluida_alcance, false) = false" : ""}
      ORDER BY op.orden_producto_id ASC
    `, [input.orden_trabajo_id]);

    // 5. Construir líneas para el motor central de facturación
    const lineas: LineaFacturaInput[] = [];

    for (const s of servicesRes.rows || []) {
      lineas.push({
        tipo_linea: "SERVICIO",
        tipo_servicio_id: s.tipo_servicio_id ? Number(s.tipo_servicio_id) : null,
        orden_servicio_id: Number(s.orden_servicio_id),
        codigo: s.codigo,
        descripcion: s.descripcion,
        cantidad: Number(s.cantidad),
        precio_unitario: Number(s.precio_unitario),
        descuento: Number(s.descuento || 0)
      });
    }

    for (const r of partsRes.rows || []) {
      lineas.push({
        tipo_linea: "REPUESTO",
        producto_id: Number(r.producto_id),
        almacen_id: r.almacen_id ? Number(r.almacen_id) : null,
        orden_producto_id: Number(r.orden_producto_id),
        codigo: r.codigo,
        descripcion: r.descripcion,
        cantidad: Number(r.cantidad),
        precio_unitario: Number(r.precio_unitario),
        descuento: Number(r.descuento || 0)
      });
    }

    if (lineas.length === 0) {
      let hasExcludedLinesInOt = false;
      if (hasOsExcl || hasOpExcl) {
        const exclRes = await client.query<{ found: number }>(`
          SELECT 1 AS found
          WHERE ${hasOsExcl ? "EXISTS (SELECT 1 FROM admin.orden_servicios WHERE orden_trabajo_id = $1 AND COALESCE(excluida_alcance, false) = true)" : "false"}
             OR ${hasOpExcl ? "EXISTS (SELECT 1 FROM admin.orden_productos WHERE orden_trabajo_id = $1 AND COALESCE(excluida_alcance, false) = true)" : "false"}
          LIMIT 1
        `, [input.orden_trabajo_id]);
        hasExcludedLinesInOt = exclRes.rows.length > 0;
      }
      if ((hasOtOrigin && ot.origen_cotizacion_id != null) || hasExcludedLinesInOt) {
        const errSinConceptos: Error & { code?: string } = new Error(
          `La orden de trabajo ${ot.codigo_orden || `#${input.orden_trabajo_id}`} quedó sin conceptos facturables tras los ajustes aplicados. Debe registrar al menos un concepto adicional ejecutado antes de facturar.`
        );
        errSinConceptos.code = "OT_SIN_CONCEPTOS_FACTURABLES";
        throw errSinConceptos;
      }
      lineas.push({
        tipo_linea: "SERVICIO",
        codigo: "SRV-TALLER",
        descripcion: `Servicio de Taller — Orden ${ot.codigo_orden || `#${input.orden_trabajo_id}`}`,
        cantidad: 1,
        precio_unitario: 0,
        descuento: 0
      });
    }

    // 6. Obtener ID de tipo_factura para ORDEN_TRABAJO
    let tipoFacturaId = 1;
    const tfRes = await client.query(`
      SELECT tipo_factura_id FROM admin.tipo_factura WHERE codigo = 'ORDEN_TRABAJO' LIMIT 1
    `);
    if (tfRes.rows && tfRes.rows.length > 0) {
      tipoFacturaId = Number(tfRes.rows[0].tipo_factura_id);
    }

    // 7. Invocar el motor central crearFactura
    try {
      const res = await crearFactura({
        empresa_id: input.empresa_id || Number(ot.empresa_id || 1),
        usuario_id: input.usuario_id,
        cliente_id: ot.cliente_id ? Number(ot.cliente_id) : null,
        tipo_factura_id: tipoFacturaId,
        orden_trabajo_id: input.orden_trabajo_id,
        observacion: input.observacion || `Factura de taller generada en entrega de Orden ${ot.codigo_orden || `#${input.orden_trabajo_id}`}`,
        lineas
      }, client);

      if (isInternalTransaction) {
        await client.query("COMMIT");
      }

      return { factura: res.factura, created: true };
    } catch (err: unknown) {
      const dbErr = err as { code?: string; message?: string };
      // Concurrencia (Sección 13): Si otra transacción creó la factura simultáneamente
      if (dbErr.code === "OT_YA_FACTURADA" || dbErr.code === "23505" || String(dbErr.message || "").includes("orden_trabajo")) {
        const raceCheck = await client.query(`
          SELECT f.factura_id,
                 f.empresa_id,
                 COALESCE(f.codigo_factura, f.numero_factura, f.factura_id::text) AS codigo_factura,
                 f.numero_factura,
                 f.estado,
                 ${colCondicion} AS condicion_venta,
                 COALESCE(f.total, f.total_factura, 0)::numeric AS total,
                 COALESCE(f.total_factura, f.total, 0)::numeric AS total_factura,
                 COALESCE(f.monto_pagado, 0)::numeric AS monto_pagado,
                 COALESCE(f.balance_pendiente, 0)::numeric AS balance_pendiente
          FROM admin.facturas f
          WHERE f.orden_trabajo_id = $1 AND f.empresa_id = $2 AND f.estado <> 'ANULADA'
          ORDER BY f.factura_id DESC LIMIT 1
        `, [input.orden_trabajo_id, input.empresa_id]);

        if (raceCheck.rows && raceCheck.rows.length > 0) {
          if (isInternalTransaction) {
            await client.query("COMMIT");
          }
          const raceFac = raceCheck.rows[0] as FacturaRow;
          return {
            factura: {
              ...raceFac,
              total: Number(raceFac.total || raceFac.total_factura || 0),
              total_factura: Number(raceFac.total_factura || raceFac.total || 0),
              monto_pagado: Number(raceFac.monto_pagado || 0),
              balance_pendiente: Number(raceFac.balance_pendiente ?? 0),
              condicion_venta: (raceFac.condicion_venta as CondicionVenta) || "CONTADO"
            },
            created: false
          };
        }
      }
      throw err;
    }
  } catch (err) {
    if (isInternalTransaction) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw err;
  } finally {
    if (isInternalTransaction) {
      client.release();
    }
  }
}

/**
 * Registra un pago sobre una factura existente manteniendo la consistencia
 * atómica de montos y estados, con soporte para pagos múltiples.
 */
export async function registrarPago(
  input: RegistrarPagoInput,
  externalClient?: PoolClient
): Promise<{ pago: PagoRow; factura: FacturaRow }> {
  const pool = getPool();
  const client = externalClient || (await pool.connect());
  const isInternalTransaction = !externalClient;

  try {
    if (isInternalTransaction) {
      await client.query("BEGIN");
    }

    // 0. Concurrencia segura: Lock consultivo para registro de pagos
    await client.query("SELECT pg_advisory_xact_lock($1)", [BILLING_ADVISORY_LOCK_ID]);

    // 1. Validaciones de entrada
    const monto = Number(input.monto);
    if (isNaN(monto) || monto <= 0) {
      throw new Error("El monto del pago debe ser mayor a 0.");
    }
    if (!input.tipo_pago_id || input.tipo_pago_id <= 0) {
      throw new Error("Debe seleccionar un tipo de pago válido.");
    }
    if (!input.usuario_id || input.usuario_id <= 0) {
      throw new Error("El usuario que registra el pago es obligatorio.");
    }

    // 2. Lock de la factura FOR UPDATE con validación Multitenant
    const facRes = await client.query(`
      SELECT *
      FROM admin.facturas
      WHERE factura_id = $1 AND empresa_id = $2
      FOR UPDATE
    `, [input.factura_id, input.empresa_id]);

    if (!facRes.rows || facRes.rows.length === 0) {
      throw new Error(`La factura #${input.factura_id} no existe o no pertenece a su empresa.`);
    }

    const factura: FacturaRow = facRes.rows[0];
    if (factura.estado === "ANULADA") {
      throw new Error(`No es posible registrar pagos en una factura anulada (${factura.codigo_factura}).`);
    }

    // 3. Consultar pagos aplicados actuales para calcular el nuevo acumulado
    const pagosRes = await client.query(`
      SELECT COALESCE(SUM(p.monto_pago), 0)::numeric AS total_pagado
      FROM admin.pagos p
      JOIN admin.facturas f ON p.factura_id = f.factura_id
      WHERE p.factura_id = $1 AND f.empresa_id = $2 AND (p.estado = 'APLICADO' OR p.estado IS NULL)
    `, [input.factura_id, input.empresa_id]);

    const totalPagadoPrevio = parseFloat(pagosRes.rows[0]?.total_pagado || "0");
    const totalFacturaNum = Number(factura.total) > 0
      ? Number(factura.total)
      : (Number(factura.total_factura) > 0
          ? Number(factura.total_factura)
          : (Number(factura.subtotal) > 0
              ? Number(factura.subtotal)
              : Number(factura.balance_pendiente || 0)));
    const totalFactura = parseFloat(totalFacturaNum.toFixed(2));
    const nuevoTotalPagado = parseFloat((totalPagadoPrevio + monto).toFixed(2));

    // Regla: No permitir total de pagos activos mayor que total de factura
    if (nuevoTotalPagado > totalFactura) {
      const pendienteActual = Math.max(0, parseFloat((totalFactura - totalPagadoPrevio).toFixed(2)));
      throw new Error(
        `El pago de RD$ ${monto.toFixed(2)} excede el balance pendiente de la factura (RD$ ${pendienteActual.toFixed(2)}). Total factura: RD$ ${totalFactura.toFixed(2)}.`
      );
    }

    const nuevoBalancePendiente = Math.max(0, parseFloat((totalFactura - nuevoTotalPagado).toFixed(2)));

    // Determinar nuevo estado (respetando facturas_estado_ck: PENDIENTE, EMITIDA, PAGADA, ANULADA)
    let nuevoEstado: EstadoFactura = factura.estado;
    if (nuevoTotalPagado >= totalFactura) {
      nuevoEstado = "PAGADA";
    } else {
      nuevoEstado = (factura.estado === "EMITIDA" || factura.estado === "PENDIENTE") ? factura.estado : "PENDIENTE";
    }

    // 4. Insertar registro en admin.pagos generando pago_id seguro
    const maxPagoRes = await client.query(
      `SELECT COALESCE(MAX(pago_id), 0) + 1 AS next_id FROM admin.pagos`
    );
    const nextPagoId = Number(maxPagoRes.rows[0]?.next_id) || 1;

    const pagoCols = await getTableColumns(client, "pagos");
    const pagoData: Record<string, unknown> = {
      pago_id: nextPagoId,
      factura_id: input.factura_id,
      tipo_pago_id: input.tipo_pago_id,
      monto: monto,
      monto_pago: monto,
      monto_recibido: input.monto_recibido != null ? Number(input.monto_recibido) : monto,
      monto_devuelta: input.monto_devuelta != null ? Number(input.monto_devuelta) : 0,
      referencia: input.referencia ? input.referencia.trim() : null,
      observacion: input.observacion ? input.observacion.trim() : null,
      fecha_pago: input.fecha_pago || new Date(),
      estado: "APLICADO",
      usuario_id: input.usuario_id,
      usuario_registro: input.usuario_id,
      fecha_creacion: new Date(),
      fecha_registro: new Date()
    };

    const validPagoEntries = Object.entries(pagoData).filter(([col]) => pagoCols.has(col));
    const pagoColNames = validPagoEntries.map(([col]) => col).join(", ");
    const pagoPlaceholders = validPagoEntries.map((_, idx) => `$${idx + 1}`).join(", ");
    const pagoValues = validPagoEntries.map(([, val]) => val);

    const pagoInsertRes = await client.query(
      `INSERT INTO admin.pagos (${pagoColNames}) VALUES (${pagoPlaceholders}) RETURNING *, monto_pago AS monto`,
      pagoValues
    );
    const rawPagoRow = pagoInsertRes.rows[0] || {};
    const pagoRow: PagoRow = {
      ...rawPagoRow,
      monto: Number(rawPagoRow.monto_pago != null ? rawPagoRow.monto_pago : (rawPagoRow.monto != null ? rawPagoRow.monto : monto)),
      monto_pago: Number(rawPagoRow.monto_pago != null ? rawPagoRow.monto_pago : (rawPagoRow.monto != null ? rawPagoRow.monto : monto)),
      monto_recibido: rawPagoRow.monto_recibido != null ? Number(rawPagoRow.monto_recibido) : (input.monto_recibido != null ? Number(input.monto_recibido) : monto),
      monto_devuelta: rawPagoRow.monto_devuelta != null ? Number(rawPagoRow.monto_devuelta) : (input.monto_devuelta != null ? Number(input.monto_devuelta) : 0)
    };

    // 5. Actualizar admin.facturas
    const updateFacSql = `
      UPDATE admin.facturas
      SET
        monto_pagado = $1,
        balance_pendiente = $2,
        estado = $3,
        total = CASE WHEN total IS NULL OR total = 0 THEN COALESCE(NULLIF(total_factura, 0), $7) ELSE total END,
        total_factura = CASE WHEN total_factura IS NULL OR total_factura = 0 THEN COALESCE(NULLIF(total, 0), $7) ELSE total_factura END,
        usuario_modificacion_id = $4,
        fecha_modificacion = NOW()
      WHERE factura_id = $5 AND empresa_id = $6
      RETURNING *;
    `;

    const facUpdateRes = await client.query(updateFacSql, [
      nuevoTotalPagado,
      nuevoBalancePendiente,
      nuevoEstado,
      input.usuario_id,
      input.factura_id,
      input.empresa_id,
      totalFactura
    ]);

    const rawFacturaRow = facUpdateRes.rows[0] || {};
    const updatedFactura: FacturaRow = {
      ...rawFacturaRow,
      total: Number(rawFacturaRow.total) > 0 ? Number(rawFacturaRow.total) : totalFactura,
      total_factura: Number(rawFacturaRow.total_factura) > 0 ? Number(rawFacturaRow.total_factura) : totalFactura,
      monto_pagado: nuevoTotalPagado,
      balance_pendiente: nuevoBalancePendiente,
      estado: nuevoEstado
    };

    if (isInternalTransaction) {
      await client.query("COMMIT");
    }

    return {
      pago: pagoRow,
      factura: updatedFactura
    };

  } catch (err) {
    if (isInternalTransaction) {
      await client.query("ROLLBACK").catch(() => {});
    }
    console.error("Error en registrarPago:", err);
    throw err;
  } finally {
    if (isInternalTransaction) {
      client.release();
    }
  }
}

/**
 * Recalcula atómicamente los totales, importes pagados, balance y estado
 * de una factura basándose en sus detalles persistidos y sus pagos activos.
 */
export async function recalcularEstadoFactura(
  client: PoolClient,
  facturaId: number,
  empresaId: number,
  usuarioId?: number
): Promise<FacturaRow> {
  // 1. Lock FOR UPDATE
  const facRes = await client.query(`
    SELECT *
    FROM admin.facturas
    WHERE factura_id = $1 AND empresa_id = $2
    FOR UPDATE
  `, [facturaId, empresaId]);

  if (!facRes.rows || facRes.rows.length === 0) {
    throw new Error(`Factura #${facturaId} no encontrada en la empresa ${empresaId}.`);
  }

  const factura: FacturaRow = facRes.rows[0];
  if (factura.estado === "ANULADA") {
    return factura;
  }

  // 2. Sumar detalles
  const detRes = await client.query(`
    SELECT
      COALESCE(SUM(cantidad * precio_unitario), 0)::numeric AS subtotal_bruto,
      COALESCE(SUM(descuento), 0)::numeric AS total_descuento,
      COALESCE(SUM(subtotal), 0)::numeric AS subtotal_neto
    FROM admin.detalle_factura
    WHERE factura_id = $1
  `, [facturaId]);

  const subtotalBruto = parseFloat(detRes.rows[0]?.subtotal_bruto || "0");
  const totalDescuento = parseFloat(detRes.rows[0]?.total_descuento || "0");
  const subtotalNeto = parseFloat(detRes.rows[0]?.subtotal_neto || "0");
  const totalFactura = subtotalNeto;

  // 3. Sumar pagos
  const pagosRes = await client.query(`
    SELECT COALESCE(SUM(p.monto_pago), 0)::numeric AS total_pagado
    FROM admin.pagos p
    JOIN admin.facturas f ON p.factura_id = f.factura_id
    WHERE p.factura_id = $1 AND f.empresa_id = $2 AND (p.estado = 'APLICADO' OR p.estado IS NULL)
  `, [facturaId, empresaId]);

  const totalPagado = parseFloat(pagosRes.rows[0]?.total_pagado || "0");
  const balancePendiente = Math.max(0, parseFloat((totalFactura - totalPagado).toFixed(2)));

  // Determinar estado
  let nuevoEstado: EstadoFactura = "PENDIENTE";
  if (totalFactura <= 0) {
    nuevoEstado = totalPagado > 0 ? "PAGADA" : "PENDIENTE";
  } else if (totalPagado >= totalFactura) {
    nuevoEstado = "PAGADA";
  } else {
    nuevoEstado = (factura.estado === "EMITIDA" || factura.estado === "PENDIENTE") ? factura.estado : "PENDIENTE";
  }

  // 4. Actualizar cabecera
  const updRes = await client.query(`
    UPDATE admin.facturas
    SET
      subtotal = $1,
      descuento = $2,
      descuento_total = $2,
      total = $3,
      total_factura = $3,
      monto_pagado = $4,
      balance_pendiente = $5,
      estado = $6,
      usuario_modificacion_id = COALESCE($7, usuario_modificacion_id),
      fecha_modificacion = NOW()
    WHERE factura_id = $8 AND empresa_id = $9
    RETURNING *;
  `, [
    subtotalBruto,
    totalDescuento,
    totalFactura,
    totalPagado,
    balancePendiente,
    nuevoEstado,
    usuarioId || null,
    facturaId,
    empresaId
  ]);

  return updRes.rows[0];
}

/**
 * Anula una factura de forma controlada y transaccional.
 * - Verifica tenant
 * - Impide doble anulación
 * - Libera la restricción de factura activa sobre la OT asociada
 */
export async function anularFactura(
  input: AnularFacturaInput,
  externalClient?: PoolClient
): Promise<FacturaRow> {
  const pool = getPool();
  const client = externalClient || (await pool.connect());
  const isInternalTransaction = !externalClient;

  try {
    if (isInternalTransaction) {
      await client.query("BEGIN");
    }

    if (!input.motivo_anulacion || input.motivo_anulacion.trim().length < 1) {
      throw new Error("El motivo de anulación es obligatorio.");
    }

    const facRes = await client.query(`
      SELECT *
      FROM admin.facturas
      WHERE factura_id = $1 AND empresa_id = $2
      FOR UPDATE
    `, [input.factura_id, input.empresa_id]);

    if (!facRes.rows || facRes.rows.length === 0) {
      throw new Error(`La factura #${input.factura_id} no existe o no pertenece a su empresa.`);
    }

    const factura: FacturaRow = facRes.rows[0];
    if (factura.estado === "ANULADA") {
      throw new Error(`La factura ${factura.codigo_factura || factura.numero_factura || `#${factura.factura_id}`} ya se encuentra anulada.`);
    }

    // Regla 3 & 13: NO borrar ni modificar registros de admin.pagos (se conservan como evidencia histórica)
    // Regla 20 & 21: NO modificar el estado de la Orden de Trabajo si pertenecía a una OT

    // Anular factura con columnas de trazabilidad si existen en el esquema
    const facCols = await getTableColumns(client, "facturas");
    const updateSet: string[] = ["estado = 'ANULADA'"];
    const updateParams: (string | number)[] = [input.factura_id];
    let updateIdx = 2;

    if (facCols.has("motivo_anulacion")) {
      updateSet.push(`motivo_anulacion = $${updateIdx}`);
      updateParams.push(input.motivo_anulacion.trim());
      updateIdx++;
    }

    if (facCols.has("fecha_anulacion")) {
      updateSet.push(`fecha_anulacion = NOW()`);
    }

    if (facCols.has("usuario_anulacion_id")) {
      updateSet.push(`usuario_anulacion_id = $${updateIdx}`);
      updateParams.push(input.usuario_id);
      updateIdx++;
    }

    if (facCols.has("fecha_modificacion")) {
      updateSet.push(`fecha_modificacion = NOW()`);
    }

    if (facCols.has("usuario_modificacion_id")) {
      updateSet.push(`usuario_modificacion_id = $${updateIdx}`);
      updateParams.push(input.usuario_id);
      updateIdx++;
    }

    const updRes = await client.query(`
      UPDATE admin.facturas
      SET ${updateSet.join(", ")}
      WHERE factura_id = $1 AND empresa_id = $${updateIdx}
      RETURNING *;
    `, [...updateParams, input.empresa_id]);

    const updatedFactura: FacturaRow = updRes.rows[0];

    if (isInternalTransaction) {
      await client.query("COMMIT");
    }

    return updatedFactura;

  } catch (err) {
    if (isInternalTransaction) {
      await client.query("ROLLBACK").catch(() => {});
    }
    console.error("Error en anularFactura:", err);
    throw err;
  } finally {
    if (isInternalTransaction) {
      client.release();
    }
  }
}

/**
 * Consulta una factura completa por ID y Empresa con sus detalles y pagos.
 */
export async function obtenerFacturaPorId(
  facturaId: number,
  empresaId: number,
  externalClient?: PoolClient
): Promise<FacturaCompletaResult | null> {
  const pool = getPool();
  const client = externalClient || (await pool.connect());

  try {
    const facRes = await client.query(`
      SELECT
        f.*,
        tf.codigo AS tipo_factura_codigo,
        tf.nombre AS tipo_factura_nombre,
        c.nombre_completo AS cliente_nombre,
        ot.codigo_orden AS codigo_orden,
        nc.nombre AS nivel_cliente_nombre
      FROM admin.facturas f
      JOIN admin.tipo_factura tf ON f.tipo_factura_id = tf.tipo_factura_id
      LEFT JOIN admin.clientes c ON f.cliente_id = c.cliente_id
      LEFT JOIN admin.nivel_cliente nc ON f.nivel_cliente_id = nc.nivel_cliente_id
      LEFT JOIN admin.ordenes_trabajo ot ON f.orden_trabajo_id = ot.orden_trabajo_id
      WHERE f.factura_id = $1 AND f.empresa_id = $2
    `, [facturaId, empresaId]);

    if (!facRes.rows || facRes.rows.length === 0) {
      return null;
    }

    const rawFactura = facRes.rows[0];
    const safeTotal = Number(rawFactura.total) > 0
      ? Number(rawFactura.total)
      : (Number(rawFactura.total_factura) > 0
          ? Number(rawFactura.total_factura)
          : (Number(rawFactura.subtotal) > 0 ? Number(rawFactura.subtotal) : Number(rawFactura.balance_pendiente || 0)));

    const factura: FacturaRow = {
      ...rawFactura,
      total: safeTotal,
      total_factura: safeTotal,
      nivel_cliente_id: rawFactura.nivel_cliente_id ? Number(rawFactura.nivel_cliente_id) : null,
      porciento_descuento_nivel: Number(rawFactura.porciento_descuento_nivel || 0),
      descuento_nivel: Number(rawFactura.descuento_nivel || 0),
      porciento_descuento_servicio: rawFactura.porciento_descuento_servicio !== null && rawFactura.porciento_descuento_servicio !== undefined
        ? Number(rawFactura.porciento_descuento_servicio)
        : null,
      porciento_descuento_producto: rawFactura.porciento_descuento_producto !== null && rawFactura.porciento_descuento_producto !== undefined
        ? Number(rawFactura.porciento_descuento_producto)
        : null,
      descuento_servicio: Number(rawFactura.descuento_servicio || 0),
      descuento_producto: Number(rawFactura.descuento_producto || 0),
      nivel_cliente_nombre: rawFactura.nivel_cliente_nombre || null
    };

    const detRes = await client.query(`
      SELECT *
      FROM admin.detalle_factura
      WHERE factura_id = $1
      ORDER BY detalle_factura_id ASC
    `, [facturaId]);

    const pagosRes = await client.query(`
      SELECT
        p.*,
        p.monto_pago AS monto,
        tp.codigo AS tipo_pago_codigo,
        tp.nombre AS tipo_pago_nombre
      FROM admin.pagos p
      JOIN admin.facturas f ON p.factura_id = f.factura_id
      JOIN admin.tipo_pago tp ON p.tipo_pago_id = tp.tipo_pago_id
      WHERE p.factura_id = $1 AND f.empresa_id = $2
      ORDER BY p.pago_id ASC
    `, [facturaId, empresaId]);

    return {
      factura,
      detalles: detRes.rows || [],
      pagos: pagosRes.rows || []
    };
  } finally {
    if (!externalClient) {
      client.release();
    }
  }
}

/**
 * Actualiza la condición de venta ('CONTADO' | 'CREDITO') y la fecha de vencimiento
 * de una factura existente de forma segura y auditada.
 */
export async function actualizarTerminosFactura(
  input: ActualizarTerminosFacturaInput,
  externalClient?: PoolClient
): Promise<FacturaRow> {
  const pool = getPool();
  const client = externalClient || (await pool.connect());
  const isInternalTransaction = !externalClient;

  try {
    if (isInternalTransaction) {
      await client.query("BEGIN");
    }

    // 1. Validaciones básicas
    if (!input.factura_id || input.factura_id <= 0) {
      throw new Error("El ID de la factura es obligatorio.");
    }
    if (!input.empresa_id || input.empresa_id <= 0) {
      throw new Error("El ID de la empresa es obligatorio.");
    }
    if (!input.usuario_id || input.usuario_id <= 0) {
      throw new Error("El usuario que realiza la modificación es obligatorio.");
    }

    const condicion: CondicionVenta = input.condicion_venta === "CREDITO" ? "CREDITO" : "CONTADO";

    // 2. Lock de la factura FOR UPDATE
    const facRes = await client.query(
      `SELECT * FROM admin.facturas WHERE factura_id = $1 AND empresa_id = $2 FOR UPDATE`,
      [input.factura_id, input.empresa_id]
    );

    if (!facRes.rows || facRes.rows.length === 0) {
      throw new Error(`La factura #${input.factura_id} no existe o no pertenece a la empresa.`);
    }

    const factura = facRes.rows[0];
    if (factura.estado === "ANULADA") {
      throw new Error(`No es posible modificar los términos de una factura anulada (${factura.codigo_factura || factura.numero_factura}).`);
    }

    // 3. Validación de fecha_vencimiento
    let fechaVencimientoObj: Date | null = null;
    if (input.fecha_vencimiento) {
      const fv = new Date(input.fecha_vencimiento);
      if (isNaN(fv.getTime())) {
        throw new Error("La fecha de vencimiento proporcionada no es válida.");
      }
      const ff = factura.fecha_factura ? new Date(factura.fecha_factura) : new Date();
      const fvDateOnly = new Date(fv.getFullYear(), fv.getMonth(), fv.getDate());
      const ffDateOnly = new Date(ff.getFullYear(), ff.getMonth(), ff.getDate());
      if (fvDateOnly < ffDateOnly) {
        throw new Error("La fecha de vencimiento no puede ser anterior a la fecha de emisión de la factura.");
      }
      fechaVencimientoObj = fv;
    }

    // 4. Actualización en admin.facturas
    const updateRes = await client.query(
      `UPDATE admin.facturas
       SET
         condicion_venta = $1,
         fecha_vencimiento = $2,
         usuario_modificacion_id = $3,
         fecha_modificacion = NOW()
       WHERE factura_id = $4 AND empresa_id = $5
       RETURNING *`,
      [condicion, fechaVencimientoObj, input.usuario_id, input.factura_id, input.empresa_id]
    );

    if (isInternalTransaction) {
      await client.query("COMMIT");
    }

    const row = updateRes.rows[0];
    return {
      ...row,
      condicion_venta: condicion,
      fecha_vencimiento: fechaVencimientoObj
    };
  } catch (err) {
    if (isInternalTransaction) {
      await client.query("ROLLBACK");
    }
    console.error("Error en actualizarTerminosFactura:", err);
    throw err;
  } finally {
    if (isInternalTransaction) {
      client.release();
    }
  }
}
