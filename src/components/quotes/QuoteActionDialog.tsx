"use client";

import React, { useEffect, useId, useState } from "react";
import { Send, CheckCircle2, XCircle, Ban, Copy, AlertTriangle } from "lucide-react";
import SecurityConfirmDialog from "@/components/security/SecurityConfirmDialog";
import { formatMoneyRD } from "@/components/quotes/quoteFormatters";

interface SecurityConfirmDialogTypedProps {
  isOpen?: boolean;
  onClose?: () => void;
  onConfirm?: () => void;
  title?: string;
  description?: string;
  variant?: "danger" | "warning" | "default" | "success" | "info";
  icon?: React.ComponentType<{ size?: number }> | null;
  confirmLabel?: string;
  cancelLabel?: string;
  isLoading?: boolean;
  loadingLabel?: string;
  confirmDisabled?: boolean;
  details?: Array<{ label: string; value: string }> | null;
  extraContent?: React.ReactNode;
}

const ConfirmDialog =
  SecurityConfirmDialog as unknown as React.ComponentType<SecurityConfirmDialogTypedProps>;

export type QuoteDialogActionType =
  | "emit"
  | "approve"
  | "reject"
  | "cancel"
  | "duplicate"
  | "leave_dirty";

interface QuoteActionDialogProps {
  isOpen: boolean;
  actionType: QuoteDialogActionType | null;
  quoteSummary?: {
    codigo?: string | null;
    clienteNombre: string;
    total: number;
    diasVigencia: number;
  } | null;
  isLoading?: boolean;
  onClose: () => void;
  onConfirm: (payload?: { motivo?: string; observaciones?: string }) => void;
}

