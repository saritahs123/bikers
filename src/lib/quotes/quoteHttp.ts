import { NextRequest, NextResponse } from "next/server";
import { authorizeQuoteOperation } from "./quotePermissions";
import { authorizeQuoteConversionOperation } from "./quoteConversionPermissions";
import type { QuoteConversionOperation } from "./quoteConversionTypes";
import { QuoteError, sanitizeHttpErrorResponse } from "./quoteErrors";
import { QuoteActorContext, QuoteOperation } from "./quoteTypes";
import { parseOptionalEmpresaId } from "./quoteValidation";

export const MAX_QUOTE_JSON_BODY_BYTES = 512 * 1024;

const MUTATING_HTTP_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function buildAllowedRequestHosts(request: NextRequest): Set<string> {
  const allowed = new Set<string>();
  const addCandidate = (raw: string | null | undefined) => {
    if (!raw) return;
    const first = raw.split(",")[0]?.trim().toLowerCase();
    if (first) allowed.add(first);
  };
  addCandidate(request.nextUrl?.host);
  addCandidate(request.headers.get("host"));
  addCandidate(request.headers.get("x-forwarded-host"));
  return allowed;
}

/**
 * Mitigación CSRF de defensa en profundidad para mutaciones de Cotizaciones/Taller:
 * valida que cualquier cabecera Origin, Referer o Sec-Fetch-Site provenga del mismo origen.
 */
export function assertSameOriginRequest(request: NextRequest): void {
  if (!MUTATING_HTTP_METHODS.has((request.method || "GET").toUpperCase())) {
    return;
  }

  const secFetchSite = (request.headers.get("sec-fetch-site") || "").trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    throw new QuoteError(
      "FORBIDDEN",
      "Solicitud bloqueada por política de seguridad de origen cruzado (CSRF).",
      403,
      { codigo: "CSRF_ORIGIN_DENIED" }
    );
  }

  const allowedHosts = buildAllowedRequestHosts(request);
  const originHeader = request.headers.get("origin");
  if (originHeader !== null) {
    const trimmed = originHeader.trim();
    if (!trimmed || trimmed.toLowerCase() === "null") {
      throw new QuoteError(
        "FORBIDDEN",
        "Encabezado Origin no permitido para esta operación.",
        403,
        { codigo: "CSRF_ORIGIN_DENIED" }
      );
    }
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(trimmed);
    } catch {
      throw new QuoteError(
        "FORBIDDEN",
        "Encabezado Origin inválido para esta operación.",
        403,
        { codigo: "CSRF_ORIGIN_DENIED" }
      );
    }
    if (allowedHosts.size > 0 && !allowedHosts.has(parsedOrigin.host.toLowerCase())) {
      throw new QuoteError(
        "FORBIDDEN",
        "El origen de la solicitud no coincide con el dominio autorizado.",
        403,
        { codigo: "CSRF_ORIGIN_DENIED" }
      );
    }
    return;
  }

  const refererHeader = request.headers.get("referer");
  if (refererHeader !== null && refererHeader.trim() !== "") {
    let parsedReferer: URL;
    try {
      parsedReferer = new URL(refererHeader.trim());
    } catch {
      throw new QuoteError(
        "FORBIDDEN",
        "Encabezado Referer inválido para esta operación.",
        403,
        { codigo: "CSRF_ORIGIN_DENIED" }
      );
    }
    if (allowedHosts.size > 0 && !allowedHosts.has(parsedReferer.host.toLowerCase())) {
      throw new QuoteError(
        "FORBIDDEN",
        "La referencia de la solicitud no coincide con el dominio autorizado.",
        403,
        { codigo: "CSRF_ORIGIN_DENIED" }
      );
    }
  }
}

async function readBoundedRequestText(request: NextRequest): Promise<string> {
  const contentLengthRaw = request.headers.get("content-length");
  if (contentLengthRaw && /^\d+$/.test(contentLengthRaw.trim())) {
    const declaredLength = Number(contentLengthRaw.trim());
    if (declaredLength > MAX_QUOTE_JSON_BODY_BYTES) {
      throw new QuoteError(
        "PAYLOAD_TOO_LARGE",
        `El cuerpo de la solicitud excede el límite máximo permitido (${MAX_QUOTE_JSON_BODY_BYTES} bytes).`,
        413
      );
    }
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_QUOTE_JSON_BODY_BYTES) {
    throw new QuoteError(
      "PAYLOAD_TOO_LARGE",
      `El cuerpo de la solicitud excede el límite máximo permitido (${MAX_QUOTE_JSON_BODY_BYTES} bytes).`,
      413
    );
  }
  return raw;
}

