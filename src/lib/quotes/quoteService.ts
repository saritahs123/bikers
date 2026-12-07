import { createHash } from "crypto";
import { PoolClient } from "pg";
import { withTransaction } from "@/lib/db";
import { recordUserActivity } from "@/lib/auditLogger";
import {
  calculateQuoteAmounts,
  parseStrictDecimal2Scaled,
  scaled2ToNumber,
} from "./quoteCalculation";
import {
  isRetryablePgConcurrencyError,
  mapPgErrorToQuoteError,
  QuoteError,
} from "./quoteErrors";
import {
  acquireCotizacionIdempotencyLock,
  deleteCotizacionIdempotencyById,
  generateQuoteCodeInTx,
  getActiveEmpresaSnapshot,
  getCotizacionDetailById,
  getCotizacionHistorialList,
  getEstadoByCodigo,
  getQuoteCatalogsForCompany,
  getValidatedClienteForEmpresa,
  insertCotizacionHeader,
  insertCotizacionHistorial,
  insertCotizacionIdempotencyInTx,
  listCotizacionesPaginated,
  lockCotizacionDetailsForUpdate,
  lockCotizacionHeaderForUpdate,
  lockCotizacionIdempotencyByKey,
  QuoteIdempotencyTipoOperacion,
  replaceCotizacionDetails,
  updateCotizacionEstado,
  updateCotizacionHeaderDraft,
  updateCotizacionHeaderEmit,
  validateAndFetchCatalogItems,
  validateBicicletaBelongsToCliente,
  ValidatedClientWithLevel,
} from "./quoteRepository";
import { assertCanEditDraft, assertQuoteTransition } from "./quoteStateMachine";
import {
  CalculatedQuoteLineDto,
  CalculatedQuoteTotalsDto,
  ExpirationProcessResultDto,
  QuoteActorContext,
  QuoteApproveInputDto,
  QuoteCalculateInputDto,
  QuoteCalculateResultDto,
  QuoteCatalogsResponseDto,
  QuoteCreateInputDto,
  QuoteDetailDto,
  QuoteEmitInputDto,
  QuoteHistorialItemDto,
  QuoteLineInputDto,
  QuoteListFilters,
  QuoteListResponseDto,
  QuoteReasonActionInputDto,
  QuoteUpdateInputDto,
  SnapshotClienteDto,
} from "./quoteTypes";

function stableSortValue(val: unknown): unknown {
  if (val === undefined) return null;
  if (val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map(stableSortValue);
  const entries = Object.entries(val as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  const out: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    if (v !== undefined) {
      out[k] = stableSortValue(v);
    }
  }
  return out;
}

function validateOptionalLifecycleIdempotencyKey(raw?: string | null): string | null {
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

function computeLifecyclePayloadHash(params: {
  tipo_operacion: QuoteIdempotencyTipoOperacion;
  cotizacion_id?: number | null;
  payload: unknown;
}): string {
  const canonical = JSON.stringify(stableSortValue(params));
  return createHash("sha256").update(canonical).digest("hex");
}

async function executeLifecycleWithPersistentIdempotency(params: {
  actor: QuoteActorContext;
  tipoOperacion: QuoteIdempotencyTipoOperacion;
  cotizacionIdForHash?: number | null;
  rawIdempotencyKey?: string | null;
  payload: unknown;
  httpStatus: 200 | 201;
  operation: (client: PoolClient) => Promise<QuoteDetailDto>;
}): Promise<QuoteDetailDto> {
  const idemKey = validateOptionalLifecycleIdempotencyKey(params.rawIdempotencyKey);
  const payloadHash = computeLifecyclePayloadHash({
    tipo_operacion: params.tipoOperacion,
    cotizacion_id: params.cotizacionIdForHash ?? null,
    payload: params.payload,
  });

  return executeTxWithConcurrencyRetry(async (client) => {
    if (idemKey) {
      await acquireCotizacionIdempotencyLock(
        client,
        params.actor.empresa_id,
        params.tipoOperacion,
        idemKey
      );
      const existing = await lockCotizacionIdempotencyByKey(
        client,
        params.actor.empresa_id,
        params.tipoOperacion,
        idemKey
      );

      if (existing) {
        if (existing.expired) {
          await deleteCotizacionIdempotencyById(
            client,
            existing.cotizacion_idempotencia_id,
            params.actor.empresa_id
          );
        } else {
          if (existing.usuario_id !== params.actor.usuario_id) {
            throw new QuoteError(
              "DUPLICATE_CONFLICT",
              "La clave Idempotency-Key ya fue utilizada por otro usuario en esta empresa.",
              409
            );
          }
          if (existing.payload_hash !== payloadHash) {
            throw new QuoteError(
              "DUPLICATE_CONFLICT",
              "La clave Idempotency-Key ya fue utilizada con un contenido de solicitud diferente.",
              409
            );
          }
          return existing.response_snapshot;
        }
      }
    }

    const result = await params.operation(client);

    if (idemKey) {
      await insertCotizacionIdempotencyInTx(client, {
        empresa_id: params.actor.empresa_id,
        usuario_id: params.actor.usuario_id,
        tipo_operacion: params.tipoOperacion,
        idempotency_key: idemKey,
        payload_hash: payloadHash,
        cotizacion_id: result.cotizacion_id,
        http_status: params.httpStatus,
        response_snapshot: result,
      });
    }

    return result;
  });
}

/**
 * Ejecuta una transacción con reintentos acotados únicamente ante SQLSTATE 40P01 (deadlock)
 * o 40001 (serialization_failure) ocurridos antes de finalizar el commit.
 */
async function executeTxWithConcurrencyRetry<T>(
  work: (client: PoolClient) => Promise<T>,
  maxRetries = 2
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await withTransaction(work);
    } catch (err) {
      if (isRetryablePgConcurrencyError(err) && attempt < maxRetries) {
        attempt++;
        await new Promise((resolve) => setTimeout(resolve, 25 * attempt));
        continue;
      }
      throw mapPgErrorToQuoteError(err);
    }
  }
}

