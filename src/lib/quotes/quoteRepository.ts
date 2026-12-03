import { PoolClient } from "pg";
import { query } from "@/lib/db";
import { QuoteError } from "./quoteErrors";
import { computeValidityExpirationStatus } from "./quoteStateMachine";
import {
  CalculatedQuoteLineDto,
  CalculatedQuoteTotalsDto,
  EstadoCotizacionCodigo,
  EstadoCotizacionDto,
  OrigenActorHistorial,
  QuoteCatalogsResponseDto,
  QuoteDetailDto,
  QuoteDetailLinePublicDto,
  QuoteHistorialItemDto,
  QuoteListFilters,
  QuoteListResponseDto,
  QuoteSummaryDto,
  SnapshotClienteDto,
  SnapshotEmpresaDto,
} from "./quoteTypes";

const CODIGO_SISTEMA_COTIZACION = 17;

export interface QuoteHeaderLockRow {
  cotizacion_id: number;
  empresa_id: number;
  codigo_cotizacion: string | null;
  cliente_id: number;
  bicicleta_id: number | null;
  estado_cotizacion_id: number;
  estado_codigo: EstadoCotizacionCodigo;
  fecha_emision: Date | null;
  fecha_vencimiento: Date | null;
  dias_vigencia: number;
  subtotal_bruto: string;
  descuento_manual: string;
  descuento_nivel: string;
  descuento_total: string;
  base_imponible: string;
  porciento_impuesto: string;
  impuesto_total: string;
  total: string;
  nivel_cliente_id: number | null;
  porciento_descuento_servicio: string;
  porciento_descuento_producto: string;
  terminos_condiciones: string | null;
  observaciones_cliente: string | null;
  nota_interna: string | null;
  activo: boolean;
  usuario_creacion: number;
  fecha_creacion: Date;
}

export interface ValidatedClientWithLevel {
  cliente_id: number;
  empresa_id: number;
  nombre_completo: string;
  identificacion: string | null;
  telefono_principal: string | null;
  correo: string | null;
  nivel_cliente_id: number | null;
  nivel_cliente_nombre: string | null;
  porciento_descuento_servicio: number;
  porciento_descuento_producto: number;
}

export interface AuthoritativeProductInfo {
  producto_id: number;
  empresa_id: number;
  codigo_producto: string;
  nombre: string;
  precio_venta: string;
  costo_unitario: string;
  unidad_codigo: string | null;
  unidad_nombre: string | null;
  permite_decimales: boolean;
}

export interface AuthoritativeServiceInfo {
  tipo_servicio_id: number;
  codigo: string;
  nombre: string;
  precio_base: string;
}

export async function getEstadoByCodigo(
  client: PoolClient,
  codigo: EstadoCotizacionCodigo
): Promise<{ estado_cotizacion_id: number; codigo: EstadoCotizacionCodigo; nombre: string }> {
  const res = await client.query<{
    estado_cotizacion_id: number;
    codigo: EstadoCotizacionCodigo;
    nombre: string;
  }>(
    `SELECT estado_cotizacion_id, codigo, nombre
     FROM admin.estado_cotizacion
     WHERE codigo = $1 AND activo = true
     LIMIT 1`,
    [codigo]
  );
  if (!res.rows[0]) {
    throw new QuoteError("INTEGRITY_ERROR", `Estado comercial no disponible: ${codigo}.`, 422);
  }
  return res.rows[0];
}

export async function getActiveEmpresaSnapshot(
  client: PoolClient,
  empresaId: number
): Promise<SnapshotEmpresaDto> {
  const res = await client.query<{
    empresa_id: number;
    nombre_comercial: string;
    rnc: string | null;
    direccion: string | null;
    telefono: string | null;
    email: string | null;
  }>(
    `SELECT empresa_id, nombre_comercial, rnc, direccion, telefono, email
     FROM admin.empresa
     WHERE empresa_id = $1 AND UPPER(COALESCE(estado, '')) = 'ACTIVO'
     LIMIT 1`,
    [empresaId]
  );
  if (!res.rows[0]) {
    throw new QuoteError("COMPANY_ACCESS_DENIED", "Empresa activa no encontrada.", 403);
  }
  return res.rows[0];
}

export async function getValidatedClienteForEmpresa(
  client: PoolClient,
  clienteId: number,
  empresaId: number
): Promise<ValidatedClientWithLevel> {
  const res = await client.query<{
    cliente_id: number;
    empresa_id: number;
    nombre_completo: string;
    identificacion: string | null;
    telefono_principal: string | null;
    correo: string | null;
    nivel_cliente_id: number | null;
    nivel_nombre: string | null;
    descuento_servicio: string | null;
    descuento_producto: string | null;
    nivel_activo: boolean | null;
  }>(
    `SELECT
       c.cliente_id,
       c.empresa_id,
       COALESCE(c.nombre_completo, TRIM(CONCAT(c.nombre, ' ', c.apellido))) AS nombre_completo,
       c.identificacion,
       c.telefono_principal,
       c.correo,
       c.nivel_cliente_id,
       nc.nombre AS nivel_nombre,
       nc.descuento_servicio::text AS descuento_servicio,
       nc.descuento_producto::text AS descuento_producto,
       nc.activo AS nivel_activo
     FROM admin.clientes c
     LEFT JOIN admin.nivel_cliente nc ON nc.nivel_cliente_id = c.nivel_cliente_id
     WHERE c.cliente_id = $1
       AND c.empresa_id = $2
       AND COALESCE(c.activo, true) = true
       AND c.fecha_eliminacion IS NULL
     LIMIT 1`,
    [clienteId, empresaId]
  );

  if (!res.rows[0]) {
    throw new QuoteError(
      "INTEGRITY_ERROR",
      "El cliente seleccionado no existe, está inactivo o no pertenece a la empresa autorizada.",
      422
    );
  }

  const row = res.rows[0];
  const nivelActivo = Boolean(row.nivel_cliente_id && row.nivel_activo);
  return {
    cliente_id: Number(row.cliente_id),
    empresa_id: Number(row.empresa_id),
    nombre_completo: String(row.nombre_completo || "").trim(),
    identificacion: row.identificacion || null,
    telefono_principal: row.telefono_principal || null,
    correo: row.correo || null,
    nivel_cliente_id: row.nivel_cliente_id ? Number(row.nivel_cliente_id) : null,
    nivel_cliente_nombre: row.nivel_nombre || null,
    porciento_descuento_servicio: nivelActivo ? Number(row.descuento_servicio || 0) : 0,
    porciento_descuento_producto: nivelActivo ? Number(row.descuento_producto || 0) : 0,
  };
}

export async function validateBicicletaBelongsToCliente(
  client: PoolClient,
  bicicletaId: number,
  clienteId: number
): Promise<void> {
  const res = await client.query<{ bicicleta_id: number }>(
    `SELECT bicicleta_id
     FROM admin.bicicletas
     WHERE bicicleta_id = $1
       AND cliente_id = $2
       AND COALESCE(activo, true) = true
       AND fecha_eliminacion IS NULL
     LIMIT 1`,
    [bicicletaId, clienteId]
  );
  if (!res.rows[0]) {
    throw new QuoteError(
      "INTEGRITY_ERROR",
      "La bicicleta seleccionada no existe, está inactiva o no pertenece al cliente indicado.",
      422
    );
  }
}

