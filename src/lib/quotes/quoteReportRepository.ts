import { PoolClient } from "pg";
import { getPool } from "@/lib/db";
import { parseDecimalToScale2Exact, scaled2ToSafeNumber } from "./quoteMonetary";
import type { EstadoCotizacionCodigo } from "./quoteTypes";
import type {
  AgrupacionEvolucion,
  QuoteReportDetailRowDto,
  QuoteReportFilterOptionsDto,
  QuoteReportFiltersValidated,
  QuoteReportSortField,
  QuoteReportTotalsDto,
  TipoCotizacionCalculado,
} from "./quoteReportTypes";
import { determineEvolutionGrouping } from "./quoteReportValidation";

function toExactMoneyNumber(raw: unknown, label: string): number {
  const s = raw === null || raw === undefined ? "0.00" : String(raw).trim();
  const scaled = parseDecimalToScale2Exact(s || "0.00", label);
  return scaled2ToSafeNumber(scaled, label);
}

function escapeIlikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

function computeTipoCotizacionCalculado(
  hasProductos: boolean,
  hasServicios: boolean
): { codigo: TipoCotizacionCalculado; label: string } {
  if (hasProductos && hasServicios) {
    return { codigo: "PRODUCTOS_Y_SERVICIOS", label: "Productos y servicios" };
  }
  if (hasProductos) {
    return { codigo: "PRODUCTOS", label: "Productos" };
  }
  if (hasServicios) {
    return { codigo: "SERVICIOS", label: "Servicios" };
  }
  return { codigo: "SIN_LINEAS", label: "Sin líneas" };
}

