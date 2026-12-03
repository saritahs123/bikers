import { NextRequest, NextResponse } from "next/server";
import { authorizeQuoteHttpRequest, handleQuoteRouteError } from "@/lib/quotes/quoteHttp";
import { obtenerHistorialCotizacion } from "@/lib/quotes/quoteService";
import { parsePositiveIntId } from "@/lib/quotes/quoteValidation";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { actor } = await authorizeQuoteHttpRequest(request, "VIEW_HISTORY", "none");
    const { id } = await context.params;
    const cotizacionId = parsePositiveIntId(id, "cotización");

    const historial = await obtenerHistorialCotizacion(actor, cotizacionId);
    return NextResponse.json({ success: true, historial }, { status: 200 });
  } catch (error) {
    return handleQuoteRouteError("GET /api/cotizaciones/[id]/historial", error);
  }
}
