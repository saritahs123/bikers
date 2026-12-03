import { PoolClient } from "pg";
import { query, withTransaction } from "@/lib/db";
import { recordUserActivity, recordUserAudit } from "@/lib/auditLogger";
import { crearFacturaDesdeCotizacionAprobada } from "@/lib/billing/billingService";
import { executeReceptionWithWorkOrder } from "@/lib/workshop/receptionOrderService";
import { resolveDefaultWarehouse } from "@/lib/workshop/workshopInventoryReservationService";
import { QuoteError, isRetryablePgConcurrencyError, mapPgErrorToQuoteError } from "./quoteErrors";
import {
  MAX_NUMERIC_10_2_SCALED,
  MAX_NUMERIC_12_2_SCALED,
  assertExactMonetaryMatch,
  parseDecimalToScale2Exact,
} from "./quoteMonetary";
import {
  getEstadoByCodigo,
  insertCotizacionHistorial,
  lockCotizacionDetailsForUpdate,
  lockCotizacionHeaderForUpdate,
  updateCotizacionEstado,
} from "./quoteRepository";
import {
  getConversionRecordByCotizacionId,
  insertCotizacionConversionInTx,
  lockConversionByIdempotencyKey,
  lockExistingConversionForCotizacion,
} from "./quoteConversionRepository";
import { computeConversionPayloadHash } from "./quoteConversionValidation";
import type { QuoteActorContext } from "./quoteTypes";
import type {
  ConvertirFacturaInputDto,
  ConvertirOrdenTrabajoInputDto,
  QuoteConversionResultDto,
  QuoteConversionStatusResponseDto,
  TipoDestinoConversion,
  WarehouseDetailOverrideInput,
} from "./quoteConversionTypes";

async function executeWithDeadlockRetry<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const maxRetries = 2;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await withTransaction(fn);
    } catch (err) {
      if (attempt < maxRetries && isRetryablePgConcurrencyError(err)) {
        const delayMs = 25 * (attempt + 1) + Math.floor(Math.random() * 20);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw new QuoteError("CONCURRENCY_CONFLICT", "Conflicto de concurrencia al procesar la conversión.", 409);
}

function isPostCommitTransportError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  const code = String(e?.code || "");
  const msg = String(e?.message || "").toLowerCase();
  return (
    code.startsWith("08") ||
    code === "57P01" ||
    msg.includes("econnreset") ||
    msg.includes("connection terminated")
  );
}

interface QuoteLineRaw {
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
}

interface ValidatedEligibilityContext {
  header: NonNullable<Awaited<ReturnType<typeof lockCotizacionHeaderForUpdate>>>;
  lines: QuoteLineRaw[];
  resolvedAlmacenesByDetail: Map<number, number>;
  resolvedBicicletaId: number | null;
  nivelClienteNombre: string | null;
}

async function resolveWarehouseForLine(
  client: PoolClient,
  empresaId: number,
  line: QuoteLineRaw,
  overrideMap: Map<number, number>
): Promise<number> {
  const overrideAlm = overrideMap.get(line.cotizacion_detalle_id);
  let targetAlm: number | null = line.almacen_id ? Number(line.almacen_id) : null;

  if (overrideAlm !== undefined) {
    if (targetAlm !== null && targetAlm !== overrideAlm) {
      throw new QuoteError(
        "WAREHOUSE_INVALID",
        `La línea '${line.descripcion}' ya tiene asignado el almacén #${targetAlm} en la cotización aprobada.`,
        422
      );
    }
    targetAlm = overrideAlm;
  }

  if (targetAlm == null) {
    try {
      const defAlm = await resolveDefaultWarehouse(client, empresaId, line.codigo || line.descripcion);
      targetAlm = defAlm.almacen_id;
    } catch {
      throw new QuoteError(
        "WAREHOUSE_INVALID",
        `Debe seleccionar un almacén activo para el producto '${line.descripcion}' antes de convertir.`,
        422
      );
    }
  }

  const almRes = await client.query<{ estado: string | null }>(
    `SELECT estado
     FROM admin.almacenes
     WHERE almacen_id = $1 AND empresa_id = $2`,
    [targetAlm, empresaId]
  );
  if (
    !almRes.rows[0] ||
    String(almRes.rows[0].estado || "").toUpperCase() !== "ACTIVO"
  ) {
    throw new QuoteError(
      "WAREHOUSE_INVALID",
      `El almacén #${targetAlm} para '${line.descripcion}' no existe, está inactivo o no pertenece a la empresa.`,
      422
    );
  }
  return targetAlm;
}