async function recordAuditInsideTx(
  client: PoolClient,
  params: {
    userId: number;
    evento: string;
    descripcion: Record<string, unknown>;
    req?: Request;
  }
): Promise<void> {
  await client.query("SAVEPOINT sp_quote_audit");
  try {
    await recordUserActivity({
      userId: params.userId,
      modulo: "COTIZACIONES",
      evento: params.evento,
      descripcion: JSON.stringify(params.descripcion),
      resultado: "Exitoso",
      req: params.req,
      client,
      throwOnError: true,
    });
    await client.query("RELEASE SAVEPOINT sp_quote_audit");
  } catch (auditErr) {
    await client.query("ROLLBACK TO SAVEPOINT sp_quote_audit").catch(() => {});
    console.warn("Cotizaciones audit log warning (savepoint rolled back):", auditErr);
  }
}

async function resolveAndCalculateLines(
  client: PoolClient,
  actor: QuoteActorContext,
  cliente: ValidatedClientWithLevel | null,
  rawLines: QuoteLineInputDto[],
  porcientoImpuesto: number | string
): Promise<{
  totales: CalculatedQuoteTotalsDto;
  linesWithCosts: Array<{ line: CalculatedQuoteLineDto; costo_unitario: number }>;
}> {
  if (rawLines.length === 0) {
    const pctServ = cliente ? cliente.porciento_descuento_servicio : 0;
    const pctProd = cliente ? cliente.porciento_descuento_producto : 0;
    return {
      totales: {
        subtotal_bruto: 0,
        descuento_manual: 0,
        descuento_nivel: 0,
        descuento_servicio: 0,
        descuento_producto: 0,
        descuento_total: 0,
        base_imponible: 0,
        porciento_impuesto: Number(porcientoImpuesto ?? 18),
        impuesto_total: 0,
        total: 0,
        nivel_cliente_id: cliente?.nivel_cliente_id ?? null,
        nivel_cliente_nombre: cliente?.nivel_cliente_nombre ?? null,
        porciento_descuento_servicio: pctServ,
        porciento_descuento_producto: pctProd,
      },
      linesWithCosts: [],
    };
  }

  const productIds: number[] = [];
  const serviceIds: number[] = [];
  const almacenIds: number[] = [];
  const pairs: Array<{ producto_id: number; almacen_id: number }> = [];

  for (const l of rawLines) {
    const manualScaled = parseStrictDecimal2Scaled(
      l.descuento_manual ?? 0,
      "descuento_manual",
      { allowZero: true }
    );
    if (manualScaled > BigInt(0) && !actor.can_apply_manual_discount) {
      throw new QuoteError(
        "MANUAL_DISCOUNT_NOT_AUTHORIZED",
        "Los descuentos manuales excepcionales están bloqueados hasta que exista una política de autorización aprobada.",
        403
      );
    }

    if (l.tipo_linea === "PRODUCTO" && l.producto_id) {
      productIds.push(l.producto_id);
      if (l.almacen_id) {
        almacenIds.push(l.almacen_id);
        pairs.push({ producto_id: l.producto_id, almacen_id: l.almacen_id });
      }
    } else if (l.tipo_linea === "SERVICIO" && l.tipo_servicio_id) {
      serviceIds.push(l.tipo_servicio_id);
    }
  }

  const catalog = await validateAndFetchCatalogItems(
    client,
    actor.empresa_id,
    productIds,
    serviceIds,
    almacenIds,
    pairs
  );

  const calculationSpecs = rawLines.map((l, idx) => {
    if (l.tipo_linea === "PRODUCTO") {
      const p = catalog.productsById.get(Number(l.producto_id))!;
      const qtyScaled = parseStrictDecimal2Scaled(l.cantidad, `lineas[${idx}].cantidad`, {
        allowZero: false,
      });
      if (!p.permite_decimales && qtyScaled % BigInt(100) !== BigInt(0)) {
        const unidadLabel = p.unidad_codigo || p.unidad_nombre || "UND";
        throw new QuoteError(
          "VALIDATION_ERROR",
          `El producto '${p.nombre}' (${unidadLabel}) no permite cantidades decimales. Ingrese una cantidad entera.`,
          422,
          {
            codigo: "UOM_DECIMAL_NOT_ALLOWED",
            linea_index: idx,
            producto_id: p.producto_id,
            unidad_codigo: p.unidad_codigo,
            permite_decimales: false,
            cantidad: l.cantidad,
          }
        );
      }

      const catalogPriceScaled = parseStrictDecimal2Scaled(p.precio_venta, "precio_venta");

      if (l.precio_unitario !== undefined) {
        const clientPriceScaled = parseStrictDecimal2Scaled(
          l.precio_unitario,
          `lineas[${idx}].precio_unitario`
        );
        if (clientPriceScaled !== catalogPriceScaled) {
          throw new QuoteError(
            "PRICE_OVERRIDE_NOT_AUTHORIZED",
            `El precio unitario de '${p.nombre}' no coincide con el catálogo autorizado.`,
            403
          );
        }
      }

      const avgCostStr = l.almacen_id
        ? catalog.warehouseAvgCostByPair.get(`${p.producto_id}:${l.almacen_id}`)
        : undefined;
      const costScaled = parseStrictDecimal2Scaled(
        avgCostStr && Number(avgCostStr) > 0 ? avgCostStr : p.costo_unitario,
        "costo_unitario"
      );

      return {
        spec: {
          orden_visual: l.orden_visual ?? idx + 1,
          tipo_linea: "PRODUCTO" as const,
          producto_id: p.producto_id,
          tipo_servicio_id: null,
          almacen_id: l.almacen_id ?? null,
          codigo: p.codigo_producto,
          descripcion: p.nombre,
          cantidad: l.cantidad,
          precio_unitario: p.precio_venta,
          descuento_manual: l.descuento_manual ?? 0,
        },
        costo_unitario: scaled2ToNumber(costScaled),
      };
    }

    const s = catalog.servicesById.get(Number(l.tipo_servicio_id))!;
    const catalogPriceScaled = parseStrictDecimal2Scaled(s.precio_base, "precio_base");

    if (l.precio_unitario !== undefined) {
      const clientPriceScaled = parseStrictDecimal2Scaled(
        l.precio_unitario,
        `lineas[${idx}].precio_unitario`
      );
      if (clientPriceScaled !== catalogPriceScaled) {
        throw new QuoteError(
          "PRICE_OVERRIDE_NOT_AUTHORIZED",
          `El precio base del servicio '${s.nombre}' no coincide con el catálogo autorizado.`,
          403
        );
      }
    }

    return {
      spec: {
        orden_visual: l.orden_visual ?? idx + 1,
        tipo_linea: "SERVICIO" as const,
        producto_id: null,
        tipo_servicio_id: s.tipo_servicio_id,
        almacen_id: null,
        codigo: s.codigo,
        descripcion: s.nombre,
        cantidad: l.cantidad,
        precio_unitario: s.precio_base,
        descuento_manual: l.descuento_manual ?? 0,
      },
      costo_unitario: 0,
    };
  });

  const calc = calculateQuoteAmounts({
    lineas: calculationSpecs.map((item) => item.spec),
    nivel: {
      nivel_cliente_id: cliente?.nivel_cliente_id ?? null,
      nivel_cliente_nombre: cliente?.nivel_cliente_nombre ?? null,
      porciento_descuento_servicio: cliente?.porciento_descuento_servicio ?? 0,
      porciento_descuento_producto: cliente?.porciento_descuento_producto ?? 0,
    },
    porciento_impuesto: porcientoImpuesto,
  });

  return {
    totales: calc.totales,
    linesWithCosts: calc.lineas.map((line, idx) => ({
      line,
      costo_unitario: calculationSpecs[idx].costo_unitario,
    })),
  };
}

