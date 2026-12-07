import { NextRequest, NextResponse } from "next/server";
import { handleQuoteRouteError } from "@/lib/quotes/quoteHttp";
import { authorizeQuoteReportHttpRequest } from "@/lib/quotes/quoteReportPermissions";
import { obtenerResumenReporteCotizaciones } from "@/lib/quotes/quoteReportService";
import { validateQuoteReportFilters } from "@/lib/quotes/quoteReportValidation";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await authorizeQuoteReportHttpRequest(request, "VIEW_REPORT");
    const { searchParams } = new URL(request.url);
    const filters = validateQuoteReportFilters(searchParams, actor.empresa_id);
    const resumen = await obtenerResumenReporteCotizaciones(actor, filters);
    return NextResponse.json({ success: true, ...resumen }, { status: 200 });
  } catch (error) {
    return handleQuoteRouteError("GET /api/cotizaciones/reportes/resumen", error);
  }
}
