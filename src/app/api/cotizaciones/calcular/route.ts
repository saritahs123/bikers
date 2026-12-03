import { NextRequest, NextResponse } from "next/server";
import { authorizeQuoteHttpRequest, handleQuoteRouteError } from "@/lib/quotes/quoteHttp";
import { calcularCotizacion } from "@/lib/quotes/quoteService";
import { validateCalculateQuoteInput } from "@/lib/quotes/quoteValidation";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const { actor, body } = await authorizeQuoteHttpRequest(request, "CALCULATE", "required");
    const input = validateCalculateQuoteInput(body);

    const calculo = await calcularCotizacion(actor, input);
    return NextResponse.json({ success: true, ...calculo }, { status: 200 });
  } catch (error) {
    return handleQuoteRouteError("POST /api/cotizaciones/calcular", error);
  }
}