export async function validateAndFetchCatalogItems(
  client: PoolClient,
  empresaId: number,
  productIds: number[],
  serviceIds: number[],
  almacenIds: number[],
  productWarehousePairs: Array<{ producto_id: number; almacen_id: number }>
): Promise<{
  productsById: Map<number, AuthoritativeProductInfo>;
  servicesById: Map<number, AuthoritativeServiceInfo>;
  validAlmacenes: Set<number>;
  warehouseAvgCostByPair: Map<string, string>;
}> {
  const productsById = new Map<number, AuthoritativeProductInfo>();
  if (productIds.length > 0) {
    const uniquePids = Array.from(new Set(productIds));
    const pRes = await client.query<{
      producto_id: number;
      empresa_id: number;
      codigo_producto: string;
      nombre: string;
      precio_venta: string;
      costo_actual: string;
      unidad_codigo: string | null;
      unidad_nombre: string | null;
      permite_decimales: boolean;
    }>(
      `SELECT p.producto_id, p.empresa_id, p.codigo_producto, p.nombre,
              COALESCE(p.precio_venta, 0)::numeric(14,2)::text AS precio_venta,
              COALESCE(p.costo_actual, 0)::numeric(14,2)::text AS costo_actual,
              um.codigo AS unidad_codigo,
              um.nombre AS unidad_nombre,
              COALESCE(um.permite_decimales, false) AS permite_decimales
       FROM admin.productos p
       LEFT JOIN admin.unidad_medida um ON um.unidad_medida_id = p.unidad_medida_id
       WHERE p.producto_id = ANY($1::int[])
         AND p.empresa_id = $2
         AND UPPER(COALESCE(p.estado, '')) = 'ACTIVO'`,
      [uniquePids, empresaId]
    );
    for (const row of pRes.rows) {
      productsById.set(Number(row.producto_id), {
        producto_id: Number(row.producto_id),
        empresa_id: Number(row.empresa_id),
        codigo_producto: String(row.codigo_producto || `PRD-${row.producto_id}`),
        nombre: String(row.nombre || ""),
        precio_venta: row.precio_venta,
        costo_unitario: row.costo_actual,
        unidad_codigo: row.unidad_codigo ? String(row.unidad_codigo) : null,
        unidad_nombre: row.unidad_nombre ? String(row.unidad_nombre) : null,
        permite_decimales: Boolean(row.permite_decimales),
      });
    }
    for (const pid of uniquePids) {
      if (!productsById.has(pid)) {
        throw new QuoteError(
          "INTEGRITY_ERROR",
          `El producto #${pid} no existe, está inactivo o no pertenece a la empresa autorizada.`,
          422
        );
      }
    }
  }

  const servicesById = new Map<number, AuthoritativeServiceInfo>();
  if (serviceIds.length > 0) {
    const uniqueSids = Array.from(new Set(serviceIds));
    const sRes = await client.query<{
      tipo_servicio_id: number;
      codigo: string;
      nombre: string;
      precio_base: string;
    }>(
      `SELECT tipo_servicio_id, codigo, nombre,
              COALESCE(precio_base, 0)::numeric(14,2)::text AS precio_base
       FROM admin.tipo_servicio
       WHERE tipo_servicio_id = ANY($1::int[])
         AND COALESCE(activo, true) = true
         AND fecha_eliminacion IS NULL`,
      [uniqueSids]
    );
    for (const row of sRes.rows) {
      servicesById.set(Number(row.tipo_servicio_id), {
        tipo_servicio_id: Number(row.tipo_servicio_id),
        codigo: String(row.codigo || `SRV-${row.tipo_servicio_id}`),
        nombre: String(row.nombre || ""),
        precio_base: row.precio_base,
      });
    }
    for (const sid of uniqueSids) {
      if (!servicesById.has(sid)) {
        throw new QuoteError(
          "INTEGRITY_ERROR",
          `El tipo de servicio #${sid} no existe o se encuentra inactivo.`,
          422
        );
      }
    }
  }

  const validAlmacenes = new Set<number>();
  if (almacenIds.length > 0) {
    const uniqueAids = Array.from(new Set(almacenIds));
    const aRes = await client.query<{ almacen_id: number }>(
      `SELECT almacen_id
       FROM admin.almacenes
       WHERE almacen_id = ANY($1::int[])
         AND empresa_id = $2
         AND UPPER(COALESCE(estado, '')) = 'ACTIVO'`,
      [uniqueAids, empresaId]
    );
    for (const row of aRes.rows) {
      validAlmacenes.add(Number(row.almacen_id));
    }
    for (const aid of uniqueAids) {
      if (!validAlmacenes.has(aid)) {
        throw new QuoteError(
          "INTEGRITY_ERROR",
          `El almacén #${aid} no existe, está inactivo o no pertenece a la empresa autorizada.`,
          422
        );
      }
    }
  }

  const warehouseAvgCostByPair = new Map<string, string>();
  if (productWarehousePairs.length > 0) {
    const pIds = productWarehousePairs.map((p) => p.producto_id);
    const aIds = productWarehousePairs.map((p) => p.almacen_id);
    const exRes = await client.query<{
      producto_id: number;
      almacen_id: number;
      costo_promedio: string;
    }>(
      `SELECT ep.producto_id, ep.almacen_id,
              COALESCE(ep.costo_promedio, 0)::numeric(14,2)::text AS costo_promedio
       FROM admin.existencias_producto ep
       JOIN UNNEST($1::int[], $2::int[]) AS req(pid, aid)
         ON req.pid = ep.producto_id AND req.aid = ep.almacen_id
       WHERE ep.empresa_id = $3`,
      [pIds, aIds, empresaId]
    );
    for (const row of exRes.rows) {
      warehouseAvgCostByPair.set(`${row.producto_id}:${row.almacen_id}`, row.costo_promedio);
    }
  }

  return {
    productsById,
    servicesById,
    validAlmacenes,
    warehouseAvgCostByPair,
  };
}

export async function lockCotizacionHeaderForUpdate(
  client: PoolClient,
  cotizacionId: number,
  empresaId: number
): Promise<QuoteHeaderLockRow | null> {
  // Bloquear únicamente admin.cotizaciones sin JOIN para evitar falsos vacíos de EvalPlanQual
  // en PostgreSQL READ COMMITTED cuando otra transacción cambia estado_cotizacion_id concurrentemente.
  const res = await client.query<Omit<QuoteHeaderLockRow, "estado_codigo">>(
    `SELECT
       cotizacion_id, empresa_id, codigo_cotizacion,
       cliente_id, bicicleta_id, estado_cotizacion_id,
       fecha_emision, fecha_vencimiento, dias_vigencia,
       subtotal_bruto::text, descuento_manual::text, descuento_nivel::text,
       descuento_total::text, base_imponible::text, porciento_impuesto::text,
       impuesto_total::text, total::text,
       nivel_cliente_id, porciento_descuento_servicio::text,
       porciento_descuento_producto::text,
       terminos_condiciones, observaciones_cliente, nota_interna,
       activo, usuario_creacion, fecha_creacion
     FROM admin.cotizaciones
     WHERE cotizacion_id = $1 AND empresa_id = $2
     FOR UPDATE`,
    [cotizacionId, empresaId]
  );
  const header = res.rows[0];
  if (!header) return null;

  const estadoRes = await client.query<{ codigo: EstadoCotizacionCodigo }>(
    `SELECT codigo FROM admin.estado_cotizacion WHERE estado_cotizacion_id = $1 LIMIT 1`,
    [header.estado_cotizacion_id]
  );
  if (!estadoRes.rows[0]) {
    throw new QuoteError("INTEGRITY_ERROR", "Estado comercial inválido en cabecera de cotización.", 500);
  }

  return {
    ...header,
    estado_codigo: estadoRes.rows[0].codigo,
  };
}

