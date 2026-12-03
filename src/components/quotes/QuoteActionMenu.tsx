"use client";

import React from "react";
import { Eye, Edit3, Send, CheckCircle2, XCircle, Ban, Copy } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EstadoCotizacionCodigo, QuoteUiCapabilities } from "@/lib/quotes/quoteTypes";
import { QuoteDialogActionType } from "./QuoteActionDialog";

export interface QuoteActionAvailability {
  canViewDetail: boolean;
  canEdit: boolean;
  canEmit: boolean;
  canApprove: boolean;
  canReject: boolean;
  canCancel: boolean;
  canDuplicate: boolean;
}

export function getAvailableQuoteActions(
  estado: EstadoCotizacionCodigo,
  vigenciaExpirada: boolean,
  totalLineas: number,
  capabilities: QuoteUiCapabilities,
  totalMonto?: number
): QuoteActionAvailability {
  return {
    canViewDetail: capabilities.canViewDetail,
    canEdit: estado === "BORRADOR" && capabilities.canEdit,
    canEmit:
      estado === "BORRADOR" &&
      totalLineas > 0 &&
      (totalMonto === undefined || Number(totalMonto) > 0) &&
      capabilities.canEmit,
    canApprove: estado === "EMITIDA" && !vigenciaExpirada && capabilities.canApprove,
    canReject: estado === "EMITIDA" && capabilities.canReject,
    canCancel:
      (estado === "BORRADOR" || estado === "EMITIDA" || estado === "APROBADA") &&
      capabilities.canCancel,
    canDuplicate: capabilities.canDuplicate,
  };
}

interface QuoteActionMenuProps {
  cotizacionId: number;
  estado: EstadoCotizacionCodigo;
  vigenciaExpirada: boolean;
  totalLineas: number;
  totalMonto?: number;
  capabilities: QuoteUiCapabilities;
  compact?: boolean;
  onOpenDetail?: (id: number) => void;
  onStartEdit?: (id: number) => void;
  onTriggerDialog: (action: Exclude<QuoteDialogActionType, "leave_dirty">) => void;
  disabled?: boolean;
}

export function QuoteActionMenu({
  cotizacionId,
  estado,
  vigenciaExpirada,
  totalLineas,
  totalMonto,
  capabilities,
  compact = false,
  onOpenDetail,
  onStartEdit,
  onTriggerDialog,
  disabled = false,
}: QuoteActionMenuProps) {
  const avail = getAvailableQuoteActions(
    estado,
    vigenciaExpirada,
    totalLineas,
    capabilities,
    totalMonto
  );

  if (compact) {
    return (
      <div className="inline-flex flex-wrap items-center justify-end gap-1">
        {avail.canViewDetail && onOpenDetail && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onOpenDetail(cotizacionId)}
            title="Ver detalle"
            className="p-1.5 rounded-lg border border-border bg-surface-subtle text-foreground-secondary hover:text-foreground hover:border-primary/40 transition-colors cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>
        )}
        {avail.canEdit && onStartEdit && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onStartEdit(cotizacionId)}
            title="Editar borrador"
            className="p-1.5 rounded-lg border border-border bg-surface-subtle text-foreground-secondary hover:text-primary hover:border-primary/40 transition-colors cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" />
          </button>
        )}
        {avail.canEmit && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onTriggerDialog("emit")}
            title="Emitir cotización"
            className="p-1.5 rounded-lg border border-info/30 bg-info/10 text-info hover:bg-info/20 transition-colors cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        )}
        {avail.canApprove && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onTriggerDialog("approve")}
            title="Aprobar cotización"
            className="p-1.5 rounded-lg border border-success/30 bg-success/10 text-success hover:bg-success/20 transition-colors cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
          </button>
        )}
        {avail.canReject && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onTriggerDialog("reject")}
            title="Rechazar cotización"
            className="p-1.5 rounded-lg border border-error/30 bg-error/10 text-error hover:bg-error/20 transition-colors cursor-pointer"
          >
            <XCircle className="w-3.5 h-3.5" />
          </button>
        )}
        {avail.canCancel && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onTriggerDialog("cancel")}
            title="Anular cotización"
            className="p-1.5 rounded-lg border border-error/30 bg-error/10 text-error hover:bg-error/20 transition-colors cursor-pointer"
          >
            <Ban className="w-3.5 h-3.5" />
          </button>
        )}
        {avail.canDuplicate && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onTriggerDialog("duplicate")}
            title="Duplicar a nuevo borrador"
            className="p-1.5 rounded-lg border border-border bg-surface-subtle text-foreground-secondary hover:text-foreground hover:border-primary/40 transition-colors cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {avail.canEdit && onStartEdit && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={disabled}
          onClick={() => onStartEdit(cotizacionId)}
          icon={<Edit3 className="w-3.5 h-3.5" />}
        >
          Editar Borrador
        </Button>
      )}
      {avail.canEmit && (
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={disabled}
          onClick={() => onTriggerDialog("emit")}
          icon={<Send className="w-3.5 h-3.5" />}
        >
          Emitir Cotización
        </Button>
      )}
      {avail.canApprove && (
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={disabled}
          onClick={() => onTriggerDialog("approve")}
          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
        >
          Aprobar
        </Button>
      )}
      {avail.canReject && (
        <Button
          type="button"
          variant="danger"
          size="sm"
          disabled={disabled}
          onClick={() => onTriggerDialog("reject")}
          icon={<XCircle className="w-3.5 h-3.5" />}
        >
          Rechazar
        </Button>
      )}
      {avail.canCancel && (
        <Button
          type="button"
          variant="danger"
          size="sm"
          disabled={disabled}
          onClick={() => onTriggerDialog("cancel")}
          icon={<Ban className="w-3.5 h-3.5" />}
        >
          Anular
        </Button>
      )}
      {avail.canDuplicate && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onTriggerDialog("duplicate")}
          icon={<Copy className="w-3.5 h-3.5" />}
        >
          Duplicar
        </Button>
      )}
    </div>
  );
}
