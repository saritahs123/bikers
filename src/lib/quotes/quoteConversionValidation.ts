import { createHash } from "crypto";
import { QuoteError } from "./quoteErrors";
import type {
  ConvertirFacturaInputDto,
  ConvertirOrdenTrabajoInputDto,
  TipoDestinoConversion,
  WarehouseDetailOverrideInput,
} from "./quoteConversionTypes";

const FORBIDDEN_SPOOF_FIELDS = [
  "empresa_id",
  "cliente_id",
  "usuario_id",
  "precio_unitario",
  "descuento",
  "descuento_manual",
  "descuento_nivel",
  "descuento_total",
  "subtotal",
  "subtotal_bruto",
  "subtotal_neto",
  "impuesto",
  "impuesto_total",
  "porciento_impuesto",
  "total",
  "total_factura",
  "total_orden",
  "estado",
  "estado_cotizacion_id",
  "lineas",
];

function assertNoForbiddenFields(raw: Record<string, unknown>, scopeLabel: string): void {
  for (const key of FORBIDDEN_SPOOF_FIELDS) {
    if (key in raw && raw[key] !== undefined) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        `El campo '${key}' no está permitido en ${scopeLabel}; los importes e identidades se toman exclusivamente de la cotización aprobada.`,
        400
      );
    }
  }
}

function parsePositiveInt(val: unknown, label: string): number {
  const num = typeof val === "number" ? val : parseInt(String(val ?? ""), 10);
  if (!Number.isInteger(num) || num <= 0) {
    throw new QuoteError("VALIDATION_ERROR", `${label} debe ser un entero positivo válido.`, 400);
  }
  return num;
}

function parseOptionalPositiveInt(val: unknown, label: string): number | null {
  if (val === undefined || val === null || val === "") {
    return null;
  }
  return parsePositiveInt(val, label);
}

function parseOptionalDateString(val: unknown, label: string): string | null {
  if (val === undefined || val === null || String(val).trim() === "") {
    return null;
  }
  const str = String(val).trim();
  const parsed = new Date(str);
  if (isNaN(parsed.getTime())) {
    throw new QuoteError("VALIDATION_ERROR", `${label} no es una fecha válida.`, 400);
  }
  return str;
}

function parseWarehouseOverrides(raw: unknown): WarehouseDetailOverrideInput[] {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new QuoteError("VALIDATION_ERROR", "almacenes_por_detalle debe ser una lista válida.", 400);
  }
  const seen = new Set<number>();
  const result: WarehouseDetailOverrideInput[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new QuoteError("VALIDATION_ERROR", `Elemento #${i + 1} en almacenes_por_detalle inválido.`, 400);
    }
    const obj = item as Record<string, unknown>;
    const detId = parsePositiveInt(obj.cotizacion_detalle_id, `almacenes_por_detalle[${i}].cotizacion_detalle_id`);
    const almId = parsePositiveInt(obj.almacen_id, `almacenes_por_detalle[${i}].almacen_id`);
    if (seen.has(detId)) {
      throw new QuoteError("VALIDATION_ERROR", `Detalle duplicado (${detId}) en almacenes_por_detalle.`, 400);
    }
    seen.add(detId);
    result.push({ cotizacion_detalle_id: detId, almacen_id: almId });
  }
  return result.sort((a, b) => a.cotizacion_detalle_id - b.cotizacion_detalle_id);
}

