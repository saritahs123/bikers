import { NextRequest, NextResponse } from "next/server";
import { getQuoteConversionCapabilitiesForUser } from "@/lib/quotes/quoteConversionPermissions";
import { getQuoteDocumentCapabilitiesForUser } from "@/lib/quotes/quoteDocumentPermissions";
import { authorizeQuoteHttpRequest, handleQuoteRouteError } from "@/lib/quotes/quoteHttp";
import { editarCotizacionBorrador, obtenerDetalleCotizacion } from "@/lib/quotes/quoteService";
import { parsePositiveIntId, validateUpdateQuoteInput } from "@/lib/quotes/quoteValidation";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { actor } = await authorizeQuoteHttpRequest(request, "VIEW_DETAIL", "none");
    const { id } = await context.params;
    const cotizacionId = parsePositiveIntId(id, "cotización");

    const [cotizacion, documentCapabilities, conversionCapabilities] = await Promise.all([
      obtenerDetalleCotizacion(actor, cotizacionId),
      getQuoteDocumentCapabilitiesForUser(actor.usuario_id),
      getQuoteConversionCapabilitiesForUser(actor.usuario_id),
    ]);
    return NextResponse.json(
      {
        success: true,
        cotizacion,
        capabilities: actor.capabilities,
        documentCapabilities,
        conversionCapabilities,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleQuoteRouteError("GET /api/cotizaciones/[id]", error);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { actor, body } = await authorizeQuoteHttpRequest(request, "EDIT_DRAFT", "required");
    const { id } = await context.params;
    const cotizacionId = parsePositiveIntId(id, "cotización");
    const input = validateUpdateQuoteInput(body);

    const cotizacion = await editarCotizacionBorrador(actor, cotizacionId, input, {
      req: request,
    });

    return NextResponse.json(
      {
        success: true,
        message: "Borrador de cotización actualizado exitosamente.",
        cotizacion,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleQuoteRouteError("PATCH /api/cotizaciones/[id]", error);
  }
}