export async function validarElegibilidadConversion(
  client: PoolClient,
  params: {
    cotizacionId: number;
    empresaId: number;
    tipoDestino: TipoDestinoConversion;
    bicicletaIdInput?: number | null;
    warehouseOverrides?: WarehouseDetailOverrideInput[];
    headerLocked?: NonNullable<Awaited<ReturnType<typeof lockCotizacionHeaderForUpdate>>> | null;
    linesLocked?: QuoteLineRaw[];
  }
): Promise<ValidatedEligibilityContext> {
  const header =
    params.headerLocked ??
    (await lockCotizacionHeaderForUpdate(client, params.cotizacionId, params.empresaId));
  if (!header) {
    throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
  }

  if (header.estado_codigo === "CONVERTIDA") {
    throw new QuoteError(
      "ALREADY_CONVERTED",
      "Esta cotización ya fue convertida y no admite una segunda conversión.",
      409
    );
  }
  if (header.estado_codigo !== "APROBADA") {
    throw new QuoteError(
      "INVALID_STATE",
      `La cotización está en estado '${header.estado_codigo}'. Solo las cotizaciones APROBADA vigentes pueden convertirse.`,
      422
    );
  }

  // Verificar expiración con reloj oficial de PostgreSQL
  if (header.fecha_vencimiento) {
    const expCheck = await client.query<{ expirada: boolean }>(
      `SELECT (clock_timestamp() > $1::timestamptz) AS expirada`,
      [header.fecha_vencimiento]
    );
    if (expCheck.rows[0]?.expirada) {
      throw new QuoteError(
        "QUOTE_EXPIRED",
        "La cotización aprobada superó su fecha límite de vigencia y no puede convertirse.",
        422
      );
    }
  }

  // Verificar cliente activo y pertenencia multitenant
  const cliRes = await client.query<{
    cliente_id: number;
    activo: boolean;
    fecha_eliminacion: Date | null;
    nivel_nombre: string | null;
  }>(
    `SELECT c.cliente_id, COALESCE(c.activo, true) AS activo, c.fecha_eliminacion,
            nc.nombre AS nivel_nombre
     FROM admin.clientes c
     LEFT JOIN admin.nivel_cliente nc ON nc.nivel_cliente_id = $3
     WHERE c.cliente_id = $1 AND c.empresa_id = $2`,
    [header.cliente_id, params.empresaId, header.nivel_cliente_id]
  );
  const cli = cliRes.rows[0];
  if (!cli || cli.fecha_eliminacion != null || !cli.activo) {
    throw new QuoteError(
      "CLIENT_INACTIVE",
      "El cliente asociado a la cotización se encuentra inactivo o eliminado.",
      422
    );
  }

  const lines =
    params.linesLocked ??
    (await lockCotizacionDetailsForUpdate(client, params.cotizacionId, params.empresaId));
  if (!lines || lines.length === 0) {
    throw new QuoteError("VALIDATION_ERROR", "La cotización no posee líneas válidas para convertir.", 422);
  }

  const totalScaled = parseDecimalToScale2Exact(header.total, "cotizacion.total", MAX_NUMERIC_12_2_SCALED);
  if (totalScaled <= BigInt(0)) {
    throw new QuoteError("INVALID_AMOUNT", "La cotización debe tener un total mayor a 0.", 422);
  }

  const overrideMap = new Map<number, number>();
  for (const ov of params.warehouseOverrides || []) {
    overrideMap.set(ov.cotizacion_detalle_id, ov.almacen_id);
  }
  const lineIdSet = new Set(lines.map((l) => l.cotizacion_detalle_id));
  for (const detId of overrideMap.keys()) {
    if (!lineIdSet.has(detId)) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        `El detalle #${detId} indicado en almacenes_por_detalle no pertenece a esta cotización.`,
        422
      );
    }
  }

  const resolvedAlmacenesByDetail = new Map<number, number>();
  let serviceCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    // Validar compatibilidad de precisión y rango con módulo destino
    const maxQtyScaled =
      params.tipoDestino === "ORDEN_TRABAJO" ? MAX_NUMERIC_10_2_SCALED : MAX_NUMERIC_12_2_SCALED;
    parseDecimalToScale2Exact(l.cantidad, `lineas[${i}].cantidad`, maxQtyScaled);
    parseDecimalToScale2Exact(l.precio_unitario, `lineas[${i}].precio_unitario`, MAX_NUMERIC_12_2_SCALED);
    parseDecimalToScale2Exact(l.descuento_manual, `lineas[${i}].descuento_manual`, MAX_NUMERIC_12_2_SCALED);
    parseDecimalToScale2Exact(l.descuento_nivel, `lineas[${i}].descuento_nivel`, MAX_NUMERIC_12_2_SCALED);
    parseDecimalToScale2Exact(l.subtotal_neto, `lineas[${i}].subtotal_neto`, MAX_NUMERIC_12_2_SCALED);

    if (l.tipo_linea === "SERVICIO") {
      serviceCount++;
      if (!l.tipo_servicio_id) {
        throw new QuoteError("SERVICE_INACTIVE", `La línea de servicio '${l.descripcion}' carece de tipo_servicio_id.`, 422);
      }
      const srvRes = await client.query<{ activo: boolean; fecha_eliminacion: Date | null }>(
        `SELECT COALESCE(activo, true) AS activo, fecha_eliminacion
         FROM admin.tipo_servicio
         WHERE tipo_servicio_id = $1`,
        [l.tipo_servicio_id]
      );
      if (!srvRes.rows[0] || srvRes.rows[0].fecha_eliminacion != null || !srvRes.rows[0].activo) {
        throw new QuoteError(
          "SERVICE_INACTIVE",
          `El servicio '${l.descripcion}' (#${l.tipo_servicio_id}) ya no se encuentra activo.`,
          422
        );
      }
    } else if (l.tipo_linea === "PRODUCTO") {
      if (!l.producto_id) {
        throw new QuoteError("PRODUCT_INACTIVE", `La línea de producto '${l.descripcion}' carece de producto_id.`, 422);
      }
      const prodRes = await client.query<{ estado: string | null }>(
        `SELECT estado
         FROM admin.productos
         WHERE producto_id = $1 AND empresa_id = $2`,
        [l.producto_id, params.empresaId]
      );
      const pr = prodRes.rows[0];
      if (!pr || String(pr.estado || "").toUpperCase() !== "ACTIVO") {
        throw new QuoteError(
          "PRODUCT_INACTIVE",
          `El producto '${l.descripcion}' (#${l.producto_id}) no existe, está inactivo o no pertenece a la empresa.`,
          422
        );
      }

      const almId = await resolveWarehouseForLine(client, params.empresaId, l, overrideMap);
      resolvedAlmacenesByDetail.set(l.cotizacion_detalle_id, almId);
    }
  }

  let resolvedBicicletaId: number | null = header.bicicleta_id ? Number(header.bicicleta_id) : null;

  if (params.tipoDestino === "ORDEN_TRABAJO") {
    if (serviceCount === 0) {
      throw new QuoteError(
        "OT_SERVICES_REQUIRED",
        "La cotización no contiene servicios y solo incluye productos/repuestos; para estos casos debe convertirse en Factura.",
        422
      );
    }

    if (resolvedBicicletaId != null) {
      if (params.bicicletaIdInput != null && params.bicicletaIdInput !== resolvedBicicletaId) {
        throw new QuoteError(
          "BICYCLE_INVALID",
          "No está permitido cambiar la bicicleta ya fijada en la cotización aprobada.",
          422
        );
      }
    } else {
      if (!params.bicicletaIdInput) {
        throw new QuoteError(
          "BICYCLE_REQUIRED",
          "La cotización aprobada no tiene bicicleta asociada; debe seleccionar una bicicleta del cliente para crear la Orden de Trabajo.",
          422
        );
      }
      resolvedBicicletaId = params.bicicletaIdInput;
    }

    const bikeRes = await client.query<{
      bicicleta_id: number;
      cliente_id: number;
      activo: boolean;
      fecha_eliminacion: Date | null;
    }>(
      `SELECT bicicleta_id, cliente_id, COALESCE(activo, true) AS activo, fecha_eliminacion
       FROM admin.bicicletas
       WHERE bicicleta_id = $1`,
      [resolvedBicicletaId]
    );
    const bike = bikeRes.rows[0];
    if (!bike || bike.fecha_eliminacion != null || !bike.activo) {
      throw new QuoteError("BICYCLE_INVALID", "La bicicleta seleccionada no existe o está inactiva.", 422);
    }
    if (Number(bike.cliente_id) !== Number(header.cliente_id)) {
      throw new QuoteError(
        "BICYCLE_CLIENT_MISMATCH",
        "La bicicleta seleccionada no pertenece al cliente de la cotización.",
        422
      );
    }
  }

  return {
    header,
    lines,
    resolvedAlmacenesByDetail,
    resolvedBicicletaId,
    nivelClienteNombre: cli.nivel_nombre || null,
  };
}

