import { QuoteError } from "./quoteErrors";
import { EstadoCotizacionCodigo } from "./quoteTypes";

/**
 * Máquina de estados oficial del módulo de Cotizaciones (alineada con 050_modulo_cotizaciones.sql).
 * Impide retornos de documentos emitidos a BORRADOR o transiciones no autorizadas.
 */

const ALLOWED_TRANSITIONS: Record<EstadoCotizacionCodigo, ReadonlySet<EstadoCotizacionCodigo>> = {
  BORRADOR: new Set<EstadoCotizacionCodigo>(["BORRADOR", "EMITIDA", "ANULADA"]),
  EMITIDA: new Set<EstadoCotizacionCodigo>(["APROBADA", "RECHAZADA", "VENCIDA", "ANULADA"]),
  APROBADA: new Set<EstadoCotizacionCodigo>(["CONVERTIDA", "ANULADA"]),
  RECHAZADA: new Set<EstadoCotizacionCodigo>(),
  VENCIDA: new Set<EstadoCotizacionCodigo>(),
  CONVERTIDA: new Set<EstadoCotizacionCodigo>(),
  ANULADA: new Set<EstadoCotizacionCodigo>(),
};

export function isEditableQuoteState(estado: EstadoCotizacionCodigo): boolean {
  return estado === "BORRADOR";
}

export function isAllowedQuoteTransition(
  fromState: EstadoCotizacionCodigo,
  toState: EstadoCotizacionCodigo
): boolean {
  const allowed = ALLOWED_TRANSITIONS[fromState];
  return Boolean(allowed && allowed.has(toState));
}

export function assertQuoteTransition(
  fromState: EstadoCotizacionCodigo,
  toState: EstadoCotizacionCodigo,
  actionLabel: string
): void {
  if (!isAllowedQuoteTransition(fromState, toState)) {
    throw new QuoteError(
      "STATE_CONFLICT",
      `No se puede ${actionLabel} una cotización en estado ${fromState}.`,
      409,
      { estado_actual: fromState, estado_objetivo: toState }
    );
  }
}

export function assertCanEditDraft(estado: EstadoCotizacionCodigo): void {
  if (!isEditableQuoteState(estado)) {
    throw new QuoteError(
      "STATE_CONFLICT",
      `Solo las cotizaciones en estado BORRADOR pueden modificarse (estado actual: ${estado}).`,
      409,
      { estado_actual: estado }
    );
  }
}

export function computeValidityExpirationStatus(
  estado: EstadoCotizacionCodigo,
  fechaVencimientoIso: string | Date | null,
  referenceNow: Date = new Date()
): { vigencia_expirada: boolean; elegible_para_conversion: boolean } {
  if (!fechaVencimientoIso) {
    return {
      vigencia_expirada: false,
      elegible_para_conversion: false,
    };
  }
  const venc = fechaVencimientoIso instanceof Date ? fechaVencimientoIso : new Date(fechaVencimientoIso);
  const expired = !Number.isNaN(venc.getTime()) && referenceNow.getTime() > venc.getTime();
  return {
    vigencia_expirada: expired,
    // Regla Fase 04 / Migración 050: una cotización APROBADA que vence conserva su estado histórico APROBADA
    // pero deja de ser elegible para conversión.
    elegible_para_conversion: estado === "APROBADA" && !expired,
  };
}