export function validateConvertirFacturaPayload(raw: Record<string, unknown>): ConvertirFacturaInputDto {
  assertNoForbiddenFields(raw, "conversión a factura");

  const tipo_factura_id = parsePositiveInt(raw.tipo_factura_id, "tipo_factura_id");
  const condRaw = String(raw.condicion_venta ?? "").trim().toUpperCase();
  if (condRaw !== "CONTADO" && condRaw !== "CREDITO") {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "condicion_venta debe ser estrictamente 'CONTADO' o 'CREDITO'.",
      400
    );
  }
  const condicion_venta = condRaw as "CONTADO" | "CREDITO";
  const fecha_vencimiento = parseOptionalDateString(raw.fecha_vencimiento, "fecha_vencimiento");
  const observacion =
    raw.observacion !== undefined && raw.observacion !== null
      ? String(raw.observacion).trim().slice(0, 1000) || null
      : null;
  const almacenes_por_detalle = parseWarehouseOverrides(raw.almacenes_por_detalle);

  let pago_inicial: ConvertirFacturaInputDto["pago_inicial"] = null;
  if (condicion_venta === "CREDITO") {
    if (raw.pago_inicial !== undefined && raw.pago_inicial !== null) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        "Una factura emitida a crédito no admite pago_inicial.",
        422
      );
    }
  } else {
    if (!raw.pago_inicial || typeof raw.pago_inicial !== "object" || Array.isArray(raw.pago_inicial)) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        "Una factura emitida al contado requiere los datos de pago_inicial.",
        422
      );
    }
    const pObj = raw.pago_inicial as Record<string, unknown>;
    const tipo_pago_id = parsePositiveInt(pObj.tipo_pago_id, "pago_inicial.tipo_pago_id");
    let monto_recibido: number | null = null;
    if (pObj.monto_recibido !== undefined && pObj.monto_recibido !== null && pObj.monto_recibido !== "") {
      const n = Number(pObj.monto_recibido);
      if (!Number.isFinite(n) || n <= 0) {
        throw new QuoteError("VALIDATION_ERROR", "pago_inicial.monto_recibido debe ser mayor a 0.", 422);
      }
      monto_recibido = n;
    }
    pago_inicial = {
      tipo_pago_id,
      monto_recibido,
      referencia:
        pObj.referencia !== undefined && pObj.referencia !== null
          ? String(pObj.referencia).trim().slice(0, 120) || null
          : null,
      observacion:
        pObj.observacion !== undefined && pObj.observacion !== null
          ? String(pObj.observacion).trim().slice(0, 500) || null
          : null,
    };
  }

  return {
    tipo_factura_id,
    condicion_venta,
    fecha_vencimiento,
    observacion,
    almacenes_por_detalle,
    pago_inicial,
  };
}

export function validateConvertirOrdenTrabajoPayload(
  raw: Record<string, unknown>
): ConvertirOrdenTrabajoInputDto {
  assertNoForbiddenFields(raw, "conversión a orden de trabajo");

  const bicicleta_id = parseOptionalPositiveInt(raw.bicicleta_id, "bicicleta_id");
  const prioridad_id = parseOptionalPositiveInt(raw.prioridad_id, "prioridad_id");
  const mecanico_id = parseOptionalPositiveInt(raw.mecanico_id, "mecanico_id");
  const fecha_prometida = parseOptionalDateString(raw.fecha_prometida, "fecha_prometida");
  const observaciones_recepcion =
    raw.observaciones_recepcion !== undefined && raw.observaciones_recepcion !== null
      ? String(raw.observaciones_recepcion).trim().slice(0, 1000) || null
      : null;
  const observacion_interna_ot =
    raw.observacion_interna_ot !== undefined && raw.observacion_interna_ot !== null
      ? String(raw.observacion_interna_ot).trim().slice(0, 1000) || null
      : null;
  const almacenes_por_detalle = parseWarehouseOverrides(raw.almacenes_por_detalle);

  return {
    bicicleta_id,
    prioridad_id,
    mecanico_id,
    fecha_prometida,
    observaciones_recepcion,
    observacion_interna_ot,
    almacenes_por_detalle,
  };
}

function stableSortValue(val: unknown): unknown {
  if (val === undefined) return null;
  if (val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map(stableSortValue);
  const entries = Object.entries(val as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  const out: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    out[k] = stableSortValue(v);
  }
  return out;
}

export function computeConversionPayloadHash(params: {
  cotizacion_id: number;
  tipo_destino: TipoDestinoConversion;
  payload: ConvertirFacturaInputDto | ConvertirOrdenTrabajoInputDto;
}): string {
  const canonical = JSON.stringify(stableSortValue(params));
  return createHash("sha256").update(canonical).digest("hex");
}
