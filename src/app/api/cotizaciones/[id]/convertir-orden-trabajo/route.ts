import { NextRequest, NextResponse } from "next/server";
import {
  authorizeQuoteConversionHttpRequest,
  extractIdempotencyKey,
  handleQuoteRouteError,
} from "@/lib/quotes/quoteHttp";
import { parsePositiveIntId } from "@/lib/quotes/quoteValidation";
import { validateConvertirOrdenTrabajoPayload } from "@/lib/quotes/quoteConversionValidation";
import { convertirCotizacionOrdenTrabajo } from "@/lib/quotes/quoteConversionService";
import { QuoteError } from "@/lib/quotes/quoteErrors";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { actor, body } = await authorizeQuoteConversionHttpRequest(
      request,
      "CONVERT_TO_WORK_ORDER",
      "optional"
    );
    const { id } = await context.params;
    const cotizacionId = parsePositiveIntId(id, "cotización");

    const normalizedBody = body === undefined ? {} : body;
    if (typeof normalizedBody !== "object" || normalizedBody === null || Array.isArray(normalizedBody)) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        "El cuerpo JSON de conversión a orden de trabajo es inválido.",
        400
      );
    }

    const input = validateConvertirOrdenTrabajoPayload(normalizedBody as Record<string, unknown>);
    const idempotencyKey = extractIdempotencyKey(request);

    const result = await convertirCotizacionOrdenTrabajo(actor, cotizacionId, input, {
      idempotencyKey,
      req: request,
    });

    return NextResponse.json(result, { status: result.replay ? 200 : 201 });
  } catch (error) {
    return handleQuoteRouteError("POST /api/cotizaciones/[id]/convertir-orden-trabajo", error);
  }
}