export async function lockCotizacionDetailsForUpdate(
  client: PoolClient,
  cotizacionId: number,
  empresaId: number
): Promise<
  Array<{
    cotizacion_detalle_id: number;
    tipo_linea: "PRODUCTO" | "SERVICIO";
    producto_id: number | null;
    tipo_servicio_id: number | null;
    almacen_id: number | null;
    codigo: string;
    descripcion: string;
    cantidad: string;
    precio_unitario: string;
    costo_unitario: string;
    importe_bruto: string;
    descuento_manual: string;
    descuento_nivel: string;
    descuento_total: string;
    subtotal_neto: string;
    orden_visual: number;
  }>
> {
  const res = await client.query(
    `SELECT cotizacion_detalle_id, tipo_linea, producto_id, tipo_servicio_id, almacen_id,
            codigo, descripcion, cantidad::text, precio_unitario::text, costo_unitario::text,
            importe_bruto::text, descuento_manual::text, descuento_nivel::text,
            descuento_total::text, subtotal_neto::text, orden_visual
     FROM admin.cotizacion_detalle
     WHERE cotizacion_id = $1 AND empresa_id = $2
     ORDER BY cotizacion_detalle_id ASC
     FOR UPDATE`,
    [cotizacionId, empresaId]
  );
  return res.rows;
}

export async function generateQuoteCodeInTx(
  client: PoolClient,
  empresaId: number
): Promise<string> {
  const res = await client.query<{ codigo: string }>(
    `SELECT admin.generar_codigo_sistema($1, $2) AS codigo`,
    [empresaId, CODIGO_SISTEMA_COTIZACION]
  );
  const code = res.rows[0]?.codigo;
  if (!code) {
    throw new QuoteError("INTEGRITY_ERROR", "No se pudo generar el código correlativo de cotización.", 500);
  }
  return String(code);
}

export async function insertCotizacionHeader(
  client: PoolClient,
  params: {
    empresa_id: number;
    cliente_id: number;
    bicicleta_id: number | null;
    estado_cotizacion_id: number;
    dias_vigencia: number;
    totales: CalculatedQuoteTotalsDto;
    terminos_condiciones: string | null;
    observaciones_cliente: string | null;
    nota_interna: string | null;
    usuario_creacion: number;
  }
): Promise<number> {
  const { totales } = params;
  const res = await client.query<{ cotizacion_id: number }>(
    `INSERT INTO admin.cotizaciones (
       empresa_id, codigo_cotizacion, cliente_id, bicicleta_id, estado_cotizacion_id,
       fecha_emision, fecha_vencimiento, dias_vigencia,
       subtotal_bruto, descuento_manual, descuento_nivel, descuento_total,
       base_imponible, porciento_impuesto, impuesto_total, total,
       nivel_cliente_id, porciento_descuento_servicio, porciento_descuento_producto,
       snapshot_cliente, snapshot_empresa,
       terminos_condiciones, observaciones_cliente, nota_interna,
       activo, usuario_creacion, fecha_creacion
     ) VALUES (
       $1, NULL, $2, $3, $4,
       NULL, NULL, $5,
       $6, $7, $8, $9,
       $10, $11, $12, $13,
       $14, $15, $16,
       NULL, NULL,
       $17, $18, $19,
       true, $20, clock_timestamp()
     )
     RETURNING cotizacion_id`,
    [
      params.empresa_id,
      params.cliente_id,
      params.bicicleta_id,
      params.estado_cotizacion_id,
      params.dias_vigencia,
      totales.subtotal_bruto,
      totales.descuento_manual,
      totales.descuento_nivel,
      totales.descuento_total,
      totales.base_imponible,
      totales.porciento_impuesto,
      totales.impuesto_total,
      totales.total,
      totales.nivel_cliente_id,
      totales.porciento_descuento_servicio,
      totales.porciento_descuento_producto,
      params.terminos_condiciones,
      params.observaciones_cliente,
      params.nota_interna,
      params.usuario_creacion,
    ]
  );
  return Number(res.rows[0].cotizacion_id);
}

export async function updateCotizacionHeaderDraft(
  client: PoolClient,
  params: {
    cotizacion_id: number;
    empresa_id: number;
    cliente_id: number;
    bicicleta_id: number | null;
    dias_vigencia: number;
    totales: CalculatedQuoteTotalsDto;
    terminos_condiciones: string | null;
    observaciones_cliente: string | null;
    nota_interna: string | null;
    usuario_modificacion: number;
  }
): Promise<void> {
  const { totales } = params;
  await client.query(
    `UPDATE admin.cotizaciones
     SET cliente_id = $3,
         bicicleta_id = $4,
         dias_vigencia = $5,
         subtotal_bruto = $6,
         descuento_manual = $7,
         descuento_nivel = $8,
         descuento_total = $9,
         base_imponible = $10,
         porciento_impuesto = $11,
         impuesto_total = $12,
         total = $13,
         nivel_cliente_id = $14,
         porciento_descuento_servicio = $15,
         porciento_descuento_producto = $16,
         terminos_condiciones = $17,
         observaciones_cliente = $18,
         nota_interna = $19,
         usuario_modificacion = $20,
         fecha_modificacion = clock_timestamp()
     WHERE cotizacion_id = $1 AND empresa_id = $2`,
    [
      params.cotizacion_id,
      params.empresa_id,
      params.cliente_id,
      params.bicicleta_id,
      params.dias_vigencia,
      totales.subtotal_bruto,
      totales.descuento_manual,
      totales.descuento_nivel,
      totales.descuento_total,
      totales.base_imponible,
      totales.porciento_impuesto,
      totales.impuesto_total,
      totales.total,
      totales.nivel_cliente_id,
      totales.porciento_descuento_servicio,
      totales.porciento_descuento_producto,
      params.terminos_condiciones,
      params.observaciones_cliente,
      params.nota_interna,
      params.usuario_modificacion,
    ]
  );
}

