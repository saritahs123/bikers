/**
 * Adaptador persistente en PostgreSQL (admin.cotizacion_envio_email) para garantizar
 * idempotencia distribuida, exclusión concurrente y conciliación controlada de envíos
 * entre invocaciones serverless en Vercel (Fase 06.1).
 *
 * NOTA: Su ejecución en producción requiere que la Migración 052 esté aprobada y aplicada.
 */

import { withTransaction } from "@/lib/db";
import { EmailDeliveryStoreAdapter } from "./quoteEmailService";
import { QuoteError, mapPgErrorToQuoteError } from "./quoteErrors";
import { QuoteEmailAttemptStatus, QuoteEmailSendResultDto } from "./quotePdfTypes";
import { insertCotizacionHistorial } from "./quoteRepository";

interface EmailAttemptRow {
  envio_email_id: number;
  empresa_id: number;
  cotizacion_id: number;
  payload_hash: string;
  correlation_id: string;
  estado_envio: QuoteEmailAttemptStatus;
  destinatario_enmascarado: string;
  archivo_adjunto: string;
  tamano_documento_bytes: number;
  provider_message_id: string | null;
  error_code: string | null;
  es_simulado: boolean;
  fecha_actualizacion: Date;
}

const HISTORIC_EVENT_BY_EMAIL_STATE: Record<
  "ACEPTADA_PROVEEDOR" | "SIMULADA" | "FALLIDA" | "RESULTADO_INCIERTO",
  string
> = {
  ACEPTADA_PROVEEDOR: "EMAIL_ACEPTADO",
  SIMULADA: "EMAIL_SIMULADO",
  FALLIDA: "EMAIL_FALLIDO",
  RESULTADO_INCIERTO: "EMAIL_RESULTADO_INCIERTO",
};

