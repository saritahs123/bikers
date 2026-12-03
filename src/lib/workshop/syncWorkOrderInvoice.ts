import { QueryExecutor } from "./recalculateWorkOrderTotals";
import {
  parseDecimalToScale2Exact,
  roundBigIntHalfAwayFromZero,
  scaled2ToSafeNumber
} from "@/lib/quotes/quoteMonetary";

export interface InvoiceSyncResult {
  synchronized: boolean;
  factura_id: number | null;
  numero_factura?: string;
  total_anterior?: number;
  total_nuevo?: number;
  subtotal?: number;
  descuento_total?: number;
  impuesto_total?: number;
  monto_pagado?: number;
  balance_pendiente?: number;
  sobrepago?: number;
  estado?: string;
  lineas_detalle_count?: number;
}

/**
 * Synchronizes admin.facturas and admin.detalle_factura with the current billable items
 * of a Work Order (admin.ordenes_trabajo) within an active transaction.
 *
 * CRITICAL BUSINESS RULES:
 * 1. Payments in admin.pagos are NEVER modified, deleted or auto-refunded.
 * 2. monto_pagado in admin.facturas strictly reflects the factual sum of applied payments (admin.pagos).
 * 3. balance_pendiente is mathematically computed as GREATEST(0, total_factura - monto_pagado).
 * 4. If monto_pagado > total_factura (overpayment), sobrepago is detected and reported; no fake credit notes or state mutations.
 * 5. If no invoice exists for the work order, no invoice is created (synchronized: false).
 */