export async function calcularCotizacion(
  actor: QuoteActorContext,
  input: QuoteCalculateInputDto
): Promise<QuoteCalculateResultDto> {
  return executeTxWithConcurrencyRetry(async (client) => {
    const cliente = input.cliente_id
      ? await getValidatedClienteForEmpresa(client, input.cliente_id, actor.empresa_id)
      : null;

    const { totales, linesWithCosts } = await resolveAndCalculateLines(
      client,
      actor,
      cliente,
      input.lineas,
      input.porciento_impuesto ?? 18
    );

    return {
      totales,
      lineas: linesWithCosts.map((item) => item.line),
    };
  }, 0);
}

export async function crearCotizacionBorrador(
  actor: QuoteActorContext,
  input: QuoteCreateInputDto,
  options: { idempotencyKey?: string | null; req?: Request } = {}
): Promise<QuoteDetailDto> {
  return executeLifecycleWithPersistentIdempotency({
    actor,
    tipoOperacion: "CREAR_COTIZACION",
    rawIdempotencyKey: options.idempotencyKey,
    payload: input,
    httpStatus: 201,
    operation: async (client) => {
      const estadoBorrador = await getEstadoByCodigo(client, "BORRADOR");
      const cliente = await getValidatedClienteForEmpresa(
        client,
        input.cliente_id,
        actor.empresa_id
      );

      if (input.bicicleta_id) {
        await validateBicicletaBelongsToCliente(client, input.bicicleta_id, cliente.cliente_id);
      }

      const rawLines = input.lineas || [];
      const { totales, linesWithCosts } = await resolveAndCalculateLines(
        client,
        actor,
        cliente,
        rawLines,
        input.porciento_impuesto ?? 18
      );

      const cotizacionId = await insertCotizacionHeader(client, {
        empresa_id: actor.empresa_id,
        cliente_id: cliente.cliente_id,
        bicicleta_id: input.bicicleta_id ?? null,
        estado_cotizacion_id: estadoBorrador.estado_cotizacion_id,
        dias_vigencia: input.dias_vigencia ?? 15,
        totales,
        terminos_condiciones: input.terminos_condiciones ?? null,
        observaciones_cliente: input.observaciones_cliente ?? null,
        nota_interna: input.nota_interna ?? null,
        usuario_creacion: actor.usuario_id,
      });

      if (linesWithCosts.length > 0) {
        await replaceCotizacionDetails(client, cotizacionId, actor.empresa_id, linesWithCosts);
      }

      await insertCotizacionHistorial(client, {
        empresa_id: actor.empresa_id,
        cotizacion_id: cotizacionId,
        estado_anterior_id: null,
        estado_nuevo_id: estadoBorrador.estado_cotizacion_id,
        tipo_evento: "CREACION_BORRADOR",
        origen_actor: "USUARIO",
        usuario_id: actor.usuario_id,
        observaciones: "Cotización creada en estado BORRADOR.",
        metadatos: {
          empresa_id: actor.empresa_id,
          cantidad_lineas: linesWithCosts.length,
          total: totales.total,
        },
      });

      await recordAuditInsideTx(client, {
        userId: actor.usuario_id,
        evento: "COTIZACION_CREAR_BORRADOR",
        descripcion: { cotizacion_id: cotizacionId, empresa_id: actor.empresa_id, total: totales.total },
        req: options.req,
      });

      const created = await getCotizacionDetailById(cotizacionId, actor.empresa_id, client);
      if (!created) {
        throw new QuoteError("INTERNAL_ERROR", "No se pudo recuperar la cotización creada.", 500);
      }
      return created;
    },
  });
}

