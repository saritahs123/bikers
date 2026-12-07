"use client";

import React from "react";
import {
  FileText,
  DollarSign,
  CheckCircle2,
  ArrowRightCircle,
  TrendingUp,
  Coins,
  Send,
  Clock,
  ShieldCheck,
  AlertTriangle,
  XCircle,
  Ban,
  FileEdit,
  Receipt,
  Wrench,
} from "lucide-react";
import { ReportKpiCard } from "@/components/reports/ReportKpiCard";
import { formatMoneyRD } from "@/components/quotes/quoteFormatters";
import type {
  QuoteReportComplementaryKpisDto,
  QuoteReportMainKpisDto,
} from "@/lib/quotes/quoteReportTypes";

interface QuoteReportKpisProps {
  main?: QuoteReportMainKpisDto;
  complementary?: QuoteReportComplementaryKpisDto;
  showComplementary?: boolean;
  isLoading: boolean;
}

export function QuoteReportKpis({
  main,
  complementary,
  showComplementary = false,
  isLoading,
}: QuoteReportKpisProps) {
  const m = main || {
    total_cotizaciones: 0,
    monto_cotizado: 0,
    cotizaciones_aprobadas_sin_convertir: 0,
    cotizaciones_convertidas: 0,
    monto_convertido: 0,
    tasa_conversion_porcentaje: 0,
    tasa_conversion_numerador: 0,
    tasa_conversion_denominador: 0,
    tasa_conversion_tiene_elegibles: false,
    tasa_conversion_alcance: "POBLACION_FILTRADA" as const,
    tasa_conversion_nota: "Sin datos consultados.",
  };

  const c = complementary || {
    emitidas_ciclo: 0,
    pendientes_aprobacion: 0,
    aprobadas_vigentes: 0,
    aprobadas_vigencia_vencida: 0,
    rechazadas: 0,
    vencidas: 0,
    anuladas: 0,
    borradores: 0,
    conversiones_factura_directa: 0,
    conversiones_orden_trabajo: 0,
  };

  const complementaryItems = [
    {
      label: "Emitidas en el ciclo",
      value: c.emitidas_ciclo,
      desc: "Con emisión registrada",
      icon: Send,
      tone: "text-info",
    },
    {
      label: "Pendientes de aprobación",
      value: c.pendientes_aprobacion,
      desc: "Actualmente en EMITIDA",
      icon: Clock,
      tone: "text-info",
    },
    {
      label: "Aprobadas vigentes",
      value: c.aprobadas_vigentes,
      desc: "APROBADA dentro de vigencia",
      icon: ShieldCheck,
      tone: "text-success",
    },
    {
      label: "Aprob. vigencia vencida",
      value: c.aprobadas_vigencia_vencida,
      desc: "Conservan estado APROBADA",
      icon: AlertTriangle,
      tone: "text-warning",
    },
    {
      label: "Rechazadas",
      value: c.rechazadas,
      desc: "Estado RECHAZADA",
      icon: XCircle,
      tone: "text-error",
    },
    {
      label: "Vencidas",
      value: c.vencidas,
      desc: "Estado VENCIDA",
      icon: Clock,
      tone: "text-warning",
    },
    {
      label: "Anuladas",
      value: c.anuladas,
      desc: "Excluidas de monto y tasa",
      icon: Ban,
      tone: "text-error",
    },
    {
      label: "En borrador",
      value: c.borradores,
      desc: "Excluidas de monto y tasa",
      icon: FileEdit,
      tone: "text-foreground-secondary",
    },
    {
      label: "A factura directa",
      value: c.conversiones_factura_directa,
      desc: "Conversiones FACTURA",
      icon: Receipt,
      tone: "text-primary",
    },
    {
      label: "A orden de trabajo",
      value: c.conversiones_orden_trabajo,
      desc: "Conversiones ORDEN_TRABAJO",
      icon: Wrench,
      tone: "text-primary",
    },
  ];

  return (
    <div className="space-y-4">
      {/* 6 Indicadores Principales */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-stretch">
        <ReportKpiCard
          label="Total de Cotizaciones"
          value={m.total_cotizaciones.toLocaleString("es-DO")}
          sublabel="Cantidad de cotizaciones registradas en el período bajo los filtros aplicados"
          variant="neutral"
          icon={<FileText className="w-4 h-4 text-foreground-secondary" />}
          isLoading={isLoading}
        />

        <ReportKpiCard
          label="Monto Cotizado"
          value={formatMoneyRD(m.monto_cotizado)}
          sublabel="Sumatoria histórica de emitidas no anuladas (excluye borradores y anuladas)"
          variant="blue"
          icon={<DollarSign className="w-4 h-4 text-blue-500" />}
          isLoading={isLoading}
        />

        <ReportKpiCard
          label="Aprobadas sin Convertir"
          value={m.cotizaciones_aprobadas_sin_convertir.toLocaleString("es-DO")}
          sublabel="Cotizaciones actualmente en estado APROBADA disponibles en cartera"
          variant="emerald"
          icon={<CheckCircle2 className="w-4 h-4 text-emerald-500" />}
          isLoading={isLoading}
        />

        <ReportKpiCard
          label="Cotizaciones Convertidas"
          value={m.cotizaciones_convertidas.toLocaleString("es-DO")}
          sublabel="Cotizaciones de la población con conversión registrada a Factura u OT"
          variant="primary"
          icon={<ArrowRightCircle className="w-4 h-4 text-primary" />}
          isLoading={isLoading}
        />

        <ReportKpiCard
          label="Monto Convertido"
          value={formatMoneyRD(m.monto_convertido)}
          sublabel="Importe original cotizado de las convertidas (no representa facturación ni cobros)"
          variant="amber"
          icon={<Coins className="w-4 h-4 text-amber-500" />}
          isLoading={isLoading}
        />

        <ReportKpiCard
          label="Tasa de Conversión"
          value={
            m.tasa_conversion_tiene_elegibles
              ? `${m.tasa_conversion_porcentaje.toFixed(2)}%`
              : "0.00%"
          }
          sublabel={m.tasa_conversion_nota}
          variant="emerald"
          icon={<TrendingUp className="w-4 h-4 text-emerald-500" />}
          isLoading={isLoading}
        />
      </div>

      {/* 10 Indicadores Complementarios */}
      {showComplementary && (
      <div className="rounded-2xl border border-border bg-card p-3.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 border-b border-border/70">
          <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-foreground-secondary">
            Desglose Complementario de Estados, Vigencias y Conversiones
          </span>
          <span className="text-[10.5px] font-mono text-foreground-muted">
            Estado actual vigente al momento de la consulta
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
          {complementaryItems.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.label}
                className="rounded-xl border border-border/80 bg-surface-subtle/60 px-3 py-2 flex flex-col justify-between gap-1"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-mono font-semibold uppercase text-foreground-secondary truncate">
                    {item.label}
                  </span>
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${item.tone}`} />
                </div>
                {isLoading ? (
                  <div className="h-5 w-10 bg-surface animate-pulse rounded" />
                ) : (
                  <div className="text-base font-bold font-mono text-foreground">
                    {item.value.toLocaleString("es-DO")}
                  </div>
                )}
                <div className="text-[10px] text-foreground-muted truncate" title={item.desc}>
                  {item.desc}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      )}
    </div>
  );
}
