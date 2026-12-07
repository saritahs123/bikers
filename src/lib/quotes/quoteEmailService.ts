/**
 * Servicio de envío comercial de correo electrónico para Cotizaciones (Fase 06).
 * Reutiliza la infraestructura AWS SES de src/lib/email.ts (@aws-sdk/client-ses),
 * aplica validaciones estrictas anti-inyección, política de destinatario único,
 * bloqueo por estado/vigencia, protección por idempotencia persistente y modo simulado seguro.
 */

import crypto from "crypto";
import { SendRawEmailCommand } from "@aws-sdk/client-ses";
import { getSenderEmail, getSESClient } from "@/lib/email";
import { buildQuoteEmailContent } from "./quoteEmailTemplates";
import { QuoteError } from "./quoteErrors";
import { getQuoteDocumentDataById } from "./quotePdfRepository";
import { generateQuotePdfBuffer } from "./quotePdfService";
import {
  QuoteDocumentCapabilities,
  QuoteEmailAttemptStatus,
  QuoteEmailSendInputDto,
  QuoteEmailSendResultDto,
  QuotePdfDocumentData,
} from "./quotePdfTypes";
import { QuoteActorContext } from "./quoteTypes";

export const MAX_QUOTE_EMAIL_PDF_BYTES = 7 * 1024 * 1024; // 7 MB (margen seguro bajo límite 10 MB MIME SES)
export const MAX_QUOTE_EMAIL_MIME_BYTES = 10 * 1024 * 1024; // 10 MB límite MIME completo AWS SES

const ALLOWED_EMAIL_BODY_KEYS = new Set(["destinatario", "asunto", "mensaje"]);

const FORBIDDEN_EMAIL_BODY_KEYS = new Set([
  "remitente",
  "from",
  "sender",
  "empresa_id",
  "pdf",
  "pdf_base64",
  "adjunto",
  "adjuntos",
  "attachments",
  "total",
  "subtotal_bruto",
  "codigo_cotizacion",
  "html",
  "htmlBody",
  "cc",
  "bcc",
  "aws",
  "credentials",
]);

export interface EmailEnvironmentStatus {
  isIsolatedTestMode: boolean;
  canSimulateEmail: boolean;
  canContactExternalProvider: boolean;
  reason: string;
}

export function verifySafeEmailEnvironment(): EmailEnvironmentStatus {
  const appEnv = (process.env.APP_ENV || "").trim().toLowerCase();
  const disableExternal = (process.env.DISABLE_EXTERNAL_SERVICES || "").trim().toLowerCase() === "true";
  const emailDisabled = (process.env.ENABLE_EMAIL || "").trim().toLowerCase() === "false";

  if (!appEnv) {
    throw new QuoteError(
      "ENV_NOT_IDENTIFIED",
      "Ambiente de ejecución no identificado (APP_ENV ausente); envío bloqueado por seguridad.",
      503
    );
  }

  // En Fase 06.2, el flujo simulado se autoriza únicamente dentro del ambiente local de pruebas aislado.
  // El transporte externo real hacia proveedores (AWS SES) permanece bloqueado en TODOS los ambientes
  // hasta autorización expresa posterior, separado de la capacidad de simulación.
  if (appEnv === "test" && disableExternal && emailDisabled) {
    return {
      isIsolatedTestMode: true,
      canSimulateEmail: true,
      canContactExternalProvider: false,
      reason: `Modo simulado autorizado en ambiente aislado (APP_ENV=${appEnv}, DISABLE_EXTERNAL_SERVICES=true, ENABLE_EMAIL=false; transporte externo real bloqueado).`,
    };
  }

  throw new QuoteError(
    "EXTERNAL_EMAIL_BLOCKED",
    "El transporte externo real de correo electrónico permanece bloqueado en todos los ambientes hasta autorización posterior.",
    403
  );
}

