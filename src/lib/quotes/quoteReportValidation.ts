import { QuoteError } from "./quoteErrors";
import type { EstadoCotizacionCodigo } from "./quoteTypes";
import type {
  AgrupacionEvolucion,
  DestinoConversionFiltro,
  QuoteReportExportFormat,
  QuoteReportFiltersValidated,
  QuoteReportSortField,
  QuoteReportSortOrder,
  TipoCotizacionFiltro,
} from "./quoteReportTypes";

export const QUOTE_REPORT_TIMEZONE = "America/Santo_Domingo" as const;
export const QUOTE_REPORT_MAX_DAYS_SPAN = 732; // Máximo 2 años calendario por consulta
export const QUOTE_REPORT_MAX_EXPORT_ROWS = 10000;

const ALLOWED_ESTADOS = new Set<EstadoCotizacionCodigo>([
  "BORRADOR",
  "EMITIDA",
  "APROBADA",
  "RECHAZADA",
  "VENCIDA",
  "CONVERTIDA",
  "ANULADA",
]);

const ALLOWED_TIPOS = new Set<TipoCotizacionFiltro>([
  "TODOS",
  "PRODUCTOS",
  "SERVICIOS",
  "PRODUCTOS_Y_SERVICIOS",
]);

const ALLOWED_DESTINOS = new Set<DestinoConversionFiltro>([
  "TODOS",
  "FACTURA_DIRECTA",
  "ORDEN_TRABAJO",
  "SIN_CONVERTIR",
]);

const ALLOWED_SORT_FIELDS = new Set<QuoteReportSortField>([
  "fecha_creacion",
  "fecha_emision",
  "fecha_vencimiento",
  "total",
  "codigo_cotizacion",
  "cliente_nombre",
]);

export function getTodaySantoDomingoIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: QUOTE_REPORT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function getDefaultSantoDomingoMonthRange(): {
  fecha_desde: string;
  fecha_hasta: string;
} {
  const today = getTodaySantoDomingoIso();
  const [year, month] = today.split("-");
  return {
    fecha_desde: `${year}-${month}-01`,
    fecha_hasta: today,
  };
}

function parseStrictCalendarDate(raw: string, fieldLabel: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      `El campo ${fieldLabel} debe tener formato YYYY-MM-DD válido.`,
      422
    );
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (
    utc.getUTCFullYear() !== y ||
    utc.getUTCMonth() !== m - 1 ||
    utc.getUTCDate() !== d
  ) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      `La fecha indicada en ${fieldLabel} (${trimmed}) no existe en el calendario.`,
      422
    );
  }
  return trimmed;
}

export function computeDateSpanDays(fechaDesde: string, fechaHasta: string): number {
  const [y1, m1, d1] = fechaDesde.split("-").map(Number);
  const [y2, m2, d2] = fechaHasta.split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((t2 - t1) / 86_400_000) + 1;
}

export function determineEvolutionGrouping(
  fechaDesde: string,
  fechaHasta: string
): { grouping: AgrupacionEvolucion; daysSpan: number; label: string } {
  const daysSpan = computeDateSpanDays(fechaDesde, fechaHasta);
  if (daysSpan <= 31) {
    return {
      grouping: "DAY",
      daysSpan,
      label: "Agrupación diaria (períodos de hasta 31 días calendario)",
    };
  }
  if (daysSpan <= 180) {
    return {
      grouping: "WEEK",
      daysSpan,
      label: "Agrupación semanal con inicio en lunes (períodos de 32 a 180 días)",
    };
  }
  return {
    grouping: "MONTH",
    daysSpan,
    label: "Agrupación mensual (períodos superiores a 180 días)",
  };
}

function parseOptionalPositiveIntFilter(
  raw: string | null,
  fieldLabel: string
): number | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      `El filtro ${fieldLabel} debe ser un identificador entero positivo.`,
      422
    );
  }
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n > 2147483647) {
    throw new QuoteError("VALIDATION_ERROR", `El filtro ${fieldLabel} está fuera de rango.`, 422);
  }
  return n;
}

