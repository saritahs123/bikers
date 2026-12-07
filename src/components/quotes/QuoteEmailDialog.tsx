"use client";

import React, { useEffect, useId, useState } from "react";
import { Mail, X, Paperclip, Send, Loader2, Lock } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { QuoteDocumentCapabilities } from "@/lib/quotes/quotePdfTypes";
import { generateIdempotencyKey, parseQuoteApiError } from "./quoteFormatters";

interface QuoteEmailDialogProps {
  isOpen: boolean;
  cotizacionId: number;
  codigoCotizacion: string | null;
  empresaNombre: string;
  clienteNombre: string;
  clienteCorreo: string | null;
  totalFormateado: string;
  fechaVencimientoFormateada: string;
  docCapabilities: QuoteDocumentCapabilities;
  onClose: () => void;
  onSentSuccess: (message: string) => void;
}

export function QuoteEmailDialog(props: QuoteEmailDialogProps) {
  if (!props.isOpen) return null;

  return (
    <QuoteEmailDialogBody
      key={`${props.cotizacionId}-${props.codigoCotizacion || "quote"}`}
      {...props}
    />
  );
}

function QuoteEmailDialogBody({
  cotizacionId,
  codigoCotizacion,
  empresaNombre,
  clienteNombre,
  clienteCorreo,
  totalFormateado,
  fechaVencimientoFormateada,
  docCapabilities,
  onClose,
  onSentSuccess,
}: QuoteEmailDialogProps) {
  const codigo = codigoCotizacion || `COT-${cotizacionId}`;
  const defaultSubject = `Cotización ${codigo} | ${empresaNombre}`;
  const defaultMessage = [
    `Estimado/a ${clienteNombre}:`,
    "",
    `Adjuntamos la cotización ${codigo}, correspondiente a los productos y servicios solicitados.`,
    "",
    `Total cotizado: ${totalFormateado}`,
    `Fecha de vencimiento: ${fechaVencimientoFormateada}`,
    "",
    "Quedamos a su disposición para cualquier consulta o información adicional.",
    "",
    "Gracias por confiar en nosotros.",
    "",
    "Saludos cordiales,",
    `Equipo de ${empresaNombre}.`,
  ].join("\n");

  const [destinatario, setDestinatario] = useState<string>(clienteCorreo || "");
  const [asunto, setAsunto] = useState<string>(defaultSubject);
  const [mensaje, setMensaje] = useState<string>(defaultMessage);
  const [sending, setSending] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [idempotencyKey] = useState<string>(() =>
    generateIdempotencyKey(`quote-email-${cotizacionId}`)
  );

  const attachmentName = codigoCotizacion
    ? `Cotizacion_${codigoCotizacion.replace(/[^A-Za-z0-9._-]/g, "-")}.pdf`
    : "Cotizacion_Borrador.pdf";

  const hasClientEmail = Boolean((clienteCorreo || "").trim());
  const uid = useId();
  const ids = {
    codigo: `${uid}-codigo`,
    cliente: `${uid}-cliente`,
    destinatario: `${uid}-destinatario`,
    asunto: `${uid}-asunto`,
    mensaje: `${uid}-mensaje`,
  };

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && !sending) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sending, onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;

    if (!hasClientEmail && !docCapabilities.canOverrideEmailRecipient) {
      setErrorMsg("El cliente no tiene un correo electrónico registrado.");
      return;
    }

    setSending(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/cotizaciones/${cotizacionId}/email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          destinatario: destinatario.trim() || undefined,
          asunto: asunto.trim(),
          mensaje: mensaje.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const parsed = parseQuoteApiError(res.status, json);
        setErrorMsg(parsed.message);
        return;
      }
      onSentSuccess(
        json.mensaje_usuario ||
          (json.simulated
            ? "Envío simulado correctamente en ambiente de pruebas."
            : "Cotización enviada al servicio de correo.")
      );
      onClose();
    } catch {
      // Conservar mensaje redactado y no cerrar automáticamente ante error recuperable
      setErrorMsg("No fue posible enviar la cotización. Verifica la conexión e intenta de nuevo.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Enviar cotización por correo"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-surface-elevated border border-border rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-surface-subtle">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-info/10 border border-info/30 text-info">
              <Mail className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-foreground">Enviar cotización por correo</h3>
              <p className="text-xs font-mono text-foreground-muted">
                Cotización {codigo} · {clienteNombre}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            aria-label="Cerrar diálogo"
            className="p-1.5 rounded-lg text-foreground-muted hover:text-foreground hover:bg-hover transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto max-h-[75vh]">
          {!hasClientEmail && (
            <Alert variant="warning" title="Correo no disponible">
              El cliente no tiene un correo electrónico registrado. Actualiza la ficha del cliente
              antes de enviar la cotización.
            </Alert>
          )}

          {errorMsg && (
            <Alert variant="error" title="Resultado del envío" onClose={() => setErrorMsg(null)}>
              {errorMsg}
            </Alert>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={ids.codigo} className="block text-xs font-mono font-bold uppercase text-foreground-secondary mb-1">
                Código de cotización
              </label>
              <input
                id={ids.codigo}
                type="text"
                value={codigo}
                readOnly
                className="w-full rounded-lg border border-border bg-surface-subtle px-3 py-2 text-xs font-mono text-foreground focus:outline-none read-only:opacity-85"
              />
            </div>
            <div>
              <label htmlFor={ids.cliente} className="block text-xs font-mono font-bold uppercase text-foreground-secondary mb-1">
                Nombre del cliente
              </label>
              <input
                id={ids.cliente}
                type="text"
                value={clienteNombre}
                readOnly
                className="w-full rounded-lg border border-border bg-surface-subtle px-3 py-2 text-xs text-foreground focus:outline-none read-only:opacity-85"
              />
            </div>
          </div>

          <div>
            <label htmlFor={ids.destinatario} className="flex items-center justify-between text-xs font-mono font-bold uppercase text-foreground-secondary mb-1">
              <span>Correo electrónico autorizado</span>
              {!docCapabilities.canOverrideEmailRecipient && (
                <span className="inline-flex items-center gap-1 text-[10px] font-normal text-foreground-muted">
                  <Lock className="w-3 h-3" />
                  Solo lectura · Correo del cliente
                </span>
              )}
            </label>
            <input
              id={ids.destinatario}
              type="email"
              value={destinatario}
              readOnly={!docCapabilities.canOverrideEmailRecipient}
              onChange={(e) => setDestinatario(e.target.value)}
              disabled={sending}
              placeholder="cliente@ejemplo.com"
              className="w-full rounded-lg border border-border bg-input px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:border-primary read-only:opacity-80"
            />
          </div>

          <div>
            <label htmlFor={ids.asunto} className="block text-xs font-mono font-bold uppercase text-foreground-secondary mb-1">
              Asunto
            </label>
            <input
              id={ids.asunto}
              type="text"
              maxLength={200}
              value={asunto}
              onChange={(e) => setAsunto(e.target.value)}
              disabled={sending}
              className="w-full rounded-lg border border-border bg-input px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
            />
          </div>

          <div>
            <label htmlFor={ids.mensaje} className="block text-xs font-mono font-bold uppercase text-foreground-secondary mb-1">
              Mensaje
            </label>
            <textarea
              id={ids.mensaje}
              rows={7}
              maxLength={4000}
              value={mensaje}
              onChange={(e) => setMensaje(e.target.value)}
              disabled={sending}
              className="w-full rounded-lg border border-border bg-input p-3 text-xs text-foreground focus:outline-none focus:border-primary"
            />
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs font-mono text-foreground-secondary">
            <Paperclip className="w-3.5 h-3.5 text-primary shrink-0" />
            <span className="truncate">Documento adjunto: {attachmentName}</span>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 px-5 py-3.5 border-t border-border bg-surface-subtle">
          <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={sending}>
            Cancelar
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={sending || (!hasClientEmail && !docCapabilities.canOverrideEmailRecipient)}
          >
            {sending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>{sending ? "Enviando..." : "Enviar correo"}</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