export class PostgresEmailDeliveryStore implements EmailDeliveryStoreAdapter {
  async reserveOrReplayAttempt(params: {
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
  > {
    try {
      return await withTransaction(async (client) => {
        // 1. Verificar si existe un envío previo en estado RESULTADO_INCIERTO sin conciliar sobre esta cotización
        const uncertainCheck = await client.query<{ envio_email_id: number; correlation_id: string }>(
          `SELECT envio_email_id, correlation_id
           FROM admin.cotizacion_envio_email
           WHERE empresa_id = $1
             AND cotizacion_id = $2
             AND estado_envio = 'RESULTADO_INCIERTO'
           ORDER BY fecha_creacion DESC
           LIMIT 1`,
          [params.empresaId, params.cotizacionId]
        );
        if (uncertainCheck.rows[0]) {
          throw new QuoteError(
            "EMAIL_OUTCOME_UNCERTAIN",
            `Existe un envío previo con resultado incierto (${uncertainCheck.rows[0].correlation_id}). Debe conciliarse antes de realizar un nuevo envío.`,
            409
          );
        }

        // 2. Inserción atómica en estado EN_PROCESO (uq_cotizacion_envio_en_vuelo excluye vuelos paralelos)
        const insertRes = await client.query<{ envio_email_id: number }>(
          `INSERT INTO admin.cotizacion_envio_email (
             empresa_id, cotizacion_id, usuario_id,
             idempotency_key, payload_hash, correlation_id,
             estado_envio, destinatario_enmascarado, archivo_adjunto,
             mime_type, tamano_documento_bytes, tamano_mime_bytes
           ) VALUES (
             $1, $2, $3,
             $4, $5, $6,
             'EN_PROCESO', $7, $8,
             'application/pdf', $9, $10
           )
           ON CONFLICT ON CONSTRAINT uq_cotizacion_envio_email_idempotency DO NOTHING
           RETURNING envio_email_id`,
          [
            params.empresaId,
            params.cotizacionId,
            params.usuarioId,
            params.idempotencyKey,
            params.payloadHash,
            params.correlationId,
            params.destinatarioEnmascarado,
            params.archivoAdjunto,
            params.tamanoDocumentoBytes,
            params.tamanoMimeBytes,
          ]
        );

        if (insertRes.rows[0]) {
          await insertCotizacionHistorial(client, {
            empresa_id: params.empresaId,
            cotizacion_id: params.cotizacionId,
            estado_anterior_id: params.estadoActualId,
            estado_nuevo_id: params.estadoActualId,
            tipo_evento: "EMAIL_SOLICITADO",
            origen_actor: "USUARIO",
            usuario_id: params.usuarioId,
            observaciones: `Solicitud de envío de correo registrada (${params.archivoAdjunto}).`,
            metadatos: {
              correlation_id: params.correlationId,
              destinatario_enmascarado: params.destinatarioEnmascarado,
              tamano_documento_bytes: params.tamanoDocumentoBytes,
            },
          });

          return {
            action: "PROCEED",
            attemptId: Number(insertRes.rows[0].envio_email_id),
          };
        }

        // 3. Si la clave Idempotency-Key ya existía, bloquearla y verificar payload/estado
        const existingRes = await client.query<EmailAttemptRow>(
          `SELECT
             envio_email_id, empresa_id, cotizacion_id, payload_hash, correlation_id,
             estado_envio, destinatario_enmascarado, archivo_adjunto,
             tamano_documento_bytes, provider_message_id, error_code,
             es_simulado, fecha_actualizacion
           FROM admin.cotizacion_envio_email
           WHERE empresa_id = $1 AND cotizacion_id = $2 AND idempotency_key = $3
           FOR UPDATE`,
          [params.empresaId, params.cotizacionId, params.idempotencyKey]
        );

        const existing = existingRes.rows[0];
        if (!existing) {
          throw new QuoteError(
            "CONCURRENCY_CONFLICT",
            "Conflicto de concurrencia recuperando la solicitud de envío.",
            409
          );
        }

        if (existing.payload_hash !== params.payloadHash) {
          throw new QuoteError(
            "DUPLICATE_CONFLICT",
            "La clave Idempotency-Key ya fue utilizada con un contenido o versión de cotización diferente.",
            409
          );
        }

        if (existing.estado_envio === "SOLICITADA" || existing.estado_envio === "EN_PROCESO") {
          throw new QuoteError(
            "DUPLICATE_CONFLICT",
            "Esta solicitud de envío aún se encuentra en procesamiento. Evite reenviarla.",
            409
          );
        }

        if (existing.estado_envio === "RESULTADO_INCIERTO") {
          throw new QuoteError(
            "EMAIL_OUTCOME_UNCERTAIN",
            "El intento previo tiene resultado incierto; no se reenviará automáticamente.",
            409
          );
        }

        if (existing.estado_envio === "FALLIDA") {
          throw new QuoteError(
            "STATE_CONFLICT",
            "El intento previo falló definitivamente. Genere un nuevo reintento explícito para enviar nuevamente.",
            409
          );
        }

        // ACEPTADA_PROVEEDOR o SIMULADA -> Replay idempotente seguro
        return {
          action: "REPLAY",
          result: {
            ok: true,
            simulated: existing.es_simulado,
            estado_envio: existing.estado_envio,
            correlation_id: existing.correlation_id,
            provider_message_id: existing.provider_message_id,
            destinatario_enmascarado: existing.destinatario_enmascarado,
            archivo_adjunto: existing.archivo_adjunto,
            mime_type: "application/pdf",
            tamano_bytes: Number(existing.tamano_documento_bytes),
            mensaje_usuario: existing.es_simulado
              ? "Envío simulado correctamente en ambiente de pruebas."
              : "Cotización enviada al servicio de correo.",
            timestamp: new Date(existing.fecha_actualizacion).toISOString(),
          },
        };
      });
    } catch (err) {
      if (err instanceof QuoteError) throw err;
      const pgErr = err as { code?: string; constraint?: string };
      if (pgErr?.code === "23505" && pgErr?.constraint === "uq_cotizacion_envio_en_vuelo") {
        throw new QuoteError(
          "DUPLICATE_CONFLICT",
          "Ya existe otro envío en procesamiento para esta cotización. Espere a que finalice.",
          409
        );
      }
      throw mapPgErrorToQuoteError(err);
    }
  }

  async finalizeAttempt(params: {
    attemptId: number;
    empresaId: number;
    cotizacionId: number;
    estadoActualId: number;
    usuarioId: number;
    estadoEnvio: QuoteEmailAttemptStatus;
    providerMessageId: string | null;
    errorCode?: string | null;
    result: QuoteEmailSendResultDto;
  }): Promise<void> {
    await withTransaction(async (client) => {
      const updRes = await client.query(
        `UPDATE admin.cotizacion_envio_email
         SET estado_envio = $2,
             provider_message_id = $3,
             error_code = $4,
             es_simulado = $5
         WHERE envio_email_id = $1
           AND empresa_id = $6
           AND cotizacion_id = $7`,
        [
          params.attemptId,
          params.estadoEnvio,
          params.providerMessageId,
          params.errorCode ?? null,
          params.result.simulated,
          params.empresaId,
          params.cotizacionId,
        ]
      );
      if (updRes.rowCount !== 1) {
        throw new QuoteError("INTERNAL_ERROR", "No se pudo actualizar el estado final del envío.", 500);
      }

      const histEvent =
        HISTORIC_EVENT_BY_EMAIL_STATE[
          params.estadoEnvio as keyof typeof HISTORIC_EVENT_BY_EMAIL_STATE
        ] || "EMAIL_RESULTADO_INCIERTO";

      await insertCotizacionHistorial(client, {
        empresa_id: params.empresaId,
        cotizacion_id: params.cotizacionId,
        estado_anterior_id: params.estadoActualId,
        estado_nuevo_id: params.estadoActualId,
        tipo_evento: histEvent,
        origen_actor: "USUARIO",
        usuario_id: params.usuarioId,
        observaciones: params.result.mensaje_usuario,
        metadatos: {
          correlation_id: params.result.correlation_id,
          provider_message_id: params.providerMessageId,
          destinatario_enmascarado: params.result.destinatario_enmascarado,
          error_code: params.errorCode ?? null,
        },
      });
    });
  }
}

/**
 * Mecanismo controlado para marcar solicitudes abandonadas en EN_PROCESO
 * (p. ej. caída de función serverless > 5 min) hacia RESULTADO_INCIERTO sin reenviar correo.
 */
export async function markAbandonedInFlightAttemptsAsUncertain(
  olderThanMinutes = 5
): Promise<number> {
  return withTransaction(async (client) => {
    const res = await client.query(
      `UPDATE admin.cotizacion_envio_email
       SET estado_envio = 'RESULTADO_INCIERTO',
           error_code = 'ABANDONED_IN_FLIGHT_TIMEOUT'
       WHERE estado_envio IN ('SOLICITADA', 'EN_PROCESO')
         AND fecha_actualizacion < clock_timestamp() - make_interval(mins => $1)`,
      [Math.max(1, Math.floor(olderThanMinutes))]
    );
    return res.rowCount ?? 0;
  });
}

/**
 * Conciliación administrativa auditada de un intento en RESULTADO_INCIERTO hacia un estado terminal.
 */
export async function reconcileUncertainEmailAttempt(params: {
  attemptId: number;
  empresaId: number;
  usuarioConciliacion: number;
  estadoDestino: "ACEPTADA_PROVEEDOR" | "SIMULADA" | "FALLIDA";
  providerMessageId?: string | null;
  errorCode?: string | null;
  esSimulado: boolean;
  motivo: string;
  metodo: string;
}): Promise<void> {
  if (!params.motivo.trim() || !params.metodo.trim()) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "La conciliación exige especificar motivo y método de verificación.",
      422
    );
  }

