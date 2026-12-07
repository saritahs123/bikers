import { NextRequest, NextResponse } from "next/server";
import { handleQuoteRouteError } from "@/lib/quotes/quoteHttp";
import { authorizeQuoteReportHttpRequest } from "@/lib/quotes/quoteReportPermissions";
import { obtenerOpcionesReporteCotizaciones } from "@/lib/quotes/quoteReportService";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await authorizeQuoteReportHttpRequest(request, "VIEW_REPORT");
    const opciones = await obtenerOpcionesReporteCotizaciones(actor);
    return NextResponse.json({ success: true, ...opciones }, { status: 200 });
  } catch (error) {
    return handleQuoteRouteError("GET /api/cotizaciones/reportes/filtros", error);
  }
}
