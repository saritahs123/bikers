import { PoolClient } from "pg";
import { query } from "@/lib/db";
import type {
  QuoteConversionRecordDto,
  TipoDestinoConversion,
} from "./quoteConversionTypes";

interface DbExecutor {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}

function getExec(client?: PoolClient): DbExecutor {
  if (client) {
    return client as unknown as DbExecutor;
  }
  return {
    query: async (sql: string, params?: unknown[]) => ({
      rows: await query<Record<string, unknown>>(sql, params),
    }),
  };
}

export async function getConversionRecordByCotizacionId(
  cotizacionId: number,
  empresaId: number,
  client?: PoolClient
): Promise<QuoteConversionRecordDto | null> {
  const exec = getExec(client);

  const colRes = await exec.query(
    `SELECT COUNT(*)::int AS cnt
     FROM information_schema.columns
     WHERE table_schema = 'admin'
       AND (
         (table_name = 'cotizacion_conversion' AND column_name IN ('idempotency_key', 'payload_hash'))
         OR (table_name = 'ordenes_trabajo' AND column_name = 'origen_cotizacion_id')
       )`
  );
  const cnt = Number(colRes.rows[0]?.cnt ?? 0);
  const hasIdemCol = cnt >= 2;

  const res = await exec.query(
    `SELECT
       cc.cotizacion_conversion_id,
       cc.cotizacion_id,
       cc.tipo_conversion AS tipo_destino,
       cc.factura_id,
       cc.orden_trabajo_id,
       cc.fecha_conversion,
       cc.usuario_conversion,
       cc.observaciones,
       ${hasIdemCol ? "cc.idempotency_key," : "NULL::text AS idempotency_key,"}
       COALESCE(f.codigo_factura, f.numero_factura) AS codigo_factura,
       f.estado AS factura_estado,
       COALESCE(f.total, f.total_factura)::numeric(14,2)::text AS factura_total,
       f.condicion_venta,
       ot.codigo_orden,
       eot.codigo AS orden_estado_codigo,
       eot.nombre AS orden_estado_nombre,
       ot.total_orden::numeric(14,2)::text AS orden_total,
       ot.recepcion_id,
       r.codigo_recepcion,
       TRIM(CONCAT(COALESCE(ui.nombre, ''), ' ', COALESCE(ui.apellido, ''))) AS usuario_conversion_nombre
     FROM admin.cotizacion_conversion cc
     LEFT JOIN admin.facturas f ON cc.factura_id = f.factura_id
     LEFT JOIN admin.ordenes_trabajo ot ON cc.orden_trabajo_id = ot.orden_trabajo_id
     LEFT JOIN admin.estado_orden_trabajo eot ON ot.estado_orden_id = eot.estado_orden_id
     LEFT JOIN admin.recepciones r ON ot.recepcion_id = r.recepcion_id
     LEFT JOIN admin.usuario_identidad ui ON cc.usuario_conversion = ui.usuario_id
     WHERE cc.cotizacion_id = $1 AND cc.empresa_id = $2
     LIMIT 1`,
    [cotizacionId, empresaId]
  );

  const row = res.rows[0];
  if (!row) return null;

  let otFacturaVinculada: QuoteConversionRecordDto["ot_factura_vinculada"] = null;
  if (row.tipo_destino === "ORDEN_TRABAJO" && row.orden_trabajo_id != null) {
    const otFacRes = await exec.query(
      `SELECT factura_id,
              COALESCE(codigo_factura, numero_factura, factura_id::text) AS codigo_factura,
              estado,
              COALESCE(total, total_factura, 0)::numeric(14,2)::text AS total
       FROM admin.facturas
       WHERE orden_trabajo_id = $1 AND empresa_id = $2 AND estado <> 'ANULADA'
       ORDER BY factura_id DESC
       LIMIT 1`,
      [Number(row.orden_trabajo_id), empresaId]
    );
    const fRow = otFacRes.rows[0];
    if (fRow) {
      otFacturaVinculada = {
        factura_id: Number(fRow.factura_id),
        codigo_factura: String(fRow.codigo_factura),
        estado: String(fRow.estado || ""),
        total: Number(fRow.total || 0),
      };
    }
  }

  return {
    cotizacion_conversion_id: Number(row.cotizacion_conversion_id),
    cotizacion_id: Number(row.cotizacion_id),
    tipo_destino: String(row.tipo_destino) as TipoDestinoConversion,
    factura_id: row.factura_id != null ? Number(row.factura_id) : null,
    codigo_factura: row.codigo_factura ? String(row.codigo_factura) : null,
    factura_estado: row.factura_estado ? String(row.factura_estado) : null,
    factura_total: row.factura_total != null ? Number(row.factura_total) : null,
    condicion_venta: row.condicion_venta ? String(row.condicion_venta) : null,
    orden_trabajo_id: row.orden_trabajo_id != null ? Number(row.orden_trabajo_id) : null,
    codigo_orden: row.codigo_orden ? String(row.codigo_orden) : null,
    orden_estado_codigo: row.orden_estado_codigo ? String(row.orden_estado_codigo) : null,
    orden_estado_nombre: row.orden_estado_nombre ? String(row.orden_estado_nombre) : null,
    orden_total: row.orden_total != null ? Number(row.orden_total) : null,
    recepcion_id: row.recepcion_id != null ? Number(row.recepcion_id) : null,
    codigo_recepcion: row.codigo_recepcion ? String(row.codigo_recepcion) : null,
    ot_factura_vinculada: otFacturaVinculada,
    idempotency_key: row.idempotency_key ? String(row.idempotency_key) : null,
    fecha_conversion: new Date(String(row.fecha_conversion)).toISOString(),
    usuario_conversion: Number(row.usuario_conversion),
    usuario_conversion_nombre: row.usuario_conversion_nombre ? String(row.usuario_conversion_nombre).trim() : null,
  };
}

