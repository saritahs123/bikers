import { QuoteError } from "./quoteErrors";
import { parseStrictDecimal2Scaled } from "./quoteCalculation";
import {
  EstadoCotizacionCodigo,
  QuoteApproveInputDto,
  QuoteCalculateInputDto,
  QuoteCreateInputDto,
  QuoteEmitInputDto,
  QuoteLineInputDto,
  QuoteListFilters,
  QuoteReasonActionInputDto,
  QuoteUpdateInputDto,
} from "./quoteTypes";

const ALLOWED_ESTADOS = new Set<EstadoCotizacionCodigo>([
  "BORRADOR",
  "EMITIDA",
  "APROBADA",
  "RECHAZADA",
  "VENCIDA",
  "CONVERTIDA",
  "ANULADA",
]);

const ALLOWED_SORT_FIELDS = new Set<QuoteListFilters["sortBy"]>([
  "cotizacion_id",
  "fecha_creacion",
  "fecha_emision",
  "fecha_vencimiento",
  "total",
  "codigo_cotizacion",
]);

const FORBIDDEN_MANIPULATION_FIELDS = [
  "usuario_id",
  "usuario_creacion",
  "usuario_modificacion",
  "codigo_cotizacion",
  "fecha_emision",
  "fecha_vencimiento",
  "estado_cotizacion_id",
  "estado",
  "subtotal_bruto",
  "descuento_nivel",
  "descuento_total",
  "base_imponible",
  "impuesto_total",
  "total",
  "costo_unitario",
  "nivel_cliente_id",
  "porciento_descuento_servicio",
  "porciento_descuento_producto",
  "snapshot_cliente",
  "snapshot_empresa",
  "importe_bruto",
  "subtotal_neto",
];

function ensurePlainObject(body: unknown, label = "cuerpo de la solicitud"): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new QuoteError("VALIDATION_ERROR", `El ${label} debe ser un objeto JSON válido.`, 400);
  }
  return body as Record<string, unknown>;
}

function rejectDisallowedKeys(
  obj: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
  contextLabel: string
): void {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_MANIPULATION_FIELDS.includes(key)) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        `El campo '${key}' es calculado/controlado exclusivamente por el servidor y no puede enviarse en ${contextLabel}.`,
        422
      );
    }
    if (!allowedKeys.has(key)) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        `Campo no reconocido en ${contextLabel}: '${key}'.`,
        422
      );
    }
  }
}

export function parsePositiveIntId(raw: string, entityName = "cotización"): number {
  const trimmed = String(raw || "").trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    throw new QuoteError(
      "INVALID_ID",
      `El identificador de ${entityName} no es válido.`,
      400
    );
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num <= 0 || num > 2147483647) {
    throw new QuoteError(
      "INVALID_ID",
      `El identificador de ${entityName} está fuera de rango válido.`,
      400
    );
  }
  return num;
}

export function parseOptionalEmpresaId(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") {
    return undefined;
  }
  const str = String(raw).trim();
  if (!/^[1-9]\d*$/.test(str)) {
    throw new QuoteError("VALIDATION_ERROR", "El campo empresa_id debe ser un entero positivo.", 422);
  }
  const n = Number(str);
  if (!Number.isSafeInteger(n) || n > 2147483647) {
    throw new QuoteError("VALIDATION_ERROR", "empresa_id fuera de rango.", 422);
  }
  return n;
}

function parseOptionalText(raw: unknown, fieldName: string, maxLen: number): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "string") {
    throw new QuoteError("VALIDATION_ERROR", `El campo ${fieldName} debe ser texto.`, 422);
  }
  const trimmed = raw.trim();
  if (trimmed.length > maxLen) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      `El campo ${fieldName} supera el límite de ${maxLen} caracteres.`,
      422
    );
  }
  return trimmed.length > 0 ? trimmed : null;
}

function parseDiasVigencia(raw: unknown): number {
  if (raw === undefined || raw === null) return 15;
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isInteger(num) || num <= 0 || num > 180) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "Los días de vigencia (dias_vigencia) deben ser un entero entre 1 y 180.",
      422
    );
  }
  return num;
}

function parsePorcientoImpuesto(raw: unknown): number {
  if (raw === undefined || raw === null) return 18;
  parseStrictDecimal2Scaled(raw as number | string, "porciento_impuesto", {
    allowZero: true,
    maxScaled: BigInt(10000),
  });
  return Number(raw);
}

const ALLOWED_LINE_KEYS = new Set([
  "tipo_linea",
  "producto_id",
  "tipo_servicio_id",
  "almacen_id",
  "cantidad",
  "precio_unitario",
  "descuento_manual",
  "orden_visual",
]);