export function maskEmailAddress(email: string): string {
  const parts = email.split("@");
  if (parts.length !== 2) return "***";
  const [local, domain] = parts;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function hasHeaderInjectionOrControlChars(value: string, allowNewlines: boolean): boolean {
  if (!allowNewlines) {
    return /[\r\n\0\x01-\x1F\x7F]/.test(value);
  }
  return /[\0\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(value);
}

export function validateQuoteEmailPayload(
  rawBody: unknown
): QuoteEmailSendInputDto {
  if (rawBody === null || rawBody === undefined) {
    return {};
  }
  if (typeof rawBody !== "object" || Array.isArray(rawBody)) {
    throw new QuoteError("VALIDATION_ERROR", "Cuerpo JSON inválido para envío de correo.", 400);
  }

  const obj = rawBody as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_EMAIL_BODY_KEYS.has(key)) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        `El campo '${key}' no está permitido en la solicitud de envío de correo.`,
        422
      );
    }
    if (!ALLOWED_EMAIL_BODY_KEYS.has(key)) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        `Campo no reconocido '${key}' en la solicitud de envío de correo.`,
        422
      );
    }
  }

  const out: QuoteEmailSendInputDto = {};

  if (obj.destinatario !== undefined && obj.destinatario !== null) {
    if (typeof obj.destinatario !== "string") {
      throw new QuoteError("VALIDATION_ERROR", "El campo 'destinatario' debe ser texto.", 422);
    }
    const cleanEmail = obj.destinatario.trim();
    if (cleanEmail.length > 0) {
      if (
        cleanEmail.length > 254 ||
        hasHeaderInjectionOrControlChars(cleanEmail, false) ||
        /[,;\s]/.test(cleanEmail) ||
        !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(cleanEmail)
      ) {
        throw new QuoteError(
          "VALIDATION_ERROR",
          "El correo electrónico del destinatario no tiene un formato válido o contiene caracteres prohibidos.",
          422
        );
      }
      out.destinatario = cleanEmail.toLowerCase();
    }
  }

  if (obj.asunto !== undefined && obj.asunto !== null) {
    if (typeof obj.asunto !== "string") {
      throw new QuoteError("VALIDATION_ERROR", "El campo 'asunto' debe ser texto.", 422);
    }
    const cleanSubject = obj.asunto.trim();
    if (cleanSubject.length > 200) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        "El asunto no puede superar los 200 caracteres.",
        422
      );
    }
    if (hasHeaderInjectionOrControlChars(cleanSubject, false)) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        "El asunto contiene saltos de línea o caracteres de control no permitidos.",
        422
      );
    }
    out.asunto = cleanSubject;
  }

  if (obj.mensaje !== undefined && obj.mensaje !== null) {
    if (typeof obj.mensaje !== "string") {
      throw new QuoteError("VALIDATION_ERROR", "El campo 'mensaje' debe ser texto.", 422);
    }
    const cleanMessage = obj.mensaje.trim();
    if (cleanMessage.length > 4000) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        "El mensaje no puede superar los 4000 caracteres.",
        422
      );
    }
    if (hasHeaderInjectionOrControlChars(cleanMessage, true)) {
      throw new QuoteError(
        "VALIDATION_ERROR",
        "El mensaje contiene caracteres de control no permitidos.",
        422
      );
    }
    out.mensaje = cleanMessage;
  }

  return out;
}

export function assertQuoteEligibleForEmail(data: QuotePdfDocumentData): void {
  if (data.estado_codigo === "BORRADOR") {
    throw new QuoteError(
      "STATE_CONFLICT",
      "No se puede enviar por correo una cotización en estado BORRADOR. Debe emitirla primero.",
      409
    );
  }
  if (
    data.estado_codigo === "RECHAZADA" ||
    data.estado_codigo === "VENCIDA" ||
    data.estado_codigo === "ANULADA" ||
    data.estado_codigo === "CONVERTIDA"
  ) {
    throw new QuoteError(
      "STATE_CONFLICT",
      `Las cotizaciones en estado ${data.estado_codigo} no son elegibles para envío comercial por correo.`,
      409
    );
  }
  if (data.vigencia_expirada) {
    throw new QuoteError(
      "STATE_CONFLICT",
      "La cotización ha vencido y ya no puede enviarse comercialmente por correo.",
      409
    );
  }
}

export function resolveAuthorizedEmailRecipient(
  data: QuotePdfDocumentData,
  requestedRecipient: string | null | undefined,
  canOverrideRecipient: boolean
): string {
  const clientEmail = (data.cliente.correo || "").trim().toLowerCase();
  if (!clientEmail) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "El cliente no tiene un correo electrónico registrado.",
      422
    );
  }

  if (
    !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(clientEmail) ||
    hasHeaderInjectionOrControlChars(clientEmail, false)
  ) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "El correo electrónico registrado del cliente no es válido.",
      422
    );
  }

  if (requestedRecipient && requestedRecipient !== clientEmail) {
    if (!canOverrideRecipient) {
      throw new QuoteError(
        "RECIPIENT_OVERRIDE_NOT_AUTHORIZED",
        "No tienes autorización comercial para modificar el destinatario registrado del cliente.",
        403
      );
    }
    return requestedRecipient;
  }

  return clientEmail;
}