export async function readOptionalJsonBody(request: NextRequest): Promise<unknown> {
  const raw = await readBoundedRequestText(request);
  if (!raw || !raw.trim()) {
    return undefined;
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new QuoteError("VALIDATION_ERROR", "El cuerpo JSON de la solicitud no es válido.", 400);
  }
}

export async function readRequiredJsonBody(request: NextRequest): Promise<unknown> {
  const raw = await readBoundedRequestText(request);
  if (!raw || !raw.trim()) {
    throw new QuoteError("VALIDATION_ERROR", "Se requiere un cuerpo JSON válido.", 400);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new QuoteError("VALIDATION_ERROR", "El cuerpo JSON de la solicitud no es válido.", 400);
  }
}

export function extractRequestedEmpresaId(
  request: NextRequest,
  body?: unknown
): number | undefined {
  const { searchParams } = new URL(request.url);
  const queryEmp = searchParams.get("empresa_id");
  const headerEmp = request.headers.get("x-empresa-id");
  const bodyEmp =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>).empresa_id
      : undefined;

  const qVal = parseOptionalEmpresaId(queryEmp);
  const hVal = parseOptionalEmpresaId(headerEmp);
  const bVal = parseOptionalEmpresaId(bodyEmp);

  const values = [qVal, hVal, bVal].filter((v): v is number => v !== undefined);
  if (values.length === 0) return undefined;
  if (values.some((v) => v !== values[0])) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "Los parámetros de empresa_id proporcionados son inconsistentes entre sí.",
      422
    );
  }
  return values[0];
}

export function extractIdempotencyKey(request: NextRequest): string | null {
  const headerVal = request.headers.get("idempotency-key") || request.headers.get("x-idempotency-key");
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  if (trimmed.length === 0 || trimmed.length > 128) {
    throw new QuoteError("VALIDATION_ERROR", "El encabezado Idempotency-Key no es válido.", 400);
  }
  return trimmed;
}

/**
 * Autentica y autoriza la operación RBAC ANTES de parsear el cuerpo o validar parámetros,
 * garantizando precedencia estricta 401/403 antes de 400/422.
 */
export async function authorizeQuoteHttpRequest(
  request: NextRequest,
  operation: QuoteOperation,
  bodyMode: "none" | "optional" | "required" = "none"
): Promise<{ actor: QuoteActorContext; body: unknown }> {
  assertSameOriginRequest(request);
  const baseActor = await authorizeQuoteOperation(operation);

  let body: unknown;
  if (bodyMode === "required") {
    body = await readRequiredJsonBody(request);
  } else if (bodyMode === "optional") {
    body = await readOptionalJsonBody(request);
  }

  const requestedEmpresaId = extractRequestedEmpresaId(request, body);
  if (requestedEmpresaId !== undefined && requestedEmpresaId !== baseActor.empresa_id) {
    const scopedActor = await authorizeQuoteOperation(operation, requestedEmpresaId);
    return { actor: scopedActor, body };
  }

  return { actor: baseActor, body };
}

export async function authorizeQuoteConversionHttpRequest(
  request: NextRequest,
  operation: QuoteConversionOperation,
  bodyMode: "none" | "optional" | "required" = "none"
): Promise<{ actor: QuoteActorContext; body: unknown }> {
  assertSameOriginRequest(request);
  const baseActor = await authorizeQuoteConversionOperation(operation);

  let body: unknown;
  if (bodyMode === "required") {
    body = await readRequiredJsonBody(request);
  } else if (bodyMode === "optional") {
    body = await readOptionalJsonBody(request);
  }

  const requestedEmpresaId = extractRequestedEmpresaId(request, body);
  if (requestedEmpresaId !== undefined && requestedEmpresaId !== baseActor.empresa_id) {
    const scopedActor = await authorizeQuoteConversionOperation(operation, requestedEmpresaId);
    return { actor: scopedActor, body };
  }

  return { actor: baseActor, body };
}

export function handleQuoteRouteError(contextLabel: string, error: unknown): NextResponse {
  const sanitized = sanitizeHttpErrorResponse(error);
  if (sanitized.statusCode >= 500) {
    console.error(`[${contextLabel}] Error interno:`, error);
  }
  return NextResponse.json(sanitized.body, { status: sanitized.statusCode });
}
