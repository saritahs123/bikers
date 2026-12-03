import { NextRequest, NextResponse } from "next/server";
import { authorizeQuoteDocumentOperation } from "@/lib/quotes/quoteDocumentPermissions";
import { executeQuoteEmailPipeline } from "@/lib/quotes/quoteEmailService";
import { PostgresEmailDeliveryStore } from "@/lib/quotes/quoteEmailStore";
import {
  assertSameOriginRequest,
  extractIdempotencyKey,
  extractRequestedEmpresaId,
  handleQuoteRouteError,
  readOptionalJsonBody,
} from "@/lib/quotes/quoteHttp";
import { parsePositiveIntId } from "@/lib/quotes/quoteValidation";

export const dynamic = "force-dynamic";

/**
 * POST /api/cotizaciones/[id]/email
 * Activa el envío de cotizaciones por correo electrónico usando:
 * - Autorización explícita COTIZACIONES_ENVIAR_CORREO (Migración 052)
 * - Idempotencia distribuida y máquina de estados en PostgresEmailDeliveryStore
 * - Flujo simulado seguro en ambiente aislado local (transporte real bloqueado hasta Fase posterior)
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    assertSameOriginRequest(req);
    // 1. Validar sesión, empresa y permisos ANTES de consumir el cuerpo JSON (precedencia 401/403)
    const initialEmpresaId = extractRequestedEmpresaId(req);
    const initialAuth = await authorizeQuoteDocumentOperation("SEND_EMAIL", initialEmpresaId);

    // 2. Parsear ID, cuerpo e Idempotency-Key
    const { id } = await context.params;
    const cotizacionId = parsePositiveIntId(id, "cotización");
    const rawBody = await readOptionalJsonBody(req);
    const bodyEmpresaId = extractRequestedEmpresaId(req, rawBody);

    // Revalidar alcance multitenant si body incluye empresa_id explícita distinta
    const { actor, docCapabilities } =
      bodyEmpresaId !== undefined && bodyEmpresaId !== initialEmpresaId
        ? await authorizeQuoteDocumentOperation("SEND_EMAIL", bodyEmpresaId)
        : initialAuth;

    const idempotencyKey = extractIdempotencyKey(req);

    // 3. Ejecutar pipeline con adaptador persistente PostgreSQL
    const result = await executeQuoteEmailPipeline({
      actor,
      docCapabilities,
      cotizacionId,
      rawInput: rawBody,
      idempotencyKey,
      deliveryStore: new PostgresEmailDeliveryStore(),
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return handleQuoteRouteError("POST /api/cotizaciones/[id]/email", error);
  }
}
