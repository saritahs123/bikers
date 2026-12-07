/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import { QuoteError } from "@/lib/quotes/quoteErrors";
import {
  assertSameOriginRequest,
  MAX_QUOTE_JSON_BODY_BYTES,
} from "@/lib/quotes/quoteHttp";
import {
  authorizeWorkOrderAdjustmentRequest,
  executeWorkOrderCommercialAdjustment,
  getWorkOrderCommercialOverview,
  WorkOrderCommercialAdjustmentError,
} from "@/lib/workshop/workOrderCommercialAdjustmentService";

function parseOrderId(rawId: string): number | null {
  if (!rawId || !/^\d+$/.test(rawId.trim())) return null;
  const num = Number(rawId.trim());
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const ordenTrabajoId = parseOrderId(id);
  if (!ordenTrabajoId) {
    return NextResponse.json(
      { error: "INVALID_ID", message: "Identificador de orden inválido." },
      { status: 400 }
    );
  }

  try {
    const session = await authorizeWorkOrderAdjustmentRequest(false);
    const overview = await getWorkOrderCommercialOverview(
      null,
      ordenTrabajoId,
      session.empresa_id,
      session.usuario_id
    );
    return NextResponse.json({ success: true, data: overview });
  } catch (err: any) {
    if (err instanceof WorkOrderCommercialAdjustmentError) {
      return NextResponse.json(
        { error: err.code, message: err.message, details: err.details },
        { status: err.status }
      );
    }
    console.error("GET /api/taller/ordenes/[id]/ajustes-comerciales error:", err);
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "No se pudo consultar el resumen comercial de la orden." },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const ordenTrabajoId = parseOrderId(id);
  if (!ordenTrabajoId) {
    return NextResponse.json(
      { error: "INVALID_ID", message: "Identificador de orden inválido." },
      { status: 400 }
    );
  }

  try {
    assertSameOriginRequest(req);
  } catch (err) {
    if (err instanceof QuoteError) {
      return NextResponse.json(
        { error: String(err.details?.codigo || err.code), message: err.message, details: err.details },
        { status: err.statusCode }
      );
    }
    throw err;
  }

  let body: any;
  try {
    const contentLengthRaw = req.headers.get("content-length");
    if (contentLengthRaw && /^\d+$/.test(contentLengthRaw.trim())) {
      if (Number(contentLengthRaw.trim()) > MAX_QUOTE_JSON_BODY_BYTES) {
        return NextResponse.json(
          { error: "PAYLOAD_TOO_LARGE", message: `El cuerpo de la solicitud excede el límite permitido (${MAX_QUOTE_JSON_BODY_BYTES} bytes).` },
          { status: 413 }
        );
      }
    }
    const raw = await req.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_QUOTE_JSON_BODY_BYTES) {
      return NextResponse.json(
        { error: "PAYLOAD_TOO_LARGE", message: `El cuerpo de la solicitud excede el límite permitido (${MAX_QUOTE_JSON_BODY_BYTES} bytes).` },
        { status: 413 }
      );
    }
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "El cuerpo JSON de la solicitud es inválido." },
      { status: 400 }
    );
  }

  try {
    const session = await authorizeWorkOrderAdjustmentRequest(true);
    const result = await executeWorkOrderCommercialAdjustment({
      ordenTrabajoId,
      empresaId: session.empresa_id,
      usuarioId: session.usuario_id,
      motivo: body?.motivo,
      ajustes: Array.isArray(body?.ajustes) ? body.ajustes : [],
      sustitucion: body?.sustitucion && typeof body.sustitucion === "object" ? body.sustitucion : null,
      req,
    });

    return NextResponse.json({
      success: true,
      message: "Ajuste comercial supervisado aplicado correctamente.",
      data: result,
    });
  } catch (err: any) {
    if (err instanceof WorkOrderCommercialAdjustmentError) {
      return NextResponse.json(
        { error: err.code, message: err.message, details: err.details },
        { status: err.status }
      );
    }
    console.error("POST /api/taller/ordenes/[id]/ajustes-comerciales error:", err);
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "No se pudo registrar el ajuste comercial supervisado." },
      { status: 500 }
    );
  }
}