export async function withRepeatableReadTransaction<T>(
  callback: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

interface WhereBuildOptions {
  dateMode: "CREACION" | "EMISION" | "CONVERSION";
  includeEstadoAndDestino: boolean;
}

function appendQuoteReportFiltersWhere(
  conditions: string[],
  params: unknown[],
  filters: QuoteReportFiltersValidated,
  opts: WhereBuildOptions
): void {
  params.push(filters.empresa_id);
  conditions.push(`c.empresa_id = $${params.length}`);

  params.push(filters.fecha_desde);
  const idxDesde = params.length;
  params.push(filters.fecha_hasta);
  const idxHasta = params.length;

  // Límites semiabiertos sin envolver la columna indexada con funciones de zona horaria
  if (opts.dateMode === "CREACION") {
    conditions.push(
      `c.fecha_creacion >= ($${idxDesde}::date::timestamp AT TIME ZONE 'America/Santo_Domingo')`
    );
    conditions.push(
      `c.fecha_creacion < (($${idxHasta}::date + 1)::timestamp AT TIME ZONE 'America/Santo_Domingo')`
    );
  } else if (opts.dateMode === "EMISION") {
    conditions.push(`c.fecha_emision IS NOT NULL`);
    conditions.push(
      `c.fecha_emision >= ($${idxDesde}::date::timestamp AT TIME ZONE 'America/Santo_Domingo')`
    );
    conditions.push(
      `c.fecha_emision < (($${idxHasta}::date + 1)::timestamp AT TIME ZONE 'America/Santo_Domingo')`
    );
  } else {
    conditions.push(
      `cc.fecha_conversion >= ($${idxDesde}::date::timestamp AT TIME ZONE 'America/Santo_Domingo')`
    );
    conditions.push(
      `cc.fecha_conversion < (($${idxHasta}::date + 1)::timestamp AT TIME ZONE 'America/Santo_Domingo')`
    );
  }

  if (filters.cliente_id) {
    params.push(filters.cliente_id);
    conditions.push(`c.cliente_id = $${params.length}`);
  }

  if (filters.usuario_id) {
    params.push(filters.usuario_id);
    conditions.push(`c.usuario_creacion = $${params.length}`);
  }

  if (filters.codigo_cotizacion) {
    params.push(`%${escapeIlikePattern(filters.codigo_cotizacion)}%`);
    conditions.push(`COALESCE(c.codigo_cotizacion, '') ILIKE $${params.length} ESCAPE '\\'`);
  }

  if (filters.tipo_cotizacion === "PRODUCTOS") {
    conditions.push(
      `EXISTS (SELECT 1 FROM admin.cotizacion_detalle d WHERE d.empresa_id = c.empresa_id AND d.cotizacion_id = c.cotizacion_id AND d.tipo_linea = 'PRODUCTO')`
    );
    conditions.push(
      `NOT EXISTS (SELECT 1 FROM admin.cotizacion_detalle d WHERE d.empresa_id = c.empresa_id AND d.cotizacion_id = c.cotizacion_id AND d.tipo_linea = 'SERVICIO')`
    );
  } else if (filters.tipo_cotizacion === "SERVICIOS") {
    conditions.push(
      `EXISTS (SELECT 1 FROM admin.cotizacion_detalle d WHERE d.empresa_id = c.empresa_id AND d.cotizacion_id = c.cotizacion_id AND d.tipo_linea = 'SERVICIO')`
    );
    conditions.push(
      `NOT EXISTS (SELECT 1 FROM admin.cotizacion_detalle d WHERE d.empresa_id = c.empresa_id AND d.cotizacion_id = c.cotizacion_id AND d.tipo_linea = 'PRODUCTO')`
    );
  } else if (filters.tipo_cotizacion === "PRODUCTOS_Y_SERVICIOS") {
    conditions.push(
      `EXISTS (SELECT 1 FROM admin.cotizacion_detalle d WHERE d.empresa_id = c.empresa_id AND d.cotizacion_id = c.cotizacion_id AND d.tipo_linea = 'PRODUCTO')`
    );
    conditions.push(
      `EXISTS (SELECT 1 FROM admin.cotizacion_detalle d WHERE d.empresa_id = c.empresa_id AND d.cotizacion_id = c.cotizacion_id AND d.tipo_linea = 'SERVICIO')`
    );
  }

  if (opts.includeEstadoAndDestino) {
    if (filters.estado) {
      params.push(filters.estado);
      conditions.push(`ec.codigo = $${params.length}`);
    }
    if (filters.destino_conversion === "FACTURA_DIRECTA") {
      conditions.push(`cc.tipo_conversion = 'FACTURA'`);
    } else if (filters.destino_conversion === "ORDEN_TRABAJO") {
      conditions.push(`cc.tipo_conversion = 'ORDEN_TRABAJO'`);
    } else if (filters.destino_conversion === "SIN_CONVERTIR") {
      conditions.push(`cc.cotizacion_conversion_id IS NULL`);
    }
  }
}

export async function fetchQuoteReportFilterOptions(
  client: PoolClient,
  empresaId: number,
  isSuperAdmin: boolean
): Promise<Omit<QuoteReportFilterOptionsDto, "default_period" | "tipos_cotizacion" | "destinos_conversion" | "capabilities">> {
  const empRes = isSuperAdmin
    ? await client.query<{ empresa_id: number; nombre_comercial: string; rnc: string | null }>(
        `SELECT empresa_id, nombre_comercial, rnc
         FROM admin.empresa
         WHERE UPPER(COALESCE(estado, '')) = 'ACTIVO'
         ORDER BY empresa_id ASC`
      )
    : await client.query<{ empresa_id: number; nombre_comercial: string; rnc: string | null }>(
        `SELECT empresa_id, nombre_comercial, rnc
         FROM admin.empresa
         WHERE empresa_id = $1 AND UPPER(COALESCE(estado, '')) = 'ACTIVO'
         LIMIT 1`,
        [empresaId]
      );

  const estRes = await client.query<{
    estado_cotizacion_id: number;
    codigo: EstadoCotizacionCodigo;
    nombre: string;
    color_badge: string;
    orden_visual: number;
  }>(
    `SELECT estado_cotizacion_id, codigo, nombre, color_badge, orden_visual
     FROM admin.estado_cotizacion
     WHERE activo = true
     ORDER BY orden_visual ASC, estado_cotizacion_id ASC`
  );

  const cliRes = await client.query<{
    cliente_id: number;
    nombre_completo: string;
    identificacion: string | null;
  }>(
    `SELECT cl.cliente_id,
            COALESCE(cl.nombre_completo, TRIM(CONCAT(cl.nombre, ' ', cl.apellido))) AS nombre_completo,
            cl.identificacion
     FROM admin.clientes cl
     WHERE cl.empresa_id = $1
       AND cl.fecha_eliminacion IS NULL
       AND (
         COALESCE(cl.activo, true) = true
         OR EXISTS (
           SELECT 1 FROM admin.cotizaciones c
           WHERE c.empresa_id = $1 AND c.cliente_id = cl.cliente_id
         )
       )
     ORDER BY nombre_completo ASC
     LIMIT 1000`,
    [empresaId]
  );

  const usrRes = await client.query<{ usuario_id: number; nombre_completo: string }>(
    `SELECT u.usuario_id,
            COALESCE(NULLIF(TRIM(CONCAT(ui.nombre, ' ', ui.apellido)), ''), ui.correo_electronico, 'Usuario #' || u.usuario_id::text) AS nombre_completo
     FROM admin.usuario u
     LEFT JOIN admin.usuario_identidad ui ON ui.usuario_id = u.usuario_id
     WHERE (
       u.empresa_id = $1
       OR EXISTS (
         SELECT 1 FROM admin.cotizaciones c
         WHERE c.empresa_id = $1 AND c.usuario_creacion = u.usuario_id
       )
     )
     ORDER BY nombre_completo ASC
     LIMIT 500`,
    [empresaId]
  );

  return {
    empresas: (empRes.rows || []).map((r) => ({
      empresa_id: Number(r.empresa_id),
      nombre_comercial: String(r.nombre_comercial),
      rnc: r.rnc ? String(r.rnc) : null,
    })),
    estados: (estRes.rows || []).map((r) => ({
      estado_cotizacion_id: Number(r.estado_cotizacion_id),
      codigo: r.codigo,
      nombre: String(r.nombre),
      color_badge: String(r.color_badge || "slate"),
      orden_visual: Number(r.orden_visual),
    })),
    clientes: (cliRes.rows || []).map((r) => ({
      cliente_id: Number(r.cliente_id),
      nombre_completo: String(r.nombre_completo || ""),
      identificacion: r.identificacion ? String(r.identificacion) : null,
    })),
    usuarios: (usrRes.rows || []).map((r) => ({
      usuario_id: Number(r.usuario_id),
      nombre_completo: String(r.nombre_completo || ""),
    })),
  };
}

export interface RawQuoteReportAggregates {
  empresa: {
    empresa_id: number;
    nombre_comercial: string;
    rnc: string | null;
  };
  baseConversionRateData: {
    base_convertidas_emitidas: number;
    base_emitidas_no_anuladas: number;
  };
  filteredAggregates: {
    total_cotizaciones: number;
    monto_cotizado: number;
    aprobadas_sin_convertir: number;
    cotizaciones_convertidas: number;
    monto_convertido: number;
    filtered_convertidas_emitidas: number;
    filtered_emitidas_no_anuladas: number;
    emitidas_ciclo: number;
    pendientes_aprobacion: number;
    aprobadas_vigentes: number;
    aprobadas_vigencia_vencida: number;
    rechazadas: number;
    vencidas: number;
    anuladas: number;
    borradores: number;
    conversiones_factura_directa: number;
    monto_convertido_factura_directa: number;
    conversiones_orden_trabajo: number;
    monto_convertido_orden_trabajo: number;
  };
  statusDistribution: Array<{
    estado_cotizacion_id: number;
    codigo: EstadoCotizacionCodigo;
    nombre: string;
    color_badge: string;
    cantidad: number;
    monto_total: number;
  }>;
  evolution: {
    grouping: AgrupacionEvolucion;
    daysSpan: number;
    label: string;
    series: Array<{
      bucket_key: string;
      emitidas_evento: number;
      convertidas_evento: number;
    }>;
  };
}

export async function fetchQuoteReportSummaryAggregates(
  client: PoolClient,
  filters: QuoteReportFiltersValidated
): Promise<RawQuoteReportAggregates> {
  const empRes = await client.query<{
    empresa_id: number;
    nombre_comercial: string;
    rnc: string | null;
  }>(
    `SELECT empresa_id, nombre_comercial, rnc
     FROM admin.empresa
     WHERE empresa_id = $1
     LIMIT 1`,
    [filters.empresa_id]
  );

  const empresa = empRes.rows[0]
    ? {
        empresa_id: Number(empRes.rows[0].empresa_id),
        nombre_comercial: String(empRes.rows[0].nombre_comercial),
        rnc: empRes.rows[0].rnc ? String(empRes.rows[0].rnc) : null,
      }
    : { empresa_id: filters.empresa_id, nombre_comercial: "Ride Lab", rnc: null };

  // 1. Población base (sin filtro estado/destino) para tasa de conversión no engañosa
  const baseConds: string[] = [];
  const baseParams: unknown[] = [];
  appendQuoteReportFiltersWhere(baseConds, baseParams, filters, {
    dateMode: "CREACION",
    includeEstadoAndDestino: false,
  });

  const baseRateRes = await client.query<{
    base_convertidas_emitidas: number;
    base_emitidas_no_anuladas: number;
  }>(
    `SELECT
       COALESCE(
         COUNT(*) FILTER (
           WHERE cc.cotizacion_conversion_id IS NOT NULL
             AND ec.codigo NOT IN ('BORRADOR', 'ANULADA')
             AND c.fecha_emision IS NOT NULL
         ),
         0
       )::int AS base_convertidas_emitidas,
       COALESCE(
         COUNT(*) FILTER (
           WHERE ec.codigo NOT IN ('BORRADOR', 'ANULADA')
             AND c.fecha_emision IS NOT NULL
         ),
         0
       )::int AS base_emitidas_no_anuladas
     FROM admin.cotizaciones c
     JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
     LEFT JOIN admin.cotizacion_conversion cc
       ON cc.cotizacion_id = c.cotizacion_id AND cc.empresa_id = c.empresa_id
     WHERE ${baseConds.join(" AND ")}`,
    baseParams
  );

  // 2. Agregación única sobre la población filtrada completa (sin join 1:N de detalle)
  const filtConds: string[] = [];
  const filtParams: unknown[] = [];
  appendQuoteReportFiltersWhere(filtConds, filtParams, filters, {
    dateMode: "CREACION",
    includeEstadoAndDestino: true,
  });
  const filtWhereSql = filtConds.join(" AND ");

  const filtAggRes = await client.query<Record<string, unknown>>(
    `SELECT
       COUNT(*)::int AS total_cotizaciones,
       COALESCE(
         SUM(
           CASE WHEN ec.codigo NOT IN ('BORRADOR', 'ANULADA') AND c.fecha_emision IS NOT NULL
                THEN c.total
                ELSE 0::numeric
           END
         ),
         0
       )::numeric(14,2)::text AS monto_cotizado,
       COALESCE(
         COUNT(*) FILTER (WHERE ec.codigo = 'APROBADA' AND cc.cotizacion_conversion_id IS NULL),
         0
       )::int AS aprobadas_sin_convertir,
       COALESCE(
         COUNT(*) FILTER (WHERE cc.cotizacion_conversion_id IS NOT NULL),
         0
       )::int AS cotizaciones_convertidas,
       COALESCE(
         SUM(
           CASE WHEN cc.cotizacion_conversion_id IS NOT NULL
                THEN c.total
                ELSE 0::numeric
           END
         ),
         0
       )::numeric(14,2)::text AS monto_convertido,
       COALESCE(
         COUNT(*) FILTER (
           WHERE cc.cotizacion_conversion_id IS NOT NULL
             AND ec.codigo NOT IN ('BORRADOR', 'ANULADA')
             AND c.fecha_emision IS NOT NULL
         ),
         0
       )::int AS filtered_convertidas_emitidas,
       COALESCE(
         COUNT(*) FILTER (
           WHERE ec.codigo NOT IN ('BORRADOR', 'ANULADA')
             AND c.fecha_emision IS NOT NULL
         ),
         0
       )::int AS filtered_emitidas_no_anuladas,
       COALESCE(COUNT(*) FILTER (WHERE c.fecha_emision IS NOT NULL), 0)::int AS emitidas_ciclo,
       COALESCE(COUNT(*) FILTER (WHERE ec.codigo = 'EMITIDA'), 0)::int AS pendientes_aprobacion,
       COALESCE(
         COUNT(*) FILTER (
           WHERE ec.codigo = 'APROBADA'
             AND cc.cotizacion_conversion_id IS NULL
             AND (c.fecha_vencimiento IS NULL OR CURRENT_TIMESTAMP <= c.fecha_vencimiento)
         ),
         0
       )::int AS aprobadas_vigentes,
       COALESCE(
         COUNT(*) FILTER (
           WHERE ec.codigo = 'APROBADA'
             AND cc.cotizacion_conversion_id IS NULL
             AND c.fecha_vencimiento IS NOT NULL
             AND CURRENT_TIMESTAMP > c.fecha_vencimiento
         ),
         0
       )::int AS aprobadas_vigencia_vencida,
       COALESCE(COUNT(*) FILTER (WHERE ec.codigo = 'RECHAZADA'), 0)::int AS rechazadas,
       COALESCE(COUNT(*) FILTER (WHERE ec.codigo = 'VENCIDA'), 0)::int AS vencidas,
       COALESCE(COUNT(*) FILTER (WHERE ec.codigo = 'ANULADA'), 0)::int AS anuladas,
       COALESCE(COUNT(*) FILTER (WHERE ec.codigo = 'BORRADOR'), 0)::int AS borradores,
       COALESCE(
         COUNT(*) FILTER (WHERE cc.tipo_conversion = 'FACTURA'),
         0
       )::int AS conversiones_factura_directa,
       COALESCE(
         SUM(
           CASE WHEN cc.tipo_conversion = 'FACTURA' THEN c.total ELSE 0::numeric END
         ),
         0
       )::numeric(14,2)::text AS monto_convertido_factura_directa,
       COALESCE(
         COUNT(*) FILTER (WHERE cc.tipo_conversion = 'ORDEN_TRABAJO'),
         0
       )::int AS conversiones_orden_trabajo,
       COALESCE(
         SUM(
           CASE WHEN cc.tipo_conversion = 'ORDEN_TRABAJO' THEN c.total ELSE 0::numeric END
         ),
         0
       )::numeric(14,2)::text AS monto_convertido_orden_trabajo
     FROM admin.cotizaciones c
     JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
     LEFT JOIN admin.cotizacion_conversion cc
       ON cc.cotizacion_id = c.cotizacion_id AND cc.empresa_id = c.empresa_id
     WHERE ${filtWhereSql}`,
    filtParams
  );

  // 3. Distribución completa por los 7 estados (incluyendo estados con 0 registros)
  const distRes = await client.query<Record<string, unknown>>(
    `WITH filtered_pop AS (
       SELECT c.estado_cotizacion_id, c.total
       FROM admin.cotizaciones c
       JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
       LEFT JOIN admin.cotizacion_conversion cc
         ON cc.cotizacion_id = c.cotizacion_id AND cc.empresa_id = c.empresa_id
       WHERE ${filtWhereSql}
     )
     SELECT
       est.estado_cotizacion_id,
       est.codigo,
       est.nombre,
       est.color_badge,
       COALESCE(COUNT(fp.estado_cotizacion_id), 0)::int AS cantidad,
       COALESCE(SUM(fp.total), 0)::numeric(14,2)::text AS monto_total
     FROM admin.estado_cotizacion est
     LEFT JOIN filtered_pop fp ON fp.estado_cotizacion_id = est.estado_cotizacion_id
     WHERE est.activo = true
     GROUP BY est.estado_cotizacion_id, est.codigo, est.nombre, est.color_badge, est.orden_visual
     ORDER BY est.orden_visual ASC, est.estado_cotizacion_id ASC`,
    filtParams
  );

  // 4. Evolución comercial por eventos ocurridos en el período (Secciones 9B y 13)
  const groupingInfo = determineEvolutionGrouping(filters.fecha_desde, filters.fecha_hasta);
  const truncUnit =
    groupingInfo.grouping === "DAY"
      ? "day"
      : groupingInfo.grouping === "WEEK"
      ? "week"
      : "month";
  const stepInterval =
    groupingInfo.grouping === "DAY"
      ? "1 day"
      : groupingInfo.grouping === "WEEK"
      ? "7 days"
      : "1 month";

  const evoParams: unknown[] = [
    filters.fecha_desde,
    filters.fecha_hasta,
    truncUnit,
    stepInterval,
  ];
  const emisionConds: string[] = [];
  appendQuoteReportFiltersWhere(emisionConds, evoParams, filters, {
    dateMode: "EMISION",
    includeEstadoAndDestino: true,
  });
  const convConds: string[] = [];
  appendQuoteReportFiltersWhere(convConds, evoParams, filters, {
    dateMode: "CONVERSION",
    includeEstadoAndDestino: true,
  });

  const evoRes = await client.query<{
    bucket_key: string;
    emitidas_evento: number;
    convertidas_evento: number;
  }>(
    `WITH series AS (
       SELECT gs::date AS bucket_date
       FROM generate_series(
         DATE_TRUNC($3, $1::date::timestamp),
         DATE_TRUNC($3, $2::date::timestamp),
         $4::interval
       ) AS gs
     ),
     emisiones AS (
       SELECT
         DATE_TRUNC($3, (c.fecha_emision AT TIME ZONE 'America/Santo_Domingo')::date::timestamp)::date AS bucket_date,
         COUNT(*)::int AS cnt
       FROM admin.cotizaciones c
       JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
       LEFT JOIN admin.cotizacion_conversion cc
         ON cc.cotizacion_id = c.cotizacion_id AND cc.empresa_id = c.empresa_id
       WHERE ${emisionConds.join(" AND ")}
       GROUP BY 1
     ),
     conversiones AS (
       SELECT
         DATE_TRUNC($3, (cc.fecha_conversion AT TIME ZONE 'America/Santo_Domingo')::date::timestamp)::date AS bucket_date,
         COUNT(*)::int AS cnt
       FROM admin.cotizacion_conversion cc
       JOIN admin.cotizaciones c ON c.cotizacion_id = cc.cotizacion_id AND c.empresa_id = cc.empresa_id
       JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
       WHERE ${convConds.join(" AND ")}
       GROUP BY 1
     )
     SELECT
       s.bucket_date::text AS bucket_key,
       COALESCE(e.cnt, 0)::int AS emitidas_evento,
       COALESCE(cv.cnt, 0)::int AS convertidas_evento
     FROM series s
     LEFT JOIN emisiones e ON e.bucket_date = s.bucket_date
     LEFT JOIN conversiones cv ON cv.bucket_date = s.bucket_date
     ORDER BY s.bucket_date ASC`,
    evoParams
  );

  const baseRow = baseRateRes.rows[0] || {
    base_convertidas_emitidas: 0,
    base_emitidas_no_anuladas: 0,
  };
  const aggRow = filtAggRes.rows[0] || {};

  return {
    empresa,
    baseConversionRateData: {
      base_convertidas_emitidas: Number(baseRow.base_convertidas_emitidas || 0),
      base_emitidas_no_anuladas: Number(baseRow.base_emitidas_no_anuladas || 0),
    },
    filteredAggregates: {
      total_cotizaciones: Number(aggRow.total_cotizaciones || 0),
      monto_cotizado: toExactMoneyNumber(aggRow.monto_cotizado, "monto_cotizado"),
      aprobadas_sin_convertir: Number(aggRow.aprobadas_sin_convertir || 0),
      cotizaciones_convertidas: Number(aggRow.cotizaciones_convertidas || 0),
      monto_convertido: toExactMoneyNumber(aggRow.monto_convertido, "monto_convertido"),
      filtered_convertidas_emitidas: Number(aggRow.filtered_convertidas_emitidas || 0),
      filtered_emitidas_no_anuladas: Number(aggRow.filtered_emitidas_no_anuladas || 0),
      emitidas_ciclo: Number(aggRow.emitidas_ciclo || 0),
      pendientes_aprobacion: Number(aggRow.pendientes_aprobacion || 0),
      aprobadas_vigentes: Number(aggRow.aprobadas_vigentes || 0),
      aprobadas_vigencia_vencida: Number(aggRow.aprobadas_vigencia_vencida || 0),
      rechazadas: Number(aggRow.rechazadas || 0),
      vencidas: Number(aggRow.vencidas || 0),
      anuladas: Number(aggRow.anuladas || 0),
      borradores: Number(aggRow.borradores || 0),
      conversiones_factura_directa: Number(aggRow.conversiones_factura_directa || 0),
      monto_convertido_factura_directa: toExactMoneyNumber(
        aggRow.monto_convertido_factura_directa,
        "monto_convertido_factura_directa"
      ),
      conversiones_orden_trabajo: Number(aggRow.conversiones_orden_trabajo || 0),
      monto_convertido_orden_trabajo: toExactMoneyNumber(
        aggRow.monto_convertido_orden_trabajo,
        "monto_convertido_orden_trabajo"
      ),
    },
    statusDistribution: (distRes.rows || []).map((r) => ({
      estado_cotizacion_id: Number(r.estado_cotizacion_id),
      codigo: String(r.codigo) as EstadoCotizacionCodigo,
      nombre: String(r.nombre),
      color_badge: String(r.color_badge || "slate"),
      cantidad: Number(r.cantidad || 0),
      monto_total: toExactMoneyNumber(r.monto_total, "estado_monto_total"),
    })),
    evolution: {
      grouping: groupingInfo.grouping,
      daysSpan: groupingInfo.daysSpan,
      label: groupingInfo.label,
      series: (evoRes.rows || []).map((r) => ({
        bucket_key: String(r.bucket_key),
        emitidas_evento: Number(r.emitidas_evento || 0),
        convertidas_evento: Number(r.convertidas_evento || 0),
      })),
    },
  };
}

const SORT_EXPRESSION_MAP: Record<QuoteReportSortField, string> = {
  fecha_creacion: "c.fecha_creacion",
  fecha_emision: "c.fecha_emision",
  fecha_vencimiento: "c.fecha_vencimiento",
  total: "c.total",
  codigo_cotizacion: "c.codigo_cotizacion",
  cliente_nombre:
    "COALESCE(c.snapshot_cliente->>'nombre_completo', cl.nombre_completo, TRIM(CONCAT(cl.nombre, ' ', cl.apellido)))",
};

export async function fetchQuoteReportDetail(
  client: PoolClient,
  filters: QuoteReportFiltersValidated,
  mode: { type: "paginated" } | { type: "export"; maxRows: number }
): Promise<{
  items: QuoteReportDetailRowDto[];
  totales: QuoteReportTotalsDto;
  totalRecords: number;
}> {
  const conds: string[] = [];
  const params: unknown[] = [];
  appendQuoteReportFiltersWhere(conds, params, filters, {
    dateMode: "CREACION",
    includeEstadoAndDestino: true,
  });
  const whereSql = conds.join(" AND ");

  const totRes = await client.query<Record<string, unknown>>(
    `SELECT
       COUNT(*)::int AS cantidad,
       COALESCE(SUM(c.subtotal_bruto), 0)::numeric(14,2)::text AS subtotal,
       COALESCE(SUM(c.descuento_total), 0)::numeric(14,2)::text AS descuento,
       COALESCE(SUM(c.impuesto_total), 0)::numeric(14,2)::text AS itbis,
       COALESCE(SUM(c.total), 0)::numeric(14,2)::text AS total
     FROM admin.cotizaciones c
     JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
     LEFT JOIN admin.cotizacion_conversion cc
       ON cc.cotizacion_id = c.cotizacion_id AND cc.empresa_id = c.empresa_id
     WHERE ${whereSql}`,
    params
  );

  const totRow = totRes.rows[0] || {};
  const totalRecords = Number(totRow.cantidad || 0);
  const totales: QuoteReportTotalsDto = {
    cantidad: totalRecords,
    subtotal: toExactMoneyNumber(totRow.subtotal, "tot_subtotal"),
    descuento: toExactMoneyNumber(totRow.descuento, "tot_descuento"),
    itbis: toExactMoneyNumber(totRow.itbis, "tot_itbis"),
    total: toExactMoneyNumber(totRow.total, "tot_total"),
  };

  if (mode.type === "export" && totalRecords > mode.maxRows) {
    return { items: [], totales, totalRecords };
  }

  const orderExpr = SORT_EXPRESSION_MAP[filters.sortBy] || "c.fecha_creacion";
  const orderDir = filters.sortOrder === "ASC" ? "ASC" : "DESC";
  const nullsClause =
    filters.sortBy === "fecha_emision" ||
    filters.sortBy === "fecha_vencimiento" ||
    filters.sortBy === "codigo_cotizacion"
      ? " NULLS LAST"
      : "";

  const listParams = [...params];
  let limitSql = "";
  if (mode.type === "paginated") {
    const offset = (filters.page - 1) * filters.limit;
    listParams.push(filters.limit);
    const idxLim = listParams.length;
    listParams.push(offset);
    const idxOff = listParams.length;
    limitSql = `LIMIT $${idxLim} OFFSET $${idxOff}`;
  } else {
    listParams.push(mode.maxRows);
    limitSql = `LIMIT $${listParams.length}`;
  }

  const rowsRes = await client.query<Record<string, unknown>>(
    `SELECT
       c.cotizacion_id,
       c.codigo_cotizacion,
       c.fecha_creacion,
       c.fecha_emision,
       c.fecha_vencimiento,
       c.cliente_id,
       COALESCE(
         c.snapshot_cliente->>'nombre_completo',
         cl.nombre_completo,
         TRIM(CONCAT(cl.nombre, ' ', cl.apellido))
       ) AS cliente_nombre,
       COALESCE(dt.has_productos, false) AS has_productos,
       COALESCE(dt.has_servicios, false) AS has_servicios,
       ec.codigo AS estado_codigo,
       ec.nombre AS estado_nombre,
       ec.color_badge AS estado_color,
       (c.fecha_vencimiento IS NOT NULL AND CURRENT_TIMESTAMP > c.fecha_vencimiento) AS vigencia_expirada,
       c.subtotal_bruto::numeric(14,2)::text AS subtotal,
       c.descuento_total::numeric(14,2)::text AS descuento,
       c.impuesto_total::numeric(14,2)::text AS itbis,
       c.total::numeric(14,2)::text AS total,
       c.usuario_creacion AS usuario_id,
       COALESCE(
         NULLIF(TRIM(CONCAT(ui.nombre, ' ', ui.apellido)), ''),
         'Usuario #' || c.usuario_creacion::text
       ) AS usuario_nombre,
       cc.tipo_conversion,
       cc.fecha_conversion,
       COALESCE(f.codigo_factura, f.numero_factura) AS factura_codigo,
       f.estado AS factura_estado,
       ot.codigo_orden,
       eot.nombre AS orden_estado_nombre
     FROM admin.cotizaciones c
     JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
     JOIN admin.clientes cl ON cl.cliente_id = c.cliente_id
     LEFT JOIN admin.usuario_identidad ui ON ui.usuario_id = c.usuario_creacion
     LEFT JOIN admin.cotizacion_conversion cc
       ON cc.cotizacion_id = c.cotizacion_id AND cc.empresa_id = c.empresa_id
     LEFT JOIN admin.facturas f ON f.factura_id = cc.factura_id
     LEFT JOIN admin.ordenes_trabajo ot ON ot.orden_trabajo_id = cc.orden_trabajo_id
     LEFT JOIN admin.estado_orden_trabajo eot ON eot.estado_orden_id = ot.estado_orden_id
     LEFT JOIN LATERAL (
       SELECT
         COALESCE(BOOL_OR(d.tipo_linea = 'PRODUCTO'), false) AS has_productos,
         COALESCE(BOOL_OR(d.tipo_linea = 'SERVICIO'), false) AS has_servicios
       FROM admin.cotizacion_detalle d
       WHERE d.empresa_id = c.empresa_id AND d.cotizacion_id = c.cotizacion_id
     ) dt ON true
     WHERE ${whereSql}
     ORDER BY ${orderExpr} ${orderDir}${nullsClause}, c.cotizacion_id DESC
     ${limitSql}`,
    listParams
  );

  const items: QuoteReportDetailRowDto[] = (rowsRes.rows || []).map((r) => {
    const tipoCalc = computeTipoCotizacionCalculado(
      Boolean(r.has_productos),
      Boolean(r.has_servicios)
    );
    const tipoConv = r.tipo_conversion ? String(r.tipo_conversion) : null;
    let destino: QuoteReportDetailRowDto["destino_conversion"] = "SIN_CONVERTIR";
    let destinoLabel = "Sin convertir";
    let docCode: string | null = null;
    let docState: string | null = null;

    if (tipoConv === "FACTURA") {
      destino = "FACTURA_DIRECTA";
      destinoLabel = "Factura directa";
      docCode = r.factura_codigo ? String(r.factura_codigo) : null;
      docState = r.factura_estado ? String(r.factura_estado) : null;
    } else if (tipoConv === "ORDEN_TRABAJO") {
      destino = "ORDEN_TRABAJO";
      destinoLabel = "Orden de trabajo";
      docCode = r.codigo_orden ? String(r.codigo_orden) : null;
      docState = r.orden_estado_nombre ? String(r.orden_estado_nombre) : null;
    }

    return {
      cotizacion_id: Number(r.cotizacion_id),
      codigo_cotizacion: r.codigo_cotizacion ? String(r.codigo_cotizacion) : null,
      fecha_creacion: new Date(String(r.fecha_creacion)).toISOString(),
      fecha_emision: r.fecha_emision ? new Date(String(r.fecha_emision)).toISOString() : null,
      fecha_vencimiento: r.fecha_vencimiento
        ? new Date(String(r.fecha_vencimiento)).toISOString()
        : null,
      cliente_id: Number(r.cliente_id),
      cliente_nombre: String(r.cliente_nombre || ""),
      tipo_cotizacion: tipoCalc.codigo,
      tipo_cotizacion_label: tipoCalc.label,
      estado_codigo: String(r.estado_codigo) as EstadoCotizacionCodigo,
      estado_nombre: String(r.estado_nombre || ""),
      estado_color: String(r.estado_color || "slate"),
      vigencia_expirada: Boolean(r.vigencia_expirada),
      subtotal: toExactMoneyNumber(r.subtotal, "row_subtotal"),
      descuento: toExactMoneyNumber(r.descuento, "row_descuento"),
      itbis: toExactMoneyNumber(r.itbis, "row_itbis"),
      total: toExactMoneyNumber(r.total, "row_total"),
      usuario_id: Number(r.usuario_id),
      usuario_nombre: String(r.usuario_nombre || ""),
      destino_conversion: destino,
      destino_conversion_label: destinoLabel,
      documento_generado_codigo: docCode,
      documento_generado_estado: docState,
      fecha_conversion: r.fecha_conversion
        ? new Date(String(r.fecha_conversion)).toISOString()
        : null,
    };
  });

  return { items, totales, totalRecords };
}