function buildConversionResultDto(
  record: NonNullable<Awaited<ReturnType<typeof getConversionRecordByCotizacionId>>>,
  replay: boolean,
  extra?: Partial<QuoteConversionResultDto["destino"]>
): QuoteConversionResultDto {
  return {
    ok: true,
    replay,
    conversion: record,
    cotizacion_estado: "CONVERTIDA",
    destino: {
      tipo: record.tipo_destino,
      ...(record.tipo_destino === "FACTURA"
        ? {
            factura_id: record.factura_id ?? undefined,
            codigo_factura: record.codigo_factura ?? undefined,
            estado_factura: record.factura_estado ?? undefined,
            condicion_venta: (record.condicion_venta as "CONTADO" | "CREDITO" | undefined) ?? undefined,
            total: record.factura_total ?? undefined,
            ...extra,
          }
        : {
            orden_trabajo_id: record.orden_trabajo_id ?? undefined,
            codigo_orden: record.codigo_orden ?? undefined,
            recepcion_id: record.recepcion_id,
            codigo_recepcion: record.codigo_recepcion,
            estado_orden: record.orden_estado_codigo ?? "RECIBIDA",
            total: record.orden_total ?? undefined,
            ...extra,
          }),
    },
  };
}

export async function consultarResultadoConversion(
  actor: QuoteActorContext,
  cotizacionId: number
): Promise<QuoteConversionStatusResponseDto> {
  return withTransaction(async (client) => {
    const hdrRes = await client.query<{
      cotizacion_id: number;
      codigo_cotizacion: string | null;
      estado_codigo: string;
      cliente_id: number;
      bicicleta_id: number | null;
      fecha_vencimiento: Date | null;
      expirada: boolean;
    }>(
      `SELECT c.cotizacion_id, c.codigo_cotizacion, ec.codigo AS estado_codigo,
              c.cliente_id, c.bicicleta_id, c.fecha_vencimiento,
              CASE WHEN c.fecha_vencimiento IS NOT NULL AND clock_timestamp() > c.fecha_vencimiento THEN true ELSE false END AS expirada
       FROM admin.cotizaciones c
       JOIN admin.estado_cotizacion ec ON c.estado_cotizacion_id = ec.estado_cotizacion_id
       WHERE c.cotizacion_id = $1 AND c.empresa_id = $2`,
      [cotizacionId, actor.empresa_id]
    );
    const hdr = hdrRes.rows[0];
    if (!hdr) {
      throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
    }

    const conversion = await getConversionRecordByCotizacionId(cotizacionId, actor.empresa_id, client);

    const detRes = await client.query<{ tipo_linea: string }>(
      `SELECT tipo_linea FROM admin.cotizacion_detalle WHERE cotizacion_id = $1 AND empresa_id = $2`,
      [cotizacionId, actor.empresa_id]
    );
    const hasServices = detRes.rows.some((d) => d.tipo_linea === "SERVICIO");

    const invoiceReasons: string[] = [];
    const otReasons: string[] = [];

    if (conversion || hdr.estado_codigo === "CONVERTIDA") {
      const msg = "La cotización ya fue convertida.";
      invoiceReasons.push(msg);
      otReasons.push(msg);
    } else if (hdr.estado_codigo !== "APROBADA") {
      const msg = `La cotización está en estado ${hdr.estado_codigo}; solo las aprobadas vigentes pueden convertirse.`;
      invoiceReasons.push(msg);
      otReasons.push(msg);
    } else if (hdr.expirada) {
      const msg = "La vigencia de la cotización está expirada.";
      invoiceReasons.push(msg);
      otReasons.push(msg);
    }

    if (!hasServices) {
      otReasons.push("La cotización no contiene líneas de servicio; solo puede convertirse en Factura.");
    }

    return {
      cotizacion_id: Number(hdr.cotizacion_id),
      codigo_cotizacion: hdr.codigo_cotizacion,
      estado_codigo: hdr.estado_codigo as QuoteConversionStatusResponseDto["estado_codigo"],
      convertida: Boolean(conversion || hdr.estado_codigo === "CONVERTIDA"),
      conversion,
      elegibilidad: {
        para_factura: {
          elegible: invoiceReasons.length === 0,
          motivos: invoiceReasons,
        },
        para_orden_trabajo: {
          elegible: otReasons.length === 0,
          motivos: otReasons,
          requiere_bicicleta: hdr.bicicleta_id == null,
        },
      },
    };
  });
}