export async function replaceCotizacionDetails(
  client: PoolClient,
  cotizacionId: number,
  empresaId: number,
  linesWithCosts: Array<{ line: CalculatedQuoteLineDto; costo_unitario: number }>
): Promise<void> {
  await client.query(
    `DELETE FROM admin.cotizacion_detalle WHERE cotizacion_id = $1 AND empresa_id = $2`,
    [cotizacionId, empresaId]
  );

  for (const item of linesWithCosts) {
    const l = item.line;
    await client.query(
      `INSERT INTO admin.cotizacion_detalle (
         empresa_id, cotizacion_id, tipo_linea,
         producto_id, tipo_servicio_id, almacen_id,
         codigo, descripcion,
         cantidad, precio_unitario, costo_unitario,
         importe_bruto, descuento_manual, descuento_nivel, descuento_total, subtotal_neto,
         orden_visual
       ) VALUES (
         $1, $2, $3,
         $4, $5, $6,
         $7, $8,
         $9, $10, $11,
         $12, $13, $14, $15, $16,
         $17
       )`,
      [
        empresaId,
        cotizacionId,
        l.tipo_linea,
        l.producto_id,
        l.tipo_servicio_id,
        l.almacen_id,
        l.codigo,
        l.descripcion,
        l.cantidad,
        l.precio_unitario,
        item.costo_unitario,
        l.importe_bruto,
        l.descuento_manual,
        l.descuento_nivel,
        l.descuento_total,
        l.subtotal_neto,
        l.orden_visual,
      ]
    );
  }
}

export async function updateCotizacionHeaderEmit(
  client: PoolClient,
  params: {
    cotizacion_id: number;
    empresa_id: number;
    codigo_cotizacion: string;
    estado_emitida_id: number;
    dias_vigencia: number;
    totales: CalculatedQuoteTotalsDto;
    snapshot_cliente: SnapshotClienteDto;
    snapshot_empresa: SnapshotEmpresaDto;
    usuario_modificacion: number;
  }
): Promise<void> {
  const { totales } = params;
  // Cálculo de fechas en tiempo oficial America/Santo_Domingo preservando zona UTC/TIMESTAMPTZ
  await client.query(
    `UPDATE admin.cotizaciones
     SET codigo_cotizacion = $3,
         estado_cotizacion_id = $4,
         dias_vigencia = $5,
         fecha_emision = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Santo_Domingo') AT TIME ZONE 'America/Santo_Domingo',
         fecha_vencimiento = ((CURRENT_TIMESTAMP AT TIME ZONE 'America/Santo_Domingo') + make_interval(days => $5)) AT TIME ZONE 'America/Santo_Domingo',
         subtotal_bruto = $6,
         descuento_manual = $7,
         descuento_nivel = $8,
         descuento_total = $9,
         base_imponible = $10,
         porciento_impuesto = $11,
         impuesto_total = $12,
         total = $13,
         nivel_cliente_id = $14,
         porciento_descuento_servicio = $15,
         porciento_descuento_producto = $16,
         snapshot_cliente = $17::jsonb,
         snapshot_empresa = $18::jsonb,
         usuario_modificacion = $19,
         fecha_modificacion = clock_timestamp()
     WHERE cotizacion_id = $1 AND empresa_id = $2`,
    [
      params.cotizacion_id,
      params.empresa_id,
      params.codigo_cotizacion,
      params.estado_emitida_id,
      params.dias_vigencia,
      totales.subtotal_bruto,
      totales.descuento_manual,
      totales.descuento_nivel,
      totales.descuento_total,
      totales.base_imponible,
      totales.porciento_impuesto,
      totales.impuesto_total,
      totales.total,
      totales.nivel_cliente_id,
      totales.porciento_descuento_servicio,
      totales.porciento_descuento_producto,
      JSON.stringify(params.snapshot_cliente),
      JSON.stringify(params.snapshot_empresa),
      params.usuario_modificacion,
    ]
  );
}

export async function updateCotizacionEstado(
  client: PoolClient,
  params: {
    cotizacion_id: number;
    empresa_id: number;
    estado_nuevo_id: number;
    usuario_modificacion: number | null;
  }
): Promise<void> {
  await client.query(
    `UPDATE admin.cotizaciones
     SET estado_cotizacion_id = $3,
         usuario_modificacion = COALESCE($4, usuario_modificacion),
         fecha_modificacion = clock_timestamp()
     WHERE cotizacion_id = $1 AND empresa_id = $2`,
    [params.cotizacion_id, params.empresa_id, params.estado_nuevo_id, params.usuario_modificacion]
  );
}

