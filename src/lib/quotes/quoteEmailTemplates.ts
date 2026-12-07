/**
 * Plantillas HTML y Texto Plano para envío comercial de Cotizaciones (Fase 06).
 * Escapa estrictamente cualquier dato dinámico para prevenir inyección HTML/XSS.
 * Nunca incluye nota_interna, costos, márgenes, credenciales ni enlaces no autorizados.
 */

import { formatQuoteDateOnlyPdf, formatQuoteMoneyPdf } from "./quotePdfService";
import { QuotePdfDocumentData } from "./quotePdfTypes";

export function escapeEmailHtml(input: string | null | undefined): string {
  if (!input) return "";
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildDefaultQuoteEmailSubject(data: QuotePdfDocumentData): string {
  const codigo = data.codigo_cotizacion || `Borrador #${data.cotizacion_id}`;
  const empresa = data.empresa.nombre_comercial || "RideLab RD";
  return `Cotización ${codigo} | ${empresa}`.slice(0, 200);
}

export function buildDefaultQuoteEmailMessage(data: QuotePdfDocumentData): string {
  const nombreCliente = data.cliente.nombre_completo || "Cliente";
  const codigo = data.codigo_cotizacion || "—";
  const totalFormateado = formatQuoteMoneyPdf(data.totales.total);
  const fechaVenc = formatQuoteDateOnlyPdf(data.fecha_vencimiento);
  const nombreEmpresa = data.empresa.nombre_comercial || "RideLab RD";

  return [
    `Estimado/a ${nombreCliente}:`,
    "",
    `Adjuntamos la cotización ${codigo}, correspondiente a los productos y servicios solicitados.`,
    "",
    `Total cotizado: ${totalFormateado}`,
    `Fecha de vencimiento: ${fechaVenc}`,
    "",
    "Quedamos a su disposición para cualquier consulta o información adicional.",
    "",
    "Gracias por confiar en nosotros.",
    "",
    "Saludos cordiales,",
    `Equipo de ${nombreEmpresa}.`,
  ].join("\n");
}

export function buildQuoteEmailContent(
  data: QuotePdfDocumentData,
  overrides?: { asunto?: string | null; mensaje?: string | null }
): {
  subject: string;
  textBody: string;
  htmlBody: string;
} {
  const subject =
    overrides?.asunto && overrides.asunto.trim() !== ""
      ? overrides.asunto.trim()
      : buildDefaultQuoteEmailSubject(data);
  const message =
    overrides?.mensaje && overrides.mensaje.trim() !== ""
      ? overrides.mensaje.trim()
      : buildDefaultQuoteEmailMessage(data);

  const codigo = escapeEmailHtml(data.codigo_cotizacion || "—");
  const empresaNombre = escapeEmailHtml(data.empresa.nombre_comercial || "RideLab RD");
  const empresaDir = escapeEmailHtml(data.empresa.direccion);
  const empresaTel = escapeEmailHtml(data.empresa.telefono);
  const empresaEmail = escapeEmailHtml(data.empresa.correo);
  const empresaRnc = escapeEmailHtml(data.empresa.rnc);
  const fechaEmision = escapeEmailHtml(formatQuoteDateOnlyPdf(data.fecha_emision));
  const fechaVencimiento = escapeEmailHtml(formatQuoteDateOnlyPdf(data.fecha_vencimiento));
  const totalFormateado = escapeEmailHtml(formatQuoteMoneyPdf(data.totales.total));
  const mensajeHtml = escapeEmailHtml(message).replace(/\r?\n/g, "<br />");

  // Solo renderiza logotipo si proviene de data URI seguro autorizado de la empresa
  const logoHtml = data.empresa.logotipo_data_uri
    ? `<img src="${escapeEmailHtml(data.empresa.logotipo_data_uri)}" alt="${empresaNombre}" style="max-height:44px; max-width:160px; display:block;" />`
    : `<div style="font-size:18px; font-weight:700; color:#ffffff; letter-spacing:0.3px;">${empresaNombre}</div>`;

  const contactParts = [
    empresaDir ? `Dirección: ${empresaDir}` : "",
    empresaTel ? `Tel.: ${empresaTel}` : "",
    empresaEmail ? `Correo: ${empresaEmail}` : "",
    empresaRnc ? `RNC: ${empresaRnc}` : "",
  ].filter(Boolean);

  const textBody = [
    message,
    "",
    "--------------------------------------------------",
    `Cotización: ${data.codigo_cotizacion || "—"}`,
    `Emisión: ${formatQuoteDateOnlyPdf(data.fecha_emision)}`,
    `Vencimiento: ${formatQuoteDateOnlyPdf(data.fecha_vencimiento)}`,
    `Total Cotizado: ${formatQuoteMoneyPdf(data.totales.total)}`,
    "Este documento es una propuesta comercial y no constituye una factura ni un comprobante fiscal.",
    "",
    `${data.empresa.nombre_comercial}`,
    contactParts.join(" | "),
  ]
    .filter(Boolean)
    .join("\n");

  const htmlBody = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeEmailHtml(subject)}</title>
</head>
<body style="margin:0; padding:0; background-color:#f8fafc; font-family:Arial, Helvetica, sans-serif; color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc; padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px; width:100%; background-color:#ffffff; border:1px solid #e2e8f0; border-radius:10px; overflow:hidden;">
          <tr>
            <td style="background-color:#047857; padding:20px 24px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;">${logoHtml}</td>
                  <td align="right" style="vertical-align:middle; color:#ecfdf5;">
                    <div style="font-size:11px; letter-spacing:1px; text-transform:uppercase; font-weight:700;">Cotización Comercial</div>
                    <div style="font-size:16px; font-weight:700; color:#ffffff; margin-top:2px;">${codigo}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td style="padding:24px;">
              <div style="font-size:14px; line-height:1.65; color:#1e293b;">
                ${mensajeHtml}
              </div>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:20px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="4" style="font-size:13px; color:#334155;">
                      <tr>
                        <td style="color:#64748b; font-weight:700;">Código:</td>
                        <td align="right" style="font-weight:700; color:#0f172a;">${codigo}</td>
                      </tr>
                      <tr>
                        <td style="color:#64748b; font-weight:700;">Fecha de emisión:</td>
                        <td align="right">${fechaEmision}</td>
                      </tr>
                      <tr>
                        <td style="color:#64748b; font-weight:700;">Fecha de vencimiento:</td>
                        <td align="right">${fechaVencimiento}</td>
                      </tr>
                      <tr>
                        <td style="color:#047857; font-weight:700; padding-top:8px; border-top:1px solid #e2e8f0;">Total Cotizado:</td>
                        <td align="right" style="color:#047857; font-size:15px; font-weight:700; padding-top:8px; border-top:1px solid #e2e8f0;">${totalFormateado}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <p style="margin:18px 0 0 0; padding:10px 12px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; font-size:11px; color:#64748b; text-align:center;">
                Este documento es una propuesta comercial y no constituye una factura ni un comprobante fiscal.
              </p>
            </td>
          </tr>

          <tr>
            <td style="background-color:#f1f5f9; padding:16px 24px; border-top:1px solid #e2e8f0; font-size:11px; color:#64748b; text-align:center; line-height:1.5;">
              <div style="font-weight:700; color:#047857; margin-bottom:4px;">${empresaNombre}</div>
              <div>${contactParts.join(" &middot; ")}</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, textBody, htmlBody };
}
