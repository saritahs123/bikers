"use client";

import React from "react";
import {
  FileEdit,
  Send,
  CheckCircle2,
  XCircle,
  Clock,
  ArrowRightCircle,
  Ban,
  AlertTriangle,
} from "lucide-react";
import { EstadoCotizacionCodigo } from "@/lib/quotes/quoteTypes";

interface QuoteStatusBadgeProps {
  estado: EstadoCotizacionCodigo;
  vigenciaExpirada?: boolean;
  size?: "sm" | "md";
}

const STATUS_CONFIG: Record<
  EstadoCotizacionCodigo,
  {
    label: string;
    classes: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  BORRADOR: {
    label: "BORRADOR",
    classes: "bg-surface-subtle text-foreground-secondary border-border",
    icon: FileEdit,
  },
  EMITIDA: {
    label: "EMITIDA",
    classes: "bg-info/15 text-info border-info/30",
    icon: Send,
  },
  APROBADA: {
    label: "APROBADA",
    classes: "bg-success/15 text-success border-success/30",
    icon: CheckCircle2,
  },
  RECHAZADA: {
    label: "RECHAZADA",
    classes: "bg-error/15 text-error border-error/30",
    icon: XCircle,
  },
  VENCIDA: {
    label: "VENCIDA",
    classes: "bg-warning/15 text-warning border-warning/30",
    icon: Clock,
  },
  CONVERTIDA: {
    label: "CONVERTIDA",
    classes: "bg-primary/15 text-primary border-primary/30",
    icon: ArrowRightCircle,
  },
  ANULADA: {
    label: "ANULADA",
    classes: "bg-error/15 text-error border-error/40 line-through decoration-1",
    icon: Ban,
  },
};

export function QuoteStatusBadge({
  estado,
  vigenciaExpirada = false,
  size = "sm",
}: QuoteStatusBadgeProps) {
  const cfg = STATUS_CONFIG[estado] || STATUS_CONFIG.BORRADOR;
  const Icon = cfg.icon;
  const padClass = size === "md" ? "px-3 py-1 text-xs" : "px-2 py-0.5 text-[11px]";

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border font-mono font-semibold tracking-wide ${padClass} ${cfg.classes}`}
      >
        <Icon className="w-3.5 h-3.5 shrink-0" />
        <span>{cfg.label}</span>
      </span>

      {estado === "APROBADA" && vigenciaExpirada && (
        <span
          title="La cotización conservó su aprobación histórica, pero superó su vigencia límite y no es elegible para conversión."
          className={`inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/15 text-warning font-mono font-semibold ${padClass}`}
        >
          <AlertTriangle className="w-3 h-3 shrink-0" />
          <span>VIGENCIA EXPIRADA</span>
        </span>
      )}
    </div>
  );
}