export async function editarCotizacionBorrador(
  actor: QuoteActorContext,
  cotizacionId: number,
  input: QuoteUpdateInputDto,
  options: { req?: Request } = {}
): Promise<QuoteDetailDto> {
  return executeTxWithConcurrencyRetry(async (client) => {
    // Orden canónico de bloqueos: 1. Cabecera -> 2. Detalles
    const header = await lockCotizacionHeaderForUpdate(client, cotizacionId, actor.empresa_id);
    if (!header) {
      throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
    }

    assertCanEditDraft(header.estado_codigo);
    const existingDetails = await lockCotizacionDetailsForUpdate(
      client,
      cotizacionId,
      actor.empresa_id
    );

    const targetClienteId = input.cliente_id ?? header.cliente_id;
    const targetBicicletaId =
      input.bicicleta_id !== undefined ? input.bicicleta_id : header.bicicleta_id;

    const cliente = await getValidatedClienteForEmpresa(client, targetClienteId, actor.empresa_id);
    if (targetBicicletaId !== null && targetBicicletaId !== undefined) {
      await validateBicicletaBelongsToCliente(client, targetBicicletaId, cliente.cliente_id);
    }

    const linesInput: QuoteLineInputDto[] =
      input.lineas !== undefined
        ? input.lineas
        : existingDetails.map((d) => ({
            tipo_linea: d.tipo_linea,
            producto_id: d.producto_id,
            tipo_servicio_id: d.tipo_servicio_id,
            almacen_id: d.almacen_id,
            cantidad: d.cantidad,
            descuento_manual: Number(d.descuento_manual),
            orden_visual: d.orden_visual,
          }));

    const targetImpuesto =
      input.porciento_impuesto !== undefined
        ? input.porciento_impuesto
        : Number(header.porciento_impuesto);

    const { totales, linesWithCosts } = await resolveAndCalculateLines(
      client,
      actor,
      cliente,
      linesInput,
      targetImpuesto
    );

    // Si se reemplazan líneas o cambió el cliente/impuesto, sincronizamos detalles antes de la cabecera
    // para que el trigger de detalle evalúe las tasas históricas actualizadas de la cabecera.
    await updateCotizacionHeaderDraft(client, {
      cotizacion_id: cotizacionId,
      empresa_id: actor.empresa_id,
      cliente_id: cliente.cliente_id,
      bicicleta_id: targetBicicletaId ?? null,
      dias_vigencia: input.dias_vigencia ?? header.dias_vigencia,
      totales,
      terminos_condiciones:
        input.terminos_condiciones !== undefined
          ? input.terminos_condiciones
          : header.terminos_condiciones,
      observaciones_cliente:
        input.observaciones_cliente !== undefined
          ? input.observaciones_cliente
          : header.observaciones_cliente,
      nota_interna:
        input.nota_interna !== undefined ? input.nota_interna : header.nota_interna,
      usuario_modificacion: actor.usuario_id,
    });

    await replaceCotizacionDetails(client, cotizacionId, actor.empresa_id, linesWithCosts);

    await insertCotizacionHistorial(client, {
      empresa_id: actor.empresa_id,
      cotizacion_id: cotizacionId,
      estado_anterior_id: header.estado_cotizacion_id,
      estado_nuevo_id: header.estado_cotizacion_id,
      tipo_evento: "EDICION_BORRADOR",
      origen_actor: "USUARIO",
      usuario_id: actor.usuario_id,
      observaciones: "Actualización de cotización en estado BORRADOR.",
      metadatos: {
        cantidad_lineas: linesWithCosts.length,
        total_anterior: Number(header.total),
        total_nuevo: totales.total,
      },
    });

    await recordAuditInsideTx(client, {
      userId: actor.usuario_id,
      evento: "COTIZACION_EDITAR_BORRADOR",
      descripcion: { cotizacion_id: cotizacionId, empresa_id: actor.empresa_id, total: totales.total },
      req: options.req,
    });

    const updated = await getCotizacionDetailById(cotizacionId, actor.empresa_id, client);
    if (!updated) {
      throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
    }
    return updated;
  });
}

