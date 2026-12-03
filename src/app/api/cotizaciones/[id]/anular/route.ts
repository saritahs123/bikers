import { NextRequest, NextResponse } from "next/server";
import { authorizeQuoteHttpRequest, handleQuoteRouteError } from "@/lib/quotes/quoteHttp";
import { anularCotizacion } from "@/lib/quotes/quoteService";
import { parsePositiveIntId, validateReasonActionInput } from "@/lib/quotes/quoteValidation";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { actor, body } = await authorizeQuoteHttpRequest(request, "CANCEL", "required");
    const { id } = await context.params;
    const cotizacionId = parsePositiveIntId(id, "cotización");
    const input = validateReasonActionInput(body, "anular");

    const cotizacion = await anularCotizacion(actor, cotizacionId, input, {
      req: request,
    });

    return NextResponse.json(
      {
        success: true,
        message: "Cotización anulada exitosamente.",
        cotizacion,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleQuoteRouteError("POST /api/cotizaciones/[id]/anular", error);
  }
}
