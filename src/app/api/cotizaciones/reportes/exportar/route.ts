import { NextRequest, NextResponse } from "next/server";
import { handleQuoteRouteError } from "@/lib/quotes/quoteHttp";
import {
  buildQuoteReportExcelBuffer,
  buildQuoteReportExportFileName,
  buildQuoteReportPdfBuffer,
} from "@/lib/quotes/quoteReportExportService";
import { authorizeQuoteReportHttpRequest } from "@/lib/quotes/quoteReportPermissions";
import { generarPayloadExportacionReporte } from "@/lib/quotes/quoteReportService";
import {
  validateExportFormatParam,
  validateQuoteReportFilters,
} from "@/lib/quotes/quoteReportValidation";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await authorizeQuoteReportHttpRequest(request, "EXPORT_REPORT");
    const { searchParams } = new URL(request.url);
    const formato = validateExportFormatParam(searchParams.get("formato"));
    const filters = validateQuoteReportFilters(searchParams, actor.empresa_id);

    const payload = await generarPayloadExportacionReporte(actor, filters);

    if (formato === "excel") {
      const xlsxBuffer = await buildQuoteReportExcelBuffer(payload);
      const fileName = buildQuoteReportExportFileName(
        filters.fecha_desde,
        filters.fecha_hasta,
        "xlsx"
      );
      return new NextResponse(new Uint8Array(xlsxBuffer), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${fileName}"`,
          "Content-Length": String(xlsxBuffer.byteLength),
          "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
          Pragma: "no-cache",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const pdfBuffer = buildQuoteReportPdfBuffer(payload);
    const fileName = buildQuoteReportExportFileName(
      filters.fecha_desde,
      filters.fecha_hasta,
      "pdf"
    );
    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Length": String(pdfBuffer.byteLength),
        "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
        Pragma: "no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return handleQuoteRouteError("GET /api/cotizaciones/reportes/exportar", error);
  }
}
