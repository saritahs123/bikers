/**
 * Manejo centralizado de errores del dominio Cotizaciones y mapeo seguro de SQLSTATE PostgreSQL.
 * Nunca expone SQL crudo, nombres internos de infraestructura ni detalles de otras empresas.
 */

export type QuoteErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "COMPANY_ACCESS_DENIED"
  | "MANUAL_DISCOUNT_NOT_AUTHORIZED"
  | "PRICE_OVERRIDE_NOT_AUTHORIZED"
  | "INVALID_ID"
  | "VALIDATION_ERROR"
  | "INVALID_AMOUNT"
  | "NOT_FOUND"
  | "STATE_CONFLICT"
  | "QUOTE_EXPIRED"
  | "CONCURRENCY_CONFLICT"
  | "DUPLICATE_CONFLICT"
  | "INTEGRITY_ERROR"
  | "INTERNAL_ERROR"
  | "ENV_NOT_IDENTIFIED"
  | "EXTERNAL_EMAIL_BLOCKED"
  | "RECIPIENT_OVERRIDE_NOT_AUTHORIZED"
  | "IDEMPOTENCY_KEY_REQUIRED"
  | "PAYLOAD_TOO_LARGE"
  | "EMAIL_OUTCOME_UNCERTAIN"
  | "EMAIL_SEND_FAILED"
  | "EMAIL_PERSISTENCE_REQUIRED"
  | "CONVERSION_INFRA_NOT_READY"
  | "PRECISION_INCOMPATIBLE"
  | "ALREADY_CONVERTED"
  | "INVALID_INVOICE_TYPE"
  | "CLIENT_INACTIVE"
  | "WAREHOUSE_INVALID"
  | "PRODUCT_INACTIVE"
  | "SERVICE_INACTIVE"
  | "STOCK_INSUFICIENTE"
  | "OT_SERVICES_REQUIRED"
  | "BICYCLE_REQUIRED"
  | "BICYCLE_INVALID"
  | "BICYCLE_CLIENT_MISMATCH"
  | "INVALID_STATE"
  | "LOCK_CONTENTION";

export class QuoteError extends Error {
  readonly code: QuoteErrorCode;
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: QuoteErrorCode,
    message: string,
    statusCode: number,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "QuoteError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export interface PgLikeError {
  code?: string;
  message?: string;
  constraint?: string;
}

export function isRetryablePgConcurrencyError(error: unknown): boolean {
  const pgErr = error as PgLikeError | null;
  const code = pgErr?.code;
  return code === "40P01" || code === "40001";
}

export function mapPgErrorToQuoteError(error: unknown): QuoteError {
  if (error instanceof QuoteError) {
    return error;
  }

  const pgErr = error as (PgLikeError & { status?: number }) | null;
  const sqlState = pgErr?.code;
  const rawMessage = String(pgErr?.message || "");

  if (sqlState === "STOCK_INSUFICIENTE" || rawMessage.toLowerCase().includes("existencia insuficiente") || rawMessage.toLowerCase().includes("stock insuficiente")) {
    return new QuoteError(
      "STOCK_INSUFICIENTE",
      rawMessage || "No hay existencia disponible suficiente en el almacén seleccionado.",
      422
    );
  }

  const errName = (error as { name?: string } | null)?.name;
  if (
    errName === "ValidacionInventarioError" ||
    errName === "AlmacenNoEncontradoError" ||
    sqlState === "DECIMALES_NO_PERMITIDOS"
  ) {
    return new QuoteError(
      "VALIDATION_ERROR",
      rawMessage || "La operación incumple una validación de inventario.",
      422
    );
  }
  if (errName === "AccesoDenegadoInventarioError") {
    return new QuoteError(
      "COMPANY_ACCESS_DENIED",
      rawMessage || "Acceso denegado sobre el almacén o recurso de inventario.",
      403
    );
  }

  switch (sqlState) {
    case "55P03":
    case "57014":
      return new QuoteError(
        "LOCK_CONTENTION",
        "La cotización o el inventario se encuentran bloqueados por otra operación concurrente. Intente nuevamente.",
        409
      );
    case "40P01":
      return new QuoteError(
        "CONCURRENCY_CONFLICT",
        "Conflicto de concurrencia temporal al procesar la cotización. Intente nuevamente.",
        409
      );
    case "40001":
      return new QuoteError(
        "CONCURRENCY_CONFLICT",
        "La operación entró en conflicto de serialización con otra transacción simultánea. Intente nuevamente.",
        409
      );
    case "23505":
      return new QuoteError(
        "DUPLICATE_CONFLICT",
        "Ya existe un registro conflictivo con el mismo identificador o código de cotización.",
        409
      );
    case "23503":
      return new QuoteError(
        "INTEGRITY_ERROR",
        "Alguna referencia relacionada (cliente, bicicleta, producto, servicio o almacén) no es válida.",
        422
      );
    case "23514":
      return new QuoteError(
        "INTEGRITY_ERROR",
        "Los valores monetarios o de vigencia incumplen las reglas de consistencia permitidas.",
        422
      );
    case "P0001": {
      if (rawMessage.includes("Transición de estado no permitida") || rawMessage.includes("Inmutabilidad")) {
        return new QuoteError(
          "STATE_CONFLICT",
          "La cotización no admite esta operación en su estado comercial actual.",
          409
        );
      }
      if (rawMessage.includes("vencida")) {
        return new QuoteError(
          "QUOTE_EXPIRED",
          "La cotización ha superado su fecha límite de vigencia.",
          409
        );
      }
      if (rawMessage.includes("al menos una línea")) {
        return new QuoteError(
          "VALIDATION_ERROR",
          "La cotización debe contener al menos una línea de producto o servicio para emitirse.",
          422
        );
      }
      if (rawMessage.includes("Integridad multitenant") || rawMessage.includes("Integridad relacional")) {
        return new QuoteError(
          "INTEGRITY_ERROR",
          "Las entidades seleccionadas no pertenecen a la empresa o cliente autorizado.",
          422
        );
      }
      return new QuoteError(
        "INTEGRITY_ERROR",
        "La operación fue rechazada por las reglas de integridad comercial.",
        422
      );
    }
    case "P0002":
      return new QuoteError(
        "INTEGRITY_ERROR",
        "No se encontró la configuración de numerador activa para la empresa.",
        422
      );
    default:
      return new QuoteError(
        "INTERNAL_ERROR",
        "Error interno procesando la operación de cotización.",
        500
      );
  }
}

export function sanitizeHttpErrorResponse(error: unknown): {
  statusCode: number;
  body: {
    success: false;
    error: QuoteErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
} {
  const mapped = mapPgErrorToQuoteError(error);
  return {
    statusCode: mapped.statusCode,
    body: {
      success: false,
      error: mapped.code,
      message: mapped.message,
      ...(mapped.details ? { details: mapped.details } : {}),
    },
  };
}