export function validateQuoteReportFilters(
  searchParams: URLSearchParams,
  empresaId: number
): QuoteReportFiltersValidated {
  const defaults = getDefaultSantoDomingoMonthRange();

  const rawDesde = searchParams.get("fecha_desde");
  const rawHasta = searchParams.get("fecha_hasta");

  const fecha_desde =
    rawDesde && rawDesde.trim()
      ? parseStrictCalendarDate(rawDesde, "fecha_desde")
      : defaults.fecha_desde;

  const fecha_hasta =
    rawHasta && rawHasta.trim()
      ? parseStrictCalendarDate(rawHasta, "fecha_hasta")
      : defaults.fecha_hasta;

  if (fecha_desde > fecha_hasta) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "La fecha desde no puede ser posterior a la fecha hasta.",
      422
    );
  }

  const daysSpan = computeDateSpanDays(fecha_desde, fecha_hasta);
  if (daysSpan > QUOTE_REPORT_MAX_DAYS_SPAN) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      `El rango máximo permitido por consulta es de ${QUOTE_REPORT_MAX_DAYS_SPAN} días (solicitados: ${daysSpan} días).`,
      422
    );
  }

  const rawEstado = (searchParams.get("estado") || "").trim().toUpperCase();
  if (rawEstado && rawEstado !== "TODOS" && !ALLOWED_ESTADOS.has(rawEstado as EstadoCotizacionCodigo)) {
    throw new QuoteError("VALIDATION_ERROR", "El filtro de estado indicado no es válido.", 422);
  }
  const estado: "" | EstadoCotizacionCodigo =
    rawEstado && rawEstado !== "TODOS" ? (rawEstado as EstadoCotizacionCodigo) : "";

  const rawTipo = (searchParams.get("tipo_cotizacion") || "TODOS").trim().toUpperCase();
  if (!ALLOWED_TIPOS.has(rawTipo as TipoCotizacionFiltro)) {
    throw new QuoteError("VALIDATION_ERROR", "El filtro de tipo de cotización no es válido.", 422);
  }

  const rawDestino = (searchParams.get("destino_conversion") || "TODOS").trim().toUpperCase();
  if (!ALLOWED_DESTINOS.has(rawDestino as DestinoConversionFiltro)) {
    throw new QuoteError("VALIDATION_ERROR", "El filtro de destino de conversión no es válido.", 422);
  }

  const cliente_id = parseOptionalPositiveIntFilter(searchParams.get("cliente_id"), "cliente_id");
  const usuario_id = parseOptionalPositiveIntFilter(searchParams.get("usuario_id"), "usuario_id");

  const rawCodigo = (searchParams.get("codigo") || "").trim();
  if (rawCodigo.length > 64) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "El filtro código de cotización no puede exceder 64 caracteres.",
      422
    );
  }

  const rawPage = searchParams.get("page");
  let page = 1;
  if (rawPage && rawPage.trim()) {
    if (!/^[1-9]\d*$/.test(rawPage.trim())) {
      throw new QuoteError("VALIDATION_ERROR", "El parámetro page debe ser un entero positivo.", 422);
    }
    page = Math.min(10000, Number(rawPage.trim()));
  }

  const rawLimit = searchParams.get("limit");
  let limit = 10;
  if (rawLimit && rawLimit.trim()) {
    if (!/^[1-9]\d*$/.test(rawLimit.trim())) {
      throw new QuoteError("VALIDATION_ERROR", "El parámetro limit debe ser un entero positivo.", 422);
    }
    const parsedLimit = Number(rawLimit.trim());
    if (parsedLimit < 1 || parsedLimit > 100) {
      throw new QuoteError("VALIDATION_ERROR", "El límite por página debe estar entre 1 y 100.", 422);
    }
    limit = parsedLimit;
  }

  const rawSortBy = (searchParams.get("sortBy") || "fecha_creacion").trim();
  if (!ALLOWED_SORT_FIELDS.has(rawSortBy as QuoteReportSortField)) {
    throw new QuoteError("VALIDATION_ERROR", "El campo de ordenamiento solicitado no es válido.", 422);
  }

  const rawSortOrder = (searchParams.get("sortOrder") || "DESC").trim().toUpperCase();
  const sortOrder: QuoteReportSortOrder = rawSortOrder === "ASC" ? "ASC" : "DESC";

  return {
    empresa_id: empresaId,
    fecha_desde,
    fecha_hasta,
    estado,
    cliente_id,
    tipo_cotizacion: rawTipo as TipoCotizacionFiltro,
    usuario_id,
    destino_conversion: rawDestino as DestinoConversionFiltro,
    codigo_cotizacion: rawCodigo,
    page,
    limit,
    sortBy: rawSortBy as QuoteReportSortField,
    sortOrder,
  };
}

export function validateExportFormatParam(raw: string | null): QuoteReportExportFormat {
  const fmt = (raw || "").trim().toLowerCase();
  if (fmt === "excel" || fmt === "xlsx") return "excel";
  if (fmt === "pdf") return "pdf";
  throw new QuoteError(
    "VALIDATION_ERROR",
    "El parámetro formato es obligatorio y debe ser 'excel' o 'pdf'.",
    422
  );
}