export async function emitirCotizacion(
  actor: QuoteActorContext,
  cotizacionId: number,
  input: QuoteEmitInputDto,
  options: { idempotencyKey?: string | null; req?: Request } = {}
): Promise<QuoteDetailDto> {
  return executeLifecycleWithPersistentIdempotency({
    actor,
    tipoOperacion: "EMITIR_COTIZACION",
    cotizacionIdForHash: cotizacionId,
    rawIdempotencyKey: options.idempotencyKey,
    payload: input,
    httpStatus: 200,
    operation: async (client) => {
      // Orden canónico: 1. Cabecera -> 2. Detalles -> 3. Numerador -> 4. Historial
      const header = await lockCotizacionHeaderForUpdate(client, cotizacionId, actor.empresa_id);
      if (!header) {
        throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
      }

      assertQuoteTransition(header.estado_codigo, "EMITIDA", "emitir");
      const lockedDetails = await lockCotizacionDetailsForUpdate(
        client,
        cotizacionId,
        actor.empresa_id
      );

      if (lockedDetails.length === 0) {
        throw new QuoteError(
          "VALIDATION_ERROR",
          "No se puede emitir una cotización sin al menos una línea de producto o servicio.",
          422
        );
      }

      const cliente = await getValidatedClienteForEmpresa(
        client,
        header.cliente_id,
        actor.empresa_id
      );
      if (header.bicicleta_id) {
        await validateBicicletaBelongsToCliente(client, header.bicicleta_id, cliente.cliente_id);
      }
      const empresaSnapshot = await getActiveEmpresaSnapshot(client, actor.empresa_id);

      // Recalcular autoritativamente con catálogo actual antes de sellar snapshot de emisión
      const { totales, linesWithCosts } = await resolveAndCalculateLines(
        client,
        actor,
        cliente,
        lockedDetails.map((d) => ({
          tipo_linea: d.tipo_linea,
          producto_id: d.producto_id,
          tipo_servicio_id: d.tipo_servicio_id,
          almacen_id: d.almacen_id,
          cantidad: d.cantidad,
          descuento_manual: Number(d.descuento_manual),
          orden_visual: d.orden_visual,
        })),
        Number(header.porciento_impuesto)
      );

      if (parseStrictDecimal2Scaled(totales.total, "total", { allowZero: true }) <= BigInt(0)) {
        throw new QuoteError(
          "INVALID_AMOUNT",
          "No se puede emitir una cotización con total RD$ 0.00. Puede conservarla como borrador o ajustar sus líneas o descuentos.",
          422,
          { total: totales.total }
        );
      }

      const estadoEmitida = await getEstadoByCodigo(client, "EMITIDA");
      const diasVigencia = input.dias_vigencia ?? header.dias_vigencia ?? 15;

      // Sincronizar tasas en cabecera primero y luego detalles antes de emitir si las tasas cambiaron desde creación
      await updateCotizacionHeaderDraft(client, {
        cotizacion_id: cotizacionId,
        empresa_id: actor.empresa_id,
        cliente_id: cliente.cliente_id,
        bicicleta_id: header.bicicleta_id,
        dias_vigencia: diasVigencia,
        totales,
        terminos_condiciones: header.terminos_condiciones,
        observaciones_cliente: header.observaciones_cliente,
        nota_interna: header.nota_interna,
        usuario_modificacion: actor.usuario_id,
      });
      await replaceCotizacionDetails(client, cotizacionId, actor.empresa_id, linesWithCosts);

      // 3. Consumir numerador ID 17 solo tras superar todas las validaciones previas
      const codigoCotizacion = await generateQuoteCodeInTx(client, actor.empresa_id);

      const snapshotCliente: SnapshotClienteDto = {
        cliente_id: cliente.cliente_id,
        nombre_completo: cliente.nombre_completo,
        identificacion: cliente.identificacion,
        telefono_principal: cliente.telefono_principal,
        correo: cliente.correo,
        nivel_cliente_id: cliente.nivel_cliente_id,
        nivel_cliente_nombre: cliente.nivel_cliente_nombre,
        porciento_descuento_servicio: totales.porciento_descuento_servicio,
        porciento_descuento_producto: totales.porciento_descuento_producto,
      };

      await updateCotizacionHeaderEmit(client, {
        cotizacion_id: cotizacionId,
        empresa_id: actor.empresa_id,
        codigo_cotizacion: codigoCotizacion,
        estado_emitida_id: estadoEmitida.estado_cotizacion_id,
        dias_vigencia: diasVigencia,
        totales,
        snapshot_cliente: snapshotCliente,
        snapshot_empresa: empresaSnapshot,
        usuario_modificacion: actor.usuario_id,
      });

      await insertCotizacionHistorial(client, {
        empresa_id: actor.empresa_id,
        cotizacion_id: cotizacionId,
        estado_anterior_id: header.estado_cotizacion_id,
        estado_nuevo_id: estadoEmitida.estado_cotizacion_id,
        tipo_evento: "EMISION",
        origen_actor: "USUARIO",
        usuario_id: actor.usuario_id,
        observaciones: input.observaciones ?? `Cotización emitida con código ${codigoCotizacion}.`,
        metadatos: {
          codigo_cotizacion: codigoCotizacion,
          dias_vigencia: diasVigencia,
          total: totales.total,
        },
      });

      await recordAuditInsideTx(client, {
        userId: actor.usuario_id,
        evento: "COTIZACION_EMITIR",
        descripcion: {
          cotizacion_id: cotizacionId,
          codigo_cotizacion: codigoCotizacion,
          empresa_id: actor.empresa_id,
          total: totales.total,
        },
        req: options.req,
      });

      const emitted = await getCotizacionDetailById(cotizacionId, actor.empresa_id, client);
      if (!emitted) {
        throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
      }
      return emitted;
    },
  });
}

