import ExcelJS from "exceljs";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { COMPANY_LOGO_BASE64 } from "@/lib/assets/logoBase64";
import { QuoteError } from "./quoteErrors";
import { formatQuoteDateOnlyPdf, formatQuoteMoneyPdf, formatQuotePrintDateTimePdf } from "./quotePdfService";
import type { QuoteReportExportPayload } from "./quoteReportTypes";

const MONEY_NUM_FMT = '"RD$"#,##0.00;("RD$"#,##0.00);"-"';
const INT_NUM_FMT = "#,##0";
/** Límite conservador compatible con respuestas serverless de Vercel (4 MB decimales). */
export const QUOTE_REPORT_PDF_MAX_BYTES = 4_000_000;

interface AutoTablePdfDoc extends jsPDF {
  lastAutoTable?: {
    finalY: number;
  };
}

/**
 * Neutraliza fórmulas peligrosas (CSV/Excel Formula Injection) en celdas de texto provenientes de usuario.
 */
export function sanitizeExcelCellText(value: unknown): string {
  if (value === null || value === undefined) return "—";
  const cleaned = String(value).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  if (!cleaned) return "—";
  if (/^[\s]*[=+\-@\t\r]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

export function sanitizePdfText(value: unknown): string {
  if (value === null || value === undefined) return "—";
  const cleaned = String(value).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim();
  return cleaned || "—";
}

export function buildQuoteReportExportFileName(
  fechaDesde: string,
  fechaHasta: string,
  extension: "xlsx" | "pdf"
): string {
  const safeDesde = fechaDesde.replace(/[^0-9-]/g, "") || "inicio";
  const safeHasta = fechaHasta.replace(/[^0-9-]/g, "") || "fin";
  return `reporte_cotizaciones_${safeDesde}_${safeHasta}.${extension}`;
}

export async function buildQuoteReportExcelBuffer(
  payload: QuoteReportExportPayload
): Promise<Buffer> {
  const { summary, filtersApplied, rows, totals, generatedAtIso } = payload;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Ride Lab ERP";
  workbook.lastModifiedBy = "Ride Lab ERP";
  workbook.created = new Date(generatedAtIso);
  workbook.modified = new Date(generatedAtIso);

  const generatedLabel = formatQuotePrintDateTimePdf(new Date(generatedAtIso));
  const periodoLabel = `${formatQuoteDateOnlyPdf(summary.periodo.fecha_desde)} al ${formatQuoteDateOnlyPdf(summary.periodo.fecha_hasta)} (${summary.periodo.timezone})`;

  // =========================================================================
  // HOJA 1: RESUMEN EJECUTIVO DE INDICADORES Y DISTRIBUCIONES
  // =========================================================================
  const wsRes = workbook.addWorksheet("Resumen", { views: [{ showGridLines: true }] });
  wsRes.columns = [
    { width: 34 },
    { width: 24 },
    { width: 16 },
    { width: 22 },
    { width: 46 },
  ];

  let r = 1;
  wsRes.mergeCells(r, 1, r, 5);
  const banner = wsRes.getCell(r, 1);
  banner.value = `${sanitizeExcelCellText(summary.empresa.nombre_comercial)}  |  RESUMEN DE COTIZACIONES`;
  banner.font = { name: "Arial", size: 13, bold: true, color: { argb: "FFFFFFFF" } };
  banner.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0E1117" } };
  banner.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  wsRes.getRow(r).height = 28;
  r++;

  wsRes.mergeCells(r, 1, r, 5);
  const subBanner = wsRes.getCell(r, 1);
  subBanner.value = `Período consultado: ${periodoLabel}  •  Generado: ${generatedLabel}  •  RNC: ${summary.empresa.rnc || "N/A"}`;
  subBanner.font = { name: "Arial", size: 9, italic: true, color: { argb: "FF475569" } };
  subBanner.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
  subBanner.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  wsRes.getRow(r).height = 19;
  r += 2;

  // Filtros aplicados
  wsRes.getCell(r, 1).value = "FILTROS APLICADOS";
  wsRes.getCell(r, 1).font = { name: "Arial", size: 9, bold: true, color: { argb: "FF047857" } };
  r++;
  for (const flt of filtersApplied) {
    wsRes.getCell(r, 1).value = sanitizeExcelCellText(flt.label);
    wsRes.getCell(r, 1).font = { name: "Arial", size: 8.5, bold: true, color: { argb: "FF334155" } };
    wsRes.mergeCells(r, 2, r, 5);
    wsRes.getCell(r, 2).value = sanitizeExcelCellText(flt.value);
    wsRes.getCell(r, 2).font = { name: "Arial", size: 8.5, color: { argb: "FF1E293B" } };
    r++;
  }
  r++;

  // Notas temporales
  wsRes.getCell(r, 1).value = "CRITERIO TEMPORAL";
  wsRes.getCell(r, 1).font = { name: "Arial", size: 9, bold: true, color: { argb: "FF047857" } };
  r++;
  for (const [k, txt] of [
    ["Población principal", summary.semantica_temporal.criterio_poblacion],
    ["Evolución por eventos", summary.semantica_temporal.criterio_eventos],
    ["Estados vigentes", summary.semantica_temporal.nota_estado_actual],
  ]) {
    wsRes.getCell(r, 1).value = k;
    wsRes.getCell(r, 1).font = { name: "Arial", size: 8, bold: true, color: { argb: "FF475569" } };
    wsRes.mergeCells(r, 2, r, 5);
    wsRes.getCell(r, 2).value = txt;
    wsRes.getCell(r, 2).font = { name: "Arial", size: 8, color: { argb: "FF475569" } };
    wsRes.getCell(r, 2).alignment = { wrapText: true };
    wsRes.getRow(r).height = 24;
    r++;
  }
  r++;

  // Indicadores Principales
  const styleSectionHeader = (title: string, headers: string[]) => {
    wsRes.mergeCells(r, 1, r, headers.length);
    const secCell = wsRes.getCell(r, 1);
    secCell.value = title;
    secCell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FF047857" } };
    wsRes.getRow(r).height = 20;
    r++;

    const hRow = wsRes.getRow(r);
    hRow.height = 20;
    headers.forEach((h, i) => {
      const c = hRow.getCell(i + 1);
      c.value = h;
      c.font = { name: "Arial", size: 8.5, bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
      c.alignment = { vertical: "middle", horizontal: i === 1 ? "right" : "left" };
    });
    r++;
  };

  const k = summary.indicadores_principales;
  styleSectionHeader("INDICADORES PRINCIPALES", ["INDICADOR", "VALOR", "TIPO", "", "DESCRIPCIÓN / ALCANCE"]);
  const mainRows: Array<[string, number, "int" | "money" | "pct", string]> = [
    ["Total de cotizaciones", k.total_cotizaciones, "int", "Cotizaciones registradas en el período dentro de los filtros aplicados."],
    ["Monto cotizado", k.monto_cotizado, "money", "Sumatoria histórica de cotizaciones emitidas no anuladas (excluye borradores)."],
    ["Cotizaciones aprobadas sin convertir", k.cotizaciones_aprobadas_sin_convertir, "int", "Cotizaciones actualmente en estado APROBADA pendientes de conversión."],
    ["Cotizaciones convertidas", k.cotizaciones_convertidas, "int", "Cotizaciones de la población con conversión registrada en Factura u OT."],
    ["Monto convertido", k.monto_convertido, "money", "Importe original cotizado de las cotizaciones convertidas (no representa facturación ni cobros)."],
    ["Tasa de conversión (%)", k.tasa_conversion_porcentaje / 100, "pct", k.tasa_conversion_nota],
  ];

  for (const [lbl, val, fmt, desc] of mainRows) {
    const row = wsRes.getRow(r);
    row.getCell(1).value = lbl;
    row.getCell(1).font = { name: "Arial", size: 9, bold: true, color: { argb: "FF0F172A" } };
    const valCell = row.getCell(2);
    valCell.value = val;
    valCell.font = { name: "Arial", size: 9, bold: true, color: { argb: "FF0F172A" } };
    valCell.alignment = { horizontal: "right" };
    if (fmt === "money") valCell.numFmt = MONEY_NUM_FMT;
    else if (fmt === "int") valCell.numFmt = INT_NUM_FMT;
    else valCell.numFmt = "0.00%";
    row.getCell(3).value = fmt === "money" ? "RD$" : fmt === "pct" ? "%" : "Cantidad";
    wsRes.mergeCells(r, 4, r, 5);
    row.getCell(4).value = desc;
    row.getCell(4).font = { name: "Arial", size: 8, color: { argb: "FF475569" } };
    row.getCell(4).alignment = { wrapText: true };
    row.height = 20;
    r++;
  }
  r++;

  // Indicadores Complementarios
  const c = summary.indicadores_complementarios;
  styleSectionHeader("INDICADORES COMPLEMENTARIOS", ["INDICADOR COMPLEMENTARIO", "CANTIDAD", "", "", "DEFINICIÓN"]);
  const compRows: Array<[string, number, string]> = [
    ["Cotizaciones emitidas (ciclo)", c.emitidas_ciclo, "Cotizaciones de la población que alcanzaron emisión formal."],
    ["Pendientes de aprobación (EMITIDA)", c.pendientes_aprobacion, "Cotizaciones actualmente en estado EMITIDA."],
    ["Aprobadas vigentes", c.aprobadas_vigentes, "Cotizaciones APROBADA cuya vigencia no ha expirado."],
    ["Aprobadas con vigencia vencida", c.aprobadas_vigencia_vencida, "Cotizaciones que conservan estado APROBADA pero expiró fecha_vencimiento."],
    ["Rechazadas", c.rechazadas, "Cotizaciones en estado RECHAZADA."],
    ["Vencidas", c.vencidas, "Cotizaciones en estado VENCIDA."],
    ["Anuladas", c.anuladas, "Cotizaciones en estado ANULADA."],
    ["En borrador", c.borradores, "Cotizaciones en estado BORRADOR (sin emisión)."],
    ["Conversiones a factura directa", c.conversiones_factura_directa, "Conversiones registradas con tipo_conversion = FACTURA."],
    ["Conversiones a orden de trabajo", c.conversiones_orden_trabajo, "Conversiones registradas con tipo_conversion = ORDEN_TRABAJO."],
  ];
  for (const [lbl, val, desc] of compRows) {
    const row = wsRes.getRow(r);
    row.getCell(1).value = lbl;
    row.getCell(1).font = { name: "Arial", size: 8.5, color: { argb: "FF1E293B" } };
    const valCell = row.getCell(2);
    valCell.value = val;
    valCell.numFmt = INT_NUM_FMT;
    valCell.alignment = { horizontal: "right" };
    valCell.font = { name: "Arial", size: 8.5, bold: true };
    wsRes.mergeCells(r, 3, r, 5);
    row.getCell(3).value = desc;
    row.getCell(3).font = { name: "Arial", size: 8, color: { argb: "FF475569" } };
    r++;
  }
  r++;

  // Distribución por Estado
  styleSectionHeader("DISTRIBUCIÓN POR ESTADO (POBLACIÓN SELECCIONADA)", ["ESTADO", "CANTIDAD", "PORCENTAJE", "MONTO TOTAL"]);
  for (const st of summary.distribucion_estados) {
    const row = wsRes.getRow(r);
    row.getCell(1).value = st.nombre;
    row.getCell(2).value = st.cantidad;
    row.getCell(2).numFmt = INT_NUM_FMT;
    row.getCell(2).alignment = { horizontal: "right" };
    row.getCell(3).value = st.porcentaje / 100;
    row.getCell(3).numFmt = "0.00%";
    row.getCell(3).alignment = { horizontal: "right" };
    row.getCell(4).value = st.monto_total;
    row.getCell(4).numFmt = MONEY_NUM_FMT;
    row.getCell(4).alignment = { horizontal: "right" };
    r++;
  }
  r++;

  // Conversiones por Destino
  styleSectionHeader("CONVERSIONES POR DESTINO", ["DESTINO", "CANTIDAD", "PORCENTAJE", "MONTO COTIZADO ORIGINAL"]);
  for (const dst of summary.conversiones_por_destino.items) {
    const row = wsRes.getRow(r);
    row.getCell(1).value = dst.etiqueta;
    row.getCell(2).value = dst.cantidad;
    row.getCell(2).numFmt = INT_NUM_FMT;
    row.getCell(2).alignment = { horizontal: "right" };
    row.getCell(3).value = dst.porcentaje / 100;
    row.getCell(3).numFmt = "0.00%";
    row.getCell(3).alignment = { horizontal: "right" };
    row.getCell(4).value = dst.monto_cotizado_original;
    row.getCell(4).numFmt = MONEY_NUM_FMT;
    row.getCell(4).alignment = { horizontal: "right" };
    r++;
  }
  r++;

  // Evolución Comercial por Eventos
  styleSectionHeader(
    `EVOLUCIÓN COMERCIAL POR EVENTOS (${summary.evolucion_comercial.agrupacion})`,
    ["PERÍODO", "EMITIDAS (EVENTO)", "CONVERTIDAS (EVENTO)", "RANGO"]
  );
  for (const pt of summary.evolucion_comercial.serie) {
    const row = wsRes.getRow(r);
    row.getCell(1).value = pt.etiqueta;
    row.getCell(2).value = pt.emitidas_evento;
    row.getCell(2).numFmt = INT_NUM_FMT;
    row.getCell(2).alignment = { horizontal: "right" };
    row.getCell(3).value = pt.convertidas_evento;
    row.getCell(3).numFmt = INT_NUM_FMT;
    row.getCell(3).alignment = { horizontal: "right" };
    row.getCell(4).value = pt.rango_etiqueta;
    r++;
  }

  // =========================================================================
  // HOJA 2: DETALLE DE COTIZACIONES (CONJUNTO COMPLETO FILTRADO)
  // =========================================================================
  const wsDet = workbook.addWorksheet("Detalle", { views: [{ showGridLines: true }] });
  const detHeaders = [
    "CÓDIGO",
    "FECHA REGISTRO",
    "FECHA EMISIÓN",
    "CLIENTE",
    "TIPO COTIZACIÓN",
    "ESTADO",
    "CONDICIÓN VIGENCIA",
    "FECHA VENCIMIENTO",
    "SUBTOTAL",
    "DESCUENTO",
    "ITBIS",
    "TOTAL",
    "RESPONSABLE",
    "DESTINO CONVERSIÓN",
    "DOC. GENERADO",
  ];

  wsDet.mergeCells(1, 1, 1, detHeaders.length);
  const dBanner = wsDet.getCell(1, 1);
  dBanner.value = `${sanitizeExcelCellText(summary.empresa.nombre_comercial)}  |  DETALLE DE COTIZACIONES (${rows.length} REGISTROS)`;
  dBanner.font = { name: "Arial", size: 12, bold: true, color: { argb: "FFFFFFFF" } };
  dBanner.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0E1117" } };
  dBanner.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  wsDet.getRow(1).height = 26;

  wsDet.mergeCells(2, 1, 2, detHeaders.length);
  const dSub = wsDet.getCell(2, 1);
  dSub.value = `Período: ${periodoLabel}  •  Generado: ${generatedLabel}`;
  dSub.font = { name: "Arial", size: 8.5, italic: true, color: { argb: "FF475569" } };
  dSub.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
  dSub.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  wsDet.getRow(2).height = 18;

  const detHeaderRowIdx = 4;
  const detHeaderRow = wsDet.getRow(detHeaderRowIdx);
  detHeaderRow.height = 22;
  detHeaders.forEach((h, i) => {
    const cell = detHeaderRow.getCell(i + 1);
    cell.value = h;
    cell.font = { name: "Arial", size: 8.5, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
    cell.alignment = {
      vertical: "middle",
      horizontal: i >= 8 && i <= 11 ? "right" : i === 1 || i === 2 || i === 7 ? "center" : "left",
    };
  });

  let detIdx = 5;
  for (let i = 0; i < rows.length; i++) {
    const item = rows[i];
    const er = wsDet.getRow(detIdx);
    er.height = 18;

    const vigenciaLabel =
      item.estado_codigo === "APROBADA" && item.vigencia_expirada
        ? "Vigencia vencida"
        : item.estado_codigo === "APROBADA"
        ? "Vigente"
        : item.vigencia_expirada
        ? "Expirada"
        : "—";

    const docLabel = item.documento_generado_codigo
      ? item.documento_generado_estado === "ANULADA"
        ? `${item.documento_generado_codigo} (Anulada)`
        : item.documento_generado_codigo
      : "—";

    er.getCell(1).value = item.codigo_cotizacion
      ? sanitizeExcelCellText(item.codigo_cotizacion)
      : `Borrador #${item.cotizacion_id}`;
    er.getCell(2).value = formatQuoteDateOnlyPdf(item.fecha_creacion);
    er.getCell(2).alignment = { horizontal: "center" };
    er.getCell(3).value = item.fecha_emision ? formatQuoteDateOnlyPdf(item.fecha_emision) : "—";
    er.getCell(3).alignment = { horizontal: "center" };
    er.getCell(4).value = sanitizeExcelCellText(item.cliente_nombre);
    er.getCell(5).value = item.tipo_cotizacion_label;
    er.getCell(6).value = item.estado_nombre;
    er.getCell(7).value = vigenciaLabel;
    er.getCell(8).value = item.fecha_vencimiento ? formatQuoteDateOnlyPdf(item.fecha_vencimiento) : "—";
    er.getCell(8).alignment = { horizontal: "center" };
    er.getCell(9).value = Number(item.subtotal);
    er.getCell(10).value = Number(item.descuento);
    er.getCell(11).value = Number(item.itbis);
    er.getCell(12).value = Number(item.total);
    er.getCell(13).value = sanitizeExcelCellText(item.usuario_nombre);
    er.getCell(14).value = item.destino_conversion_label;
    er.getCell(15).value = sanitizeExcelCellText(docLabel);

    for (let cIdx = 9; cIdx <= 12; cIdx++) {
      er.getCell(cIdx).numFmt = MONEY_NUM_FMT;
      er.getCell(cIdx).alignment = { horizontal: "right" };
    }
    const isEven = i % 2 === 0;
    for (let cIdx = 1; cIdx <= detHeaders.length; cIdx++) {
      er.getCell(cIdx).font = { name: "Arial", size: 8, color: { argb: "FF1E293B" } };
      if (isEven) {
        er.getCell(cIdx).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
      }
      er.getCell(cIdx).border = { bottom: { style: "thin", color: { argb: "FFE2E8F0" } } };
    }
    detIdx++;
  }

  // Fila de totales
  const totRow = wsDet.getRow(detIdx);
  totRow.height = 20;
  totRow.getCell(1).value = `TOTAL GENERAL (${totals.cantidad})`;
  totRow.getCell(9).value = Number(totals.subtotal);
  totRow.getCell(10).value = Number(totals.descuento);
  totRow.getCell(11).value = Number(totals.itbis);
  totRow.getCell(12).value = Number(totals.total);
  for (let cIdx = 9; cIdx <= 12; cIdx++) {
    totRow.getCell(cIdx).numFmt = MONEY_NUM_FMT;
    totRow.getCell(cIdx).alignment = { horizontal: "right" };
  }
  for (let cIdx = 1; cIdx <= detHeaders.length; cIdx++) {
    totRow.getCell(cIdx).font = { name: "Arial", size: 8.5, bold: true, color: { argb: "FF0F172A" } };
    totRow.getCell(cIdx).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
    totRow.getCell(cIdx).border = {
      top: { style: "thin", color: { argb: "FF94A3B8" } },
      bottom: { style: "double", color: { argb: "FF0F172A" } },
    };
  }

  wsDet.autoFilter = {
    from: { row: detHeaderRowIdx, column: 1 },
    to: { row: detHeaderRowIdx, column: detHeaders.length },
  };

  const widths = [19, 14, 14, 28, 22, 13, 16, 15, 15, 15, 15, 16, 22, 18, 19];
  widths.forEach((w, idx) => {
    wsDet.getColumn(idx + 1).width = w;
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export function buildQuoteReportPdfBuffer(payload: QuoteReportExportPayload): Buffer {
  const { summary, filtersApplied, rows, totals, generatedAtIso } = payload;

  // A4 Landscape (297 x 210 mm) con compresión FlateDecode para mantener tamaño compatible con Vercel
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
    compress: true,
  }) as AutoTablePdfDoc;

  const pageWidth = 297;
  const pageHeight = 210;
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2;
  let y = 11;

  // Logo corporativo
  try {
    if (COMPANY_LOGO_BASE64) {
      doc.addImage(COMPANY_LOGO_BASE64, "PNG", marginX, y, 28, 9.5);
    }
  } catch {
    // Continuar sin logo si falla decodificación
  }

  const titleX = marginX + 32;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  doc.text("RESUMEN DE COTIZACIONES", titleX, y + 4);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  const periodoLabel = `${formatQuoteDateOnlyPdf(summary.periodo.fecha_desde)} al ${formatQuoteDateOnlyPdf(summary.periodo.fecha_hasta)} (${summary.periodo.timezone})`;
  doc.text(
    `Consulta y análisis comercial  |  Período: ${periodoLabel}`,
    titleX,
    y + 8.5
  );

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizePdfText(summary.empresa.nombre_comercial), pageWidth - marginX, y + 3.5, {
    align: "right",
  });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `RNC: ${sanitizePdfText(summary.empresa.rnc)}  |  Generado: ${formatQuotePrintDateTimePdf(new Date(generatedAtIso))}`,
    pageWidth - marginX,
    y + 7.5,
    { align: "right" }
  );

  y += 12.5;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 3;

  // Bloque de filtros aplicados
  const filterStr = filtersApplied.map((f) => `${f.label}: ${sanitizePdfText(f.value)}`).join("  |  ");
  doc.setFontSize(6.8);
  const filterLines = doc.splitTextToSize(`FILTROS: ${filterStr}`, contentWidth - 6) as string[];
  const filterBoxH = Math.max(6.5, filterLines.length * 3.4 + 3);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(marginX, y, contentWidth, filterBoxH, 1.5, 1.5, "F");
  doc.setFont("helvetica", "bold");
  doc.setTextColor(4, 120, 87);
  doc.text(filterLines, marginX + 3, y + 4);
  y += filterBoxH + 3;

  // Tarjetas de los 6 KPIs principales
  const k = summary.indicadores_principales;
  const kpiCards = [
    { label: "TOTAL COTIZACIONES", val: String(k.total_cotizaciones), sub: "Población seleccionada" },
    { label: "MONTO COTIZADO", val: formatQuoteMoneyPdf(k.monto_cotizado), sub: "Emitidas no anuladas" },
    { label: "APROBADAS SIN CONV.", val: String(k.cotizaciones_aprobadas_sin_convertir), sub: "Estado APROBADA" },
    { label: "CONVERTIDAS", val: String(k.cotizaciones_convertidas), sub: "Factura u OT" },
    { label: "MONTO CONVERTIDO", val: formatQuoteMoneyPdf(k.monto_convertido), sub: "Importe original cotizado" },
    { label: "TASA CONVERSIÓN", val: `${k.tasa_conversion_porcentaje.toFixed(2)}%`, sub: `${k.tasa_conversion_numerador}/${k.tasa_conversion_denominador} emitidas` },
  ];

  const cardGap = 2.5;
  const cardW = (contentWidth - cardGap * (kpiCards.length - 1)) / kpiCards.length;
  const cardH = 14;
  kpiCards.forEach((c, idx) => {
    const cx = marginX + idx * (cardW + cardGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.roundedRect(cx, y, cardW, cardH, 1.2, 1.2, "FD");
    doc.setFillColor(4, 120, 87);
    doc.rect(cx, y, 1.2, cardH, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.8);
    doc.setTextColor(100, 116, 139);
    doc.text(c.label, cx + 2.6, y + 3.8);
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    doc.text(c.val, cx + 2.6, y + 8.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(5.5);
    doc.setTextColor(100, 116, 139);
    doc.text(c.sub, cx + 2.6, y + 12.2);
  });
  y += cardH + 2.5;

  // Resumen de indicadores complementarios
  const comp = summary.indicadores_complementarios;
  const compStr =
    `Complementarios: Emitidas ciclo=${comp.emitidas_ciclo}  |  Pend. aprob.=${comp.pendientes_aprobacion}  |  ` +
    `Aprob. vigentes=${comp.aprobadas_vigentes}  |  Aprob. vencidas=${comp.aprobadas_vigencia_vencida}  |  ` +
    `Rechazadas=${comp.rechazadas}  |  Vencidas=${comp.vencidas}  |  Anuladas=${comp.anuladas}  |  ` +
    `Borradores=${comp.borradores}  |  Factura directa=${comp.conversiones_factura_directa}  |  OT=${comp.conversiones_orden_trabajo}`;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.3);
  doc.setTextColor(71, 85, 105);
  doc.text(compStr, marginX, y + 2.8, { maxWidth: contentWidth });
  y += 5.5;

  // Tabla principal de detalle
  const head = [
    [
      "CÓDIGO",
      "REGISTRO",
      "EMISIÓN",
      "CLIENTE",
      "TIPO",
      "ESTADO",
      "VENCIMIENTO",
      "SUBTOTAL",
      "DESC.",
      "ITBIS",
      "TOTAL",
      "RESPONSABLE",
      "DESTINO",
      "DOC. GENERADO",
    ],
  ];

  const body: Array<Array<string | { content: string; colSpan?: number; styles?: Record<string, unknown> }>> = rows.map(
    (item) => {
      const estadoTxt =
        item.estado_codigo === "APROBADA" && item.vigencia_expirada
          ? `${item.estado_nombre} (Vig. venc.)`
          : item.estado_nombre;
      const docTxt = item.documento_generado_codigo
        ? item.documento_generado_estado === "ANULADA"
          ? `${item.documento_generado_codigo} (Anul.)`
          : item.documento_generado_codigo
        : "—";
      return [
        item.codigo_cotizacion ? sanitizePdfText(item.codigo_cotizacion) : `#${item.cotizacion_id}`,
        formatQuoteDateOnlyPdf(item.fecha_creacion),
        item.fecha_emision ? formatQuoteDateOnlyPdf(item.fecha_emision) : "—",
        sanitizePdfText(item.cliente_nombre),
        item.tipo_cotizacion_label,
        estadoTxt,
        item.fecha_vencimiento ? formatQuoteDateOnlyPdf(item.fecha_vencimiento) : "—",
        formatQuoteMoneyPdf(item.subtotal),
        formatQuoteMoneyPdf(item.descuento),
        formatQuoteMoneyPdf(item.itbis),
        formatQuoteMoneyPdf(item.total),
        sanitizePdfText(item.usuario_nombre),
        item.destino_conversion_label,
        sanitizePdfText(docTxt),
      ];
    }
  );

  if (rows.length === 0) {
    body.push([
      {
        content: "No se encontraron cotizaciones para los filtros seleccionados.",
        colSpan: 14,
        styles: { halign: "center", fontStyle: "italic", textColor: [100, 116, 139], cellPadding: 6 },
      },
    ]);
  } else {
    body.push([
      {
        content: `TOTALES (${totals.cantidad} COTIZACIONES)`,
        colSpan: 7,
        styles: {
          fontStyle: "bold",
          fillColor: [226, 232, 240],
          textColor: [15, 23, 42],
          halign: "left",
        },
      },
      { content: formatQuoteMoneyPdf(totals.subtotal), styles: { fontStyle: "bold", fillColor: [226, 232, 240], textColor: [15, 23, 42], halign: "right" } },
      { content: formatQuoteMoneyPdf(totals.descuento), styles: { fontStyle: "bold", fillColor: [226, 232, 240], textColor: [15, 23, 42], halign: "right" } },
      { content: formatQuoteMoneyPdf(totals.itbis), styles: { fontStyle: "bold", fillColor: [226, 232, 240], textColor: [15, 23, 42], halign: "right" } },
      { content: formatQuoteMoneyPdf(totals.total), styles: { fontStyle: "bold", fillColor: [226, 232, 240], textColor: [15, 23, 42], halign: "right" } },
      { content: "", colSpan: 3, styles: { fillColor: [226, 232, 240] } },
    ]);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: 13 },
    tableWidth: contentWidth,
    head,
    body,
    showHead: "everyPage",
    rowPageBreak: "avoid",
    theme: "plain",
    styles: {
      font: "helvetica",
      fontSize: 6.1,
      cellPadding: 1.5,
      lineColor: [226, 232, 240],
      lineWidth: 0.1,
      textColor: [30, 41, 59],
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 6.2,
      cellPadding: 1.8,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 22, halign: "left" },
      1: { cellWidth: 16, halign: "center" },
      2: { cellWidth: 16, halign: "center" },
      3: { cellWidth: 28, halign: "left" },
      4: { cellWidth: 21, halign: "left" },
      5: { cellWidth: 19, halign: "left" },
      6: { cellWidth: 16, halign: "center" },
      7: { cellWidth: 19, halign: "right" },
      8: { cellWidth: 17, halign: "right" },
      9: { cellWidth: 17, halign: "right" },
      10: { cellWidth: 20, halign: "right" },
      11: { cellWidth: 22, halign: "left" },
      12: { cellWidth: 20, halign: "left" },
      13: { cellWidth: 20, halign: "left" },
    },
    didParseCell: (hookData) => {
      if (hookData.section === "head") {
        const idx = hookData.column.index;
        if (idx >= 7 && idx <= 10) hookData.cell.styles.halign = "right";
        else if (idx === 1 || idx === 2 || idx === 6) hookData.cell.styles.halign = "center";
        else hookData.cell.styles.halign = "left";
      }
    },
  });

  // Numeración total real "Página X de Y" en todas las páginas
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Página ${p} de ${totalPages}  |  Ride Lab ERP — Reporte Comercial de Cotizaciones (No Válido como Comprobante Fiscal)`,
      marginX,
      pageHeight - 6
    );
    doc.text(
      `Generado: ${formatQuotePrintDateTimePdf(new Date(generatedAtIso))}`,
      pageWidth - marginX,
      pageHeight - 6,
      { align: "right" }
    );
  }

  const buffer = Buffer.from(doc.output("arraybuffer"));
  if (buffer.byteLength > QUOTE_REPORT_PDF_MAX_BYTES) {
    const sizeMb = (buffer.byteLength / 1_000_000).toFixed(2);
    throw new QuoteError(
      "PAYLOAD_TOO_LARGE",
      `El reporte PDF consolidado (${sizeMb} MB, ${payload.rows.length} registros) supera el límite operativo de 4.00 MB. Reduzca el rango de fechas o los filtros aplicados, o exporte el reporte en formato Excel.`,
      422,
      {
        pdf_bytes: buffer.byteLength,
        max_bytes: QUOTE_REPORT_PDF_MAX_BYTES,
        rows_count: payload.rows.length,
      }
    );
  }
  return buffer;
}
