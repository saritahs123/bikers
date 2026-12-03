"use client";

import React, { useEffect, useRef, useState } from "react";
import { X, Download, Printer, FileText, Loader2, AlertCircle } from "lucide-react";
import { QuoteDocumentCapabilities } from "@/lib/quotes/quotePdfTypes";
import { EstadoCotizacionCodigo } from "@/lib/quotes/quoteTypes";
import { parseQuoteApiError } from "./quoteFormatters";

interface QuotePdfPreviewProps {
  isOpen: boolean;
  cotizacionId: number;
  codigoCotizacion: string | null;
  estado: EstadoCotizacionCodigo;
  docCapabilities: QuoteDocumentCapabilities;
  onClose: () => void;
}

export function QuotePdfPreview({
  isOpen,
  cotizacionId,
  codigoCotizacion,
  estado,
  docCapabilities,
  onClose,
}: QuotePdfPreviewProps) {
  if (!isOpen) return null;

  return (
    <QuotePdfPreviewBody
      key={`${cotizacionId}-${estado}-${codigoCotizacion || "draft"}`}
      cotizacionId={cotizacionId}
      codigoCotizacion={codigoCotizacion}
      estado={estado}
      docCapabilities={docCapabilities}
      onClose={onClose}
    />
  );
}

function QuotePdfPreviewBody({
  cotizacionId,
  codigoCotizacion,
  estado,
  docCapabilities,
  onClose,
}: Omit<QuotePdfPreviewProps, "isOpen">) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [downloading, setDownloading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const activeUrlRef = useRef<string | null>(null);

  const fileName =
    estado === "BORRADOR" || !codigoCotizacion
      ? "Cotizacion_Borrador.pdf"
      : `Cotizacion_${codigoCotizacion.replace(/[^A-Za-z0-9._-]/g, "-")}.pdf`;

  useEffect(() => {
    const controller = new AbortController();

    const loadPreview = async () => {
      try {
        const res = await fetch(`/api/cotizaciones/${cotizacionId}/pdf?disposition=inline`, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        if (!res.ok) {
          const json = await res.json().catch(() => ({}));
          const parsed = parseQuoteApiError(res.status, json);
          setError(parsed.message);
          return;
        }

        const blob = await res.blob();
        if (controller.signal.aborted) return;

        const nextUrl = URL.createObjectURL(blob);
        if (activeUrlRef.current) {
          URL.revokeObjectURL(activeUrlRef.current);
        }
        activeUrlRef.current = nextUrl;
        setBlobUrl(nextUrl);
        setError(null);
      } catch (err) {
        if ((err as Error)?.name === "AbortError" || controller.signal.aborted) return;
        setError("No se pudo generar la vista previa del documento PDF.");
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        void loadPreview();
      }
    });

    return () => {
      controller.abort();
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, [cotizacionId]);

  const handleDownload = async () => {
    if (!docCapabilities.canDownloadPdf || downloading) return;
    setDownloading(true);
    try {
      const res = await fetch(`/api/cotizaciones/${cotizacionId}/pdf?disposition=attachment`, {
        method: "GET",
        cache: "no-store",
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setError(parseQuoteApiError(res.status, json).message);
        return;
      }
      const blob = await res.blob();
      const tmpUrl = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = tmpUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } finally {
        setTimeout(() => URL.revokeObjectURL(tmpUrl), 2500);
      }
    } catch {
      setError("Error de conexión al descargar el documento PDF.");
    } finally {
      setDownloading(false);
    }
  };

  const handlePrint = () => {
    if (!docCapabilities.canPrintPdf || !blobUrl) return;
    try {
      const win = iframeRef.current?.contentWindow;
      if (win) {
        win.focus();
        win.print();
        return;
      }
    } catch {
      // Fallback en caso de restricción del visor integrado
    }
    const popup = window.open(blobUrl, "_blank");
    if (popup) popup.focus();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Vista previa PDF ${codigoCotizacion || "Borrador"}`}
    >
      <div className="bg-card border border-border rounded-2xl w-full max-w-5xl h-[90vh] shadow-2xl overflow-hidden flex flex-col">
        {/* Encabezado alineado a RideLab RD */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-border bg-surface-subtle">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-primary/10 border border-primary/30 text-primary shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-foreground font-mono truncate">
                Vista Previa de Cotización · {codigoCotizacion || "Borrador (Sin emitir)"}
              </h3>
              <p className="text-[11px] font-mono text-foreground-muted truncate">{fileName}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {docCapabilities.canPrintPdf && (
              <button
                type="button"
                disabled={loading || !blobUrl || Boolean(error)}
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-mono font-semibold text-foreground hover:bg-hover transition-colors cursor-pointer disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir</span>
              </button>
            )}

            {docCapabilities.canDownloadPdf && (
              <button
                type="button"
                disabled={loading || downloading || Boolean(error)}
                onClick={() => void handleDownload()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary-button-bg px-3.5 py-1.5 text-xs font-mono font-bold text-primary-foreground hover:brightness-110 transition-all cursor-pointer disabled:opacity-50"
              >
                {downloading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Descargar PDF</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar vista previa"
              className="p-1.5 rounded-lg text-foreground-muted hover:text-foreground hover:bg-hover transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Visor de documento siempre sobre fondo blanco */}
        <div className="flex-1 bg-slate-200 dark:bg-slate-900/90 p-3 sm:p-5 overflow-hidden flex items-center justify-center">
          {loading ? (
            <div className="flex flex-col items-center gap-2 text-xs font-mono text-foreground-muted">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
              <span>Generando documento PDF corporativo A4...</span>
            </div>
          ) : error ? (
            <div className="max-w-md rounded-2xl border border-error/30 bg-card p-6 text-center space-y-3 shadow-lg">
              <AlertCircle className="w-8 h-8 text-error mx-auto" />
              <div className="text-sm font-bold text-foreground">No se pudo cargar el PDF</div>
              <p className="text-xs text-foreground-secondary">{error}</p>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center rounded-xl border border-border bg-surface-subtle px-4 py-2 text-xs font-mono font-semibold text-foreground hover:bg-hover cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          ) : blobUrl ? (
            <iframe
              ref={iframeRef}
              src={blobUrl}
              title={`Documento ${fileName}`}
              className="w-full h-full rounded-lg border border-slate-300 bg-white shadow-xl"
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
