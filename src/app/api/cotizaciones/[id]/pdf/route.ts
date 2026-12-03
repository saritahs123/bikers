import { NextRequest, NextResponse } from "next/server";
import { recordUserActivity } from "@/lib/auditLogger";
import { authorizeQuoteDocumentOperation } from "@/lib/quotes/quoteDocumentPermissions";
import { QuoteError } from "@/lib/quotes/quoteErrors";
import { extractRequestedEmpresaId, handleQuoteRouteError } from "@/lib/quotes/quoteHttp";
import {
  getQuoteDocumentDataById,
  recordQuotePdfAuditEvent,
} from "@/lib/quotes/quotePdfRepository";
import { generateQuotePdfBuffer } from "@/lib/quotes/quotePdfService";
import { PdfDisposition } from "@/lib/quotes/quotePdfTypes";
import { parsePositiveIntId } from "@/lib/quotes/quoteValidation";

export const dynamic = "force-dynamic";

function parseDispositionParam(url: URL): PdfDisposition {
  const raw = url.searchParams.get("disposition");
  if (!raw || raw.trim() === "") return "inline";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "inline" || normalized === "attachment") {
    return normalized;
  }
  throw new QuoteError(
    "VALIDATION_ERROR",
    "El parámetro disposition solo admite 'inline' o 'attachment'.",
    400
  );
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const url = new URL(req.url);
    const rawDisp = url.searchParams.get("disposition");
    const isAttachment = Boolean(rawDisp && rawDisp.trim().toLowerCase() === "attachment");

    // 1. Autorización estricta ANTES de validar parámetros (precedencia 401/403 sobre 400)
    const operation = isAttachment ? "DOWNLOAD_PDF" : "VIEW_PDF";
    const { actor } = await authorizeQuoteDocumentOperation(
      operation,
      extractRequestedEmpresaId(req)
    );

    const disposition = parseDispositionParam(url);

    // 2. Validar parámetro ID y obtener cotización estrictamente acotada por empresa_id
    const { id } = await context.params;
    const cotizacionId = parsePositiveIntId(id, "cotización");

    const docData = await getQuoteDocumentDataById(cotizacionId, actor.empresa_id);
    if (!docData) {
      throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
    }

    // 3. Generar PDF en memoria sin escribir en disco ni URLs públicas
    const { buffer, fileName, byteLength } = generateQuotePdfBuffer(docData);

    // 4. Auditoría no bloqueante (sin modificar estado comercial ni registrar impresión física)
    const tipoEvento = disposition === "attachment" ? "PDF_DESCARGADO" : "PDF_GENERADO";
    await Promise.all([
      recordQuotePdfAuditEvent({
        empresaId: actor.empresa_id,
        cotizacionId: docData.cotizacion_id,
        estadoActualId: docData.estado_cotizacion_id,
        usuarioId: actor.usuario_id,
        tipoEvento,
        observaciones:
          disposition === "attachment"
            ? `Descarga del documento PDF (${fileName}).`
            : `Generación/visualización en línea del documento PDF (${fileName}).`,
        metadatos: {
          disposition,
          file_name: fileName,
          bytes: byteLength,
          estado_codigo: docData.estado_codigo,
        },
      }).catch(() => undefined),
      recordUserActivity({
        userId: actor.usuario_id,
        modulo: "COTIZACIONES",
        evento: disposition === "attachment" ? "COTIZACION_PDF_DESCARGA" : "COTIZACION_PDF_VISTA",
        descripcion: JSON.stringify({
          cotizacion_id: docData.cotizacion_id,
          codigo_cotizacion: docData.codigo_cotizacion,
          empresa_id: actor.empresa_id,
          disposition,
          bytes: byteLength,
        }),
        resultado: "COMPLETADO",
        req,
      }).catch(() => undefined),
    ]);

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${fileName}"`,
        "Content-Length": String(byteLength),
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return handleQuoteRouteError("GET /api/cotizaciones/[id]/pdf", error);
  }
}