function validateOptionalConversionIdempotencyKey(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (trimmed.length < 8 || trimmed.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(trimmed)) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "El encabezado Idempotency-Key debe tener entre 8 y 128 caracteres alfanuméricos o . _ : -.",
      400
    );
  }
  return trimmed;
}

export async function convertirCotizacionFactura(
  actor: QuoteActorContext,
  cotizacionId: number,
  input: ConvertirFacturaInputDto,
  options: { idempotencyKey?: string | null; req?: Request } = {}
): Promise<QuoteConversionResultDto> {
  const idemKey = validateOptionalConversionIdempotencyKey(options.idempotencyKey);
  const payloadHash = computeConversionPayloadHash({
    cotizacion_id: cotizacionId,
    tipo_destino: "FACTURA",
    payload: input,
  });

  try {
    const result = await executeWithDeadlockRetry(async (client) => {
      // 1. Lock fila maestra de cotización
      const header = await lockCotizacionHeaderForUpdate(client, cotizacionId, actor.empresa_id);
      if (!header) {
        throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
      }

      // 2. Verificar idempotencia persistente e irrepetibilidad de conversión
      const existing = await lockExistingConversionForCotizacion(client, cotizacionId, actor.empresa_id);
      if (existing) {
        if (idemKey && existing.idempotency_key === idemKey && existing.payload_hash === payloadHash) {
          const rec = await getConversionRecordByCotizacionId(cotizacionId, actor.empresa_id, client);
          if (!rec) {
            throw new QuoteError("INTERNAL_ERROR", "Registro de conversión no encontrado para replay.", 500);
          }
          return buildConversionResultDto(rec, true);
        }
        if (idemKey && existing.idempotency_key === idemKey && existing.payload_hash !== payloadHash) {
          throw new QuoteError(
            "DUPLICATE_CONFLICT",
            "La clave de idempotencia ya fue utilizada con parámetros de conversión distintos.",
            409
          );
        }
        throw new QuoteError(
          "ALREADY_CONVERTED",
          "La cotización ya fue convertida previamente y no puede convertirse nuevamente.",
          409
        );
      }

      if (idemKey) {
        const keyCollision = await lockConversionByIdempotencyKey(client, actor.empresa_id, idemKey);
        if (keyCollision) {
          throw new QuoteError(
            "DUPLICATE_CONFLICT",
            "La clave de idempotencia ya fue utilizada en otra conversión previa.",
            409
          );
        }
      }

      // 3. Validar elegibilidad y almacenes bajo lock de líneas
      const elig = await validarElegibilidadConversion(client, {
        cotizacionId,
        empresaId: actor.empresa_id,
        tipoDestino: "FACTURA",
        warehouseOverrides: input.almacenes_por_detalle,
        headerLocked: header,
      });

      // 4. Emitir factura comercial delegando al motor único de Facturación (salidas SAL_VENTA ordenadas)
      const facRes = await crearFacturaDesdeCotizacionAprobada(
        {
          empresa_id: actor.empresa_id,
          usuario_id: actor.usuario_id,
          tipo_factura_id: input.tipo_factura_id,
          condicion_venta: input.condicion_venta,
          fecha_vencimiento: input.fecha_vencimiento ?? null,
          observacion: input.observacion ?? null,
          pagos_iniciales:
            input.condicion_venta === "CONTADO" && input.pago_inicial
              ? [
                  {
                    tipo_pago_id: input.pago_inicial.tipo_pago_id,
                    monto: Number(header.total),
                    monto_recibido: input.pago_inicial.monto_recibido ?? Number(header.total),
                    referencia: input.pago_inicial.referencia ?? null,
                    observacion: input.pago_inicial.observacion ?? null,
                  },
                ]
              : undefined,
          cotizacion_header: {
            cotizacion_id: header.cotizacion_id,
            empresa_id: header.empresa_id,
            codigo_cotizacion: header.codigo_cotizacion || `COT-${header.cotizacion_id}`,
            cliente_id: header.cliente_id,
            nivel_cliente_id: header.nivel_cliente_id,
            nivel_cliente_nombre: elig.nivelClienteNombre,
            porciento_descuento_servicio: header.porciento_descuento_servicio,
            porciento_descuento_producto: header.porciento_descuento_producto,
            impuesto_porcentaje: header.porciento_impuesto,
            subtotal_bruto: header.subtotal_bruto,
            descuento_manual_monto: header.descuento_manual,
            descuento_nivel_monto: header.descuento_nivel,
            descuento_total: header.descuento_total,
            impuesto_total: header.impuesto_total,
            total: header.total,
          },
          cotizacion_lineas: elig.lines.map((l) => ({
            cotizacion_detalle_id: l.cotizacion_detalle_id,
            tipo_linea: l.tipo_linea,
            producto_id: l.producto_id,
            tipo_servicio_id: l.tipo_servicio_id,
            almacen_id:
              l.tipo_linea === "PRODUCTO"
                ? (elig.resolvedAlmacenesByDetail.get(l.cotizacion_detalle_id) ?? l.almacen_id)
                : null,
            codigo: l.codigo,
            descripcion: l.descripcion,
            cantidad: l.cantidad,
            precio_unitario: l.precio_unitario,
            descuento_manual_monto: l.descuento_manual,
            descuento_nivel_monto: l.descuento_nivel,
            descuento_total_monto: l.descuento_total,
            subtotal_neto: l.subtotal_neto,
            costo_unitario_snapshot: l.costo_unitario,
          })),
        },
        client
      );

      assertExactMonetaryMatch(
        header.total,
        facRes.factura.total ?? facRes.factura.total_factura ?? 0,
        "cotizacion.total vs factura.total"
      );

      // 5. Insertar vínculo 1:1 en admin.cotizacion_conversion ANTES de transicionar a CONVERTIDA
      //    (requerido por trigger admin.fn_trg_cotizaciones_proteccion)
      const estadoConvertida = await getEstadoByCodigo(client, "CONVERTIDA");
      await insertCotizacionConversionInTx(client, {
        empresa_id: actor.empresa_id,
        cotizacion_id: cotizacionId,
        tipo_destino: "FACTURA",
        factura_id: facRes.factura.factura_id,
        orden_trabajo_id: null,
        usuario_conversion: actor.usuario_id,
        idempotency_key: idemKey,
        payload_hash: payloadHash,
        metadatos: {
          codigo_cotizacion: header.codigo_cotizacion,
          codigo_factura: facRes.factura.codigo_factura,
          condicion_venta: facRes.factura.condicion_venta || input.condicion_venta,
          estado_factura: facRes.factura.estado,
          total: Number(header.total),
        },
      });

      await updateCotizacionEstado(client, {
        cotizacion_id: cotizacionId,
        empresa_id: actor.empresa_id,
        estado_nuevo_id: estadoConvertida.estado_cotizacion_id,
        usuario_modificacion: actor.usuario_id,
      });

      await insertCotizacionHistorial(client, {
        empresa_id: actor.empresa_id,
        cotizacion_id: cotizacionId,
        estado_anterior_id: header.estado_cotizacion_id,
        estado_nuevo_id: estadoConvertida.estado_cotizacion_id,
        tipo_evento: "CONVERSION",
        origen_actor: "USUARIO",
        usuario_id: actor.usuario_id,
        observaciones: `Cotización convertida a factura ${facRes.factura.codigo_factura} (${input.condicion_venta}).`,
        metadatos: {
          tipo_destino: "FACTURA",
          factura_id: facRes.factura.factura_id,
          codigo_factura: facRes.factura.codigo_factura,
          condicion_venta: input.condicion_venta,
          total: Number(header.total),
        },
      });

      await recordUserAudit({
        userId: actor.usuario_id,
        accion: "CONVERTIR_COTIZACION_FACTURA",
        valorNuevo: {
          cotizacion_id: cotizacionId,
          codigo_cotizacion: header.codigo_cotizacion,
          factura_id: facRes.factura.factura_id,
          codigo_factura: facRes.factura.codigo_factura,
          condicion_venta: input.condicion_venta,
          total: Number(header.total),
        },
        motivo: "Conversión comercial transaccional de cotización aprobada a factura",
        resultado: "COMPLETADO",
        client,
        throwOnError: true,
      });

      const rec = await getConversionRecordByCotizacionId(cotizacionId, actor.empresa_id, client);
      if (!rec) {
        throw new QuoteError("INTERNAL_ERROR", "No pudo recuperarse el vínculo de conversión creado.", 500);
      }

      return buildConversionResultDto(rec, false, {
        balance_pendiente: facRes.factura.balance_pendiente,
        monto_pagado: facRes.factura.monto_pagado,
      });
    });

    if (!result.replay) {
      await recordUserActivity({
        userId: actor.usuario_id,
        modulo: "COTIZACIONES",
        evento: "QUOTE_CONVERTED_TO_INVOICE",
        descripcion: `Cotización #${cotizacionId} convertida a factura ${result.destino.codigo_factura}`,
        resultado: "Exitoso",
        req: options.req,
      }).catch((actErr) => console.error("Post-commit quote->invoice activity error:", actErr));
    }

    return result;
  } catch (err) {
    if (idemKey && isPostCommitTransportError(err)) {
      const recovered = await query<{ idempotency_key: string | null; payload_hash: string | null }>(
        `SELECT idempotency_key, payload_hash
         FROM admin.cotizacion_conversion
         WHERE cotizacion_id = $1 AND empresa_id = $2
         LIMIT 1`,
        [cotizacionId, actor.empresa_id]
      ).catch(() => []);
      const row = recovered[0];
      if (row && row.idempotency_key === idemKey && row.payload_hash === payloadHash) {
        const rec = await getConversionRecordByCotizacionId(cotizacionId, actor.empresa_id);
        if (rec) {
          return buildConversionResultDto(rec, true);
        }
      }
    }
    const errCode = (err as { code?: string; name?: string } | null)?.code;
    const errName = (err as { code?: string; name?: string } | null)?.name;
    if (!(err instanceof QuoteError) && errCode !== "STOCK_INSUFICIENTE" && errName !== "ValidacionInventarioError") {
      console.error("[convertirCotizacionFactura] Unexpected error:", err);
    }
    throw mapPgErrorToQuoteError(err);
  }
}