export interface LockedConversionExistingRow {
  cotizacion_conversion_id: number;
  cotizacion_id: number;
  tipo_destino: TipoDestinoConversion;
  factura_id: number | null;
  orden_trabajo_id: number | null;
  idempotency_key: string | null;
  payload_hash: string | null;
}

export async function lockExistingConversionForCotizacion(
  client: PoolClient,
  cotizacionId: number,
  empresaId: number
): Promise<LockedConversionExistingRow | null> {
  const res = await client.query<LockedConversionExistingRow>(
    `SELECT cotizacion_conversion_id, cotizacion_id,
            tipo_conversion AS tipo_destino,
            factura_id, orden_trabajo_id, idempotency_key, payload_hash
     FROM admin.cotizacion_conversion
     WHERE cotizacion_id = $1 AND empresa_id = $2
     FOR UPDATE`,
    [cotizacionId, empresaId]
  );
  return res.rows[0] || null;
}

export async function lockConversionByIdempotencyKey(
  client: PoolClient,
  empresaId: number,
  idempotencyKey: string
): Promise<LockedConversionExistingRow | null> {
  const res = await client.query<LockedConversionExistingRow>(
    `SELECT cotizacion_conversion_id, cotizacion_id,
            tipo_conversion AS tipo_destino,
            factura_id, orden_trabajo_id, idempotency_key, payload_hash
     FROM admin.cotizacion_conversion
     WHERE empresa_id = $1 AND idempotency_key = $2
     FOR UPDATE`,
    [empresaId, idempotencyKey]
  );
  return res.rows[0] || null;
}

export async function insertCotizacionConversionInTx(
  client: PoolClient,
  params: {
    empresa_id: number;
    cotizacion_id: number;
    tipo_destino: TipoDestinoConversion;
    factura_id?: number | null;
    orden_trabajo_id?: number | null;
    usuario_conversion: number;
    idempotency_key: string | null;
    payload_hash: string;
    metadatos: Record<string, unknown>;
  }
): Promise<number> {
  const res = await client.query<{ cotizacion_conversion_id: number }>(
    `INSERT INTO admin.cotizacion_conversion (
       empresa_id, cotizacion_id, tipo_conversion,
       factura_id, orden_trabajo_id, fecha_conversion,
       usuario_conversion, idempotency_key, payload_hash, observaciones
     ) VALUES (
       $1, $2, $3,
       $4, $5, clock_timestamp(),
       $6, $7, $8, $9
     )
     RETURNING cotizacion_conversion_id`,
    [
      params.empresa_id,
      params.cotizacion_id,
      params.tipo_destino,
      params.factura_id ?? null,
      params.orden_trabajo_id ?? null,
      params.usuario_conversion,
      params.idempotency_key,
      params.payload_hash,
      JSON.stringify(params.metadatos),
    ]
  );
  return Number(res.rows[0].cotizacion_conversion_id);
}
