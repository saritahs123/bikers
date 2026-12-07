/**
 * Utilidades de formateo y mapeo de errores UI para el módulo Cotizaciones.
 */

export interface ApiErrorParsed {
  status: number;
  code: string;
  message: string;
  isAuthExpired: boolean;
  isForbidden: boolean;
  isNotFound: boolean;
  isStateConflict: boolean;
}

const currencyFormatter = new Intl.NumberFormat("es-DO", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatMoneyRD(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return "RD$ 0.00";
  return `RD$ ${currencyFormatter.format(num)}`;
}

export function formatDateTimeRD(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("es-DO", {
    timeZone: "America/Santo_Domingo",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDateRD(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("es-DO", {
    timeZone: "America/Santo_Domingo",
    year: "numeric",
    month: "short",
    day: "2-digit",
  });
}

export function generateIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function parseQuoteApiError(
  status: number,
  payload: Record<string, unknown> | null | undefined
): ApiErrorParsed {
  const code = String(payload?.error || "UNKNOWN_ERROR");
  const rawMessage = typeof payload?.message === "string" ? payload.message : "";

  let fallback = "Ocurrió un error al procesar la solicitud.";
  if (status === 400) fallback = "La solicitud o identificador enviado no es válido.";
  else if (status === 401) fallback = "Tu sesión ha expirado o no es válida. Inicia sesión nuevamente.";
  else if (status === 403) fallback = "No tienes permisos suficientes para realizar esta operación.";
  else if (status === 404) fallback = "La cotización solicitada no existe o no pertenece a esta empresa.";
  else if (status === 409) fallback = "Conflicto de estado comercial o concurrencia. Actualiza la información e intenta de nuevo.";
  else if (status === 422) fallback = "Verifica los datos ingresados en el formulario.";
  else if (status >= 500) fallback = "Error interno controlado del servidor. Intenta nuevamente.";

  return {
    status,
    code,
    message: rawMessage || fallback,
    isAuthExpired: status === 401,
    isForbidden: status === 403,
    isNotFound: status === 404,
    isStateConflict: status === 409,
  };
}