function validateLineInput(rawLine: unknown, index: number): QuoteLineInputDto {
  const obj = ensurePlainObject(rawLine, `lineas[${index}]`);
  rejectDisallowedKeys(obj, ALLOWED_LINE_KEYS, `lineas[${index}]`);

  const tipoLinea = String(obj.tipo_linea || "").trim().toUpperCase();
  if (tipoLinea !== "PRODUCTO" && tipoLinea !== "SERVICIO") {
    throw new QuoteError(
      "VALIDATION_ERROR",
      `lineas[${index}].tipo_linea debe ser PRODUCTO o SERVICIO.`,
      422
    );
  }

  let productoId: number | null = null;
  let tipoServicioId: number | null = null;
  let almacenId: number | null = null;

  if (tipoLinea === "PRODUCTO") {
    if (obj.tipo_servicio_id !== undefined && obj.tipo_servicio_id !== null) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        `lineas[${index}]: una línea PRODUCTO no debe incluir tipo_servicio_id.`,
        422
      );
    }
    productoId = parsePositiveIntId(String(obj.producto_id ?? ""), `producto de línea #${index + 1}`);
    if (obj.almacen_id !== undefined && obj.almacen_id !== null && obj.almacen_id !== "") {
      almacenId = parsePositiveIntId(String(obj.almacen_id), `almacén de línea #${index + 1}`);
    }
  } else {
    if (obj.producto_id !== undefined && obj.producto_id !== null) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        `lineas[${index}]: una línea SERVICIO no debe incluir producto_id.`,
        422
      );
    }
    if (obj.almacen_id !== undefined && obj.almacen_id !== null) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        `lineas[${index}]: una línea SERVICIO no debe incluir almacen_id.`,
        422
      );
    }
    tipoServicioId = parsePositiveIntId(
      String(obj.tipo_servicio_id ?? ""),
      `servicio de línea #${index + 1}`
    );
  }

  if (obj.cantidad === undefined || obj.cantidad === null) {
    throw new QuoteError("VALIDATION_ERROR", `lineas[${index}].cantidad es obligatorio.`, 422);
  }
  parseStrictDecimal2Scaled(obj.cantidad as number | string, `lineas[${index}].cantidad`, {
    allowZero: false,
    maxScaled: BigInt("999999999999"),
  });

  if (obj.precio_unitario !== undefined && obj.precio_unitario !== null) {
    parseStrictDecimal2Scaled(
      obj.precio_unitario as number | string,
      `lineas[${index}].precio_unitario`,
      { allowZero: true }
    );
  }

  if (obj.descuento_manual !== undefined && obj.descuento_manual !== null) {
    parseStrictDecimal2Scaled(
      obj.descuento_manual as number | string,
      `lineas[${index}].descuento_manual`,
      { allowZero: true }
    );
  }

  const ordenVisual =
    obj.orden_visual !== undefined && Number.isInteger(Number(obj.orden_visual))
      ? Number(obj.orden_visual)
      : index + 1;

  return {
    tipo_linea: tipoLinea,
    producto_id: productoId,
    tipo_servicio_id: tipoServicioId,
    almacen_id: almacenId,
    cantidad: obj.cantidad as number | string,
    ...(obj.precio_unitario !== undefined && obj.precio_unitario !== null
      ? { precio_unitario: obj.precio_unitario as number | string }
      : {}),
    ...(obj.descuento_manual !== undefined && obj.descuento_manual !== null
      ? { descuento_manual: obj.descuento_manual as number | string }
      : {}),
    orden_visual: ordenVisual,
  };
}

function validateLinesArray(rawLines: unknown): QuoteLineInputDto[] {
  if (!Array.isArray(rawLines)) {
    throw new QuoteError("VALIDATION_ERROR", "El campo 'lineas' debe ser un arreglo.", 422);
  }
  if (rawLines.length > 200) {
    throw new QuoteError("VALIDATION_ERROR", "Se excede el máximo de 200 líneas por cotización.", 422);
  }
  return rawLines.map((line, i) => validateLineInput(line, i));
}

const ALLOWED_CREATE_KEYS = new Set([
  "empresa_id",
  "cliente_id",
  "bicicleta_id",
  "dias_vigencia",
  "porciento_impuesto",
  "terminos_condiciones",
  "observaciones_cliente",
  "nota_interna",
  "lineas",
]);