export async function aprobarCotizacion(
  actor: QuoteActorContext,
  cotizacionId: number,
  input: QuoteApproveInputDto,
  options: { req?: Request } = {}
): Promise<QuoteDetailDto> {
  return executeTxWithConcurrencyRetry(async (client) => {
    const header = await lockCotizacionHeaderForUpdate(client, cotizacionId, actor.empresa_id);
    if (!header) {
      throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
    }

    assertQuoteTransition(header.estado_codigo, "APROBADA", "aprobar");

    if (!header.fecha_vencimiento || new Date() > new Date(header.fecha_vencimiento)) {
      throw new QuoteError(
        "QUOTE_EXPIRED",
        "No se puede aprobar una cotización cuya vigencia ha expirado.",
        409
      );
    }

    const estadoAprobada = await getEstadoByCodigo(client, "APROBADA");
    await updateCotizacionEstado(client, {
      cotizacion_id: cotizacionId,
      empresa_id: actor.empresa_id,
      estado_nuevo_id: estadoAprobada.estado_cotizacion_id,
      usuario_modificacion: actor.usuario_id,
    });

    await insertCotizacionHistorial(client, {
      empresa_id: actor.empresa_id,
      cotizacion_id: cotizacionId,
      estado_anterior_id: header.estado_cotizacion_id,
      estado_nuevo_id: estadoAprobada.estado_cotizacion_id,
      tipo_evento: "APROBACION",
      origen_actor: "USUARIO",
      usuario_id: actor.usuario_id,
      observaciones: input.observaciones ?? "Cotización aprobada comercialmente.",
      metadatos: { codigo_cotizacion: header.codigo_cotizacion },
    });

    await recordAuditInsideTx(client, {
      userId: actor.usuario_id,
      evento: "COTIZACION_APROBAR",
      descripcion: {
        cotizacion_id: cotizacionId,
        codigo_cotizacion: header.codigo_cotizacion,
        empresa_id: actor.empresa_id,
      },
      req: options.req,
    });

    const approved = await getCotizacionDetailById(cotizacionId, actor.empresa_id, client);
    if (!approved) {
      throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
    }
    return approved;
  });
}

export async function rechazarCotizacion(
  actor: QuoteActorContext,
  cotizacionId: number,
  input: QuoteReasonActionInputDto,
  options: { req?: Request } = {}
): Promise<QuoteDetailDto> {
  return executeTxWithConcurrencyRetry(async (client) => {
    const header = await lockCotizacionHeaderForUpdate(client, cotizacionId, actor.empresa_id);
    if (!header) {
      throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
    }

    assertQuoteTransition(header.estado_codigo, "RECHAZADA", "rechazar");

    const estadoRechazada = await getEstadoByCodigo(client, "RECHAZADA");
    await updateCotizacionEstado(client, {
      cotizacion_id: cotizacionId,
      empresa_id: actor.empresa_id,
      estado_nuevo_id: estadoRechazada.estado_cotizacion_id,
      usuario_modificacion: actor.usuario_id,
    });

    await insertCotizacionHistorial(client, {
      empresa_id: actor.empresa_id,
      cotizacion_id: cotizacionId,
      estado_anterior_id: header.estado_cotizacion_id,
      estado_nuevo_id: estadoRechazada.estado_cotizacion_id,
      tipo_evento: "RECHAZO",
      origen_actor: "USUARIO",
      usuario_id: actor.usuario_id,
      motivo: input.motivo,
      observaciones: input.observaciones ?? null,
      metadatos: { codigo_cotizacion: header.codigo_cotizacion },
    });

    await recordAuditInsideTx(client, {
      userId: actor.usuario_id,
      evento: "COTIZACION_RECHAZAR",
      descripcion: {
        cotizacion_id: cotizacionId,
        codigo_cotizacion: header.codigo_cotizacion,
        motivo: input.motivo,
        empresa_id: actor.empresa_id,
      },
      req: options.req,
    });

    const rejected = await getCotizacionDetailById(cotizacionId, actor.empresa_id, client);
    if (!rejected) {
      throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
    }
    return rejected;
  });
}

