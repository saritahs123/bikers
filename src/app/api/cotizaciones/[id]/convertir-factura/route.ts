import { NextRequest, NextResponse } from "next/server";
import {
  authorizeQuoteConversionHttpRequest,
  extractIdempotencyKey,
  handleQuoteRouteError,
} from "@/lib/quotes/quoteHttp";
import { parsePositiveIntId } from "@/lib/quotes/quoteValidation";
import { validateConvertirFacturaPayload } from "@/lib/quotes/quoteConversionValidation";
import { convertirCotizacionFactura } from "@/lib/quotes/quoteConversionService";
import { QuoteError } from "@/lib/quotes/quoteErrors";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { actor, body } = await authorizeQuoteConversionHttpRequest(
      request,
      "CONVERT_TO_INVOICE",
      "required"
    );
    const { id } = await context.params;
    const cotizacionId = parsePositiveIntId(id, "cotización");

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new QuoteError("VALIDATION_ERROR", "El cuerpo JSON de conversión a factura es inválido.", 400);
    }

    const input = validateConvertirFacturaPayload(body as Record<string, unknown>);
    const idempotencyKey = extractIdempotencyKey(request);

    const result = await convertirCotizacionFactura(actor, cotizacionId, input, {
      idempotencyKey,
      req: request,
    });

    return NextResponse.json(result, { status: result.replay ? 200 : 201 });
  } catch (error) {
    return handleQuoteRouteError("POST /api/cotizaciones/[id]/convertir-factura", error);
  }
}
