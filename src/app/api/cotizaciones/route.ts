import { NextRequest, NextResponse } from "next/server";
import {
  authorizeQuoteHttpRequest,
  extractIdempotencyKey,
  handleQuoteRouteError,
} from "@/lib/quotes/quoteHttp";
import { crearCotizacionBorrador, listarCotizaciones } from "@/lib/quotes/quoteService";
import { validateCreateQuoteInput, validateQuoteListFilters } from "@/lib/quotes/quoteValidation";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const { actor } = await authorizeQuoteHttpRequest(request, "LIST", "none");
    const { searchParams } = new URL(request.url);
    const filters = validateQuoteListFilters(searchParams, actor.empresa_id);
    const data = await listarCotizaciones(filters);

    return NextResponse.json(
      { success: true, ...data, capabilities: actor.capabilities },
      { status: 200 }
    );
  } catch (error) {
    return handleQuoteRouteError("GET /api/cotizaciones", error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { actor, body } = await authorizeQuoteHttpRequest(request, "CREATE_DRAFT", "required");
    const input = validateCreateQuoteInput(body);
    const idempotencyKey = extractIdempotencyKey(request);

    const cotizacion = await crearCotizacionBorrador(actor, input, {
      idempotencyKey,
      req: request,
    });

    return NextResponse.json(
      {
        success: true,
        message: "Cotización en borrador creada exitosamente.",
        cotizacion,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleQuoteRouteError("POST /api/cotizaciones", error);
  }
}
