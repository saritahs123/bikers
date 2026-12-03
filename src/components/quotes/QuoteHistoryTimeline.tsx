"use client";

import React from "react";
import { History, Bot, User as UserIcon, ArrowRight, FileText, Mail, CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import { QuoteStatusBadge } from "@/components/quotes/QuoteStatusBadge";
import { formatDateTimeRD } from "@/components/quotes/quoteFormatters";
import { QuoteHistorialItemDto } from "@/lib/quotes/quoteTypes";

interface QuoteHistoryTimelineProps {
  items: QuoteHistorialItemDto[];
  loading?: boolean;
}

const EVENT_LABELS: Record<string, string> = {
  CREACION_BORRADOR: "Creación de Borrador",
  EDICION_BORRADOR: "Edición de Borrador",
  EMISION: "Emisión Formal",
  APROBACION: "Aprobación Comercial",
  RECHAZO: "Rechazo de Cotización",
  ANULACION: "Anulación Administrativa",
  VENCIMIENTO_AUTOMATICO: "Vencimiento Automático",
  DUPLICACION: "Duplicación desde Cotización Previa",
  PDF_GENERADO: "Generación de PDF",
  PDF_DESCARGADO: "Descarga de PDF",
  EMAIL_SOLICITADO: "Solicitud de Envío por Correo",
  EMAIL_ACEPTADO: "Correo Aceptado por el Servicio",
  EMAIL_FALLIDO: "Envío de Correo Fallido",
  EMAIL_RESULTADO_INCIERTO: "Envío de Correo con Resultado Incierto",
  EMAIL_SIMULADO: "Envío de Correo Simulado (Pruebas)",
  CONVERSION: "Conversión Comercial a Documento Destino",
};

const DOCUMENT_AND_EMAIL_EVENTS = new Set([
  "PDF_GENERADO",
  "PDF_DESCARGADO",
  "EMAIL_SOLICITADO",
  "EMAIL_ACEPTADO",
  "EMAIL_FALLIDO",
  "EMAIL_RESULTADO_INCIERTO",
  "EMAIL_SIMULADO",
  "CONVERSION",
]);

function renderEmailOrDocOutcomeBadge(item: QuoteHistorialItemDto) {
  const evt = item.tipo_evento;
  const metaRecipient =
    item.metadatos && typeof item.metadatos.destinatario_enmascarado === "string"
      ? item.metadatos.destinatario_enmascarado
      : null;

  if (evt === "CONVERSION") {
    const tipoDestino =
      item.metadatos && typeof item.metadatos.tipo_destino === "string"
        ? item.metadatos.tipo_destino
        : null;
    const docCode =
      item.metadatos && typeof item.metadatos.codigo_factura === "string"
        ? item.metadatos.codigo_factura
        : item.metadatos && typeof item.metadatos.codigo_orden === "string"
          ? item.metadatos.codigo_orden
          : null;
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-success/30 bg-success/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-success">
        <CheckCircle2 className="w-3 h-3" />
        Convertida a {tipoDestino === "ORDEN_TRABAJO" ? "Orden de Trabajo" : "Factura"}
        {docCode ? ` · ${docCode}` : ""}
      </span>
    );
  }

  if (evt === "EMAIL_ACEPTADO") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-success/30 bg-success/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-success">
        <CheckCircle2 className="w-3 h-3" />
        Aceptado por servicio de correo{metaRecipient ? ` · ${metaRecipient}` : ""}
      </span>
    );
  }
  if (evt === "EMAIL_SIMULADO") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-info/30 bg-info/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-info">
        <Mail className="w-3 h-3" />
        Simulado en pruebas{metaRecipient ? ` · ${metaRecipient}` : ""}
      </span>
    );
  }
  if (evt === "EMAIL_RESULTADO_INCIERTO") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-warning/30 bg-warning/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-warning">
        <AlertTriangle className="w-3 h-3" />
        Resultado incierto (conciliación pendiente){metaRecipient ? ` · ${metaRecipient}` : ""}
      </span>
    );
  }
  if (evt === "EMAIL_FALLIDO") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-error/30 bg-error/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-error">
        <XCircle className="w-3 h-3" />
        No enviado / fallido{metaRecipient ? ` · ${metaRecipient}` : ""}
      </span>
    );
  }
  if (evt === "EMAIL_SOLICITADO") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-0.5 text-[10px] font-mono font-semibold text-foreground-secondary">
        <Mail className="w-3 h-3" />
        Solicitud registrada{metaRecipient ? ` · ${metaRecipient}` : ""}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-0.5 text-[10px] font-mono font-semibold text-foreground-secondary">
      <FileText className="w-3 h-3" />
      {evt === "PDF_DESCARGADO" ? "PDF descargado" : "PDF generado"}
    </span>
  );
}

export function QuoteHistoryTimeline({ items, loading = false }: QuoteHistoryTimelineProps) {
  if (loading) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6 text-xs font-mono text-foreground-muted">
        Cargando historial comercial...
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
      <div className="flex items-center justify-between border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-muted text-primary">
            <History className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground">Historial Comercial Inmutable</h3>
            <p className="text-[11px] font-mono text-foreground-muted">
              Bitácora cronológica de eventos (solo lectura)
            </p>
          </div>
        </div>
        <span className="font-mono text-xs text-foreground-muted">
          {items.length} {items.length === 1 ? "evento" : "eventos"}
        </span>
      </div>

      {items.length === 0 ? (
        <div className="py-6 text-center text-xs font-mono text-foreground-muted">
          Sin eventos históricos registrados.
        </div>
      ) : (
        <ol className="space-y-3">
          {items.map((item) => {
            const isSystem = item.origen_actor === "SISTEMA";
            return (
              <li
                key={item.cotizacion_historial_id}
                className="rounded-xl border border-border bg-surface-subtle/70 p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[10px] font-bold border ${
                        isSystem
                          ? "bg-warning/15 text-warning border-warning/30"
                          : "bg-primary/10 text-primary border-primary/25"
                      }`}
                    >
                      {isSystem ? (
                        <Bot className="w-3 h-3" />
                      ) : (
                        <UserIcon className="w-3 h-3" />
                      )}
                      {isSystem ? "SISTEMA AUTOMÁTICO" : item.usuario_nombre || "Usuario"}
                    </span>
                    <span className="text-xs font-bold text-foreground">
                      {EVENT_LABELS[item.tipo_evento] || item.tipo_evento}
                    </span>
                  </div>

                  <span className="font-mono text-[11px] text-foreground-muted">
                    {formatDateTimeRD(item.fecha_evento)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {DOCUMENT_AND_EMAIL_EVENTS.has(item.tipo_evento) ? (
                    renderEmailOrDocOutcomeBadge(item)
                  ) : (
                    <>
                      {item.estado_anterior_codigo && (
                        <>
                          <QuoteStatusBadge estado={item.estado_anterior_codigo} />
                          <ArrowRight className="w-3.5 h-3.5 text-foreground-muted" />
                        </>
                      )}
                      <QuoteStatusBadge estado={item.estado_nuevo_codigo} />
                    </>
                  )}
                </div>

                {item.motivo && (
                  <p className="text-xs text-foreground">
                    <span className="font-mono font-semibold text-foreground-secondary">Motivo:</span>{" "}
                    {item.motivo}
                  </p>
                )}

                {item.observaciones && (
                  <p className="text-xs text-foreground-secondary">{item.observaciones}</p>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
