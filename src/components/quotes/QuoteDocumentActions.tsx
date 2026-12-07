"use client";

import React, { useState } from "react";
import { Eye, Download, Printer, Mail, Loader2 } from "lucide-react";
import { QuoteDocumentCapabilities } from "@/lib/quotes/quotePdfTypes";
import { EstadoCotizacionCodigo } from "@/lib/quotes/quoteTypes";
import { parseQuoteApiError } from "./quoteFormatters";

interface QuoteDocumentActionsProps {
  cotizacionId: number;
  codigoCotizacion: string | null;
  estado: EstadoCotizacionCodigo;
  vigenciaExpirada: boolean;
  docCapabilities: QuoteDocumentCapabilities;
  onOpenPreview: () => void;
  onOpenEmail: () => void;
  onErrorFeedback: (message: string) => void;
  disabled?: boolean;
}

export function QuoteDocumentActions({
  cotizacionId,
  codigoCotizacion,
  estado,
  vigenciaExpirada,
  docCapabilities,
  onOpenPreview,
  onOpenEmail,
  onErrorFeedback,
  disabled = false,
}: QuoteDocumentActionsProps) {
  const [downloading, setDownloading] = useState(false);

  const canSendEmailNow =
    docCapabilities.canSendEmail &&
    docCapabilities.emailSendingOperational &&
    (estado === "EMITIDA" || estado === "APROBADA") &&
    !vigenciaExpirada;

  if (
    !docCapabilities.canViewPdf &&
    !docCapabilities.canDownloadPdf &&
    !docCapabilities.canPrintPdf &&
    !canSendEmailNow
  ) {
    return null;
  }

  const fallbackFileName =
    estado === "BORRADOR" || !codigoCotizacion
      ? "Cotizacion_Borrador.pdf"
      : `Cotizacion_${codigoCotizacion.replace(/[^A-Za-z0-9._-]/g, "-")}.pdf`;

  const handleDownloadPdf = async () => {
    if (downloading || disabled) return;
    setDownloading(true);
    try {
      const res = await fetch(`/api/cotizaciones/${cotizacionId}/pdf?disposition=attachment`, {
        method: "GET",
        cache: "no-store",
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        const parsed = parseQuoteApiError(res.status, json);
        onErrorFeedback(parsed.message);
        return;
      }

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = blobUrl;
        anchor.download = fallbackFileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
      }
    } catch {
      onErrorFeedback("No fue posible descargar el documento PDF.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {docCapabilities.canViewPdf && (
        <button
          type="button"
          disabled={disabled || downloading}
          onClick={onOpenPreview}
          className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-subtle px-3 py-1.5 text-xs font-mono font-semibold text-foreground hover:bg-hover transition-colors cursor-pointer disabled:opacity-50"
        >
          <Eye className="w-3.5 h-3.5 text-primary" />
          <span>Vista previa PDF</span>
        </button>
      )}

      {docCapabilities.canPrintPdf && (
        <button
          type="button"
          disabled={disabled || downloading}
          onClick={onOpenPreview}
          className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-subtle px-3 py-1.5 text-xs font-mono font-semibold text-foreground hover:bg-hover transition-colors cursor-pointer disabled:opacity-50"
        >
          <Printer className="w-3.5 h-3.5 text-foreground-secondary" />
          <span>Imprimir</span>
        </button>
      )}

      {docCapabilities.canDownloadPdf && (
        <button
          type="button"
          disabled={disabled || downloading}
          onClick={() => void handleDownloadPdf()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-mono font-semibold text-primary hover:bg-primary/20 transition-colors cursor-pointer disabled:opacity-50"
        >
          {downloading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
          <span>{downloading ? "Generando..." : "Descargar PDF"}</span>
        </button>
      )}

      {canSendEmailNow && (
        <button
          type="button"
          disabled
          onClick={onOpenEmail}
          title="Envío por correo deshabilitado"
          className="inline-flex items-center gap-1.5 rounded-xl border border-info/30 bg-info/10 px-3 py-1.5 text-xs font-mono font-semibold text-info transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Mail className="w-3.5 h-3.5" />
          <span>Enviar por correo</span>
        </button>
      )}
    </div>
  );
}
