/**
 * DEUDA TÉCNICA DOCUMENTADA:
 * La tabla admin.orden_servicio_mano_obra almacena tanto sesiones de control de tiempo del cronómetro
 * como registros de mano de obra facturable sin una columna discriminadora explícita (ej. tipo_registro).
 * Propuesta futura (pendiente de migración aprobada):
 * 1. Agregar columna `tipo_registro` (VARCHAR/ENUM: 'CRONOMETRO' | 'MANO_OBRA') en admin.orden_servicio_mano_obra, O
 * 2. Mover las sesiones del cronómetro a una tabla dedicada admin.orden_servicio_cronometro.
 */

import {
  parseDecimalToScale2Exact,
  roundBigIntHalfAwayFromZero,
  scaled2ToSafeNumber
} from "@/lib/quotes/quoteMonetary";

export interface FinancialSummary {
  subtotal_servicios: number;
  subtotal_mano_obra: number;
  subtotal_productos: number;
  subtotal_repuestos: number;
  descuento_servicios: number;
  descuento_productos: number;
  otros_descuentos: number;
  subtotal_bruto: number;
  subtotal_neto: number;
  impuesto: number;
  total_orden: number;
}

export type QueryExecutor = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query: (sql: string, params?: unknown[]) => Promise<any>;
};

function extractRows(
  res: { rows?: Record<string, unknown>[] } | Record<string, unknown>[] | null | undefined
): Record<string, unknown>[] {
  if (!res) return [];
  return Array.isArray(res) ? res : (res.rows ?? []);
}

