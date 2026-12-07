import { NextRequest, NextResponse } from "next/server";
import { authorizeQuoteHttpRequest, handleQuoteRouteError } from "@/lib/quotes/quoteHttp";
import { obtenerCatalogosCotizacion } from "@/lib/quotes/quoteService";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const { actor } = await authorizeQuoteHttpRequest(request, "VIEW_CATALOGS", "none");
    const catalogos = await obtenerCatalogosCotizacion(actor);

    return NextResponse.json(
      { success: true, ...catalogos, capabilities: actor.capabilities },
      { status: 200 }
    );
  } catch (error) {
    return handleQuoteRouteError("GET /api/cotizaciones/catalogos", error);
  }
}