export function validateCreateQuoteInput(body: unknown): QuoteCreateInputDto {
  const obj = ensurePlainObject(body);
  rejectDisallowedKeys(obj, ALLOWED_CREATE_KEYS, "creación de cotización");

  const empresaId = parseOptionalEmpresaId(obj.empresa_id);
  const clienteId = parsePositiveIntId(String(obj.cliente_id ?? ""), "cliente");

  let bicicletaId: number | null = null;
  if (obj.bicicleta_id !== undefined && obj.bicicleta_id !== null && obj.bicicleta_id !== "") {
    bicicletaId = parsePositiveIntId(String(obj.bicicleta_id), "bicicleta");
  }

  const lineas = obj.lineas !== undefined ? validateLinesArray(obj.lineas) : [];

  return {
    ...(empresaId !== undefined ? { empresa_id: empresaId } : {}),
    cliente_id: clienteId,
    bicicleta_id: bicicletaId,
    dias_vigencia: parseDiasVigencia(obj.dias_vigencia),
    porciento_impuesto: parsePorcientoImpuesto(obj.porciento_impuesto),
    terminos_condiciones: parseOptionalText(obj.terminos_condiciones, "terminos_condiciones", 4000) ?? null,
    observaciones_cliente: parseOptionalText(obj.observaciones_cliente, "observaciones_cliente", 2000) ?? null,
    nota_interna: parseOptionalText(obj.nota_interna, "nota_interna", 2000) ?? null,
    lineas,
  };
}

const ALLOWED_UPDATE_KEYS = new Set([
  "cliente_id",
  "bicicleta_id",
  "dias_vigencia",
  "porciento_impuesto",
  "terminos_condiciones",
  "observaciones_cliente",
  "nota_interna",
  "lineas",
]);

export function validateUpdateQuoteInput(body: unknown): QuoteUpdateInputDto {
  const obj = ensurePlainObject(body);
  rejectDisallowedKeys(obj, ALLOWED_UPDATE_KEYS, "edición de cotización");

  if (Object.keys(obj).length === 0) {
    throw new QuoteError("VALIDATION_ERROR", "Debe proporcionar al menos un campo a actualizar.", 422);
  }

  const out: QuoteUpdateInputDto = {};

  if (obj.cliente_id !== undefined) {
    out.cliente_id = parsePositiveIntId(String(obj.cliente_id), "cliente");
  }
  if (obj.bicicleta_id !== undefined) {
    out.bicicleta_id =
      obj.bicicleta_id === null || obj.bicicleta_id === ""
        ? null
        : parsePositiveIntId(String(obj.bicicleta_id), "bicicleta");
  }
  if (obj.dias_vigencia !== undefined) {
    out.dias_vigencia = parseDiasVigencia(obj.dias_vigencia);
  }
  if (obj.porciento_impuesto !== undefined) {
    out.porciento_impuesto = parsePorcientoImpuesto(obj.porciento_impuesto);
  }
  if (obj.terminos_condiciones !== undefined) {
    out.terminos_condiciones = parseOptionalText(obj.terminos_condiciones, "terminos_condiciones", 4000);
  }
  if (obj.observaciones_cliente !== undefined) {
    out.observaciones_cliente = parseOptionalText(obj.observaciones_cliente, "observaciones_cliente", 2000);
  }
  if (obj.nota_interna !== undefined) {
    out.nota_interna = parseOptionalText(obj.nota_interna, "nota_interna", 2000);
  }
  if (obj.lineas !== undefined) {
    out.lineas = validateLinesArray(obj.lineas);
  }

  return out;
}

const ALLOWED_CALC_KEYS = new Set(["empresa_id", "cliente_id", "porciento_impuesto", "lineas"]);

export function validateCalculateQuoteInput(body: unknown): QuoteCalculateInputDto {
  const obj = ensurePlainObject(body);
  rejectDisallowedKeys(obj, ALLOWED_CALC_KEYS, "cálculo de cotización");

  const empresaId = parseOptionalEmpresaId(obj.empresa_id);
  const clienteId =
    obj.cliente_id !== undefined && obj.cliente_id !== null && obj.cliente_id !== ""
      ? parsePositiveIntId(String(obj.cliente_id), "cliente")
      : null;

  const lineas = validateLinesArray(obj.lineas);
  if (lineas.length === 0) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "Debe incluir al menos una línea para calcular la cotización.",
      422
    );
  }

  return {
    ...(empresaId !== undefined ? { empresa_id: empresaId } : {}),
    cliente_id: clienteId,
    porciento_impuesto: parsePorcientoImpuesto(obj.porciento_impuesto),
    lineas,
  };
}

export function validateEmitQuoteInput(body: unknown): QuoteEmitInputDto {
  if (body === undefined || body === null) return {};
  const obj = ensurePlainObject(body, "solicitud de emisión");
  rejectDisallowedKeys(obj, new Set(["dias_vigencia", "observaciones"]), "emisión de cotización");
  const out: QuoteEmitInputDto = {};
  if (obj.dias_vigencia !== undefined) {
    out.dias_vigencia = parseDiasVigencia(obj.dias_vigencia);
  }
  if (obj.observaciones !== undefined) {
    out.observaciones = parseOptionalText(obj.observaciones, "observaciones", 1000);
  }
  return out;
}