  await withTransaction(async (client) => {
    const upd = await client.query<{ cotizacion_id: number; estado_cotizacion_id: number; destinatario_enmascarado: string; correlation_id: string }>(
      `UPDATE admin.cotizacion_envio_email e
       SET estado_envio = $3,
           provider_message_id = $4,
           error_code = $5,
           es_simulado = $6,
           usuario_conciliacion = $7,
           evidencia_conciliacion = $8::jsonb
       FROM admin.cotizaciones c
       WHERE e.envio_email_id = $1
         AND e.empresa_id = $2
         AND c.cotizacion_id = e.cotizacion_id
         AND c.empresa_id = e.empresa_id
         AND e.estado_envio = 'RESULTADO_INCIERTO'
       RETURNING e.cotizacion_id, c.estado_cotizacion_id, e.destinatario_enmascarado, e.correlation_id`,
      [
        params.attemptId,
        params.empresaId,
        params.estadoDestino,
        params.estadoDestino === "FALLIDA" ? null : params.providerMessageId ?? null,
        params.estadoDestino === "FALLIDA" ? params.errorCode || "RECONCILED_FAILED" : null,
        params.esSimulado,
        params.usuarioConciliacion,
        JSON.stringify({
          motivo: params.motivo.trim(),
          metodo: params.metodo.trim(),
          conciliado_en: new Date().toISOString(),
        }),
      ]
    );

    const row = upd.rows[0];
    if (!row) {
      throw new QuoteError(
        "STATE_CONFLICT",
        "No se encontró un envío en estado RESULTADO_INCIERTO elegible para conciliar.",
        409
      );
    }

    const evt = HISTORIC_EVENT_BY_EMAIL_STATE[params.estadoDestino];
    await insertCotizacionHistorial(client, {
      empresa_id: params.empresaId,
      cotizacion_id: row.cotizacion_id,
      estado_anterior_id: row.estado_cotizacion_id,
      estado_nuevo_id: row.estado_cotizacion_id,
      tipo_evento: evt,
      origen_actor: "USUARIO",
      usuario_id: params.usuarioConciliacion,
      motivo: params.motivo.trim(),
      observaciones: `Conciliación controlada (${params.metodo.trim()}).`,
      metadatos: {
        correlation_id: row.correlation_id,
        destinatario_enmascarado: row.destinatario_enmascarado,
        conciliado_a: params.estadoDestino,
      },
    });
  });
}