export async function anularCotizacion(
  actor: QuoteActorContext,
  cotizacionId: number,
  input: QuoteReasonActionInputDto,
  options: { req?: Request } = {}
): Promise<QuoteDetailDto> {
  return executeTxWithConcurrencyRetry(async (client) => {
    const header = await lockCotizacionHeaderForUpdate(client, cotizacionId, actor.empresa_id);
    if (!header) {
      throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
    }

    assertQuoteTransition(header.estado_codigo, "ANULADA", "anular");

    const estadoAnulada = await getEstadoByCodigo(client, "ANULADA");
    await updateCotizacionEstado(client, {
      cotizacion_id: cotizacionId,
      empresa_id: actor.empresa_id,
      estado_nuevo_id: estadoAnulada.estado_cotizacion_id,
      usuario_modificacion: actor.usuario_id,
    });

    await insertCotizacionHistorial(client, {
      empresa_id: actor.empresa_id,
      cotizacion_id: cotizacionId,
      estado_anterior_id: header.estado_cotizacion_id,
      estado_nuevo_id: estadoAnulada.estado_cotizacion_id,
      tipo_evento: "ANULACION",
      origen_actor: "USUARIO",
      usuario_id: actor.usuario_id,
      motivo: input.motivo,
      observaciones: input.observaciones ?? null,
      metadatos: {
        estado_previo: header.estado_codigo,
        codigo_cotizacion: header.codigo_cotizacion,
      },
    });

    await recordAuditInsideTx(client, {
      userId: actor.usuario_id,
      evento: "COTIZACION_ANULAR",
      descripcion: {
        cotizacion_id: cotizacionId,
        codigo_cotizacion: header.codigo_cotizacion,
        motivo: input.motivo,
        empresa_id: actor.empresa_id,
      },
      req: options.req,
    });

    const cancelled = await getCotizacionDetailById(cotizacionId, actor.empresa_id, client);
    if (!cancelled) {
      throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
    }
    return cancelled;
  });
}

export async function duplicarCotizacion(
  actor: QuoteActorContext,
  sourceCotizacionId: number,
  options: { req?: Request } = {}
): Promise<QuoteDetailDto> {
  return executeTxWithConcurrencyRetry(async (client) => {
    const source = await lockCotizacionHeaderForUpdate(client, sourceCotizacionId, actor.empresa_id);
    if (!source) {
      throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
    }

    const sourceDetails = await lockCotizacionDetailsForUpdate(
      client,
      sourceCotizacionId,
      actor.empresa_id
    );

    const estadoBorrador = await getEstadoByCodigo(client, "BORRADOR");
    const cliente = await getValidatedClienteForEmpresa(
      client,
      source.cliente_id,
      actor.empresa_id
    );

    if (source.bicicleta_id) {
      await validateBicicletaBelongsToCliente(client, source.bicicleta_id, cliente.cliente_id);
    }

    // Recalcular usando políticas y precios vigentes actuales (nunca copiar silenciosamente precios obsoletos)
    // Tampoco se copian descuentos manuales excepcionales de una cotización origen si están bloqueados.
    const { totales, linesWithCosts } = await resolveAndCalculateLines(
      client,
      actor,
      cliente,
      sourceDetails.map((d) => ({
        tipo_linea: d.tipo_linea,
        producto_id: d.producto_id,
        tipo_servicio_id: d.tipo_servicio_id,
        almacen_id: d.almacen_id,
        cantidad: d.cantidad,
        descuento_manual: 0,
        orden_visual: d.orden_visual,
      })),
      Number(source.porciento_impuesto)
    );

    const priceDifferences: Array<{
      codigo: string;
      precio_anterior: number;
      precio_actual: number;
    }> = [];
    linesWithCosts.forEach((item, idx) => {
      const oldPrice = Number(sourceDetails[idx]?.precio_unitario || 0);
      if (oldPrice !== item.line.precio_unitario) {
        priceDifferences.push({
          codigo: item.line.codigo,
          precio_anterior: oldPrice,
          precio_actual: item.line.precio_unitario,
        });
      }
    });

    const newQuoteId = await insertCotizacionHeader(client, {
      empresa_id: actor.empresa_id,
      cliente_id: cliente.cliente_id,
      bicicleta_id: source.bicicleta_id,
      estado_cotizacion_id: estadoBorrador.estado_cotizacion_id,
      dias_vigencia: source.dias_vigencia,
      totales,
      terminos_condiciones: source.terminos_condiciones,
      observaciones_cliente: source.observaciones_cliente,
      nota_interna: source.nota_interna,
      usuario_creacion: actor.usuario_id,
    });

    if (linesWithCosts.length > 0) {
      await replaceCotizacionDetails(client, newQuoteId, actor.empresa_id, linesWithCosts);
    }

    await insertCotizacionHistorial(client, {
      empresa_id: actor.empresa_id,
      cotizacion_id: newQuoteId,
      estado_anterior_id: null,
      estado_nuevo_id: estadoBorrador.estado_cotizacion_id,
      tipo_evento: "DUPLICACION",
      origen_actor: "USUARIO",
      usuario_id: actor.usuario_id,
      observaciones: `Borrador duplicado desde cotización #${sourceCotizacionId}${source.codigo_cotizacion ? ` (${source.codigo_cotizacion})` : ""}.`,
      metadatos: {
        cotizacion_origen_id: sourceCotizacionId,
        codigo_origen: source.codigo_cotizacion,
        precios_actualizados_count: priceDifferences.length,
        diferencias_precios: priceDifferences,
      },
    });

    await recordAuditInsideTx(client, {
      userId: actor.usuario_id,
      evento: "COTIZACION_DUPLICAR",
      descripcion: {
        cotizacion_origen_id: sourceCotizacionId,
        cotizacion_nueva_id: newQuoteId,
        empresa_id: actor.empresa_id,
      },
      req: options.req,
    });

    const duplicated = await getCotizacionDetailById(newQuoteId, actor.empresa_id, client);
    if (!duplicated) {
      throw new QuoteError("INTERNAL_ERROR", "No se pudo recuperar la cotización duplicada.", 500);
    }
    return duplicated;
  });
}