export function validateApproveQuoteInput(body: unknown): QuoteApproveInputDto {
  if (body === undefined || body === null) return {};
  const obj = ensurePlainObject(body, "solicitud de aprobación");
  rejectDisallowedKeys(obj, new Set(["observaciones"]), "aprobación de cotización");
  return {
    observaciones: parseOptionalText(obj.observaciones, "observaciones", 1000) ?? null,
  };
}

export function validateReasonActionInput(
  body: unknown,
  actionName: "rechazar" | "anular"
): QuoteReasonActionInputDto {
  const obj = ensurePlainObject(body, `solicitud para ${actionName}`);
  rejectDisallowedKeys(obj, new Set(["motivo", "observaciones"]), `acción ${actionName}`);

  const motivo = parseOptionalText(obj.motivo, "motivo", 255);
  if (!motivo || motivo.length < 3) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      `Debe especificar un motivo válido (mínimo 3 caracteres) para ${actionName} la cotización.`,
      422
    );
  }
  return {
    motivo,
    observaciones: parseOptionalText(obj.observaciones, "observaciones", 1000) ?? null,
  };
}

function parseOptionalIsoDate(raw: string | null, fieldName: string): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(trimmed) || Number.isNaN(Date.parse(trimmed))) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      `El filtro de fecha '${fieldName}' no tiene formato ISO válido (YYYY-MM-DD).`,
      422
    );
  }
  return trimmed;
}

export function validateQuoteListFilters(
  searchParams: URLSearchParams,
  empresaId: number
): QuoteListFilters {
  const rawEstado = (searchParams.get("estado") || "").trim().toUpperCase();
  let estado: EstadoCotizacionCodigo | undefined;
  if (rawEstado) {
    if (!ALLOWED_ESTADOS.has(rawEstado as EstadoCotizacionCodigo)) {
      throw new QuoteError("VALIDATION_ERROR", `Estado de filtro inválido: ${rawEstado}.`, 422);
    }
    estado = rawEstado as EstadoCotizacionCodigo;
  }

  const rawClienteId = searchParams.get("cliente_id");
  const cliente_id =
    rawClienteId && rawClienteId.trim()
      ? parsePositiveIntId(rawClienteId, "cliente")
      : undefined;

  const rawUsuarioCreacion = searchParams.get("usuario_creacion");
  const usuario_creacion =
    rawUsuarioCreacion && rawUsuarioCreacion.trim()
      ? parsePositiveIntId(rawUsuarioCreacion, "usuario creador")
      : undefined;

  const pageRaw = Number(searchParams.get("page") || "1");
  const page = Number.isInteger(pageRaw) && pageRaw >= 1 ? Math.min(10000, pageRaw) : 1;

  const limitRaw = Number(searchParams.get("limit") || "20");
  if (!Number.isInteger(limitRaw) || limitRaw < 1) {
    throw new QuoteError("VALIDATION_ERROR", "El parámetro 'limit' debe ser un entero positivo.", 422);
  }
  const limit = Math.min(100, limitRaw);

  const sortByRaw = (searchParams.get("sortBy") || "fecha_creacion").trim() as QuoteListFilters["sortBy"];
  const sortBy = ALLOWED_SORT_FIELDS.has(sortByRaw) ? sortByRaw : "fecha_creacion";
  const sortOrder = (searchParams.get("sortOrder") || "DESC").toUpperCase() === "ASC" ? "ASC" : "DESC";

  const search = (searchParams.get("search") || "").trim().slice(0, 120) || undefined;
  const codigo_cotizacion = (searchParams.get("codigo_cotizacion") || "").trim().slice(0, 50) || undefined;

  return {
    empresa_id: empresaId,
    search,
    codigo_cotizacion,
    cliente_id,
    estado,
    fecha_creacion_desde: parseOptionalIsoDate(searchParams.get("fecha_creacion_desde"), "fecha_creacion_desde"),
    fecha_creacion_hasta: parseOptionalIsoDate(searchParams.get("fecha_creacion_hasta"), "fecha_creacion_hasta"),
    fecha_emision_desde: parseOptionalIsoDate(searchParams.get("fecha_emision_desde"), "fecha_emision_desde"),
    fecha_emision_hasta: parseOptionalIsoDate(searchParams.get("fecha_emision_hasta"), "fecha_emision_hasta"),
    fecha_vencimiento_desde: parseOptionalIsoDate(
      searchParams.get("fecha_vencimiento_desde"),
      "fecha_vencimiento_desde"
    ),
    fecha_vencimiento_hasta: parseOptionalIsoDate(
      searchParams.get("fecha_vencimiento_hasta"),
      "fecha_vencimiento_hasta"
    ),
    usuario_creacion,
    page,
    limit,
    sortBy,
    sortOrder,
  };
}
