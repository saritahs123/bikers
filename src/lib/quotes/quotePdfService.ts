/**
 * Generador oficial de PDF A4 de Cotizaciones (Fase 06).
 * Estandarizado visualmente sobre el formato vigente de Facturación Estándar A4
 * (generateInvoiceModel1Pdf en src/lib/billing/billingPdfService.ts):
 * - A4 vertical, fondo blanco, márgenes 14mm, ancho útil 182mm
 * - Paleta RideLab RD (#047857, #059669, #1e293b, #64748b, #e2e8f0)
 * - Tipografía Helvetica, rounded cards, tabla con showHead: "everyPage"
 * - Sin costos internos, sin nota_interna, sin NCF/pagos y sin cálculos flotantes nuevos.
 */

import jsPDF, { GState } from "jspdf";
import autoTable from "jspdf-autotable";
import { COMPANY_LOGO_BASE64 } from "@/lib/assets/logoBase64";
import { QuotePdfCompanyData, QuotePdfDocumentData } from "./quotePdfTypes";

interface AutoTableDoc extends jsPDF {
  lastAutoTable?: {
    finalY: number;
  };
}

function sanitizePlainText(val: string | null | undefined): string {
  if (!val) return "";
  return String(val).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim();
}

export function formatQuoteMoneyPdf(val: number | string): string {
  const num = typeof val === "number" ? val : parseFloat(String(val || "0"));
  const safe = Number.isFinite(num) ? num : 0;
  return `RD$ ${safe.toLocaleString("es-DO", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatQuoteDateOnlyPdf(dateStr?: string | null): string {
  if (!dateStr) return "—";
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
      const [y, m, d] = dateStr.trim().split("-");
      return `${d}/${m}/${y}`;
    }
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return String(dateStr);
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Santo_Domingo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(d);
    const m = new Map(parts.map((p) => [p.type, p.value]));
    return `${m.get("day")}/${m.get("month")}/${m.get("year")}`;
  } catch {
    return String(dateStr);
  }
}

export function formatQuotePrintDateTimePdf(d: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Santo_Domingo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }).formatToParts(d);
    const m = new Map(parts.map((p) => [p.type, p.value]));
    return `${m.get("day")}/${m.get("month")}/${m.get("year")} ${m.get("hour")}:${m.get("minute")}:${m.get("second")} ${(m.get("dayPeriod") || "AM").toUpperCase()}`;
  } catch {
    return d.toISOString();
  }
}

export function buildQuotePdfFileName(data: Pick<QuotePdfDocumentData, "estado_codigo" | "codigo_cotizacion">): string {
  if (data.estado_codigo === "BORRADOR" || !data.codigo_cotizacion) {
    return "Cotizacion_Borrador.pdf";
  }
  const cleanCode = String(data.codigo_cotizacion)
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .replace(/-+/g, "-");
  return `Cotizacion_${cleanCode || "Documento"}.pdf`;
}

const LEGACY_DARK_RIDELAB_LOGO_FINGERPRINTS = new Set<string>([
  // Logotipo JPEG con fondo negro almacenado en admin.empresa para RideLab
  "76467|data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgA|o5o9wK1FWf7LvP+fSf/v23+FH9l3n/AD|UBcKKKKAuFFFFAXCiiigLhRRRQFz/9k=",
  // public/ridelab-logo-dark.png (subtítulo blanco diseñado para fondo oscuro)
  "102622|data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAA5|7AHLMs+uDUA5whoPBrA+V6/tpf3YM+wV|/wOf2BSmJs9kpgAAAABJRU5ErkJggg==",
]);

function getLogoFingerprint(dataUri: string): string {
  const trimmed = dataUri.trim();
  const mid = Math.floor(trimmed.length / 2);
  return `${trimmed.length}|${trimmed.slice(0, 48)}|${trimmed.slice(mid, mid + 32)}|${trimmed.slice(-32)}`;
}

function extractImageFormat(dataUri: string): "PNG" | "JPEG" {
  return dataUri.toLowerCase().startsWith("data:image/png") ? "PNG" : "JPEG";
}

/**
 * Resuelve el logotipo adecuado para fondo blanco A4 manteniendo soporte multiempresa:
 * si la empresa utiliza la variante oscura de RideLab (JPEG con fondo negro o PNG oscuro),
 * emplea el PNG oficial transparente para documentos claros (`COMPANY_LOGO_BASE64`).
 */
export function resolveQuotePdfLogo(
  empresa: Pick<QuotePdfCompanyData, "empresa_id" | "nombre_comercial" | "logotipo_data_uri">
): { dataUri: string; isTransparentRideLabAsset: boolean } | null {
  const raw = empresa.logotipo_data_uri?.trim();
  if (!raw) return null;

  const isRideLabBrand =
    empresa.empresa_id === 1 || /\bride\s*lab\b/i.test(empresa.nombre_comercial || "");
  const isJpeg = /^data:image\/(?:jpeg|jpg);base64,/i.test(raw);
  const isLegacyDarkVariant = LEGACY_DARK_RIDELAB_LOGO_FINGERPRINTS.has(getLogoFingerprint(raw));

  if (isLegacyDarkVariant || (isRideLabBrand && isJpeg)) {
    return {
      dataUri: COMPANY_LOGO_BASE64,
      isTransparentRideLabAsset: true,
    };
  }

  return {
    dataUri: raw,
    isTransparentRideLabAsset: raw === COMPANY_LOGO_BASE64,
  };
}

export function generateQuoteA4Pdf(data: QuotePdfDocumentData): jsPDF {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2; // 182mm

  // Paleta oficial idéntica a generateInvoiceModel1Pdf
  const primaryGreen: [number, number, number] = [4, 120, 87]; // #047857
  const brandGreen: [number, number, number] = [5, 150, 105]; // #059669
  const textDark: [number, number, number] = [30, 41, 59]; // #1e293b
  const textGray: [number, number, number] = [100, 116, 139]; // #64748b
  const borderColor: [number, number, number] = [226, 232, 240]; // #e2e8f0

  let currentY = 14;
  const isDraft = data.estado_codigo === "BORRADOR";

  // 1. ENCABEZADO CORPORATIVO (por empresa propietaria; adapta variante oscura a fondo blanco)
  const resolvedLogo = resolveQuotePdfLogo(data.empresa);
  let logoRendered = false;
  if (resolvedLogo) {
    try {
      const logoWidth = resolvedLogo.isTransparentRideLabAsset ? 35 : 32;
      const logoHeight = resolvedLogo.isTransparentRideLabAsset ? 12.2 : 12.9;
      doc.addImage(
        resolvedLogo.dataUri,
        extractImageFormat(resolvedLogo.dataUri),
        marginX,
        currentY - 2,
        logoWidth,
        logoHeight,
        undefined,
        "FAST"
      );
      logoRendered = true;
    } catch {
      logoRendered = false;
    }
  }

  if (!logoRendered) {
    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.text(sanitizePlainText(data.empresa.nombre_comercial) || "EMPRESA", marginX, currentY + 4, {
      maxWidth: 96,
    });
  }

  let compY = logoRendered ? currentY + 15 : currentY + 10;
  if (logoRendered && data.empresa.nombre_comercial) {
    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(sanitizePlainText(data.empresa.nombre_comercial), marginX, compY, { maxWidth: 96 });
    compY += 4.2;
  }

  if (
    data.empresa.razon_social &&
    data.empresa.razon_social.trim().toLowerCase() !==
      data.empresa.nombre_comercial.trim().toLowerCase()
  ) {
    doc.setTextColor(textGray[0], textGray[1], textGray[2]);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.text(sanitizePlainText(data.empresa.razon_social), marginX, compY, { maxWidth: 96 });
    compY += 3.8;
  }

  doc.setTextColor(textGray[0], textGray[1], textGray[2]);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);

  const companyLines = [
    data.empresa.direccion ? `Dirección: ${sanitizePlainText(data.empresa.direccion)}` : null,
    data.empresa.telefono ? `Teléfono: ${sanitizePlainText(data.empresa.telefono)}` : null,
    data.empresa.correo ? `Correo: ${sanitizePlainText(data.empresa.correo)}` : null,
    data.empresa.rnc ? `RNC: ${sanitizePlainText(data.empresa.rnc)}` : null,
    data.empresa.pagina_web ? `Web: ${sanitizePlainText(data.empresa.pagina_web)}` : null,
  ].filter(Boolean) as string[];

  companyLines.forEach((line) => {
    const wrapped = doc.splitTextToSize(line, 96) as string[];
    wrapped.forEach((wLine) => {
      doc.text(wLine, marginX, compY);
      compY += 3.9;
    });
  });

  // Header derecho: Título COTIZACIÓN y Metadatos
  doc.setTextColor(primaryGreen[0], primaryGreen[1], primaryGreen[2]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.text("COTIZACIÓN", pageWidth - marginX, currentY + 6, { align: "right" });

  doc.setFontSize(8);
  doc.setTextColor(textDark[0], textDark[1], textDark[2]);
  let metaY = currentY + 13.5;

  const printDateTime = formatQuotePrintDateTimePdf(new Date());
  const codigoMostrar = isDraft
    ? "BORRADOR (Sin emitir)"
    : sanitizePlainText(data.codigo_cotizacion) || "—";
  const emisionMostrar = isDraft
    ? "Pendiente de emisión"
    : formatQuoteDateOnlyPdf(data.fecha_emision);
  const vencimientoMostrar = isDraft
    ? "Pendiente de emisión"
    : `${formatQuoteDateOnlyPdf(data.fecha_vencimiento)}${
        data.estado_codigo === "APROBADA" && data.vigencia_expirada ? " (Expirada)" : ""
      }`;

  const rightMeta = [
    { label: "Cotización:", val: codigoMostrar },
    { label: "Emisión:", val: emisionMostrar },
    { label: "Vencimiento:", val: vencimientoMostrar },
    { label: "Vigencia:", val: `${data.dias_vigencia} días` },
    ...(data.responsable_nombre
      ? [{ label: "Responsable:", val: sanitizePlainText(data.responsable_nombre) }]
      : []),
    { label: "Impresión:", val: printDateTime },
  ];

  rightMeta.forEach((item) => {
    doc.setFont("helvetica", "bold");
    doc.text(item.label, pageWidth - marginX - 72, metaY);
    doc.setFont("helvetica", "normal");
    doc.text(item.val, pageWidth - marginX, metaY, { align: "right" });
    metaY += 4.3;
  });

  // Pill de Estado Comercial (mismo patrón visual de Factura)
  const estadoLabel =
    data.estado_codigo === "APROBADA" && data.vigencia_expirada
      ? "APROBADA (EXPIRADA)"
      : data.estado_codigo;
  const badgeWidth = estadoLabel.length > 12 ? 44 : 34;
  const badgeHeight = 6.2;
  const badgeX = pageWidth - marginX - badgeWidth;
  const badgeY = metaY + 1.0;

  let badgeBg: [number, number, number] = [236, 253, 245];
  let badgeBorder: [number, number, number] = brandGreen;
  let badgeText: [number, number, number] = primaryGreen;

  if (data.estado_codigo === "ANULADA" || data.estado_codigo === "RECHAZADA") {
    badgeBg = [254, 242, 242];
    badgeBorder = [239, 68, 68];
    badgeText = [185, 28, 28];
  } else if (
    data.estado_codigo === "VENCIDA" ||
    (data.estado_codigo === "APROBADA" && data.vigencia_expirada)
  ) {
    badgeBg = [255, 251, 235];
    badgeBorder = [245, 158, 11];
    badgeText = [180, 83, 9];
  } else if (data.estado_codigo === "BORRADOR") {
    badgeBg = [248, 250, 252];
    badgeBorder = [148, 163, 184];
    badgeText = [71, 85, 105];
  }

  doc.setDrawColor(badgeBorder[0], badgeBorder[1], badgeBorder[2]);
  doc.setFillColor(badgeBg[0], badgeBg[1], badgeBg[2]);
  doc.setLineWidth(0.3);
  doc.roundedRect(badgeX, badgeY, badgeWidth, badgeHeight, 1.2, 1.2, "FD");

  doc.setTextColor(badgeText[0], badgeText[1], badgeText[2]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text(estadoLabel, badgeX + badgeWidth / 2, badgeY + 4.3, { align: "center" });

  currentY = Math.max(compY, badgeY + badgeHeight) + 4.5;

  // Banner superior de estado histórico / borrador / anulación
  const drawStatusBanner = (
    text: string,
    border: [number, number, number],
    fill: [number, number, number],
    txt: [number, number, number]
  ) => {
    doc.setDrawColor(border[0], border[1], border[2]);
    doc.setFillColor(fill[0], fill[1], fill[2]);
    doc.setLineWidth(0.45);
    doc.roundedRect(marginX, currentY, contentWidth, 7.6, 1.4, 1.4, "FD");
    doc.setTextColor(txt[0], txt[1], txt[2]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text(text, pageWidth / 2, currentY + 5.0, { align: "center" });
    currentY += 10.5;
  };

  if (data.estado_codigo === "ANULADA") {
    drawStatusBanner(
      "*** COTIZACIÓN ANULADA — DOCUMENTO HISTÓRICO SIN VALIDEZ COMERCIAL ***",
      [239, 68, 68],
      [254, 242, 242],
      [185, 28, 28]
    );
  } else if (data.estado_codigo === "RECHAZADA") {
    drawStatusBanner(
      "COTIZACIÓN RECHAZADA — SOLO CONSULTA HISTÓRICA",
      [239, 68, 68],
      [254, 242, 242],
      [185, 28, 28]
    );
  } else if (data.estado_codigo === "VENCIDA") {
    drawStatusBanner(
      "COTIZACIÓN VENCIDA — FUERA DE PERÍODO DE VIGENCIA",
      [245, 158, 11],
      [255, 251, 235],
      [180, 83, 9]
    );
  } else if (data.estado_codigo === "APROBADA" && data.vigencia_expirada) {
    drawStatusBanner(
      "APROBACIÓN HISTÓRICA CONSERVADA — VIGENCIA COMERCIAL EXPIRADA",
      [245, 158, 11],
      [255, 251, 235],
      [180, 83, 9]
    );
  } else if (data.estado_codigo === "BORRADOR") {
    drawStatusBanner(
      "BORRADOR — NO EMITIDA · NO CONSTITUYE UNA COTIZACIÓN FORMAL",
      [148, 163, 184],
      [248, 250, 252],
      [71, 85, 105]
    );
  } else if (data.estado_codigo === "CONVERTIDA") {
    drawStatusBanner(
      "COTIZACIÓN CONVERTIDA — REGISTRO COMERCIAL HISTÓRICO",
      brandGreen,
      [236, 253, 245],
      primaryGreen
    );
  }

  // Helper de tarjeta redondeada idéntico a Facturación A4
  const drawCardBox = (x: number, y: number, width: number, height: number, title: string) => {
    doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2]);
    doc.setLineWidth(0.3);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y, width, height, 1.5, 1.5, "FD");

    doc.setTextColor(primaryGreen[0], primaryGreen[1], primaryGreen[2]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text(title, x + 4, y + 5.5);

    doc.setDrawColor(brandGreen[0], brandGreen[1], brandGreen[2]);
    doc.setLineWidth(0.6);
    doc.line(x + 4, y + 7.5, x + width - 4, y + 7.5);
  };

  // 2. BLOQUE CLIENTE Y BICICLETA (Sin sección vacía si no hay bicicleta)
  if (data.bicicleta) {
    const colWidth = (contentWidth - 6) / 2;
    const cardHeight = 35;

    drawCardBox(marginX, currentY, colWidth, cardHeight, "COTIZADO A");
    let leftY = currentY + 12;
    const clientFields = [
      { label: "Nombre:", val: sanitizePlainText(data.cliente.nombre_completo) || "Cliente" },
      { label: "Identificación:", val: sanitizePlainText(data.cliente.identificacion) || "No registrada" },
      { label: "Teléfono:", val: sanitizePlainText(data.cliente.telefono) || "No registrado" },
      { label: "Correo:", val: sanitizePlainText(data.cliente.correo) || "No registrado" },
      {
        label: "Dirección:",
        val: data.cliente.direccion
          ? sanitizePlainText(data.cliente.direccion)
          : data.cliente.from_historical_snapshot
          ? "No incluida en snapshot"
          : "No registrada",
      },
    ];

    clientFields.forEach((f) => {
      doc.setTextColor(textGray[0], textGray[1], textGray[2]);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.text(f.label, marginX + 4, leftY);

      doc.setTextColor(textDark[0], textDark[1], textDark[2]);
      doc.setFont("helvetica", "normal");
      doc.text(f.val, marginX + 28, leftY, { maxWidth: colWidth - 32 });
      leftY += 4.5;
    });

    const rightX = marginX + colWidth + 6;
    drawCardBox(rightX, currentY, colWidth, cardHeight, "BICICLETA ASOCIADA");
    let rightCardY = currentY + 12;
    const bikeFields = [
      {
        label: "Marca / Modelo:",
        val:
          [data.bicicleta.marca, data.bicicleta.modelo].filter(Boolean).join(" ") || "Bicicleta",
      },
      {
        label: "Año / Color:",
        val:
          [data.bicicleta.ano, data.bicicleta.color].filter(Boolean).join(" / ") || "—",
      },
      {
        label: "N° Serie:",
        val: sanitizePlainText(data.bicicleta.numero_serie) || "No registrado",
      },
      {
        label: "Código QR:",
        val: sanitizePlainText(data.bicicleta.codigo_qr) || "—",
      },
      {
        label: "Nivel Cliente:",
        val: sanitizePlainText(data.cliente.nivel_cliente_nombre) || "Estándar",
      },
    ];

    bikeFields.forEach((f) => {
      doc.setTextColor(textGray[0], textGray[1], textGray[2]);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.text(f.label, rightX + 4, rightCardY);

      doc.setTextColor(textDark[0], textDark[1], textDark[2]);
      doc.setFont("helvetica", "normal");
      doc.text(f.val, rightX + 29, rightCardY, { maxWidth: colWidth - 33 });
      rightCardY += 4.5;
    });

    currentY += cardHeight + 5;
  } else {
    const cardHeight = 29;
    drawCardBox(marginX, currentY, contentWidth, cardHeight, "COTIZADO A (CLIENTE)");
    const halfWidth = contentWidth / 2;
    let col1Y = currentY + 12;
    let col2Y = currentY + 12;

    const col1 = [
      { label: "Nombre:", val: sanitizePlainText(data.cliente.nombre_completo) || "Cliente" },
      { label: "Identificación:", val: sanitizePlainText(data.cliente.identificacion) || "No registrada" },
      { label: "Teléfono:", val: sanitizePlainText(data.cliente.telefono) || "No registrado" },
    ];
    const col2 = [
      { label: "Correo:", val: sanitizePlainText(data.cliente.correo) || "No registrado" },
      {
        label: "Dirección:",
        val: data.cliente.direccion
          ? sanitizePlainText(data.cliente.direccion)
          : data.cliente.from_historical_snapshot
          ? "No incluida en snapshot"
          : "No registrada",
      },
      {
        label: "Nivel:",
        val: sanitizePlainText(data.cliente.nivel_cliente_nombre) || "Estándar",
      },
    ];

    col1.forEach((f) => {
      doc.setTextColor(textGray[0], textGray[1], textGray[2]);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.text(f.label, marginX + 4, col1Y);

      doc.setTextColor(textDark[0], textDark[1], textDark[2]);
      doc.setFont("helvetica", "normal");
      doc.text(f.val, marginX + 30, col1Y, { maxWidth: halfWidth - 34 });
      col1Y += 4.8;
    });

    col2.forEach((f) => {
      doc.setTextColor(textGray[0], textGray[1], textGray[2]);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.text(f.label, marginX + halfWidth + 4, col2Y);

      doc.setTextColor(textDark[0], textDark[1], textDark[2]);
      doc.setFont("helvetica", "normal");
      doc.text(f.val, marginX + halfWidth + 28, col2Y, { maxWidth: halfWidth - 32 });
      col2Y += 4.8;
    });

    currentY += cardHeight + 5;
  }

  // 3. TABLA DE PARTIDAS (Repetición automática de encabezados por página)
  doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2]);
  doc.setLineWidth(0.3);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(marginX, currentY, contentWidth, 7, 1.2, 1.2, "FD");

  doc.setTextColor(primaryGreen[0], primaryGreen[1], primaryGreen[2]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.text("DETALLE DE LA COTIZACIÓN", marginX + 4, currentY + 5);
  currentY += 7.5;

  const tableBody = (data.lineas || []).map((item) => {
    const tipoLabel = item.tipo_linea === "SERVICIO" ? "Servicio" : "Producto";
    const cantStr = Number(item.cantidad || 0).toFixed(2);
    const descStr =
      Number(item.descuento_total || 0) > 0
        ? `-${formatQuoteMoneyPdf(item.descuento_total)}`
        : "RD$ 0.00";

    return [
      String(item.numero_linea),
      sanitizePlainText(item.codigo) || "—",
      tipoLabel,
      sanitizePlainText(item.descripcion) || "Ítem",
      cantStr,
      formatQuoteMoneyPdf(item.precio_unitario),
      formatQuoteMoneyPdf(item.importe_bruto),
      descStr,
      formatQuoteMoneyPdf(item.subtotal_neto),
    ];
  });

  // Total de anchos de columnas = 182mm exactos (contentWidth)
  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX, top: 14, bottom: 26 },
    showHead: "everyPage",
    rowPageBreak: "avoid",
    theme: "plain",
    head: [["#", "CÓDIGO", "TIPO", "DESCRIPCIÓN", "CANT.", "P. UNIT.", "BRUTO", "DESC.", "NETO"]],
    body:
      tableBody.length > 0
        ? tableBody
        : [["—", "—", "—", "Sin partidas registradas en el borrador", "0.00", "RD$ 0.00", "RD$ 0.00", "RD$ 0.00", "RD$ 0.00"]],
    styles: {
      font: "helvetica",
      fontSize: 7.2,
      textColor: [30, 41, 59],
      cellPadding: { top: 2.3, bottom: 2.3, left: 1.5, right: 1.5 },
      lineWidth: 0.15,
      lineColor: [226, 232, 240],
      valign: "middle",
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [51, 65, 85],
      fontStyle: "bold",
      fontSize: 7.0,
      lineWidth: 0.2,
      lineColor: [226, 232, 240],
      valign: "middle",
    },
    columnStyles: {
      0: { cellWidth: 8, halign: "center" },
      1: { cellWidth: 20, halign: "left", fontSize: 6.5 },
      2: { cellWidth: 16, halign: "center", fontSize: 6.8 },
      3: { cellWidth: 42, halign: "left", overflow: "linebreak" },
      4: { cellWidth: 12, halign: "center" },
      5: { cellWidth: 21, halign: "right" },
      6: { cellWidth: 21, halign: "right" },
      7: { cellWidth: 19, halign: "right" },
      8: { cellWidth: 23, halign: "right", fontStyle: "bold" },
    },
  });

  const finalTableY = ((doc as unknown as AutoTableDoc).lastAutoTable?.finalY || currentY) + 5;
  currentY = finalTableY;

  // 4. PREPARAR RESUMEN MONETARIO + OBSERVACIONES & TÉRMINOS
  const colWidth = (contentWidth - 6) / 2;
  const rightX = marginX + colWidth + 6;
  const t = data.totales;

  const finLines: Array<{ label: string; val: string }> = [
    { label: "Subtotal Bruto", val: formatQuoteMoneyPdf(t.subtotal_bruto) },
  ];

  if (t.descuento_manual > 0) {
    finLines.push({ label: "Descuento Manual", val: `-${formatQuoteMoneyPdf(t.descuento_manual)}` });
  }
  if (t.descuento_servicio > 0) {
    finLines.push({
      label: `Desc. Nivel Servicios (${t.porciento_descuento_servicio}%)`,
      val: `-${formatQuoteMoneyPdf(t.descuento_servicio)}`,
    });
  }
  if (t.descuento_producto > 0) {
    finLines.push({
      label: `Desc. Nivel Productos (${t.porciento_descuento_producto}%)`,
      val: `-${formatQuoteMoneyPdf(t.descuento_producto)}`,
    });
  }
  if (t.descuento_servicio === 0 && t.descuento_producto === 0 && t.descuento_nivel > 0) {
    finLines.push({
      label: "Descuento por Nivel",
      val: `-${formatQuoteMoneyPdf(t.descuento_nivel)}`,
    });
  }
  finLines.push({
    label: "Descuento Total",
    val: t.descuento_total > 0 ? `-${formatQuoteMoneyPdf(t.descuento_total)}` : "RD$ 0.00",
  });
  finLines.push({ label: "Base Imponible", val: formatQuoteMoneyPdf(t.base_imponible) });
  finLines.push({
    label: `ITBIS (${t.porciento_impuesto}%)`,
    val: formatQuoteMoneyPdf(t.impuesto_total),
  });

  const summaryBoxHeight = 16 + finLines.length * 4.5 + 10;

  // Calcular texto de observaciones y términos para evitar recortes o choques
  const obsClean = sanitizePlainText(data.observaciones_cliente);
  const termsClean = sanitizePlainText(data.terminos_condiciones);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  const obsLines = obsClean ? (doc.splitTextToSize(obsClean, colWidth - 8) as string[]) : [];
  const termsLines = termsClean ? (doc.splitTextToSize(termsClean, colWidth - 8) as string[]) : [];

  const leftRequiredHeight =
    14 +
    (obsLines.length > 0 ? 5 + obsLines.length * 3.6 + 3 : 0) +
    (termsLines.length > 0 ? 5 + termsLines.length * 3.6 + 3 : 0) +
    (obsLines.length === 0 && termsLines.length === 0 ? 10 : 0);

  const canFitLeftInline = leftRequiredHeight <= Math.max(summaryBoxHeight, 72);
  const blockHeight = canFitLeftInline
    ? Math.max(summaryBoxHeight, leftRequiredHeight)
    : summaryBoxHeight;

  if (currentY + blockHeight + 18 > pageHeight - 24) {
    doc.addPage();
    currentY = 16;
  }

  // Tarjeta Izquierda: OBSERVACIONES & TÉRMINOS (inline si cabe; si es muy extensa, resumen + paginación completa abajo)
  drawCardBox(marginX, currentY, colWidth, blockHeight, "OBSERVACIONES Y TÉRMINOS");
  let obsY = currentY + 12;

  if (canFitLeftInline) {
    if (obsLines.length > 0) {
      doc.setTextColor(textGray[0], textGray[1], textGray[2]);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.text("OBSERVACIONES PARA EL CLIENTE:", marginX + 4, obsY);
      obsY += 3.8;

      doc.setTextColor(textDark[0], textDark[1], textDark[2]);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.2);
      obsLines.forEach((l) => {
        doc.text(l, marginX + 4, obsY);
        obsY += 3.6;
      });
      obsY += 2.5;
    }

    if (termsLines.length > 0) {
      doc.setTextColor(textGray[0], textGray[1], textGray[2]);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.text("TÉRMINOS Y CONDICIONES:", marginX + 4, obsY);
      obsY += 3.8;

      doc.setTextColor(textDark[0], textDark[1], textDark[2]);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.2);
      termsLines.forEach((l) => {
        doc.text(l, marginX + 4, obsY);
        obsY += 3.6;
      });
    }

    if (obsLines.length === 0 && termsLines.length === 0) {
      doc.setTextColor(textGray[0], textGray[1], textGray[2]);
      doc.setFont("helvetica", "italic");
      doc.setFontSize(7.5);
      doc.text("Sin observaciones ni términos adicionales registrados.", marginX + 4, obsY);
    }
  } else {
    doc.setTextColor(textGray[0], textGray[1], textGray[2]);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7.5);
    doc.text(
      "Debido a su extensión, las observaciones y términos se detallan íntegramente a continuación.",
      marginX + 4,
      obsY,
      { maxWidth: colWidth - 8 }
    );
  }

  // Tarjeta Derecha: RESUMEN FINANCIERO
  drawCardBox(rightX, currentY, colWidth, blockHeight, "RESUMEN FINANCIERO");
  let finY = currentY + 12.5;

  finLines.forEach((item) => {
    doc.setTextColor(textGray[0], textGray[1], textGray[2]);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.text(item.label, rightX + 4, finY);

    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    doc.setFont("helvetica", "bold");
    doc.text(item.val, rightX + colWidth - 4, finY, { align: "right" });
    finY += 4.5;
  });

  doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2]);
  doc.setLineWidth(0.4);
  doc.line(rightX + 4, finY + 0.5, rightX + colWidth - 4, finY + 0.5);

  finY += 5.5;
  doc.setTextColor(primaryGreen[0], primaryGreen[1], primaryGreen[2]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.text("TOTAL COTIZADO", rightX + 4, finY);

  doc.setFontSize(10.5);
  doc.text(formatQuoteMoneyPdf(t.total), rightX + colWidth - 4, finY, { align: "right" });

  currentY += blockHeight + 6;

  // Bloque completo multi-página para observaciones/términos extensos sin truncamiento
  if (!canFitLeftInline) {
    const renderFullWidthTextSection = (heading: string, content: string) => {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      const wrapped = doc.splitTextToSize(content, contentWidth - 8) as string[];
      if (currentY + 20 > pageHeight - 28) {
        doc.addPage();
        currentY = 16;
      }

      doc.setTextColor(primaryGreen[0], primaryGreen[1], primaryGreen[2]);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.text(heading, marginX, currentY);
      currentY += 3;
      doc.setDrawColor(brandGreen[0], brandGreen[1], brandGreen[2]);
      doc.setLineWidth(0.4);
      doc.line(marginX, currentY, marginX + contentWidth, currentY);
      currentY += 5;

      doc.setTextColor(textDark[0], textDark[1], textDark[2]);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      for (const line of wrapped) {
        if (currentY > pageHeight - 28) {
          doc.addPage();
          currentY = 16;
        }
        doc.text(line, marginX, currentY);
        currentY += 3.9;
      }
      currentY += 4;
    };

    if (obsClean) {
      renderFullWidthTextSection("OBSERVACIONES PARA EL CLIENTE", obsClean);
    }
    if (termsClean) {
      renderFullWidthTextSection("TÉRMINOS Y CONDICIONES", termsClean);
    }
  }

  // Aviso comercial obligatorio (Sección 7.8)
  if (currentY + 12 > pageHeight - 24) {
    doc.addPage();
    currentY = 16;
  }
  doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2]);
  doc.setFillColor(248, 250, 252);
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, currentY, contentWidth, 8, 1.2, 1.2, "FD");
  doc.setTextColor(textGray[0], textGray[1], textGray[2]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.2);
  doc.text(
    "Este documento es una propuesta comercial y no constituye una factura ni un comprobante fiscal.",
    pageWidth / 2,
    currentY + 5.1,
    { align: "center" }
  );

  // 5. PIE DE PÁGINA Y MARCAS DE AGUA EN TODAS LAS PÁGINAS
  const totalPages = (
    doc as unknown as { internal: { getNumberOfPages: () => number } }
  ).internal.getNumberOfPages();

  const footerContactParts = [
    data.empresa.telefono ? `Tel: ${sanitizePlainText(data.empresa.telefono)}` : null,
    data.empresa.correo ? `Correo: ${sanitizePlainText(data.empresa.correo)}` : null,
    data.empresa.pagina_web ? sanitizePlainText(data.empresa.pagina_web) : null,
  ].filter(Boolean);
  const footerContactLine = footerContactParts.join(" · ") || "Documento generado electrónicamente";

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    const footerY = pageHeight - 15;

    doc.setDrawColor(brandGreen[0], brandGreen[1], brandGreen[2]);
    doc.setLineWidth(0.3);
    doc.line(marginX, footerY - 3.5, pageWidth - marginX, footerY - 3.5);

    doc.setTextColor(primaryGreen[0], primaryGreen[1], primaryGreen[2]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text(
      `Gracias por confiar en ${sanitizePlainText(data.empresa.nombre_comercial) || "nosotros"}`,
      pageWidth / 2,
      footerY,
      { align: "center" }
    );

    doc.setTextColor(textGray[0], textGray[1], textGray[2]);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.8);
    doc.text(footerContactLine, pageWidth / 2, footerY + 3.5, { align: "center" });
    doc.text(`Página ${i} de ${totalPages}`, pageWidth / 2, footerY + 7.0, { align: "center" });

    // Marca de agua central translúcida por estado (sin ocultar texto de tabla ni importes)
    if (data.estado_codigo === "ANULADA" || data.estado_codigo === "BORRADOR") {
      doc.saveGraphicsState();
      try {
        doc.setGState(new GState({ opacity: 0.16 }));
      } catch {
        // Fallback si el motor no aplica GState
      }
      if (data.estado_codigo === "ANULADA") {
        doc.setTextColor(220, 38, 38);
        doc.setFontSize(54);
        doc.setFont("helvetica", "bold");
        doc.text("ANULADA", pageWidth / 2, pageHeight / 2 + 12, { align: "center", angle: 45 });
      } else {
        doc.setTextColor(100, 116, 139);
        doc.setFontSize(34);
        doc.setFont("helvetica", "bold");
        doc.text("BORRADOR — NO EMITIDA", pageWidth / 2, pageHeight / 2 + 18, {
          align: "center",
          angle: 45,
        });
      }
      doc.restoreGraphicsState();
    }
  }

  return doc;
}

export function generateQuotePdfBuffer(data: QuotePdfDocumentData): {
  buffer: Buffer;
  fileName: string;
  byteLength: number;
} {
  const doc = generateQuoteA4Pdf(data);
  const arrayBuffer = doc.output("arraybuffer");
  const buffer = Buffer.from(arrayBuffer);
  const fileName = buildQuotePdfFileName(data);
  return {
    buffer,
    fileName,
    byteLength: buffer.byteLength,
  };
}
