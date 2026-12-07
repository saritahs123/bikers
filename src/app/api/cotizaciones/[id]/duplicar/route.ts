import { NextRequest, NextResponse } from "next/server";
import { authorizeQuoteHttpRequest, handleQuoteRouteError } from "@/lib/quotes/quoteHttp";
import { duplicarCotizacion } from "@/lib/quotes/quoteService";
import { parsePositiveIntId } from "@/lib/quotes/quoteValidation";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { actor } = await authorizeQuoteHttpRequest(request, "DUPLICATE", "none");
    const { id } = await context.params;
    const cotizacionId = parsePositiveIntId(id, "cotización");

    const cotizacion = await duplicarCotizacion(actor, cotizacionId, {
      req: request,
    });

    return NextResponse.json(
      {
        success: true,
        message: "Cotización duplicada en nuevo borrador exitosamente.",
        cotizacion,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleQuoteRouteError("POST /api/cotizaciones/[id]/duplicar", error);
  }
}
