import { NextRequest, NextResponse } from "next/server";
import {
  authorizeQuoteHttpRequest,
  extractIdempotencyKey,
  handleQuoteRouteError,
} from "@/lib/quotes/quoteHttp";
import { emitirCotizacion } from "@/lib/quotes/quoteService";
import { parsePositiveIntId, validateEmitQuoteInput } from "@/lib/quotes/quoteValidation";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { actor, body } = await authorizeQuoteHttpRequest(request, "EMIT", "optional");
    const { id } = await context.params;
    const cotizacionId = parsePositiveIntId(id, "cotización");
    const input = validateEmitQuoteInput(body);
    const idempotencyKey = extractIdempotencyKey(request);

    const cotizacion = await emitirCotizacion(actor, cotizacionId, input, {
      idempotencyKey,
      req: request,
    });

    return NextResponse.json(
      {
        success: true,
        message: "Cotización emitida formalmente exitosamente.",
        cotizacion,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleQuoteRouteError("POST /api/cotizaciones/[id]/emitir", error);
  }
}
