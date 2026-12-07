import { NextRequest, NextResponse } from "next/server";
import {
  authorizeQuoteConversionHttpRequest,
  handleQuoteRouteError,
} from "@/lib/quotes/quoteHttp";
import { parsePositiveIntId } from "@/lib/quotes/quoteValidation";
import { consultarResultadoConversion } from "@/lib/quotes/quoteConversionService";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { actor } = await authorizeQuoteConversionHttpRequest(
      request,
      "VIEW_CONVERSION",
      "none"
    );
    const { id } = await context.params;
    const cotizacionId = parsePositiveIntId(id, "cotización");

    const status = await consultarResultadoConversion(actor, cotizacionId);
    return NextResponse.json({ success: true, ...status }, { status: 200 });
  } catch (error) {
    return handleQuoteRouteError("GET /api/cotizaciones/[id]/conversion", error);
  }
}