export async function convertirCotizacionOrdenTrabajo(
  actor: QuoteActorContext,
  cotizacionId: number,
  input: ConvertirOrdenTrabajoInputDto,
  options: { idempotencyKey?: string | null; req?: Request } = {}
): Promise<QuoteConversionResultDto> {
  const idemKey = validateOptionalConversionIdempotencyKey(options.idempotencyKey);
  const payloadHash = computeConversionPayloadHash({
    cotizacion_id: cotizacionId,
    tipo_destino: "ORDEN_TRABAJO",
    payload: input,
  });

  let deferredReceptionEffects: (() => Promise<void>) | undefined;

  try {
    const result = await executeWithDeadlockRetry(async (client) => {
      // 1. Lock fila maestra de cotización
      const header = await lockCotizacionHeaderForUpdate(client, cotizacionId, actor.empresa_id);
      if (!header) {
        throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
      }

      // 2. Verificar idempotencia persistente e irrepetibilidad
      const existing = await lockExistingConversionForCotizacion(client, cotizacionId, actor.empresa_id);
      if (existing) {
        if (idemKey && existing.idempotency_key === idemKey && existing.payload_hash === payloadHash) {
          const rec = await getConversionRecordByCotizacionId(cotizacionId, actor.empresa_id, client);
          if (!rec) {
            throw new QuoteError("INTERNAL_ERROR", "Registro de conversión no encontrado para replay.", 500);
          }
          return buildConversionResultDto(rec, true);
        }
        if (idemKey && existing.idempotency_key === idemKey && existing.payload_hash !== payloadHash) {
          throw new QuoteError(
            "DUPLICATE_CONFLICT",
            "La clave de idempotencia ya fue utilizada con parámetros distintos en esta cotización.",
            409
          );
        }
        throw new QuoteError(
          "ALREADY_CONVERTED",
          "La cotización ya fue convertida previamente y no puede convertirse nuevamente.",
          409
        );
      }

      if (idemKey) {
        const keyCollision = await lockConversionByIdempotencyKey(client, actor.empresa_id, idemKey);
        if (keyCollision) {
          throw new QuoteError(
            "DUPLICATE_CONFLICT",
            "La clave de idempotencia ya fue utilizada en otra conversión previa.",
            409
          );
        }
      }

      // 3. Validar elegibilidad, bicicleta y almacenes para Taller
      const elig = await validarElegibilidadConversion(client, {
        cotizacionId,
        empresaId: actor.empresa_id,
        tipoDestino: "ORDEN_TRABAJO",
        bicicletaIdInput: input.bicicleta_id ?? null,
        warehouseOverrides: input.almacenes_por_detalle,
        headerLocked: header,
      });

      const resolvedBikeId = elig.resolvedBicicletaId!;
      const serviceLines = elig.lines.filter((l) => l.tipo_linea === "SERVICIO");
      const productLines = elig.lines.filter((l) => l.tipo_linea === "PRODUCTO");

      // 4. Invocar flujo unificado de Recepción + Orden de Trabajo dentro de la misma transacción
      const woResult = await executeReceptionWithWorkOrder(
        {
          cliente_id: header.cliente_id,
          bicicleta_id: resolvedBikeId,
          observaciones_cliente: header.observaciones_cliente || `Cotización aprobada ${header.codigo_cotizacion}`,
          observaciones_recepcion:
            input.observaciones_recepcion ||
            `Generada desde cotización aprobada ${header.codigo_cotizacion}`,
          observacion_interna_ot:
            input.observacion_interna_ot ||
            header.nota_interna ||
            `Origen: Cotización ${header.codigo_cotizacion}`,
          presupuesto_estimado: Number(header.total),
          requiere_aprobacion: false,
          generar_orden_trabajo: true,
          prioridad_id: input.prioridad_id ?? null,
          mecanico_id: input.mecanico_id ?? null,
          fecha_prometida: input.fecha_prometida ?? null,
          is_direct_work_order: true,
          servicios: serviceLines.map((s) => ({
            tipo_servicio_id: s.tipo_servicio_id!,
            descripcion_override: s.descripcion,
            diagnostico_preliminar: `Cotizado en ${header.codigo_cotizacion}`,
            cantidad: s.cantidad,
            precio_estimado: s.precio_unitario,
            valor_descuento: s.descuento_total,
            subtotal_neto: s.subtotal_neto,
            cotizacion_detalle_id: s.cotizacion_detalle_id,
            origen_cotizacion: true,
            descuento_manual_cotizado: s.descuento_manual,
            descuento_nivel_cotizado: s.descuento_nivel,
            precio_unitario_cotizado: s.precio_unitario,
            cantidad_cotizada: s.cantidad,
          })),
          productos: productLines.map((p) => ({
            producto_id: p.producto_id!,
            almacen_id: elig.resolvedAlmacenesByDetail.get(p.cotizacion_detalle_id) ?? p.almacen_id,
            cantidad: p.cantidad,
            precio_unitario: p.precio_unitario,
            valor_descuento: p.descuento_total,
            subtotal_neto: p.subtotal_neto,
            observacion: `Cotizado en ${header.codigo_cotizacion}`,
            cotizacion_detalle_id: p.cotizacion_detalle_id,
            origen_cotizacion: true,
            descuento_manual_cotizado: p.descuento_manual,
            descuento_nivel_cotizado: p.descuento_nivel,
            precio_unitario_cotizado: p.precio_unitario,
            cantidad_cotizada: p.cantidad,
          })),
        },
        {
          usuario_id: actor.usuario_id,
          empresa_id: actor.empresa_id,
          email: actor.email,
        },
        options.req,
        {
          externalClient: client,
          deferPostCommitEffects: true,
          quoteContext: {
            cotizacion_id: header.cotizacion_id,
            cotizacion_codigo: header.codigo_cotizacion || `COT-${header.cotizacion_id}`,
            nivel_cliente_cotizado_id: header.nivel_cliente_id,
            porciento_desc_servicio_cotizado: Number(header.porciento_descuento_servicio || 0),
            porciento_desc_producto_cotizado: Number(header.porciento_descuento_producto || 0),
            porciento_impuesto_cotizado: Number(header.porciento_impuesto || 0),
          },
        }
      );

      if (!woResult.orden_trabajo_id) {
        throw new QuoteError("INTERNAL_ERROR", "No se pudo generar la Orden de Trabajo desde la cotización.", 500);
      }
      deferredReceptionEffects = woResult.postCommitEffects;

      const otTotalCheck = await client.query<{ total_orden: string }>(
        `SELECT total_orden::numeric(14,2)::text AS total_orden
         FROM admin.ordenes_trabajo
         WHERE orden_trabajo_id = $1`,
        [woResult.orden_trabajo_id]
      );
      assertExactMonetaryMatch(
        header.total,
        otTotalCheck.rows[0]?.total_orden ?? "0",
        "cotizacion.total vs orden_trabajo.total_orden"
      );

      // 5. Insertar vínculo 1:1 en admin.cotizacion_conversion ANTES de transicionar a CONVERTIDA
      //    (requerido por trigger admin.fn_trg_cotizaciones_proteccion)
      const estadoConvertida = await getEstadoByCodigo(client, "CONVERTIDA");
      await insertCotizacionConversionInTx(client, {
        empresa_id: actor.empresa_id,
        cotizacion_id: cotizacionId,
        tipo_destino: "ORDEN_TRABAJO",
        factura_id: null,
        orden_trabajo_id: woResult.orden_trabajo_id,
        usuario_conversion: actor.usuario_id,
        idempotency_key: idemKey,
        payload_hash: payloadHash,
        metadatos: {
          codigo_cotizacion: header.codigo_cotizacion,
          orden_trabajo_id: woResult.orden_trabajo_id,
          codigo_orden: woResult.codigo_orden,
          recepcion_id: woResult.recepcion_id,
          codigo_recepcion: woResult.codigo_recepcion,
          bicicleta_id: resolvedBikeId,
          total: Number(header.total),
        },
      });

      await updateCotizacionEstado(client, {
        cotizacion_id: cotizacionId,
        empresa_id: actor.empresa_id,
        estado_nuevo_id: estadoConvertida.estado_cotizacion_id,
        usuario_modificacion: actor.usuario_id,
      });

      await insertCotizacionHistorial(client, {
        empresa_id: actor.empresa_id,
        cotizacion_id: cotizacionId,
        estado_anterior_id: header.estado_cotizacion_id,
        estado_nuevo_id: estadoConvertida.estado_cotizacion_id,
        tipo_evento: "CONVERSION",
        origen_actor: "USUARIO",
        usuario_id: actor.usuario_id,
        observaciones: `Cotización convertida a orden de trabajo ${woResult.codigo_orden} (Recepción ${woResult.codigo_recepcion}).`,
        metadatos: {
          tipo_destino: "ORDEN_TRABAJO",
          orden_trabajo_id: woResult.orden_trabajo_id,
          codigo_orden: woResult.codigo_orden,
          recepcion_id: woResult.recepcion_id,
          codigo_recepcion: woResult.codigo_recepcion,
          total: Number(header.total),
        },
      });

      await recordUserAudit({
        userId: actor.usuario_id,
        accion: "CONVERTIR_COTIZACION_ORDEN",
        valorNuevo: {
          cotizacion_id: cotizacionId,
          codigo_cotizacion: header.codigo_cotizacion,
          orden_trabajo_id: woResult.orden_trabajo_id,
          codigo_orden: woResult.codigo_orden,
          recepcion_id: woResult.recepcion_id,
          bicicleta_id: resolvedBikeId,
          total: Number(header.total),
        },
        motivo: "Conversión comercial transaccional de cotización aprobada a orden de trabajo",
        resultado: "COMPLETADO",
        client,
        throwOnError: true,
      });

      const rec = await getConversionRecordByCotizacionId(cotizacionId, actor.empresa_id, client);
      if (!rec) {
        throw new QuoteError("INTERNAL_ERROR", "No pudo recuperarse el vínculo de conversión a OT creado.", 500);
      }

      return buildConversionResultDto(rec, false);
    });

    if (!result.replay) {
      if (deferredReceptionEffects) {
        await deferredReceptionEffects().catch((effErr) =>
          console.error("Post-commit quote->OT reception effects error:", effErr)
        );
      }
      await recordUserActivity({
        userId: actor.usuario_id,
        modulo: "COTIZACIONES",
        evento: "QUOTE_CONVERTED_TO_WORK_ORDER",
        descripcion: `Cotización #${cotizacionId} convertida a Orden de Trabajo ${result.destino.codigo_orden}`,
        resultado: "Exitoso",
        req: options.req,
      }).catch((actErr) => console.error("Post-commit quote->OT activity error:", actErr));
    }

    return result;
  } catch (err) {
    if (idemKey && isPostCommitTransportError(err)) {
      const recovered = await query<{ idempotency_key: string | null; payload_hash: string | null }>(
        `SELECT idempotency_key, payload_hash
         FROM admin.cotizacion_conversion
         WHERE cotizacion_id = $1 AND empresa_id = $2
         LIMIT 1`,
        [cotizacionId, actor.empresa_id]
      ).catch(() => []);
      const row = recovered[0];
      if (row && row.idempotency_key === idemKey && row.payload_hash === payloadHash) {
        const rec = await getConversionRecordByCotizacionId(cotizacionId, actor.empresa_id);
        if (rec) {
          return buildConversionResultDto(rec, true);
        }
      }
    }
    const errCode = (err as { code?: string; name?: string } | null)?.code;
    const errName = (err as { code?: string; name?: string } | null)?.name;
    if (!(err instanceof QuoteError) && errCode !== "STOCK_INSUFICIENTE" && errName !== "ValidacionInventarioError") {
      console.error("[convertirCotizacionOrdenTrabajo] Unexpected error:", err);
    }
    throw mapPgErrorToQuoteError(err);
  }
}