export async function insertCotizacionHistorial(
  client: PoolClient,
  params: {
    empresa_id: number;
    cotizacion_id: number;
    estado_anterior_id: number | null;
    estado_nuevo_id: number;
    tipo_evento: string;
    origen_actor: OrigenActorHistorial;
    usuario_id: number | null;
    motivo?: string | null;
    observaciones?: string | null;
    metadatos?: Record<string, unknown> | null;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO admin.cotizacion_historial (
       empresa_id, cotizacion_id, estado_anterior_id, estado_nuevo_id,
       tipo_evento, origen_actor, usuario_id, fecha_evento,
       motivo, observaciones, metadatos
     ) VALUES (
       $1, $2, $3, $4,
       $5, $6, $7, clock_timestamp(),
       $8, $9, $10::jsonb
     )`,
    [
      params.empresa_id,
      params.cotizacion_id,
      params.estado_anterior_id,
      params.estado_nuevo_id,
      params.tipo_evento,
      params.origen_actor,
      params.origen_actor === "SISTEMA" ? null : params.usuario_id,
      params.motivo ?? null,
      params.observaciones ?? null,
      params.metadatos ? JSON.stringify(params.metadatos) : null,
    ]
  );
}

function mapSummaryRow(row: Record<string, unknown>): QuoteSummaryDto {
  const estadoCodigo = String(row.estado_codigo) as EstadoCotizacionCodigo;
  const fechaVenc = row.fecha_vencimiento ? new Date(String(row.fecha_vencimiento)) : null;
  const validity = computeValidityExpirationStatus(estadoCodigo, fechaVenc);

  return {
    cotizacion_id: Number(row.cotizacion_id),
    empresa_id: Number(row.empresa_id),
    codigo_cotizacion: row.codigo_cotizacion ? String(row.codigo_cotizacion) : null,
    cliente_id: Number(row.cliente_id),
    cliente_nombre: String(row.cliente_nombre || ""),
    cliente_identificacion: row.cliente_identificacion ? String(row.cliente_identificacion) : null,
    bicicleta_id: row.bicicleta_id !== null && row.bicicleta_id !== undefined ? Number(row.bicicleta_id) : null,
    bicicleta_descripcion: row.bicicleta_descripcion ? String(row.bicicleta_descripcion) : null,
    estado_cotizacion_id: Number(row.estado_cotizacion_id),
    estado_codigo: estadoCodigo,
    estado_nombre: String(row.estado_nombre || ""),
    estado_color: String(row.estado_color || "slate"),
    fecha_emision: row.fecha_emision ? new Date(String(row.fecha_emision)).toISOString() : null,
    fecha_vencimiento: fechaVenc ? fechaVenc.toISOString() : null,
    dias_vigencia: Number(row.dias_vigencia),
    vigencia_expirada: validity.vigencia_expirada,
    elegible_para_conversion: validity.elegible_para_conversion,
    subtotal_bruto: Number(row.subtotal_bruto),
    descuento_manual: Number(row.descuento_manual),
    descuento_nivel: Number(row.descuento_nivel),
    descuento_total: Number(row.descuento_total),
    base_imponible: Number(row.base_imponible),
    porciento_impuesto: Number(row.porciento_impuesto),
    impuesto_total: Number(row.impuesto_total),
    total: Number(row.total),
    nivel_cliente_id:
      row.nivel_cliente_id !== null && row.nivel_cliente_id !== undefined ? Number(row.nivel_cliente_id) : null,
    porciento_descuento_servicio: Number(row.porciento_descuento_servicio || 0),
    porciento_descuento_producto: Number(row.porciento_descuento_producto || 0),
    usuario_creacion: Number(row.usuario_creacion),
    usuario_creacion_nombre: String(row.usuario_creacion_nombre || ""),
    fecha_creacion: new Date(String(row.fecha_creacion)).toISOString(),
    fecha_modificacion: row.fecha_modificacion ? new Date(String(row.fecha_modificacion)).toISOString() : null,
    total_lineas: Number(row.total_lineas || 0),
  };
}

export async function getCotizacionDetailById(
  cotizacionId: number,
  empresaId: number,
  client?: PoolClient
): Promise<QuoteDetailDto | null> {
  const exec = client ? client.query.bind(client) : (sql: string, p: unknown[]) => query(sql, p).then((rows) => ({ rows }));

  const headerRes = await exec(
    `SELECT
       c.cotizacion_id, c.empresa_id, c.codigo_cotizacion,
       c.cliente_id,
       COALESCE(c.snapshot_cliente->>'nombre_completo', cl.nombre_completo, TRIM(CONCAT(cl.nombre, ' ', cl.apellido))) AS cliente_nombre,
       COALESCE(c.snapshot_cliente->>'identificacion', cl.identificacion) AS cliente_identificacion,
       c.bicicleta_id,
       CASE WHEN b.bicicleta_id IS NOT NULL
         THEN TRIM(CONCAT_WS(' ', b.marca, b.modelo, b.ano::text, NULLIF(b.color, '')))
         ELSE NULL
       END AS bicicleta_descripcion,
       c.estado_cotizacion_id,
       ec.codigo AS estado_codigo,
       ec.nombre AS estado_nombre,
       ec.color_badge AS estado_color,
       c.fecha_emision, c.fecha_vencimiento, c.dias_vigencia,
       c.subtotal_bruto, c.descuento_manual, c.descuento_nivel, c.descuento_total,
       c.base_imponible, c.porciento_impuesto, c.impuesto_total, c.total,
       c.nivel_cliente_id, c.porciento_descuento_servicio, c.porciento_descuento_producto,
       c.snapshot_cliente, c.snapshot_empresa,
       c.terminos_condiciones, c.observaciones_cliente, c.nota_interna,
       c.activo, c.usuario_creacion,
       COALESCE(TRIM(CONCAT(ui.nombre, ' ', ui.apellido)), 'Usuario #' || c.usuario_creacion::text) AS usuario_creacion_nombre,
       c.fecha_creacion, c.usuario_modificacion, c.fecha_modificacion,
       (SELECT COUNT(*)::int FROM admin.cotizacion_detalle d WHERE d.cotizacion_id = c.cotizacion_id AND d.empresa_id = c.empresa_id) AS total_lineas
     FROM admin.cotizaciones c
     JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
     JOIN admin.clientes cl ON cl.cliente_id = c.cliente_id
     LEFT JOIN admin.bicicletas b ON b.bicicleta_id = c.bicicleta_id
     LEFT JOIN admin.usuario_identidad ui ON ui.usuario_id = c.usuario_creacion
     WHERE c.cotizacion_id = $1 AND c.empresa_id = $2
     LIMIT 1`,
    [cotizacionId, empresaId]
  );

  const row = (headerRes.rows as Record<string, unknown>[])[0];
  if (!row) return null;

  // IMPORTANTE: Excluir costo_unitario deliberadamente de cualquier DTO público/general
  const linesRes = await exec(
    `SELECT
       cotizacion_detalle_id, cotizacion_id, orden_visual, tipo_linea,
       producto_id, tipo_servicio_id, almacen_id, codigo, descripcion,
       cantidad, precio_unitario, importe_bruto, descuento_manual, descuento_nivel,
       descuento_total, subtotal_neto
     FROM admin.cotizacion_detalle
     WHERE cotizacion_id = $1 AND empresa_id = $2
     ORDER BY orden_visual ASC, cotizacion_detalle_id ASC`,
    [cotizacionId, empresaId]
  );

  const lineas: QuoteDetailLinePublicDto[] = (linesRes.rows as Record<string, unknown>[]).map((l) => ({
    cotizacion_detalle_id: Number(l.cotizacion_detalle_id),
    cotizacion_id: Number(l.cotizacion_id),
    orden_visual: Number(l.orden_visual),
    tipo_linea: String(l.tipo_linea) as "PRODUCTO" | "SERVICIO",
    producto_id: l.producto_id !== null ? Number(l.producto_id) : null,
    tipo_servicio_id: l.tipo_servicio_id !== null ? Number(l.tipo_servicio_id) : null,
    almacen_id: l.almacen_id !== null ? Number(l.almacen_id) : null,
    codigo: String(l.codigo),
    descripcion: String(l.descripcion),
    cantidad: Number(l.cantidad),
    precio_unitario: Number(l.precio_unitario),
    importe_bruto: Number(l.importe_bruto),
    descuento_manual: Number(l.descuento_manual),
    descuento_nivel: Number(l.descuento_nivel),
    descuento_total: Number(l.descuento_total),
    subtotal_neto: Number(l.subtotal_neto),
  }));

  const conversion =
    String(row.estado_codigo) === "CONVERTIDA"
      ? await (await import("./quoteConversionRepository")).getConversionRecordByCotizacionId(
          cotizacionId,
          empresaId,
          client
        )
      : null;

  return {
    ...mapSummaryRow(row),
    snapshot_cliente: (row.snapshot_cliente as SnapshotClienteDto) || null,
    snapshot_empresa: (row.snapshot_empresa as SnapshotEmpresaDto) || null,
    terminos_condiciones: row.terminos_condiciones ? String(row.terminos_condiciones) : null,
    observaciones_cliente: row.observaciones_cliente ? String(row.observaciones_cliente) : null,
    nota_interna: row.nota_interna ? String(row.nota_interna) : null,
    activo: Boolean(row.activo),
    usuario_modificacion:
      row.usuario_modificacion !== null && row.usuario_modificacion !== undefined
        ? Number(row.usuario_modificacion)
        : null,
    lineas,
    conversion,
  };
}

export async function listCotizacionesPaginated(
  filters: QuoteListFilters
): Promise<QuoteListResponseDto> {
  const conditions: string[] = ["c.empresa_id = $1"];
  const params: unknown[] = [filters.empresa_id];

  if (filters.estado) {
    params.push(filters.estado);
    conditions.push(`ec.codigo = $${params.length}`);
  }
  if (filters.cliente_id) {
    params.push(filters.cliente_id);
    conditions.push(`c.cliente_id = $${params.length}`);
  }
  if (filters.usuario_creacion) {
    params.push(filters.usuario_creacion);
    conditions.push(`c.usuario_creacion = $${params.length}`);
  }
  if (filters.codigo_cotizacion) {
    params.push(`%${filters.codigo_cotizacion}%`);
    conditions.push(`COALESCE(c.codigo_cotizacion, '') ILIKE $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search}%`);
    const pIdx = params.length;
    conditions.push(
      `(COALESCE(c.codigo_cotizacion, '') ILIKE $${pIdx} OR COALESCE(cl.nombre_completo, TRIM(CONCAT(cl.nombre, ' ', cl.apellido))) ILIKE $${pIdx} OR COALESCE(cl.identificacion, '') ILIKE $${pIdx})`
    );
  }
  if (filters.fecha_creacion_desde) {
    params.push(filters.fecha_creacion_desde);
    conditions.push(`c.fecha_creacion >= $${params.length}::timestamptz`);
  }
  if (filters.fecha_creacion_hasta) {
    params.push(filters.fecha_creacion_hasta);
    conditions.push(`c.fecha_creacion <= ($${params.length}::date + INTERVAL '1 day' - INTERVAL '1 millisecond')`);
  }
  if (filters.fecha_emision_desde) {
    params.push(filters.fecha_emision_desde);
    conditions.push(`c.fecha_emision >= $${params.length}::timestamptz`);
  }
  if (filters.fecha_emision_hasta) {
    params.push(filters.fecha_emision_hasta);
    conditions.push(`c.fecha_emision <= ($${params.length}::date + INTERVAL '1 day' - INTERVAL '1 millisecond')`);
  }
  if (filters.fecha_vencimiento_desde) {
    params.push(filters.fecha_vencimiento_desde);
    conditions.push(`c.fecha_vencimiento >= $${params.length}::timestamptz`);
  }
  if (filters.fecha_vencimiento_hasta) {
    params.push(filters.fecha_vencimiento_hasta);
    conditions.push(`c.fecha_vencimiento <= ($${params.length}::date + INTERVAL '1 day' - INTERVAL '1 millisecond')`);
  }

  const whereClause = conditions.join(" AND ");
  const sortColumnsMap: Record<QuoteListFilters["sortBy"], string> = {
    cotizacion_id: "c.cotizacion_id",
    fecha_creacion: "c.fecha_creacion",
    fecha_emision: "c.fecha_emision",
    fecha_vencimiento: "c.fecha_vencimiento",
    total: "c.total",
    codigo_cotizacion: "c.codigo_cotizacion",
  };
  const orderCol = sortColumnsMap[filters.sortBy] || "c.fecha_creacion";
  const orderDir = filters.sortOrder === "ASC" ? "ASC" : "DESC";

  const countRows = await query<{ total: number }>(
    `SELECT COUNT(*)::int AS total
     FROM admin.cotizaciones c
     JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
     JOIN admin.clientes cl ON cl.cliente_id = c.cliente_id
     WHERE ${whereClause}`,
    params
  );
  const total = Number(countRows[0]?.total || 0);

  const offset = (filters.page - 1) * filters.limit;
  const listParams = [...params, filters.limit, offset];
  const rows = await query<Record<string, unknown>>(
    `SELECT
       c.cotizacion_id, c.empresa_id, c.codigo_cotizacion,
       c.cliente_id,
       COALESCE(c.snapshot_cliente->>'nombre_completo', cl.nombre_completo, TRIM(CONCAT(cl.nombre, ' ', cl.apellido))) AS cliente_nombre,
       COALESCE(c.snapshot_cliente->>'identificacion', cl.identificacion) AS cliente_identificacion,
       c.bicicleta_id,
       CASE WHEN b.bicicleta_id IS NOT NULL
         THEN TRIM(CONCAT_WS(' ', b.marca, b.modelo, b.ano::text, NULLIF(b.color, '')))
         ELSE NULL
       END AS bicicleta_descripcion,
       c.estado_cotizacion_id,
       ec.codigo AS estado_codigo,
       ec.nombre AS estado_nombre,
       ec.color_badge AS estado_color,
       c.fecha_emision, c.fecha_vencimiento, c.dias_vigencia,
       c.subtotal_bruto, c.descuento_manual, c.descuento_nivel, c.descuento_total,
       c.base_imponible, c.porciento_impuesto, c.impuesto_total, c.total,
       c.nivel_cliente_id, c.porciento_descuento_servicio, c.porciento_descuento_producto,
       c.usuario_creacion,
       COALESCE(TRIM(CONCAT(ui.nombre, ' ', ui.apellido)), 'Usuario #' || c.usuario_creacion::text) AS usuario_creacion_nombre,
       c.fecha_creacion, c.fecha_modificacion,
       (SELECT COUNT(*)::int FROM admin.cotizacion_detalle d WHERE d.cotizacion_id = c.cotizacion_id AND d.empresa_id = c.empresa_id) AS total_lineas
     FROM admin.cotizaciones c
     JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
     JOIN admin.clientes cl ON cl.cliente_id = c.cliente_id
     LEFT JOIN admin.bicicletas b ON b.bicicleta_id = c.bicicleta_id
     LEFT JOIN admin.usuario_identidad ui ON ui.usuario_id = c.usuario_creacion
     WHERE ${whereClause}
     ORDER BY ${orderCol} ${orderDir} NULLS LAST, c.cotizacion_id DESC
     LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );

  return {
    items: (rows || []).map(mapSummaryRow),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / filters.limit)),
    },
  };
}