export async function recalculateWorkOrderTotals(
  executor: QueryExecutor,
  ordenId: number,
  usuarioId?: number
): Promise<FinancialSummary> {
  const quoteColRes = await executor.query(
    `SELECT COUNT(*)::int AS cnt
     FROM information_schema.columns
     WHERE table_schema = 'admin'
       AND table_name = 'ordenes_trabajo'
       AND column_name IN ('origen_cotizacion_id', 'porciento_impuesto_cotizado')`
  );
  const quoteColCnt = parseInt(String(extractRows(quoteColRes)[0]?.cnt ?? "0"), 10);

  let quoteOtMeta: { origen_cotizacion_id: number; porciento_impuesto_cotizado: number } | null = null;
  if (quoteColCnt === 2) {
    const otMetaRes = await executor.query(
      `SELECT origen_cotizacion_id, COALESCE(porciento_impuesto_cotizado, 0) AS porciento_impuesto_cotizado
       FROM admin.ordenes_trabajo
       WHERE orden_trabajo_id = $1`,
      [ordenId]
    );
    const metaRow = extractRows(otMetaRes)[0];
    if (metaRow && metaRow.origen_cotizacion_id != null) {
      quoteOtMeta = {
        origen_cotizacion_id: Number(metaRow.origen_cotizacion_id),
        porciento_impuesto_cotizado: Number(metaRow.porciento_impuesto_cotizado ?? 0)
      };
    }
  }

  const exclColsRes = await executor.query(
    `SELECT table_name
     FROM information_schema.columns
     WHERE table_schema = 'admin'
       AND table_name IN ('orden_servicios', 'orden_productos')
       AND column_name = 'excluida_alcance'`
  );
  const exclTables = new Set(extractRows(exclColsRes).map((r) => String(r.table_name)));
  const srvExclFilter = exclTables.has("orden_servicios") ? "AND COALESCE(excluida_alcance, false) = false" : "";
  const srvAliasExclFilter = exclTables.has("orden_servicios") ? "AND COALESCE(s.excluida_alcance, false) = false" : "";
  const prodExclFilter = exclTables.has("orden_productos") ? "AND COALESCE(excluida_alcance, false) = false" : "";

  let summary: FinancialSummary;
  if (quoteOtMeta) {
    const quotedSql = `
      WITH servicios_totales AS (
        SELECT
          COALESCE(SUM(ROUND(COALESCE(cantidad, 1) * COALESCE(precio_unitario, 0), 2)), 0)::numeric AS subtotal_servicios_bruto,
          COALESCE(SUM(COALESCE(subtotal, ROUND((COALESCE(cantidad, 1) * COALESCE(precio_unitario, 0)) - COALESCE(valor_descuento, 0), 2))), 0)::numeric AS subtotal_servicios_neto,
          COALESCE(SUM(COALESCE(valor_descuento, 0)), 0)::numeric AS descuento_servicios
        FROM admin.orden_servicios
        WHERE orden_trabajo_id = $1 AND (activo IS DISTINCT FROM false) ${srvExclFilter}
      ),
      mano_obra_total AS (
        SELECT
          COALESCE(SUM(mo.costo_total), 0)::numeric AS subtotal_mano_obra
        FROM admin.orden_servicio_mano_obra mo
        JOIN admin.orden_servicios s ON mo.orden_servicio_id = s.orden_servicio_id
        WHERE s.orden_trabajo_id = $1
          AND (mo.activo IS DISTINCT FROM false)
          AND (s.activo IS DISTINCT FROM false)
          ${srvAliasExclFilter}
          AND mo.detalle_mano_obra IS NOT NULL
          AND BTRIM(mo.detalle_mano_obra) <> ''
      ),
      productos_totales AS (
        SELECT
          COALESCE(SUM(ROUND(COALESCE(cantidad, 1) * COALESCE(precio_unitario, 0), 2)), 0)::numeric AS subtotal_productos_bruto,
          COALESCE(SUM(COALESCE(subtotal, ROUND((COALESCE(cantidad, 1) * COALESCE(precio_unitario, 0)) - COALESCE(valor_descuento, 0), 2))), 0)::numeric AS subtotal_productos_neto,
          COALESCE(SUM(COALESCE(valor_descuento, 0)), 0)::numeric AS descuento_productos
        FROM admin.orden_productos
        WHERE orden_trabajo_id = $1 ${prodExclFilter}
      ),
      orden_descuentos AS (
        SELECT COALESCE(descuento_servicios, 0)::numeric AS otros_descuentos
        FROM admin.ordenes_trabajo
        WHERE orden_trabajo_id = $1
      )
      SELECT
        ROUND(s.subtotal_servicios_bruto, 2) AS subtotal_servicios_bruto,
        ROUND(s.subtotal_servicios_neto, 2) AS subtotal_servicios_neto,
        ROUND(s.descuento_servicios, 2) AS descuento_servicios,
        ROUND(m.subtotal_mano_obra, 2) AS subtotal_mano_obra,
        ROUND(p.subtotal_productos_bruto, 2) AS subtotal_productos_bruto,
        ROUND(p.subtotal_productos_neto, 2) AS subtotal_productos_neto,
        ROUND(p.descuento_productos, 2) AS descuento_productos,
        ROUND(o.otros_descuentos, 2) AS otros_descuentos
      FROM servicios_totales s, mano_obra_total m, productos_totales p, orden_descuentos o
    `;
    const qRes = await executor.query(quotedSql, [ordenId]);
    const row = qRes.rows ? qRes.rows[0] : (Array.isArray(qRes) ? qRes[0] : qRes);

    const sBrutoScaled = parseDecimalToScale2Exact(row?.subtotal_servicios_bruto ?? "0", "subtotal_servicios_bruto");
    const sNetoScaled = parseDecimalToScale2Exact(row?.subtotal_servicios_neto ?? "0", "subtotal_servicios_neto");
    const mScaled = parseDecimalToScale2Exact(row?.subtotal_mano_obra ?? "0", "subtotal_mano_obra");
    const pBrutoScaled = parseDecimalToScale2Exact(row?.subtotal_productos_bruto ?? "0", "subtotal_productos_bruto");
    const pNetoScaled = parseDecimalToScale2Exact(row?.subtotal_productos_neto ?? "0", "subtotal_productos_neto");
    const otrosScaled = parseDecimalToScale2Exact(row?.otros_descuentos ?? "0", "otros_descuentos");

    const subBrutoScaled = sBrutoScaled + mScaled + pBrutoScaled;
    const rawNetoScaled = sNetoScaled + mScaled + pNetoScaled;
    const subNetoScaled = rawNetoScaled > otrosScaled ? rawNetoScaled - otrosScaled : BigInt(0);
    const pctImpScaled = parseDecimalToScale2Exact(quoteOtMeta.porciento_impuesto_cotizado, "porciento_impuesto_cotizado");
    const impuestoScaled =
      pctImpScaled > BigInt(0) && subNetoScaled > BigInt(0)
        ? roundBigIntHalfAwayFromZero(subNetoScaled * pctImpScaled, BigInt(10000))
        : BigInt(0);
    const totalOrdenScaled = subNetoScaled + impuestoScaled;

    summary = {
      subtotal_servicios: scaled2ToSafeNumber(sBrutoScaled, "subtotal_servicios"),
      subtotal_mano_obra: scaled2ToSafeNumber(mScaled, "subtotal_mano_obra"),
      subtotal_productos: scaled2ToSafeNumber(pBrutoScaled, "subtotal_productos"),
      subtotal_repuestos: scaled2ToSafeNumber(pBrutoScaled, "subtotal_repuestos"),
      descuento_servicios: parseFloat(row?.descuento_servicios || "0"),
      descuento_productos: parseFloat(row?.descuento_productos || "0"),
      otros_descuentos: scaled2ToSafeNumber(otrosScaled, "otros_descuentos"),
      subtotal_bruto: scaled2ToSafeNumber(subBrutoScaled, "subtotal_bruto"),
      subtotal_neto: scaled2ToSafeNumber(subNetoScaled, "subtotal_neto"),
      impuesto: scaled2ToSafeNumber(impuestoScaled, "impuesto"),
      total_orden: scaled2ToSafeNumber(totalOrdenScaled, "total_orden"),
    };
  } else {
    const calcSql = `
      WITH servicios_totales AS (
        SELECT 
          COALESCE(SUM(COALESCE(subtotal, cantidad * precio_unitario, 0)), 0)::numeric AS subtotal_servicios,
          COALESCE(SUM(COALESCE(valor_descuento, 0)), 0)::numeric AS descuento_servicios
        FROM admin.orden_servicios
        WHERE orden_trabajo_id = $1 AND (activo IS DISTINCT FROM false) ${srvExclFilter}
      ),
      mano_obra_total AS (
        SELECT 
          COALESCE(SUM(mo.costo_total), 0)::numeric AS subtotal_mano_obra
        FROM admin.orden_servicio_mano_obra mo
        JOIN admin.orden_servicios s ON mo.orden_servicio_id = s.orden_servicio_id
        WHERE s.orden_trabajo_id = $1 
          AND (mo.activo IS DISTINCT FROM false) 
          AND (s.activo IS DISTINCT FROM false)
          ${srvAliasExclFilter}
          AND mo.detalle_mano_obra IS NOT NULL
          AND BTRIM(mo.detalle_mano_obra) <> ''
      ),
      productos_totales AS (
        SELECT 
          COALESCE(SUM(subtotal), 0)::numeric AS subtotal_productos,
          COALESCE(SUM(valor_descuento), 0)::numeric AS descuento_productos
        FROM admin.orden_productos
        WHERE orden_trabajo_id = $1 ${prodExclFilter}
      ),
      orden_descuentos AS (
        SELECT 
          COALESCE(descuento_servicios, 0)::numeric AS otros_descuentos
        FROM admin.ordenes_trabajo
        WHERE orden_trabajo_id = $1
      )
      SELECT 
        ROUND(s.subtotal_servicios, 2) AS subtotal_servicios,
        ROUND(s.descuento_servicios, 2) AS descuento_servicios,
        ROUND(m.subtotal_mano_obra, 2) AS subtotal_mano_obra,
        ROUND(p.subtotal_productos, 2) AS subtotal_productos,
        ROUND(p.descuento_productos, 2) AS descuento_productos,
        ROUND(o.otros_descuentos, 2) AS otros_descuentos,
        ROUND(s.subtotal_servicios + m.subtotal_mano_obra + p.subtotal_productos, 2) AS subtotal_bruto,
        ROUND((s.subtotal_servicios + m.subtotal_mano_obra + p.subtotal_productos) - (s.descuento_servicios + p.descuento_productos + o.otros_descuentos), 2) AS subtotal_neto,
        0.00 AS impuesto,
        ROUND((s.subtotal_servicios + m.subtotal_mano_obra + p.subtotal_productos) - (s.descuento_servicios + p.descuento_productos + o.otros_descuentos), 2) AS total_orden
      FROM servicios_totales s, mano_obra_total m, productos_totales p, orden_descuentos o
    `;

    const res = await executor.query(calcSql, [ordenId]);
    const row = res.rows ? res.rows[0] : (Array.isArray(res) ? res[0] : res);

    summary = {
      subtotal_servicios: parseFloat(row?.subtotal_servicios || "0"),
      subtotal_mano_obra: parseFloat(row?.subtotal_mano_obra || "0"),
      subtotal_productos: parseFloat(row?.subtotal_productos || "0"),
      subtotal_repuestos: parseFloat(row?.subtotal_productos || "0"),
      descuento_servicios: parseFloat(row?.descuento_servicios || "0"),
      descuento_productos: parseFloat(row?.descuento_productos || "0"),
      otros_descuentos: parseFloat(row?.otros_descuentos || "0"),
      subtotal_bruto: parseFloat(row?.subtotal_bruto || "0"),
      subtotal_neto: parseFloat(row?.subtotal_neto || "0"),
      impuesto: 0,
      total_orden: parseFloat(row?.total_orden || "0"),
    };
  }

  const timeRes = await executor.query(`
    SELECT COALESCE(SUM(COALESCE(os.tiempo_transcurrido, 0)), 0)::bigint AS total_segundos
    FROM admin.orden_servicios os
    WHERE os.orden_trabajo_id = $1
      AND os.activo IS DISTINCT FROM false
  `, [ordenId]);

  const timeRow = timeRes.rows ? timeRes.rows[0] : (Array.isArray(timeRes) ? timeRes[0] : null);
  const totalSegundos = parseInt(timeRow?.total_segundos || "0", 10);

  const params: unknown[] = [
    summary.subtotal_servicios,
    summary.subtotal_productos,
    summary.subtotal_bruto,
    summary.impuesto,
    summary.total_orden,
    totalSegundos,
    ordenId
  ];

  let updateSql = `
    UPDATE admin.ordenes_trabajo
    SET 
      subtotal_servicios = $1,
      subtotal_productos = $2,
      subtotal_general = $3,
      impuesto = $4,
      total_orden = $5,
      total_tiempo_transcurrido = $6,
      fecha_actualizacion = NOW()
  `;

  if (usuarioId !== undefined) {
    updateSql += `, usuario_actualizacion = $8`;
    params.push(usuarioId);
  }

  updateSql += ` WHERE orden_trabajo_id = $7`;

  await executor.query(updateSql, params);

  return summary;
}
