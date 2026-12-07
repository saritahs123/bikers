"use client";

import React from "react";
import { Loader2, Calculator, AlertCircle } from "lucide-react";
import { formatMoneyRD } from "@/components/quotes/quoteFormatters";

interface QuoteTotalsSummaryProps {
  subtotalBruto: number;
  descuentoManual: number;
  descuentoNivel: number;
  descuentoTotal: number;
  baseImponible: number;
  porcientoImpuesto: number;
  impuestoTotal: number;
  total: number;
  porcientoDescuentoServicio?: number;
  porcientoDescuentoProducto?: number;
  isCalculating?: boolean;
  isStale?: boolean;
  calculationError?: string | null;
}

export function QuoteTotalsSummary({
  subtotalBruto,
  descuentoManual,
  descuentoNivel,
  descuentoTotal,
  baseImponible,
  porcientoImpuesto,
  impuestoTotal,
  total,
  porcientoDescuentoServicio = 0,
  porcientoDescuentoProducto = 0,
  isCalculating = false,
  isStale = false,
  calculationError = null,
}: QuoteTotalsSummaryProps) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
      <div className="flex items-center justify-between border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-muted text-primary">
            <Calculator className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground">Resumen Monetario</h3>
            <p className="text-[11px] font-mono text-foreground-muted">
              Importes expresados en pesos dominicanos (RD$)
            </p>
          </div>
        </div>
        {isCalculating && (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-primary">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Calculando...
          </span>
        )}
      </div>

      {calculationError && (
        <div className="flex items-start gap-2 rounded-xl border border-error/30 bg-error/10 p-3 text-xs text-error">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{calculationError}</span>
        </div>
      )}

      <div className={`space-y-2.5 text-xs font-mono ${isStale && !calculationError ? "opacity-70" : ""}`}>
        <div className="flex items-center justify-between text-foreground-secondary">
          <span>Subtotal bruto</span>
          <span className="text-foreground font-semibold">{formatMoneyRD(subtotalBruto)}</span>
        </div>

        {descuentoManual > 0 && (
          <div className="flex items-center justify-between text-foreground-secondary">
            <span>Descuento manual</span>
            <span className="text-success">- {formatMoneyRD(descuentoManual)}</span>
          </div>
        )}

        <div className="flex items-center justify-between text-foreground-secondary">
          <span>
            Descuento por nivel
            {(porcientoDescuentoProducto > 0 || porcientoDescuentoServicio > 0) && (
              <span className="ml-1 text-[10px] text-foreground-muted">
                ({porcientoDescuentoProducto}% P / {porcientoDescuentoServicio}% S)
              </span>
            )}
          </span>
          <span className="text-success">- {formatMoneyRD(descuentoNivel)}</span>
        </div>

        <div className="flex items-center justify-between text-foreground-secondary">
          <span>Descuento total</span>
          <span className="text-success font-semibold">- {formatMoneyRD(descuentoTotal)}</span>
        </div>

        <div className="border-t border-border/70 pt-2.5 flex items-center justify-between text-foreground-secondary">
          <span>Base imponible</span>
          <span className="text-foreground font-semibold">{formatMoneyRD(baseImponible)}</span>
        </div>

        <div className="flex items-center justify-between text-foreground-secondary">
          <span>ITBIS ({Number(porcientoImpuesto).toFixed(2)}%)</span>
          <span className="text-foreground font-semibold">{formatMoneyRD(impuestoTotal)}</span>
        </div>

        <div className="mt-2 rounded-xl border border-primary/25 bg-primary-muted/60 px-4 py-3 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-foreground">
            Total Cotizado
          </span>
          <span className="text-xl font-black tracking-tight text-foreground">
            {formatMoneyRD(total)}
          </span>
        </div>
      </div>
    </div>
  );
}