export async function getCotizacionHistorialList(
  cotizacionId: number,
  empresaId: number
): Promise<QuoteHistorialItemDto[] | null> {
  const existsRows = await query<{ ok: number }>(
    `SELECT 1 AS ok FROM admin.cotizaciones WHERE cotizacion_id = $1 AND empresa_id = $2 LIMIT 1`,
    [cotizacionId, empresaId]
  );
  if (!existsRows || existsRows.length === 0) return null;

  const rows = await query<Record<string, unknown>>(
    `SELECT
       h.cotizacion_historial_id, h.empresa_id, h.cotizacion_id,
       h.estado_anterior_id, ea.codigo AS estado_anterior_codigo, ea.nombre AS estado_anterior_nombre,
       h.estado_nuevo_id, en.codigo AS estado_nuevo_codigo, en.nombre AS estado_nuevo_nombre,
       h.tipo_evento, h.origen_actor, h.usuario_id,
       CASE WHEN h.origen_actor = 'SISTEMA' THEN 'SISTEMA AUTOMÁTICO'
            ELSE COALESCE(TRIM(CONCAT(ui.nombre, ' ', ui.apellido)), 'Usuario #' || h.usuario_id::text)
       END AS usuario_nombre,
       h.fecha_evento, h.motivo, h.observaciones, h.metadatos
     FROM admin.cotizacion_historial h
     LEFT JOIN admin.estado_cotizacion ea ON ea.estado_cotizacion_id = h.estado_anterior_id
     JOIN admin.estado_cotizacion en ON en.estado_cotizacion_id = h.estado_nuevo_id
     LEFT JOIN admin.usuario_identidad ui ON ui.usuario_id = h.usuario_id
     WHERE h.cotizacion_id = $1 AND h.empresa_id = $2
     ORDER BY h.fecha_evento DESC, h.cotizacion_historial_id DESC`,
    [cotizacionId, empresaId]
  );

  return (rows || []).map((r) => ({
    cotizacion_historial_id: Number(r.cotizacion_historial_id),
    empresa_id: Number(r.empresa_id),
    cotizacion_id: Number(r.cotizacion_id),
    estado_anterior_id:
      r.estado_anterior_id !== null && r.estado_anterior_id !== undefined
        ? Number(r.estado_anterior_id)
        : null,
    estado_anterior_codigo: r.estado_anterior_codigo
      ? (String(r.estado_anterior_codigo) as EstadoCotizacionCodigo)
      : null,
    estado_anterior_nombre: r.estado_anterior_nombre ? String(r.estado_anterior_nombre) : null,
    estado_nuevo_id: Number(r.estado_nuevo_id),
    estado_nuevo_codigo: String(r.estado_nuevo_codigo) as EstadoCotizacionCodigo,
    estado_nuevo_nombre: String(r.estado_nuevo_nombre),
    tipo_evento: String(r.tipo_evento),
    origen_actor: String(r.origen_actor) as OrigenActorHistorial,
    usuario_id: r.usuario_id !== null && r.usuario_id !== undefined ? Number(r.usuario_id) : null,
    usuario_nombre: r.usuario_nombre ? String(r.usuario_nombre) : null,
    fecha_evento: new Date(String(r.fecha_evento)).toISOString(),
    motivo: r.motivo ? String(r.motivo) : null,
    observaciones: r.observaciones ? String(r.observaciones) : null,
    metadatos: (r.metadatos as Record<string, unknown>) || null,
  }));
}

