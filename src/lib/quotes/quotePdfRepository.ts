/**
 * Acceso a datos exclusivo y seguro para generar documentos PDF y plantillas de correo
 * de Cotizaciones (Fase 06). Nunca consulta costos internos ni datos de otras empresas.
 */

import { query } from "@/lib/db";
import { computeValidityExpirationStatus } from "./quoteStateMachine";
import {
  QuotePdfBicycleData,
  QuotePdfClientData,
  QuotePdfCompanyData,
  QuotePdfDocumentData,
  QuotePdfLineData,
} from "./quotePdfTypes";
import {
  EstadoCotizacionCodigo,
  SnapshotClienteDto,
  SnapshotEmpresaDto,
  TipoLineaCotizacion,
} from "./quoteTypes";

/**
 * Valida que el logotipo recibido provenga únicamente de un mecanismo autorizado interno:
 * Data URI raster seguro almacenado en BD o clave S3 estructurada (nunca URLs HTTP externas arbitrarias).
 */
export function resolveSafeCompanyLogoDataUri(logotipoUrl: string | null | undefined): string | null {
  if (!logotipoUrl || typeof logotipoUrl !== "string") return null;
  const trimmed = logotipoUrl.trim();
  if (/^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function roundLineDiscountSumScaled(lines: QuotePdfLineData[], targetTotalDiscount: number): {
  descServicio: number;
  descProducto: number;
} {
  let srvCents = 0;
  let prodCents = 0;
  for (const l of lines) {
    const cents = Math.round(Number(l.descuento_total || 0) * 100);
    if (l.tipo_linea === "SERVICIO") srvCents += cents;
    else prodCents += cents;
  }
  // Preservar exactitud con el total almacenado sin excederlo por redondeos visuales
  const totalCents = Math.round(Number(targetTotalDiscount || 0) * 100);
  if (srvCents + prodCents !== totalCents && lines.length === 0) {
    return { descServicio: 0, descProducto: 0 };
  }
  return {
    descServicio: srvCents / 100,
    descProducto: prodCents / 100,
  };
}

export async function getQuoteDocumentDataById(
  cotizacionId: number,
  empresaId: number
): Promise<QuotePdfDocumentData | null> {
  const headerRows = await query<Record<string, unknown>>(
    `SELECT
       c.cotizacion_id,
       c.empresa_id,
       c.codigo_cotizacion,
       c.estado_cotizacion_id,
       ec.codigo AS estado_codigo,
       ec.nombre AS estado_nombre,
       c.fecha_emision,
       c.fecha_vencimiento,
       c.dias_vigencia,
       c.subtotal_bruto,
       c.descuento_manual,
       c.descuento_nivel,
       c.descuento_total,
       c.base_imponible,
       c.porciento_impuesto,
       c.impuesto_total,
       c.total,
       c.nivel_cliente_id,
       c.porciento_descuento_servicio,
       c.porciento_descuento_producto,
       c.snapshot_cliente,
       c.snapshot_empresa,
       c.terminos_condiciones,
       c.observaciones_cliente,
       c.fecha_creacion,
       COALESCE(TRIM(CONCAT(ui.nombre, ' ', ui.apellido)), 'Usuario #' || c.usuario_creacion::text) AS responsable_nombre,
       -- Datos actuales autorizados de la empresa propietaria (para logo, web o borrador sin snapshot)
       e.nombre_comercial AS emp_nombre_comercial,
       e.alias AS emp_alias,
       e.rnc AS emp_rnc,
       e.direccion AS emp_direccion,
       e.telefono AS emp_telefono,
       e.email AS emp_email,
       e.public_portal_url AS emp_web,
       e.logotipo_url AS emp_logotipo_url,
       -- Datos cliente actuales (usados como base en BORRADOR; en emitidas prevalece snapshot_cliente)
       c.cliente_id,
       COALESCE(cl.nombre_completo, TRIM(CONCAT(cl.nombre, ' ', cl.apellido))) AS cl_nombre_completo,
       cl.identificacion AS cl_identificacion,
       cl.telefono_principal AS cl_telefono,
       cl.correo AS cl_correo,
       cl.direccion AS cl_direccion,
       nc.nombre AS cl_nivel_nombre,
       -- Bicicleta asociada (si existe)
       b.bicicleta_id AS bike_id,
       b.marca AS bike_marca,
       b.modelo AS bike_modelo,
       b.ano AS bike_ano,
       b.color AS bike_color,
       b.numero_serie_cuadro AS bike_serie,
       b.codigo_qr AS bike_qr
     FROM admin.cotizaciones c
     JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
     JOIN admin.empresa e ON e.empresa_id = c.empresa_id
     JOIN admin.clientes cl ON cl.cliente_id = c.cliente_id
     LEFT JOIN admin.nivel_cliente nc ON nc.nivel_cliente_id = c.nivel_cliente_id
     LEFT JOIN admin.bicicletas b ON b.bicicleta_id = c.bicicleta_id
     LEFT JOIN admin.usuario_identidad ui ON ui.usuario_id = c.usuario_creacion
     WHERE c.cotizacion_id = $1
       AND c.empresa_id = $2
     LIMIT 1`,
    [cotizacionId, empresaId]
  );

  const row = headerRows[0];
  if (!row) return null;

  // IMPORTANTE: Excluir costo_unitario y nota_interna deliberadamente
  const detailRows = await query<Record<string, unknown>>(
    `SELECT
       orden_visual,
       tipo_linea,
       codigo,
       descripcion,
       cantidad,
       precio_unitario,
       importe_bruto,
       descuento_total,
       subtotal_neto
     FROM admin.cotizacion_detalle
     WHERE cotizacion_id = $1 AND empresa_id = $2
     ORDER BY orden_visual ASC, cotizacion_detalle_id ASC`,
    [cotizacionId, empresaId]
  );

  const estadoCodigo = String(row.estado_codigo) as EstadoCotizacionCodigo;
  const fechaEmisionDate = row.fecha_emision ? new Date(String(row.fecha_emision)) : null;
  const fechaVencDate = row.fecha_vencimiento ? new Date(String(row.fecha_vencimiento)) : null;
  const validity = computeValidityExpirationStatus(estadoCodigo, fechaVencDate);

  const snapCliente = (row.snapshot_cliente as SnapshotClienteDto | null) || null;
  const snapEmpresa = (row.snapshot_empresa as SnapshotEmpresaDto | null) || null;
  const useHistorical = estadoCodigo !== "BORRADOR";

  const empresa: QuotePdfCompanyData = {
    empresa_id: Number(row.empresa_id),
    nombre_comercial:
      (useHistorical && snapEmpresa?.nombre_comercial) ||
      String(row.emp_nombre_comercial || "Empresa"),
    razon_social: row.emp_alias ? String(row.emp_alias) : null,
    rnc: (useHistorical && snapEmpresa?.rnc !== undefined ? snapEmpresa.rnc : null) ??
      (row.emp_rnc ? String(row.emp_rnc) : null),
    direccion: (useHistorical && snapEmpresa?.direccion !== undefined ? snapEmpresa.direccion : null) ??
      (row.emp_direccion ? String(row.emp_direccion) : null),
    telefono: (useHistorical && snapEmpresa?.telefono !== undefined ? snapEmpresa.telefono : null) ??
      (row.emp_telefono ? String(row.emp_telefono) : null),
    correo: (useHistorical && snapEmpresa?.email !== undefined ? snapEmpresa.email : null) ??
      (row.emp_email ? String(row.emp_email) : null),
    pagina_web: row.emp_web ? String(row.emp_web) : null,
    logotipo_data_uri: resolveSafeCompanyLogoDataUri(
      row.emp_logotipo_url ? String(row.emp_logotipo_url) : null
    ),
  };

  // Respetar estrictamente snapshot histórico de cliente para emitidas/históricas (sin reemplazar con catálogo actual).
  // Nota de brecha (Sección 7.3): snapshot_cliente en migración 050 no guarda direccion; se mantiene null en históricas.
  const hasSnapshotCliente = Boolean(useHistorical && snapCliente);
  const cliente: QuotePdfClientData = {
    cliente_id: Number(row.cliente_id),
    nombre_completo: hasSnapshotCliente
      ? String(snapCliente!.nombre_completo || "Cliente")
      : String(row.cl_nombre_completo || "Cliente"),
    identificacion: hasSnapshotCliente
      ? snapCliente!.identificacion ?? null
      : row.cl_identificacion
      ? String(row.cl_identificacion)
      : null,
    telefono: hasSnapshotCliente
      ? snapCliente!.telefono_principal ?? null
      : row.cl_telefono
      ? String(row.cl_telefono)
      : null,
    correo: hasSnapshotCliente
      ? snapCliente!.correo ?? null
      : row.cl_correo
      ? String(row.cl_correo)
      : null,
    direccion: hasSnapshotCliente
      ? null
      : row.cl_direccion
      ? String(row.cl_direccion)
      : null,
    nivel_cliente_nombre: hasSnapshotCliente
      ? snapCliente!.nivel_cliente_nombre ?? null
      : row.cl_nivel_nombre
      ? String(row.cl_nivel_nombre)
      : null,
    from_historical_snapshot: hasSnapshotCliente,
  };

  const bicicleta: QuotePdfBicycleData | null =
    row.bike_id !== null && row.bike_id !== undefined
      ? {
          bicicleta_id: Number(row.bike_id),
          marca: row.bike_marca ? String(row.bike_marca) : null,
          modelo: row.bike_modelo ? String(row.bike_modelo) : null,
          ano: (row.bike_ano as string | number | null) ?? null,
          color: row.bike_color ? String(row.bike_color) : null,
          numero_serie: row.bike_serie ? String(row.bike_serie) : null,
          codigo_qr: row.bike_qr ? String(row.bike_qr) : null,
          from_current_reference: true,
        }
      : null;

  const lineas: QuotePdfLineData[] = detailRows.map((d, idx) => ({
    numero_linea: idx + 1,
    orden_visual: Number(d.orden_visual ?? idx + 1),
    codigo: String(d.codigo || "—"),
    tipo_linea: String(d.tipo_linea || "PRODUCTO") as TipoLineaCotizacion,
    descripcion: String(d.descripcion || "Ítem"),
    cantidad: Number(d.cantidad || 0),
    precio_unitario: Number(d.precio_unitario || 0),
    importe_bruto: Number(d.importe_bruto || 0),
    descuento_total: Number(d.descuento_total || 0),
    subtotal_neto: Number(d.subtotal_neto || 0),
  }));

  const descuentoTotal = Number(row.descuento_total || 0);
  const { descServicio, descProducto } = roundLineDiscountSumScaled(lineas, descuentoTotal);

  return {
    cotizacion_id: Number(row.cotizacion_id),
    empresa_id: Number(row.empresa_id),
    codigo_cotizacion: row.codigo_cotizacion ? String(row.codigo_cotizacion) : null,
    estado_cotizacion_id: Number(row.estado_cotizacion_id),
    estado_codigo: estadoCodigo,
    estado_nombre: String(row.estado_nombre || estadoCodigo),
    fecha_emision: fechaEmisionDate ? fechaEmisionDate.toISOString() : null,
    fecha_vencimiento: fechaVencDate ? fechaVencDate.toISOString() : null,
    dias_vigencia: Number(row.dias_vigencia || 15),
    vigencia_expirada: validity.vigencia_expirada,
    responsable_nombre: row.responsable_nombre ? String(row.responsable_nombre) : null,
    fecha_creacion: new Date(String(row.fecha_creacion)).toISOString(),
    observaciones_cliente: row.observaciones_cliente ? String(row.observaciones_cliente) : null,
    terminos_condiciones: row.terminos_condiciones ? String(row.terminos_condiciones) : null,
    empresa,
    cliente,
    bicicleta,
    lineas,
    totales: {
      subtotal_bruto: Number(row.subtotal_bruto || 0),
      descuento_manual: Number(row.descuento_manual || 0),
      descuento_nivel: Number(row.descuento_nivel || 0),
      descuento_servicio: descServicio,
      descuento_producto: descProducto,
      descuento_total: descuentoTotal,
      base_imponible: Number(row.base_imponible || 0),
      porciento_impuesto: Number(row.porciento_impuesto || 0),
      impuesto_total: Number(row.impuesto_total || 0),
      total: Number(row.total || 0),
      porciento_descuento_servicio: Number(row.porciento_descuento_servicio || 0),
      porciento_descuento_producto: Number(row.porciento_descuento_producto || 0),
    },
  };
}

/**
 * Registra evento documental de solo auditoría sin modificar estado comercial de la cotización.
 */
export async function recordQuotePdfAuditEvent(params: {
  empresaId: number;
  cotizacionId: number;
  estadoActualId: number;
  usuarioId: number;
  tipoEvento: "PDF_GENERADO" | "PDF_DESCARGADO";
  observaciones: string;
  metadatos?: Record<string, unknown>;
}): Promise<void> {
  await query(
    `INSERT INTO admin.cotizacion_historial (
       empresa_id, cotizacion_id, estado_anterior_id, estado_nuevo_id,
       tipo_evento, origen_actor, usuario_id, fecha_evento,
       motivo, observaciones, metadatos
     ) VALUES (
       $1, $2, $3, $3,
       $4, 'USUARIO', $5, clock_timestamp(),
       NULL, $6, $7::jsonb
     )`,
    [
      params.empresaId,
      params.cotizacionId,
      params.estadoActualId,
      params.tipoEvento,
      params.usuarioId,
      params.observaciones,
      params.metadatos ? JSON.stringify(params.metadatos) : null,
    ]
  );
}
