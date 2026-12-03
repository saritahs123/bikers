/**
 * Capa RBAC específica para documentos PDF y correo electrónico de Cotizaciones (Fase 06).
 * Reutiliza estrictamente getWorkshopSession / getModulePermissions / getScreenPermissions / validateCompanyAccess
 * sin hardcodear roles ni reutilizar permisos incompatibles (puede_ver / puede_aprobar / puede_editar) para correo.
 */

import { query } from "@/lib/db";
import { getScreenPermissions } from "@/lib/workshop-session";
import { verifySafeEmailEnvironment } from "./quoteEmailService";
import { QuoteError } from "./quoteErrors";
import { authorizeQuoteOperation } from "./quotePermissions";
import { QuoteDocumentCapabilities } from "./quotePdfTypes";
import { QuoteActorContext } from "./quoteTypes";

export type QuoteDocumentOperation = "VIEW_PDF" | "PRINT_PDF" | "DOWNLOAD_PDF" | "SEND_EMAIL";

export const EMPTY_QUOTE_DOCUMENT_CAPABILITIES: QuoteDocumentCapabilities = {
  canViewPdf: false,
  canPrintPdf: false,
  canDownloadPdf: false,
  canSendEmail: false,
  canOverrideEmailRecipient: false,
  emailSendingOperational: false,
  emailBlockingReason:
    "El envío comercial de correos requiere permiso explícito e infraestructura persistente (Migración 052).",
};

/**
 * Verifica si existen la tabla transaccional admin.cotizacion_envio_email y la acción
 * RBAC independiente COTIZACIONES_ENVIAR_CORREO (Migración 052).
 */
export async function checkEmailPersistenceReady(): Promise<boolean> {
  try {
    const rows = await query<{ table_exists: boolean; action_exists: boolean }>(
      `SELECT
         (to_regclass('admin.cotizacion_envio_email') IS NOT NULL) AS table_exists,
         EXISTS (
           SELECT 1
           FROM admin.pantalla_sistema
           WHERE codigo = 'COTIZACIONES_ENVIAR_CORREO'
             AND tipo = 'ACCION'
             AND activo = true
         ) AS action_exists`
    );
    return Boolean(rows[0]?.table_exists && rows[0]?.action_exists);
  } catch {
    return false;
  }
}

/**
 * Calcula capacidades documentales reales a partir de:
 * - COTIZACIONES_DETALLE (puede_ver / puede_exportar) para PDF/Impresión/Descarga
 * - COTIZACIONES_ENVIAR_CORREO (puede_ver && puede_crear) + persistencia 052 + modo seguro para correo
 */
export async function getQuoteDocumentCapabilitiesForUser(
  usuarioId: number
): Promise<QuoteDocumentCapabilities> {
  const [pDetalle, pEmail, emailInfraReady] = await Promise.all([
    getScreenPermissions("COTIZACIONES_DETALLE", usuarioId),
    getScreenPermissions("COTIZACIONES_ENVIAR_CORREO", usuarioId),
    checkEmailPersistenceReady(),
  ]);

  const canViewPdf = Boolean(pDetalle.puede_ver);
  const canExportDocument = Boolean(pDetalle.puede_ver && pDetalle.puede_exportar);

  const canSendEmail = Boolean(
    emailInfraReady &&
      pDetalle.puede_ver &&
      pEmail.puede_ver &&
      pEmail.puede_crear
  );
  const canOverrideEmailRecipient = Boolean(canSendEmail && pEmail.puede_editar);

  let modeOperational = false;
  let blockingReason: string | null = null;

  if (!emailInfraReady) {
    blockingReason =
      "Falta la tabla admin.cotizacion_envio_email o la acción COTIZACIONES_ENVIAR_CORREO (Migración 052).";
  } else {
    try {
      const envStatus = verifySafeEmailEnvironment();
      modeOperational = Boolean(envStatus.canSimulateEmail);
    } catch (err) {
      modeOperational = false;
      blockingReason =
        err instanceof QuoteError
          ? err.message
          : "El envío de correos no está habilitado en este ambiente.";
    }
  }

  if (emailInfraReady && modeOperational && !canSendEmail) {
    blockingReason = "No tienes permiso asignado (COTIZACIONES_ENVIAR_CORREO) para enviar cotizaciones por correo.";
  }

  return {
    canViewPdf,
    canPrintPdf: canExportDocument,
    canDownloadPdf: canExportDocument,
    canSendEmail,
    canOverrideEmailRecipient,
    emailSendingOperational: emailInfraReady && modeOperational,
    emailBlockingReason: blockingReason,
  };
}

/**
 * Autoriza en servidor una operación documental sobre Cotizaciones.
 */
export async function authorizeQuoteDocumentOperation(
  operation: QuoteDocumentOperation,
  requestedEmpresaId?: number | null
): Promise<{ actor: QuoteActorContext; docCapabilities: QuoteDocumentCapabilities }> {
  // Reutiliza validación de sesión activa, usuario activo, empresa autorizada y acceso al módulo
  const actor = await authorizeQuoteOperation("VIEW_DETAIL", requestedEmpresaId ?? undefined);
  const docCapabilities = await getQuoteDocumentCapabilitiesForUser(actor.usuario_id);

  if (operation === "VIEW_PDF" && !docCapabilities.canViewPdf) {
    throw new QuoteError(
      "FORBIDDEN",
      "No tienes permisos para visualizar documentos PDF de cotizaciones.",
      403
    );
  }

  if ((operation === "DOWNLOAD_PDF" || operation === "PRINT_PDF") && !docCapabilities.canDownloadPdf) {
    throw new QuoteError(
      "FORBIDDEN",
      "No tienes permiso (Exportar/Imprimir) para descargar o imprimir cotizaciones.",
      403
    );
  }

  if (operation === "SEND_EMAIL") {
    if (!docCapabilities.canSendEmail) {
      throw new QuoteError(
        "FORBIDDEN",
        docCapabilities.emailBlockingReason ||
          "No tienes permiso para enviar cotizaciones por correo electrónico.",
        403
      );
    }
    if (!docCapabilities.emailSendingOperational) {
      throw new QuoteError(
        "EXTERNAL_EMAIL_BLOCKED",
        docCapabilities.emailBlockingReason ||
          "El envío por correo electrónico no está habilitado en este ambiente.",
        403
      );
    }
  }

  return { actor, docCapabilities };
}