export async function getQuoteCatalogsForCompany(
  empresaId: number
): Promise<QuoteCatalogsResponseDto> {
  const [empRows, cliRows, bikeRows, prodRows, exRows, srvRows, almRows, nivRows, usrRows, estRows] =
    await Promise.all([
      query<{
        empresa_id: number;
        nombre_comercial: string;
        rnc: string | null;
        direccion: string | null;
        telefono: string | null;
        email: string | null;
      }>(
        `SELECT empresa_id, nombre_comercial, rnc, direccion, telefono, email
         FROM admin.empresa WHERE empresa_id = $1 AND UPPER(COALESCE(estado, '')) = 'ACTIVO' LIMIT 1`,
        [empresaId]
      ),
      query<Record<string, unknown>>(
        `SELECT c.cliente_id,
                COALESCE(c.nombre_completo, TRIM(CONCAT(c.nombre, ' ', c.apellido))) AS nombre_completo,
                c.identificacion, c.telefono_principal, c.correo,
                c.nivel_cliente_id, nc.nombre AS nivel_cliente_nombre,
                nc.descuento_servicio, nc.descuento_producto, nc.activo AS nivel_activo
         FROM admin.clientes c
         LEFT JOIN admin.nivel_cliente nc ON nc.nivel_cliente_id = c.nivel_cliente_id
         WHERE c.empresa_id = $1
           AND COALESCE(c.activo, true) = true
           AND c.fecha_eliminacion IS NULL
         ORDER BY nombre_completo ASC
         LIMIT 500`,
        [empresaId]
      ),
      query<Record<string, unknown>>(
        `SELECT b.bicicleta_id, b.cliente_id, b.marca, b.modelo, b.tipo_bicicleta,
                b.ano, b.color, b.numero_serie_cuadro
         FROM admin.bicicletas b
         JOIN admin.clientes c ON c.cliente_id = b.cliente_id
         WHERE c.empresa_id = $1
           AND COALESCE(c.activo, true) = true
           AND c.fecha_eliminacion IS NULL
           AND COALESCE(b.activo, true) = true
           AND b.fecha_eliminacion IS NULL
         ORDER BY b.bicicleta_id DESC
         LIMIT 1000`,
        [empresaId]
      ),
      // Sin costo_actual ni costo_promedio (protección de información sensible)
      query<Record<string, unknown>>(
        `SELECT p.producto_id, p.codigo_producto, p.nombre, p.descripcion,
                COALESCE(p.precio_venta, 0)::numeric(14,2) AS precio_venta,
                um.codigo AS unidad_codigo, um.nombre AS unidad_nombre,
                COALESCE(um.permite_decimales, false) AS permite_decimales
         FROM admin.productos p
         LEFT JOIN admin.unidad_medida um ON um.unidad_medida_id = p.unidad_medida_id
         WHERE p.empresa_id = $1
           AND UPPER(COALESCE(p.estado, '')) = 'ACTIVO'
         ORDER BY p.nombre ASC`,
        [empresaId]
      ),
      query<Record<string, unknown>>(
        `SELECT ep.producto_id, ep.almacen_id, a.nombre AS almacen_nombre,
                GREATEST(0, COALESCE(ep.cantidad_actual, 0) - COALESCE(ep.cantidad_reservada, 0))::numeric(12,2) AS cantidad_disponible
         FROM admin.existencias_producto ep
         JOIN admin.almacenes a ON a.almacen_id = ep.almacen_id
         WHERE ep.empresa_id = $1
           AND UPPER(COALESCE(a.estado, '')) = 'ACTIVO'
           AND UPPER(COALESCE(ep.estado, '')) = 'ACTIVO'`,
        [empresaId]
      ),
      query<Record<string, unknown>>(
        `SELECT tipo_servicio_id, codigo, nombre, descripcion,
                COALESCE(precio_base, 0)::numeric(14,2) AS precio_base
         FROM admin.tipo_servicio
         WHERE COALESCE(activo, true) = true
           AND fecha_eliminacion IS NULL
         ORDER BY orden_visual ASC, nombre ASC`,
        []
      ),
      query<Record<string, unknown>>(
        `SELECT almacen_id, codigo, nombre
         FROM admin.almacenes
         WHERE empresa_id = $1 AND UPPER(COALESCE(estado, '')) = 'ACTIVO'
         ORDER BY codigo ASC, nombre ASC`,
        [empresaId]
      ),
      query<Record<string, unknown>>(
        `SELECT nivel_cliente_id, nombre, descuento_servicio, descuento_producto, activo
         FROM admin.nivel_cliente
         ORDER BY descuento_servicio DESC, nombre ASC`,
        []
      ),
      query<Record<string, unknown>>(
        `SELECT u.usuario_id,
                COALESCE(NULLIF(TRIM(CONCAT(ui.nombre, ' ', ui.apellido)), ''), 'Usuario #' || u.usuario_id::text) AS nombre_completo
         FROM admin.usuario u
         LEFT JOIN admin.usuario_identidad ui ON ui.usuario_id = u.usuario_id
         WHERE u.empresa_id = $1 AND (u.estado = 'ACTIVO' OR u.estado IS NULL)
         ORDER BY nombre_completo ASC
         LIMIT 200`,
        [empresaId]
      ),
      query<EstadoCotizacionDto>(
        `SELECT estado_cotizacion_id, codigo, nombre, descripcion, color_badge, orden_visual
         FROM admin.estado_cotizacion
         WHERE activo = true
         ORDER BY orden_visual ASC`,
        []
      ),
    ]);

  if (!empRows[0]) {
    throw new QuoteError("COMPANY_ACCESS_DENIED", "Empresa activa no encontrada.", 403);
  }

  const stockByProduct = new Map<
    number,
    Array<{ almacen_id: number; almacen_nombre: string; cantidad_disponible: number }>
  >();
  for (const s of exRows || []) {
    const pid = Number(s.producto_id);
    if (!stockByProduct.has(pid)) stockByProduct.set(pid, []);
    stockByProduct.get(pid)!.push({
      almacen_id: Number(s.almacen_id),
      almacen_nombre: String(s.almacen_nombre || ""),
      cantidad_disponible: Number(s.cantidad_disponible || 0),
    });
  }

  return {
    empresa: empRows[0],
    clientes: (cliRows || []).map((c) => {
      const nivelActivo = Boolean(c.nivel_cliente_id && c.nivel_activo);
      return {
        cliente_id: Number(c.cliente_id),
        nombre_completo: String(c.nombre_completo || ""),
        identificacion: c.identificacion ? String(c.identificacion) : null,
        telefono_principal: c.telefono_principal ? String(c.telefono_principal) : null,
        correo: c.correo ? String(c.correo) : null,
        nivel_cliente_id:
          c.nivel_cliente_id !== null && c.nivel_cliente_id !== undefined
            ? Number(c.nivel_cliente_id)
            : null,
        nivel_cliente_nombre: c.nivel_cliente_nombre ? String(c.nivel_cliente_nombre) : null,
        descuento_servicio: nivelActivo ? Number(c.descuento_servicio || 0) : 0,
        descuento_producto: nivelActivo ? Number(c.descuento_producto || 0) : 0,
      };
    }),
    bicicletas: (bikeRows || []).map((b) => ({
      bicicleta_id: Number(b.bicicleta_id),
      cliente_id: Number(b.cliente_id),
      marca: b.marca ? String(b.marca) : null,
      modelo: b.modelo ? String(b.modelo) : null,
      tipo_bicicleta: b.tipo_bicicleta ? String(b.tipo_bicicleta) : null,
      ano: b.ano !== null && b.ano !== undefined ? Number(b.ano) : null,
      color: b.color ? String(b.color) : null,
      numero_serie_cuadro: b.numero_serie_cuadro ? String(b.numero_serie_cuadro) : null,
    })),
    productos: (prodRows || []).map((p) => {
      const pid = Number(p.producto_id);
      return {
        producto_id: pid,
        codigo_producto: String(p.codigo_producto || ""),
        nombre: String(p.nombre || ""),
        descripcion: p.descripcion ? String(p.descripcion) : null,
        precio_venta: Number(p.precio_venta || 0),
        unidad_codigo: p.unidad_codigo ? String(p.unidad_codigo) : null,
        unidad_nombre: p.unidad_nombre ? String(p.unidad_nombre) : null,
        permite_decimales: Boolean(p.permite_decimales),
        stock_referencial: stockByProduct.get(pid) || [],
      };
    }),
    servicios: (srvRows || []).map((s) => ({
      tipo_servicio_id: Number(s.tipo_servicio_id),
      codigo: String(s.codigo || ""),
      nombre: String(s.nombre || ""),
      descripcion: s.descripcion ? String(s.descripcion) : null,
      precio_base: Number(s.precio_base || 0),
    })),
    almacenes: (almRows || []).map((a) => ({
      almacen_id: Number(a.almacen_id),
      codigo: String(a.codigo || ""),
      nombre: String(a.nombre || ""),
    })),
    niveles_cliente: (nivRows || []).map((n) => ({
      nivel_cliente_id: Number(n.nivel_cliente_id),
      nombre: String(n.nombre || ""),
      descuento_servicio: Number(n.descuento_servicio || 0),
      descuento_producto: Number(n.descuento_producto || 0),
      activo: Boolean(n.activo),
    })),
    usuarios: (usrRows || []).map((u) => ({
      usuario_id: Number(u.usuario_id),
      nombre_completo: String(u.nombre_completo || ""),
    })),
    estados: estRows || [],
  };
}