export function buildQuoteRawMimeMessage(params: {
  fromEmail: string;
  fromName: string;
  toEmail: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  pdfBuffer: Buffer;
  pdfFileName: string;
}): string {
  const safeFromName = params.fromName.replace(/[\r\n"<>]/g, " ").trim() || "RideLab RD";
  const mixedBoundary = `----=_Mixed_${crypto.randomBytes(12).toString("hex")}`;
  const altBoundary = `----=_Alt_${crypto.randomBytes(12).toString("hex")}`;
  const encodedSubject = `=?UTF-8?B?${Buffer.from(params.subject, "utf8").toString("base64")}?=`;
  const pdfBase64 = params.pdfBuffer.toString("base64").replace(/.{1,76}/g, "$&\r\n");

  return [
    `From: "${safeFromName}" <${params.fromEmail}>`,
    `To: ${params.toEmail}`,
    `Subject: ${encodedSubject}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`,
    "",
    `--${mixedBoundary}`,
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    "",
    `--${altBoundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(params.textBody, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n"),
    `--${altBoundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(params.htmlBody, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n"),
    `--${altBoundary}--`,
    "",
    `--${mixedBoundary}`,
    `Content-Type: application/pdf; name="${params.pdfFileName}"`,
    `Content-Disposition: attachment; filename="${params.pdfFileName}"`,
    "Content-Transfer-Encoding: base64",
    "",
    pdfBase64,
    `--${mixedBoundary}--`,
  ].join("\r\n");
}

export interface EmailDeliveryStoreAdapter {
  reserveOrReplayAttempt(params: {
    empresaId: number;
    cotizacionId: number;
    estadoActualId: number;
    idempotencyKey: string;
    payloadHash: string;
    usuarioId: number;
    destinatarioEnmascarado: string;
    archivoAdjunto: string;
    tamanoDocumentoBytes: number;
    tamanoMimeBytes: number;
    correlationId: string;
  }): Promise<
    | { action: "PROCEED"; attemptId: number }
    | { action: "REPLAY"; result: QuoteEmailSendResultDto }
  >;
  finalizeAttempt(params: {
    attemptId: number;
    empresaId: number;
    cotizacionId: number;
    estadoActualId: number;
    usuarioId: number;
    estadoEnvio: QuoteEmailAttemptStatus;
    providerMessageId: string | null;
    errorCode?: string | null;
    result: QuoteEmailSendResultDto;
  }): Promise<void>;
}

export interface RawEmailTransportAdapter {
  sendRawMime(params: {
    rawMessage: string;
    fromEmail: string;
    toEmail: string;
    subject: string;
    textBody: string;
    htmlBody: string;
    pdfFileName: string;
    pdfBytes: number;
  }): Promise<{ messageId: string; simulated: boolean }>;
}

export const defaultSesRawTransport: RawEmailTransportAdapter = {
  async sendRawMime(params) {
    const envStatus = verifySafeEmailEnvironment();
    // Defensa en profundidad: aunque getSESClient() intercepta en test, el transporte por defecto
    // bloquea cualquier contacto externo real si isIsolatedTestMode o canSimulateEmail no están activos,
    // y jamás delega en reintentos automáticos del SDK de AWS (maxAttempts=1 conceptual, cero retries).
    if (!envStatus.isIsolatedTestMode || !envStatus.canSimulateEmail || envStatus.canContactExternalProvider) {
      throw new QuoteError(
        "EXTERNAL_EMAIL_BLOCKED",
        "Transporte externo real de correo bloqueado hasta autorización posterior.",
        403
      );
    }
    const ses = getSESClient();
    const command = new SendRawEmailCommand({
      RawMessage: { Data: Buffer.from(params.rawMessage, "utf8") },
      Source: params.fromEmail,
      Destinations: [params.toEmail],
    });
    const out = (await ses.send(command)) as { MessageId?: string };
    return {
      messageId: out?.MessageId || `mock-quote-email-${Date.now()}`,
      simulated: true,
    };
  },
};

export function buildStableDocumentVersionRef(doc: QuotePdfDocumentData): string {
  const canonical = {
    cotizacion_id: doc.cotizacion_id,
    codigo_cotizacion: doc.codigo_cotizacion,
    estado_codigo: doc.estado_codigo,
    fecha_emision: doc.fecha_emision,
    fecha_vencimiento: doc.fecha_vencimiento,
    total: doc.totales.total,
    base_imponible: doc.totales.base_imponible,
    impuesto_total: doc.totales.impuesto_total,
    lineas_digest: doc.lineas.map((l) => ({
      n: l.numero_linea,
      c: l.codigo,
      q: l.cantidad,
      s: l.subtotal_neto,
    })),
    observaciones_cliente: doc.observaciones_cliente,
    terminos_condiciones: doc.terminos_condiciones,
  };
  return crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex").slice(0, 24);
}

export function computeEmailPayloadHash(input: {
  cotizacionId: number;
  destinatario: string;
  subject: string;
  textBody: string;
  documentVersionRef: string;
}): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");
}

/**
 * Ejecuta el pipeline completo de envío comercial con separación estricta entre:
 * 1) TX corta DB: reserva atómica de solicitud (sin locks durante red)
 * 2) Llamada externa sin transacción abierta
 * 3) TX corta DB: confirmación final o marcado como RESULTADO_INCIERTO sin reintento automático.
 */
export async function executeQuoteEmailPipeline(params: {
  actor: QuoteActorContext;
  docCapabilities: QuoteDocumentCapabilities;
  cotizacionId: number;
  rawInput: unknown;
  idempotencyKey: string | null;
  maxPdfBytes?: number;
  maxMimeBytes?: number;
  fetchQuoteDocumentData?: (cotizacionId: number, empresaId: number) => Promise<QuotePdfDocumentData | null>;
  deliveryStore: EmailDeliveryStoreAdapter;
  transport?: RawEmailTransportAdapter;
}): Promise<QuoteEmailSendResultDto> {
  const { actor, docCapabilities, cotizacionId } = params;

  if (!docCapabilities.canSendEmail) {
    throw new QuoteError(
      "FORBIDDEN",
      docCapabilities.emailBlockingReason ||
        "No tienes autorización para realizar esta operación.",
      403
    );
  }

  const envStatus = verifySafeEmailEnvironment();
  const parsedInput = validateQuoteEmailPayload(params.rawInput);

  if (!params.idempotencyKey || !params.idempotencyKey.trim()) {
    throw new QuoteError(
      "IDEMPOTENCY_KEY_REQUIRED",
      "El encabezado Idempotency-Key es obligatorio para enviar cotizaciones por correo.",
      400
    );
  }
  const cleanIdemKey = params.idempotencyKey.trim();
  if (cleanIdemKey.length < 8 || cleanIdemKey.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(cleanIdemKey)) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "El encabezado Idempotency-Key debe tener entre 8 y 128 caracteres válidos (A-Z, 0-9, ., _, :, -).",
      400
    );
  }

  const fetchDoc = params.fetchQuoteDocumentData || getQuoteDocumentDataById;
  const docData = await fetchDoc(cotizacionId, actor.empresa_id);
  if (!docData) {
    throw new QuoteError("NOT_FOUND", "Cotización no encontrada.", 404);
  }

  assertQuoteEligibleForEmail(docData);
  const recipient = resolveAuthorizedEmailRecipient(
    docData,
    parsedInput.destinatario,
    docCapabilities.canOverrideEmailRecipient
  );

  const { buffer: pdfBuffer, fileName: pdfFileName, byteLength } = generateQuotePdfBuffer(docData);
  const maxBytes = params.maxPdfBytes ?? MAX_QUOTE_EMAIL_PDF_BYTES;
  if (byteLength > maxBytes) {
    throw new QuoteError(
      "PAYLOAD_TOO_LARGE",
      `El documento PDF (${byteLength} bytes) supera el límite permitido para envío por correo (${maxBytes} bytes).`,
      422
    );
  }

  const content = buildQuoteEmailContent(docData, {
    asunto: parsedInput.asunto,
    mensaje: parsedInput.mensaje,
  });

  const fromEmail = getSenderEmail();
  const rawMime = buildQuoteRawMimeMessage({
    fromEmail,
    fromName: docData.empresa.nombre_comercial || "RideLab RD",
    toEmail: recipient,
    subject: content.subject,
    textBody: content.textBody,
    htmlBody: content.htmlBody,
    pdfBuffer,
    pdfFileName,
  });

  const mimeBytes = Buffer.byteLength(rawMime, "utf8");
  const maxMime = params.maxMimeBytes ?? MAX_QUOTE_EMAIL_MIME_BYTES;
  if (mimeBytes > maxMime) {
    throw new QuoteError(
      "PAYLOAD_TOO_LARGE",
      `El mensaje MIME completo (${mimeBytes} bytes) supera el límite máximo permitido (${maxMime} bytes).`,
      422
    );
  }

  const documentVersionRef = buildStableDocumentVersionRef(docData);
  const payloadHash = computeEmailPayloadHash({
    cotizacionId: docData.cotizacion_id,
    destinatario: recipient,
    subject: content.subject,
    textBody: content.textBody,
    documentVersionRef,
  });

  const correlationId = `qmail-${crypto.randomUUID()}`;
  const maskedRecipient = maskEmailAddress(recipient);

  // Fase Transaccional 1: Reservar intento persistente ANTES de invocar AWS SES (nunca abrir TX durante red)
  const reservation = await params.deliveryStore.reserveOrReplayAttempt({
    empresaId: actor.empresa_id,
    cotizacionId: docData.cotizacion_id,
    estadoActualId: docData.estado_cotizacion_id,
    idempotencyKey: cleanIdemKey,
    payloadHash,
    usuarioId: actor.usuario_id,
    destinatarioEnmascarado: maskedRecipient,
    archivoAdjunto: pdfFileName,
    tamanoDocumentoBytes: byteLength,
    tamanoMimeBytes: mimeBytes,
    correlationId,
  });

  if (reservation.action === "REPLAY") {
    return reservation.result;
  }

  // Fase Externa SIN transacción DB abierta y SIN reintentos automáticos
  const transport = params.transport || defaultSesRawTransport;
  try {
    const sent = await transport.sendRawMime({
      rawMessage: rawMime,
      fromEmail,
      toEmail: recipient,
      subject: content.subject,
      textBody: content.textBody,
      htmlBody: content.htmlBody,
      pdfFileName,
      pdfBytes: byteLength,
    });

    const isSimulated = envStatus.isIsolatedTestMode || sent.simulated;
    const finalStatus: QuoteEmailAttemptStatus = isSimulated ? "SIMULADA" : "ACEPTADA_PROVEEDOR";
    const result: QuoteEmailSendResultDto = {
      ok: true,
      simulated: isSimulated,
      estado_envio: finalStatus,
      correlation_id: correlationId,
      provider_message_id: sent.messageId,
      destinatario_enmascarado: maskedRecipient,
      archivo_adjunto: pdfFileName,
      mime_type: "application/pdf",
      tamano_bytes: byteLength,
      mensaje_usuario: isSimulated
        ? "Envío simulado correctamente en ambiente de pruebas."
        : "Cotización enviada al servicio de correo.",
      timestamp: new Date().toISOString(),
    };

    try {
      await params.deliveryStore.finalizeAttempt({
        attemptId: reservation.attemptId,
        empresaId: actor.empresa_id,
        cotizacionId: docData.cotizacion_id,
        estadoActualId: docData.estado_cotizacion_id,
        usuarioId: actor.usuario_id,
        estadoEnvio: finalStatus,
        providerMessageId: sent.messageId,
        result,
      });
    } catch {
      // Si el proveedor aceptó pero falló el registro local, NO reenviar: reportar resultado incierto
      throw new QuoteError(
        "EMAIL_OUTCOME_UNCERTAIN",
        "El resultado del envío no pudo confirmarse. Verifique el historial antes de reintentar.",
        502
      );
    }

    return result;
  } catch (err) {
    if (err instanceof QuoteError) throw err;

    const code = String((err as { name?: string; code?: string })?.code || (err as Error)?.name || "PROVIDER_ERROR");
    const isTimeoutOrUncertain = /timeout|abort|network|econnreset|etimedout|uncertain/i.test(code);
    const failedStatus: QuoteEmailAttemptStatus = isTimeoutOrUncertain
      ? "RESULTADO_INCIERTO"
      : "FALLIDA";

    const failResult: QuoteEmailSendResultDto = {
      ok: false,
      simulated: envStatus.isIsolatedTestMode,
      estado_envio: failedStatus,
      correlation_id: correlationId,
      provider_message_id: null,
      destinatario_enmascarado: maskedRecipient,
      archivo_adjunto: pdfFileName,
      mime_type: "application/pdf",
      tamano_bytes: byteLength,
      mensaje_usuario:
        failedStatus === "RESULTADO_INCIERTO"
          ? "El resultado del envío no pudo confirmarse."
          : "No fue posible enviar la cotización.",
      timestamp: new Date().toISOString(),
    };

    await params.deliveryStore
      .finalizeAttempt({
        attemptId: reservation.attemptId,
        empresaId: actor.empresa_id,
        cotizacionId: docData.cotizacion_id,
        estadoActualId: docData.estado_cotizacion_id,
        usuarioId: actor.usuario_id,
        estadoEnvio: failedStatus,
        providerMessageId: null,
        errorCode: code.slice(0, 80),
        result: failResult,
      })
      .catch(() => undefined);

    if (failedStatus === "RESULTADO_INCIERTO") {
      throw new QuoteError("EMAIL_OUTCOME_UNCERTAIN", failResult.mensaje_usuario, 504);
    }
    throw new QuoteError("EMAIL_SEND_FAILED", failResult.mensaje_usuario, 502);
  }
}