function QuoteActionDialogBody({
  actionType,
  quoteSummary,
  isLoading = false,
  onClose,
  onConfirm,
}: {
  actionType: QuoteDialogActionType;
  quoteSummary?: QuoteActionDialogProps["quoteSummary"];
  isLoading: boolean;
  onClose: () => void;
  onConfirm: (payload?: { motivo?: string; observaciones?: string }) => void;
}) {
  const [motivo, setMotivo] = useState("");
  const [observaciones, setObservaciones] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const uid = useId();
  const motivoId = `${uid}-motivo`;
  const observacionesId = `${uid}-observaciones`;
  const errorId = `${uid}-error`;

  const needsReason = actionType === "reject" || actionType === "cancel";
  const isZeroEmitBlocked =
    actionType === "emit" &&
    quoteSummary !== null &&
    quoteSummary !== undefined &&
    Number(quoteSummary.total) <= 0;

  const handleConfirm = () => {
    setFieldError(null);
    if (isZeroEmitBlocked) {
      setFieldError(
        "No se puede emitir una cotización con total RD$ 0.00. Puede conservarla como borrador o ajustar sus líneas o descuentos."
      );
      return;
    }
    const trimmedMotivo = motivo.trim();
    const trimmedObs = observaciones.trim();

    if (needsReason && (trimmedMotivo.length < 3 || trimmedMotivo.length > 255)) {
      setFieldError("El motivo es obligatorio (entre 3 y 255 caracteres).");
      return;
    }

    onConfirm({
      ...(needsReason ? { motivo: trimmedMotivo } : {}),
      ...(trimmedObs ? { observaciones: trimmedObs } : {}),
    });
  };

  const configMap: Record<
    QuoteDialogActionType,
    {
      title: string;
      description: string;
      variant: "default" | "success" | "warning" | "danger" | "info";
      icon: React.ComponentType<{ size?: number }>;
      confirmLabel: string;
      loadingLabel: string;
      details: Array<{ label: string; value: string }>;
    }
  > = {
    emit: {
      title: "Emitir Cotización Formalmente",
      description:
        "Al emitir la cotización se asignará un código correlativo definitivo, se calculará la vigencia y los precios/descuentos quedarán inmutables (no se podrá editar posteriormente).",
      variant: "info",
      icon: Send,
      confirmLabel: "Emitir Cotización",
      loadingLabel: "Emitiendo...",
      details: quoteSummary
        ? [
            { label: "Cliente", value: quoteSummary.clienteNombre },
            { label: "Total", value: formatMoneyRD(quoteSummary.total) },
            { label: "Vigencia", value: `${quoteSummary.diasVigencia} días calendario` },
          ]
        : [],
    },
    approve: {
      title: "Aprobar Cotización",
      description:
        "Confirma que el cliente ha aceptado la cotización dentro de su período de vigencia.",
      variant: "success",
      icon: CheckCircle2,
      confirmLabel: "Confirmar Aprobación",
      loadingLabel: "Aprobando...",
      details: quoteSummary
        ? [
            { label: "Cotización", value: quoteSummary.codigo || "—" },
            { label: "Cliente", value: quoteSummary.clienteNombre },
            { label: "Total", value: formatMoneyRD(quoteSummary.total) },
          ]
        : [],
    },
    reject: {
      title: "Rechazar Cotización",
      description:
        "La cotización pasará al estado RECHAZADA de forma permanente en su ciclo comercial.",
      variant: "danger",
      icon: XCircle,
      confirmLabel: "Confirmar Rechazo",
      loadingLabel: "Rechazando...",
      details: quoteSummary
        ? [
            { label: "Cotización", value: quoteSummary.codigo || "—" },
            { label: "Cliente", value: quoteSummary.clienteNombre },
          ]
        : [],
    },
    cancel: {
      title: "Anular Cotización",
      description:
        "La anulación deja el documento sin efecto comercial, pero NO elimina el registro ni su historial auditable.",
      variant: "danger",
      icon: Ban,
      confirmLabel: "Anular Cotización",
      loadingLabel: "Anulando...",
      details: quoteSummary
        ? [
            { label: "Cotización", value: quoteSummary.codigo || "Sin emitir (Borrador)" },
            { label: "Cliente", value: quoteSummary.clienteNombre },
          ]
        : [],
    },
    duplicate: {
      title: "Duplicar Cotización a Nuevo Borrador",
      description:
        "Se creará una nueva cotización independiente en estado BORRADOR utilizando los precios y descuentos por nivel vigentes del catálogo actual (sin copiar aprobaciones ni código anterior).",
      variant: "warning",
      icon: Copy,
      confirmLabel: "Duplicar a Borrador",
      loadingLabel: "Duplicando...",
      details: quoteSummary
        ? [
            { label: "Origen", value: quoteSummary.codigo || "Borrador origen" },
            { label: "Cliente", value: quoteSummary.clienteNombre },
          ]
        : [],
    },
    leave_dirty: {
      title: "Descartar Cambios Sin Guardar",
      description:
        "Tienes cambios pendientes en este borrador. Si sales ahora sin guardar, se perderán las modificaciones en curso (no se anulará ninguna cotización existente).",
      variant: "warning",
      icon: AlertTriangle,
      confirmLabel: "Salir sin guardar",
      loadingLabel: "Saliendo...",
      details: [],
    },
  };

  const cfg = configMap[actionType];

  const extraContent =
    actionType === "approve" ||
    actionType === "reject" ||
    actionType === "cancel" ||
    isZeroEmitBlocked ? (
      <div className="space-y-3 text-left">
        {isZeroEmitBlocked && (
          <div
            role="alert"
            className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs font-sans text-foreground"
          >
            No se puede emitir una cotización con total <strong>RD$ 0.00</strong>. Puede
            conservarla como borrador o editar sus líneas antes de emitir.
          </div>
        )}
        {needsReason && (
          <div className="space-y-1">
            <label
              htmlFor={motivoId}
              className="block text-[11px] font-mono font-bold uppercase text-foreground-secondary"
            >
              Motivo obligatorio (3 - 255 caracteres) *
            </label>
            <input
              id={motivoId}
              type="text"
              maxLength={255}
              value={motivo}
              aria-invalid={Boolean(fieldError)}
              aria-describedby={fieldError ? errorId : undefined}
              onChange={(e) => {
                setMotivo(e.target.value);
                setFieldError(null);
              }}
              placeholder={
                actionType === "reject"
                  ? "Ej. Cliente optó por otra alternativa..."
                  : "Ej. Solicitud duplicada o corrección administrativa..."
              }
              className="w-full rounded-lg border border-border bg-input px-3 py-2 text-xs font-sans text-foreground focus:outline-none focus:border-primary"
            />
          </div>
        )}

        <div className="space-y-1">
          <label
            htmlFor={observacionesId}
            className="block text-[11px] font-mono font-bold uppercase text-foreground-secondary"
          >
            Observaciones adicionales (Opcional)
          </label>
          <textarea
            id={observacionesId}
            rows={2}
            maxLength={1000}
            value={observaciones}
            onChange={(e) => setObservaciones(e.target.value)}
            placeholder="Notas opcionales para la bitácora histórica..."
            className="w-full rounded-lg border border-border bg-input px-3 py-2 text-xs font-sans text-foreground focus:outline-none focus:border-primary"
          />
        </div>

        {fieldError && (
          <p id={errorId} role="alert" className="text-xs font-mono text-error">
            {fieldError}
          </p>
        )}
      </div>
    ) : null;

  return (
    <ConfirmDialog
      isOpen
      onClose={onClose}
      onConfirm={handleConfirm}
      title={cfg.title}
      description={cfg.description}
      variant={cfg.variant}
      icon={cfg.icon}
      confirmLabel={cfg.confirmLabel}
      cancelLabel="Cancelar"
      isLoading={isLoading}
      loadingLabel={cfg.loadingLabel}
      confirmDisabled={isZeroEmitBlocked}
      details={cfg.details.length > 0 ? cfg.details : null}
      extraContent={extraContent}
    />
  );
}

export function QuoteActionDialog({
  isOpen,
  actionType,
  quoteSummary,
  isLoading = false,
  onClose,
  onConfirm,
}: QuoteActionDialogProps) {
  useEffect(() => {
    // Kept lightweight hook check only if needed externally
  }, []);

  if (!isOpen || !actionType) return null;

  return (
    <QuoteActionDialogBody
      key={`${actionType}-${quoteSummary?.codigo ?? "draft"}`}
      actionType={actionType}
      quoteSummary={quoteSummary}
      isLoading={isLoading}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}