/**
 * Procesa cotizaciones EMITIDAS cuya fecha_vencimiento ya expiró.
 * Seguro frente a ejecuciones concurrentes (FOR UPDATE ... SKIP LOCKED),
 * registra origen_actor = 'SISTEMA' con usuario_id = NULL y no altera APROBADAS históricas.
 */
export async function procesarVencimientosCotizaciones(
  empresaIdFilter?: number
): Promise<ExpirationProcessResultDto> {
  return executeTxWithConcurrencyRetry(async (client) => {
    const estadoEmitida = await getEstadoByCodigo(client, "EMITIDA");
    const estadoVencida = await getEstadoByCodigo(client, "VENCIDA");

    const params: unknown[] = [estadoEmitida.estado_cotizacion_id];
    let companyFilterSql = "";
    if (empresaIdFilter !== undefined) {
      params.push(empresaIdFilter);
      companyFilterSql = `AND empresa_id = $2`;
    }

    // Sin JOIN para evitar EvalPlanQual en FOR UPDATE ... SKIP LOCKED
    const candidates = await client.query<{
      cotizacion_id: number;
      empresa_id: number;
      estado_cotizacion_id: number;
      codigo_cotizacion: string | null;
      fecha_vencimiento: Date;
    }>(
      `SELECT cotizacion_id, empresa_id, estado_cotizacion_id,
              codigo_cotizacion, fecha_vencimiento
       FROM admin.cotizaciones
       WHERE estado_cotizacion_id = $1
         AND fecha_vencimiento IS NOT NULL
         AND clock_timestamp() > fecha_vencimiento
         ${companyFilterSql}
       ORDER BY cotizacion_id ASC
       FOR UPDATE SKIP LOCKED`,
      params
    );

    const expiredQuoteIds: number[] = [];
    for (const row of candidates.rows) {
      await updateCotizacionEstado(client, {
        cotizacion_id: row.cotizacion_id,
        empresa_id: row.empresa_id,
        estado_nuevo_id: estadoVencida.estado_cotizacion_id,
        usuario_modificacion: null,
      });

      await insertCotizacionHistorial(client, {
        empresa_id: row.empresa_id,
        cotizacion_id: row.cotizacion_id,
        estado_anterior_id: row.estado_cotizacion_id,
        estado_nuevo_id: estadoVencida.estado_cotizacion_id,
        tipo_evento: "VENCIMIENTO_AUTOMATICO",
        origen_actor: "SISTEMA",
        usuario_id: null,
        observaciones: "Cotización marcada como VENCIDA automáticamente al superar su fecha límite de vigencia.",
        metadatos: {
          codigo_cotizacion: row.codigo_cotizacion,
          fecha_vencimiento: row.fecha_vencimiento.toISOString(),
        },
      });

      expiredQuoteIds.push(Number(row.cotizacion_id));
    }

    return {
      processedCount: expiredQuoteIds.length,
      expiredQuoteIds,
    };
  });
}

export async function listarCotizaciones(
  filters: QuoteListFilters
): Promise<QuoteListResponseDto> {
  return listCotizacionesPaginated(filters);
}

export async function obtenerDetalleCotizacion(
  actor: QuoteActorContext,
  cotizacionId: number
): Promise<QuoteDetailDto> {
  const detail = await getCotizacionDetailById(cotizacionId, actor.empresa_id);
  if (!detail) {
    throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
  }
  return detail;
}

export async function obtenerHistorialCotizacion(
  actor: QuoteActorContext,
  cotizacionId: number
): Promise<QuoteHistorialItemDto[]> {
  const items = await getCotizacionHistorialList(cotizacionId, actor.empresa_id);
  if (items === null) {
    throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
  }
  return items;
}

export async function obtenerCatalogosCotizacion(
  actor: QuoteActorContext
): Promise<QuoteCatalogsResponseDto> {
  return getQuoteCatalogsForCompany(actor.empresa_id);
}