export type QuoteIdempotencyTipoOperacion = "CREAR_COTIZACION" | "EMITIR_COTIZACION";

export interface CotizacionIdempotenciaRecord {
  cotizacion_idempotencia_id: number;
  empresa_id: number;
  usuario_id: number;
  tipo_operacion: QuoteIdempotencyTipoOperacion;
  idempotency_key: string;
  payload_hash: string;
  cotizacion_id: number;
  http_status: number;
  response_snapshot: QuoteDetailDto;
  expired: boolean;
}

/**
 * Serializa peticiones concurrentes sobre una misma (empresa_id, tipo_operacion, idempotency_key)
 * durante toda la transacción activa antes de consultar o insertar en admin.cotizacion_idempotencia.
 */
export async function acquireCotizacionIdempotencyLock(
  client: PoolClient,
  empresaId: number,
  tipoOperacion: QuoteIdempotencyTipoOperacion,
  idempotencyKey: string
): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [
    `cot_idem:${empresaId}:${tipoOperacion}`,
    idempotencyKey,
  ]);
}

export async function lockCotizacionIdempotencyByKey(
  client: PoolClient,
  empresaId: number,
  tipoOperacion: QuoteIdempotencyTipoOperacion,
  idempotencyKey: string
): Promise<CotizacionIdempotenciaRecord | null> {
  const res = await client.query<{
    cotizacion_idempotencia_id: number;
    empresa_id: number;
    usuario_id: number;
    tipo_operacion: QuoteIdempotencyTipoOperacion;
    idempotency_key: string;
    payload_hash: string;
    cotizacion_id: number;
    http_status: number;
    response_snapshot: QuoteDetailDto;
    expired: boolean;
  }>(
    `SELECT cotizacion_idempotencia_id, empresa_id, usuario_id, tipo_operacion,
            idempotency_key, payload_hash, cotizacion_id, http_status,
            response_snapshot, (expira_en <= clock_timestamp()) AS expired
     FROM admin.cotizacion_idempotencia
     WHERE empresa_id = $1
       AND tipo_operacion = $2
       AND idempotency_key = $3
     LIMIT 1
     FOR UPDATE`,
    [empresaId, tipoOperacion, idempotencyKey]
  );

  const row = res.rows[0];
  if (!row) return null;

  return {
    cotizacion_idempotencia_id: Number(row.cotizacion_idempotencia_id),
    empresa_id: Number(row.empresa_id),
    usuario_id: Number(row.usuario_id),
    tipo_operacion: row.tipo_operacion,
    idempotency_key: String(row.idempotency_key),
    payload_hash: String(row.payload_hash),
    cotizacion_id: Number(row.cotizacion_id),
    http_status: Number(row.http_status),
    response_snapshot: row.response_snapshot,
    expired: Boolean(row.expired),
  };
}

export async function deleteCotizacionIdempotencyById(
  client: PoolClient,
  cotizacionIdempotenciaId: number,
  empresaId: number
): Promise<void> {
  await client.query(
    `DELETE FROM admin.cotizacion_idempotencia
     WHERE cotizacion_idempotencia_id = $1 AND empresa_id = $2`,
    [cotizacionIdempotenciaId, empresaId]
  );
}

export async function insertCotizacionIdempotencyInTx(
  client: PoolClient,
  params: {
    empresa_id: number;
    usuario_id: number;
    tipo_operacion: QuoteIdempotencyTipoOperacion;
    idempotency_key: string;
    payload_hash: string;
    cotizacion_id: number;
    http_status: 200 | 201;
    response_snapshot: QuoteDetailDto;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO admin.cotizacion_idempotencia (
       empresa_id, usuario_id, tipo_operacion, idempotency_key,
       payload_hash, cotizacion_id, http_status, response_snapshot
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [
      params.empresa_id,
      params.usuario_id,
      params.tipo_operacion,
      params.idempotency_key,
      params.payload_hash,
      params.cotizacion_id,
      params.http_status,
      JSON.stringify(params.response_snapshot),
    ]
  );
}