export async function syncWorkOrderInvoice(
  executor: QueryExecutor,
  ordenId: number,
  usuarioId?: number
): Promise<InvoiceSyncResult> {
  // 1. Check if active invoice exists for this Work Order
  const frozenColRes = await executor.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'admin' AND table_name = 'facturas' AND column_name = 'importes_congelados'
     LIMIT 1`
  );
  const hasFrozenCol = (frozenColRes.rows ? frozenColRes.rows.length : 0) > 0;

  const factRes = await executor.query(`
    SELECT
      factura_id,
      numero_factura,
      subtotal,
      descuento_total,
      impuesto_total,
      total_factura,
      monto_pagado,
      balance_pendiente,
      estado
      ${hasFrozenCol ? ", COALESCE(importes_congelados, false) AS importes_congelados" : ""}
    FROM admin.facturas
    WHERE orden_trabajo_id = $1
      AND estado <> 'ANULADA'
    ORDER BY factura_id DESC
    FOR UPDATE
  `, [ordenId]);

  const factRows = factRes.rows ? factRes.rows : (Array.isArray(factRes) ? factRes : []);
  if (!factRows || factRows.length === 0) {
    return {
      synchronized: false,
      factura_id: null
    };
  }

  const invoice = factRows[0];
  if (hasFrozenCol && invoice.importes_congelados === true) {
    return {
      synchronized: false,
      factura_id: Number(invoice.factura_id),
      numero_factura: invoice.numero_factura,
      estado: invoice.estado
    };
  }
  const facturaId = Number(invoice.factura_id);
  const totalAnterior = parseFloat(invoice.total_factura || "0");

  // Detectar si la OT y/o factura proviene de una cotización (columnas de migración 054)
  const quoteSchemaRes = await executor.query(`
    SELECT COUNT(*)::int AS cnt
    FROM information_schema.columns
    WHERE table_schema = 'admin'
      AND (
        (table_name = 'ordenes_trabajo' AND column_name IN ('origen_cotizacion_id', 'porciento_impuesto_cotizado'))
        OR (table_name = 'detalle_factura' AND column_name IN ('cotizacion_detalle_id', 'origen_cotizacion', 'descuento_manual', 'descuento_nivel'))
      )
  `);
  const hasQuoteSyncCols = parseInt(String(quoteSchemaRes?.rows?.[0]?.cnt ?? "0"), 10) >= 6;
  let otOrigenCotizacionId: number | null = null;
  let otPorcientoImpuestoCotizado = 0;

  if (hasQuoteSyncCols) {
    const otMetaRes = await executor.query(
      `SELECT origen_cotizacion_id, COALESCE(porciento_impuesto_cotizado, 0) AS porciento_impuesto_cotizado
       FROM admin.ordenes_trabajo WHERE orden_trabajo_id = $1`,
      [ordenId]
    );
    const metaRow = otMetaRes?.rows?.[0];
    if (metaRow?.origen_cotizacion_id != null) {
      otOrigenCotizacionId = Number(metaRow.origen_cotizacion_id);
      otPorcientoImpuestoCotizado = Number(metaRow.porciento_impuesto_cotizado ?? 0);
    }
  }

  const exclColsRes = await executor.query(`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'admin'
      AND table_name IN ('orden_servicios', 'orden_productos')
      AND column_name IN ('excluida_alcance', 'descuento_manual_ajustado', 'descuento_nivel_ajustado')
  `);
  const exclColRows = (exclColsRes.rows ? exclColsRes.rows : []) as Array<{
    table_name: string;
    column_name: string;
  }>;
  const exclColSet = new Set(exclColRows.map((r) => `${r.table_name}.${r.column_name}`));
  const hasSrvExclSync = exclColSet.has("orden_servicios.excluida_alcance");
  const hasSrvAdjSync =
    exclColSet.has("orden_servicios.descuento_manual_ajustado") &&
    exclColSet.has("orden_servicios.descuento_nivel_ajustado");
  const hasProdExclSync = exclColSet.has("orden_productos.excluida_alcance");
  const hasProdAdjSync =
    exclColSet.has("orden_productos.descuento_manual_ajustado") &&
    exclColSet.has("orden_productos.descuento_nivel_ajustado");

  // 2. Fetch current active billable services
  const servRes = await executor.query(`
    SELECT
      os.orden_servicio_id,
      os.tipo_servicio_id,
      COALESCE(ts.nombre, os.descripcion_servicio, 'Servicio de Taller') AS descripcion,
      COALESCE(os.cantidad, 1.00) AS cantidad,
      COALESCE(os.precio_unitario, 0.00) AS precio_unitario,
      COALESCE(os.valor_descuento, 0.00) AS descuento,
      COALESCE(NULLIF(os.subtotal, 0), ROUND((COALESCE(os.cantidad, 1.00) * COALESCE(os.precio_unitario, 0.00)) - COALESCE(os.valor_descuento, 0.00), 2)) AS subtotal
      ${hasQuoteSyncCols ? `, os.cotizacion_detalle_id, COALESCE(os.origen_cotizacion, false) AS origen_cotizacion, ${hasSrvAdjSync ? "COALESCE(os.descuento_manual_ajustado, os.descuento_manual_cotizado, 0.00)" : "COALESCE(os.descuento_manual_cotizado, 0.00)"} AS descuento_manual, ${hasSrvAdjSync ? "COALESCE(os.descuento_nivel_ajustado, os.descuento_nivel_cotizado, 0.00)" : "COALESCE(os.descuento_nivel_cotizado, 0.00)"} AS descuento_nivel` : ""}
    FROM admin.orden_servicios os
    LEFT JOIN admin.tipo_servicio ts ON os.tipo_servicio_id = ts.tipo_servicio_id
    WHERE os.orden_trabajo_id = $1 AND (os.activo IS DISTINCT FROM false)
      ${hasSrvExclSync ? "AND COALESCE(os.excluida_alcance, false) = false" : ""}
    ORDER BY os.orden_servicio_id ASC
  `, [ordenId]);
  const services = servRes.rows ? servRes.rows : (Array.isArray(servRes) ? servRes : []);

  // 3. Fetch current active billable labor
  const laborRes = await executor.query(`
    SELECT
      mo.orden_servicio_mano_obra_id,
      mo.orden_servicio_id,
      COALESCE(mo.detalle_mano_obra, 'Mano de Obra') AS descripcion,
      1.00 AS cantidad,
      COALESCE(mo.costo_total, 0.00) AS precio_unitario,
      0.00 AS descuento,
      COALESCE(mo.costo_total, 0.00) AS subtotal
    FROM admin.orden_servicio_mano_obra mo
    JOIN admin.orden_servicios s ON mo.orden_servicio_id = s.orden_servicio_id
    WHERE s.orden_trabajo_id = $1
      AND (mo.activo IS DISTINCT FROM false)
      AND (s.activo IS DISTINCT FROM false)
      ${hasSrvExclSync ? "AND COALESCE(s.excluida_alcance, false) = false" : ""}
      AND mo.detalle_mano_obra IS NOT NULL
      AND BTRIM(mo.detalle_mano_obra) <> ''
    ORDER BY mo.orden_servicio_mano_obra_id ASC
  `, [ordenId]);
  const labor = laborRes.rows ? laborRes.rows : (Array.isArray(laborRes) ? laborRes : []);

  // 4. Fetch current active products/parts
  const prodRes = await executor.query(`
    SELECT
      op.orden_producto_id,
      op.producto_id,
      COALESCE(p.nombre, 'Repuesto / Producto #' || op.producto_id::text) AS descripcion,
      COALESCE(op.cantidad, 1.00) AS cantidad,
      COALESCE(op.precio_unitario, 0.00) AS precio_unitario,
      COALESCE(op.valor_descuento, 0.00) AS descuento,
      COALESCE(NULLIF(op.subtotal, 0), ROUND((COALESCE(op.cantidad, 1.00) * COALESCE(op.precio_unitario, 0.00)) - COALESCE(op.valor_descuento, 0.00), 2)) AS subtotal
      ${hasQuoteSyncCols ? `, op.cotizacion_detalle_id, COALESCE(op.origen_cotizacion, false) AS origen_cotizacion, ${hasProdAdjSync ? "COALESCE(op.descuento_manual_ajustado, op.descuento_manual_cotizado, 0.00)" : "COALESCE(op.descuento_manual_cotizado, 0.00)"} AS descuento_manual, ${hasProdAdjSync ? "COALESCE(op.descuento_nivel_ajustado, op.descuento_nivel_cotizado, 0.00)" : "COALESCE(op.descuento_nivel_cotizado, 0.00)"} AS descuento_nivel` : ""}
    FROM admin.orden_productos op
    LEFT JOIN admin.productos p ON op.producto_id = p.producto_id
    WHERE op.orden_trabajo_id = $1
      ${hasProdExclSync ? "AND COALESCE(op.excluida_alcance, false) = false" : ""}
    ORDER BY op.orden_producto_id ASC
  `, [ordenId]);
  const products = prodRes.rows ? prodRes.rows : (Array.isArray(prodRes) ? prodRes : []);

  // 5. Synchronize admin.detalle_factura
  // Remove previous movement links referencing this invoice's detail lines before replacing detalle_factura (rebuilt in step 5.3)
  await executor.query(`
    DELETE FROM admin.detalle_factura_movimiento
    WHERE detalle_factura_id IN (
      SELECT detalle_factura_id FROM admin.detalle_factura WHERE factura_id = $1
    )
  `, [facturaId]);
  await executor.query(`
    DELETE FROM admin.detalle_factura WHERE factura_id = $1
  `, [facturaId]);

  let totalLineasInsertadas = 0;

  // Insert Services
  for (const s of services) {
    totalLineasInsertadas++;
    if (hasQuoteSyncCols) {
      await executor.query(`
        INSERT INTO admin.detalle_factura (
          factura_id, tipo_detalle, servicio_id, producto_id, descripcion,
          cantidad, precio_unitario, descuento, subtotal,
          cotizacion_detalle_id, origen_cotizacion, descuento_manual, descuento_nivel,
          fecha_registro, usuario_registro
        ) VALUES (
          $1, 'SERVICIO', $2, NULL, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), $12
        )
        RETURNING detalle_factura_id
      `, [
        facturaId,
        s.orden_servicio_id,
        s.descripcion,
        parseFloat(s.cantidad || "1"),
        parseFloat(s.precio_unitario || "0"),
        parseFloat(s.descuento || "0"),
        parseFloat(s.subtotal || "0"),
        s.cotizacion_detalle_id ?? null,
        Boolean(s.origen_cotizacion),
        parseFloat(s.descuento_manual || "0"),
        parseFloat(s.descuento_nivel || "0"),
        usuarioId ?? null
      ]);
    } else {
      await executor.query(`
        INSERT INTO admin.detalle_factura (
          factura_id,
          tipo_detalle,
          servicio_id,
          producto_id,
          descripcion,
          cantidad,
          precio_unitario,
          descuento,
          subtotal,
          fecha_registro,
          usuario_registro
        ) VALUES (
          $1, 'SERVICIO', $2, NULL, $3, $4, $5, $6, $7, NOW(), $8
        )
        RETURNING detalle_factura_id
      `, [
        facturaId,
        s.orden_servicio_id,
        s.descripcion,
        parseFloat(s.cantidad || "1"),
        parseFloat(s.precio_unitario || "0"),
        parseFloat(s.descuento || "0"),
        parseFloat(s.subtotal || "0"),
        usuarioId ?? null
      ]);
    }
  }

  // Insert Labor
  for (const m of labor) {
    totalLineasInsertadas++;
    await executor.query(`
      INSERT INTO admin.detalle_factura (
        factura_id,
        tipo_detalle,
        servicio_id,
        producto_id,
        descripcion,
        cantidad,
        precio_unitario,
        descuento,
        subtotal,
        fecha_registro,
        usuario_registro
      ) VALUES (
        $1, 'MANO_OBRA', $2, NULL, $3, $4, $5, $6, $7, NOW(), $8
      )
      RETURNING detalle_factura_id
    `, [
      facturaId,
      m.orden_servicio_id,
      m.descripcion,
      parseFloat(m.cantidad || "1"),
      parseFloat(m.precio_unitario || "0"),
      parseFloat(m.descuento || "0"),
      parseFloat(m.subtotal || "0"),
      usuarioId ?? null
    ]);
  }

  // Insert Products
  for (const p of products) {
    totalLineasInsertadas++;
    const insProdRes = hasQuoteSyncCols
      ? await executor.query(`
          INSERT INTO admin.detalle_factura (
            factura_id, tipo_detalle, servicio_id, producto_id, descripcion,
            cantidad, precio_unitario, descuento, subtotal,
            cotizacion_detalle_id, origen_cotizacion, descuento_manual, descuento_nivel,
            fecha_registro, usuario_registro
          ) VALUES (
            $1, 'PRODUCTO', NULL, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), $12
          )
          RETURNING detalle_factura_id
        `, [
          facturaId,
          p.producto_id,
          p.descripcion,
          parseFloat(p.cantidad || "1"),
          parseFloat(p.precio_unitario || "0"),
          parseFloat(p.descuento || "0"),
          parseFloat(p.subtotal || "0"),
          p.cotizacion_detalle_id ?? null,
          Boolean(p.origen_cotizacion),
          parseFloat(p.descuento_manual || "0"),
          parseFloat(p.descuento_nivel || "0"),
          usuarioId ?? null
        ])
      : await executor.query(`
          INSERT INTO admin.detalle_factura (
            factura_id,
            tipo_detalle,
            servicio_id,
            producto_id,
            descripcion,
            cantidad,
            precio_unitario,
            descuento,
            subtotal,
            fecha_registro,
            usuario_registro
          ) VALUES (
            $1, 'PRODUCTO', NULL, $2, $3, $4, $5, $6, $7, NOW(), $8
          )
          RETURNING detalle_factura_id
        `, [
          facturaId,
          p.producto_id,
          p.descripcion,
          parseFloat(p.cantidad || "1"),
          parseFloat(p.precio_unitario || "0"),
          parseFloat(p.descuento || "0"),
          parseFloat(p.subtotal || "0"),
          usuarioId ?? null
        ]);

    const insProdRows = Array.isArray(insProdRes) ? insProdRes : (insProdRes?.rows ?? []);
    const newDetId = insProdRows[0]?.detalle_factura_id;
    if (newDetId && p.producto_id) {
      try {
        const movRes = await executor.query(`
          SELECT mi.movimiento_inventario_id
          FROM admin.movimientos_inventario mi
          JOIN admin.tipo_movimiento_inventario tm ON mi.tipo_movimiento_id = tm.tipo_movimiento_id
          WHERE mi.producto_id = $1
            AND (
              ($2::int IS NOT NULL AND mi.orden_producto_id = $2::int)
              OR ($3::int IS NOT NULL AND mi.orden_trabajo_id = $3::int)
            )
            AND tm.naturaleza = 'SALIDA'
            AND NOT EXISTS (
              SELECT 1 FROM admin.movimientos_inventario rev
              WHERE rev.movimiento_origen_id = mi.movimiento_inventario_id
            )
          ORDER BY
            (CASE WHEN $2::int IS NOT NULL AND mi.orden_producto_id = $2::int THEN 0 ELSE 1 END),
            mi.movimiento_inventario_id DESC
          LIMIT 1;
        `, [p.producto_id, p.orden_producto_id || null, ordenId]);

        const movRows = Array.isArray(movRes) ? movRes : (movRes?.rows ?? []);
        if (movRows.length > 0) {
          const movId = movRows[0].movimiento_inventario_id;
          await executor.query(`
            INSERT INTO admin.detalle_factura_movimiento (
              detalle_factura_id,
              movimiento_inventario_id,
              cantidad,
              usuario_registro
            ) VALUES ($1, $2, $3, $4)
            ON CONFLICT (detalle_factura_id, movimiento_inventario_id) DO NOTHING;
          `, [newDetId, movId, parseFloat(p.cantidad || "1"), usuarioId ?? null]);
        }
      } catch (errSyncMov) {
        console.warn("Could not link detalle_factura_movimiento in syncWorkOrderInvoice:", errSyncMov);
      }
    }
  }

  // 6. Compute Invoice Totals
  const subtotalServicios = services.reduce((acc: number, s: Record<string, unknown>) => acc + parseFloat(String(s.subtotal || "0")), 0);
  const subtotalManoObra = labor.reduce((acc: number, m: Record<string, unknown>) => acc + parseFloat(String(m.subtotal || "0")), 0);
  const subtotalProductos = products.reduce((acc: number, p: Record<string, unknown>) => acc + parseFloat(String(p.subtotal || "0")), 0);
  const descuentoTotal = services.reduce((acc: number, s: Record<string, unknown>) => acc + parseFloat(String(s.descuento || "0")), 0) +
                         products.reduce((acc: number, p: Record<string, unknown>) => acc + parseFloat(String(p.descuento || "0")), 0);

  let subtotalFactura = parseFloat((subtotalServicios + subtotalManoObra + subtotalProductos).toFixed(2));
  let impuestoTotal = 0.0;
  let totalFactura = subtotalFactura;

  if (otOrigenCotizacionId != null && otPorcientoImpuestoCotizado > 0) {
    const subScaled = parseDecimalToScale2Exact(subtotalFactura.toFixed(2), "sync.subtotalFactura");
    const pctScaled = parseDecimalToScale2Exact(otPorcientoImpuestoCotizado, "sync.porciento_impuesto");
    const impScaled =
      pctScaled > BigInt(0) && subScaled > BigInt(0)
        ? roundBigIntHalfAwayFromZero(subScaled * pctScaled, BigInt(10000))
        : BigInt(0);
    const totalScaled = subScaled + impScaled;
    subtotalFactura = scaled2ToSafeNumber(subScaled, "sync.subtotal");
    impuestoTotal = scaled2ToSafeNumber(impScaled, "sync.impuesto");
    totalFactura = scaled2ToSafeNumber(totalScaled, "sync.total");
  }

  // 7. Fetch Factual Applied Payments (admin.pagos is NEVER modified)
  const pagosRes = await executor.query(`
    SELECT COALESCE(SUM(monto_pago), 0)::numeric AS total_pagado
    FROM admin.pagos
    WHERE factura_id = $1 AND estado = 'APLICADO'
  `, [facturaId]);
  const pagosRow = pagosRes.rows ? pagosRes.rows[0] : (Array.isArray(pagosRes) ? pagosRes[0] : pagosRes);
  const montoPagadoFactual = parseFloat(pagosRow?.total_pagado || "0");

  const balancePendiente = Math.max(0, parseFloat((totalFactura - montoPagadoFactual).toFixed(2)));
  const sobrepago = montoPagadoFactual > totalFactura ? parseFloat((montoPagadoFactual - totalFactura).toFixed(2)) : 0;

  // Determine invoice status within CHECK constraint ('PENDIENTE', 'EMITIDA', 'PAGADA', 'ANULADA')
  let nuevoEstado = invoice.estado || "PENDIENTE";
  if (totalFactura <= 0) {
    nuevoEstado = montoPagadoFactual > 0 ? "PAGADA" : "PENDIENTE";
  } else if (montoPagadoFactual >= totalFactura) {
    nuevoEstado = "PAGADA";
  } else if (montoPagadoFactual > 0) {
    nuevoEstado = "EMITIDA";
  } else {
    // montoPagado === 0
    nuevoEstado = (invoice.estado === "EMITIDA" || invoice.estado === "PAGADA") ? "EMITIDA" : "PENDIENTE";
  }

  // 8. Update admin.facturas
  await executor.query(`
    UPDATE admin.facturas
    SET
      subtotal = $1,
      descuento_total = $2,
      impuesto = $3,
      impuesto_total = $3,
      total = $4,
      total_factura = $4,
      monto_pagado = $5,
      balance_pendiente = $6,
      estado = $7,
      fecha_actualizacion = NOW(),
      usuario_actualizacion = $8
    WHERE factura_id = $9
  `, [
    subtotalFactura,
    descuentoTotal,
    impuestoTotal,
    totalFactura,
    montoPagadoFactual,
    balancePendiente,
    nuevoEstado,
    usuarioId ?? null,
    facturaId
  ]);

  return {
    synchronized: true,
    factura_id: facturaId,
    numero_factura: invoice.numero_factura,
    total_anterior: totalAnterior,
    total_nuevo: totalFactura,
    subtotal: subtotalFactura,
    descuento_total: descuentoTotal,
    impuesto_total: impuestoTotal,
    monto_pagado: montoPagadoFactual,
    balance_pendiente: balancePendiente,
    sobrepago,
    estado: nuevoEstado,
    lineas_detalle_count: totalLineasInsertadas
  };
}
