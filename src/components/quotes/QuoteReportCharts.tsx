"use client";

import React, { useState } from "react";
import { BarChart3, PieChart, ArrowRightLeft, Info } from "lucide-react";
import { QuoteStatusBadge } from "@/components/quotes/QuoteStatusBadge";
import { formatMoneyRD } from "@/components/quotes/quoteFormatters";
import type {
  QuoteReportConversionDestinationItem,
  QuoteReportEvolutionPoint,
  QuoteReportStatusDistributionItem,
} from "@/lib/quotes/quoteReportTypes";
import type { EstadoCotizacionCodigo } from "@/lib/quotes/quoteTypes";

interface QuoteReportChartsProps {
  distribucionEstados: QuoteReportStatusDistributionItem[];
  totalPoblacion: number;
  evolucion?: {
    agrupacion: "DAY" | "WEEK" | "MONTH";
    criterio_agrupacion_texto: string;
    total_emitidas_evento: number;
    total_convertidas_evento: number;
    serie: QuoteReportEvolutionPoint[];
  };
  conversiones?: {
    total_conversiones: number;
    items: QuoteReportConversionDestinationItem[];
  };
  section?: "all" | "summary" | "evolution";
  isLoading: boolean;
}

const STATUS_BAR_COLOR: Record<EstadoCotizacionCodigo, string> = {
  BORRADOR: "bg-foreground-muted/60",
  EMITIDA: "bg-info",
  APROBADA: "bg-success",
  RECHAZADA: "bg-error",
  VENCIDA: "bg-warning",
  CONVERTIDA: "bg-primary",
  ANULADA: "bg-error/75",
};

export function QuoteReportCharts({
  distribucionEstados,
  totalPoblacion,
  evolucion,
  conversiones,
  section = "all",
  isLoading,
}: QuoteReportChartsProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const evoSeries = evolucion?.serie || [];
  const maxEvoVal = evoSeries.reduce(
    (mx, pt) => Math.max(mx, pt.emitidas_evento, pt.convertidas_evento),
    0
  );
  const yAxisMax =
    maxEvoVal <= 4 ? 4 : maxEvoVal <= 10 ? Math.ceil(maxEvoVal / 2) * 2 : Math.ceil(maxEvoVal / 4) * 4;
  const yTicks = [
    yAxisMax,
    Math.round(yAxisMax * 0.75),
    Math.round(yAxisMax * 0.5),
    Math.round(yAxisMax * 0.25),
    0,
  ];
  const hasAnyEventActivity =
    (evolucion?.total_emitidas_evento || 0) > 0 || (evolucion?.total_convertidas_evento || 0) > 0;

  const convItems = conversiones?.items || [];
  const totalConv = conversiones?.total_conversiones || 0;
  const showSummary = section === "all" || section === "summary";
  const showEvolution = section === "all" || section === "evolution";

  return (
    <div className="space-y-4">
      {/* Fila superior: Distribución por Estado + Conversiones por Destino */}
      {showSummary && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Gráfico 1: Distribución por Estado (7 cols) */}
        <div className="lg:col-span-7 rounded-2xl border border-border bg-card px-4 py-3 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2.5 border-b border-border/70">
              <div>
                <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <PieChart className="w-4 h-4 text-primary" />
                  Distribución por Estado (Población)
                </h2>
                <p className="text-[11px] font-mono text-foreground-muted">
                  Todos los estados comerciales sobre cotizaciones registradas en el período
                </p>
              </div>
              <span className="text-[11px] font-mono font-semibold text-foreground-secondary bg-surface-subtle border border-border rounded-lg px-2.5 py-0.5">
                Total población: <strong className="text-foreground">{totalPoblacion}</strong>
              </span>
            </div>

            {isLoading ? (
              <div className="space-y-2 py-2">
                {Array.from({ length: 7 }).map((_, i) => (
                  <div key={i} className="h-5 bg-surface-subtle animate-pulse rounded-lg" />
                ))}
              </div>
            ) : (
              <div className="space-y-1.5">
                {distribucionEstados.map((st) => {
                  const pct = totalPoblacion > 0 ? st.porcentaje : 0;
                  const barWidth = pct > 0 ? Math.max(3, pct) : 0;
                  return (
                    <div
                      key={st.codigo}
                      className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 py-0.5 text-xs font-mono"
                    >
                      <div className="w-28 shrink-0">
                        <QuoteStatusBadge estado={st.codigo} size="sm" />
                      </div>
                      <div className="flex-1 min-w-[90px] h-1.5 rounded-full bg-surface-subtle border border-border/70 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            STATUS_BAR_COLOR[st.codigo] || "bg-primary"
                          }`}
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                      <div className="flex items-center gap-2.5 text-right shrink-0">
                        <span className="text-foreground-muted text-[11px] min-w-[74px]">
                          {formatMoneyRD(st.monto_total)}
                        </span>
                        <span className="font-bold text-foreground w-7">
                          {st.cantidad}
                        </span>
                        <span className="text-foreground-secondary w-12">
                          {pct.toFixed(1)}%
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {totalPoblacion === 0 && !isLoading && (
            <div className="mt-2 pt-2 border-t border-border/60 text-[11px] font-mono text-foreground-muted text-center">
              Sin cotizaciones registradas en la población actual (todos los estados en 0).
            </div>
          )}
        </div>

        {/* Gráfico 2: Conversiones por Destino (5 cols) */}
        <div className="lg:col-span-5 rounded-2xl border border-border bg-card px-4 py-3 shadow-sm flex flex-col justify-between">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/70">
              <div>
                <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <ArrowRightLeft className="w-4 h-4 text-primary" />
                  Conversiones por Destino
                </h2>
                <p className="text-[11px] font-mono text-foreground-muted">
                  Fuente única: registros 1:1 en conversión comercial
                </p>
              </div>
              <span className="text-[11px] font-mono font-semibold text-foreground-secondary bg-surface-subtle border border-border rounded-lg px-2.5 py-0.5">
                Total: <strong className="text-primary">{totalConv}</strong>
              </span>
            </div>

            {isLoading ? (
              <div className="space-y-2 py-2">
                <div className="h-14 bg-surface-subtle animate-pulse rounded-xl" />
                <div className="h-14 bg-surface-subtle animate-pulse rounded-xl" />
              </div>
            ) : totalConv === 0 ? (
              <div className="py-5 flex flex-col items-center justify-center text-center gap-1.5 font-mono text-xs text-foreground-muted">
                <ArrowRightLeft className="w-5 h-5 opacity-50" />
                <span>No hay conversiones registradas para los filtros seleccionados.</span>
              </div>
            ) : (
              <div className="space-y-2.5">
                {/* Barra proporcional comparativa */}
                <div>
                  <div className="w-full h-2.5 rounded-full overflow-hidden bg-surface-subtle border border-border flex">
                    {convItems.map((item) => {
                      const color =
                        item.tipo_destino === "FACTURA_DIRECTA" ? "bg-info" : "bg-primary";
                      return item.porcentaje > 0 ? (
                        <div
                          key={item.tipo_destino}
                          className={`${color} h-full transition-all duration-300`}
                          style={{ width: `${item.porcentaje}%` }}
                          title={`${item.etiqueta}: ${item.cantidad} (${item.porcentaje.toFixed(1)}%)`}
                        />
                      ) : null;
                    })}
                  </div>
                </div>

                {/* Tarjetas por destino */}
                <div className="space-y-2">
                  {convItems.map((item) => {
                    const isFact = item.tipo_destino === "FACTURA_DIRECTA";
                    return (
                      <div
                        key={item.tipo_destino}
                        className="rounded-xl border border-border bg-surface-subtle/60 px-3 py-2 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-xs font-bold text-foreground">
                            <span
                              className={`w-2 h-2 rounded-full ${
                                isFact ? "bg-info" : "bg-primary"
                              }`}
                            />
                            {item.etiqueta}
                          </span>
                          <span className="text-xs font-mono font-bold text-foreground">
                            {item.cantidad} ({item.porcentaje.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-surface overflow-hidden border border-border/60">
                          <div
                            className={`h-full rounded-full ${isFact ? "bg-info" : "bg-primary"}`}
                            style={{ width: `${item.porcentaje}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-mono text-foreground-muted">
                          <span>Importe cotizado original</span>
                          <span className="font-bold text-foreground">
                            {formatMoneyRD(item.monto_cotizado_original)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="mt-2.5 pt-2 border-t border-border/60 flex items-start gap-2 text-[10.5px] font-mono text-foreground-muted">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-primary" />
            <span>
              Cada cotización cuenta una sola vez. Las convertidas a OT que luego generan factura
              permanecen contabilizadas en Orden de Trabajo.
            </span>
          </div>
        </div>
      </div>
      )}

      {/* Gráfico 3: Evolución Comercial por Eventos */}
      {showEvolution && (
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm relative">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 mb-3 border-b border-border/70">
          <div>
            <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-primary" />
              Evolución Comercial por Eventos en el Período
              {evolucion && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-primary/10 text-primary border border-primary/25">
                  {evolucion.agrupacion === "DAY"
                    ? "DIARIO"
                    : evolucion.agrupacion === "WEEK"
                    ? "SEMANAL"
                    : "MENSUAL"}
                </span>
              )}
            </h2>
            <p className="text-[11px] font-mono text-foreground-muted mt-0.5">
              {evolucion?.criterio_agrupacion_texto ||
                "Emisiones y conversiones contabilizadas según su fecha real de ocurrencia dentro del rango"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono shrink-0">
            <span className="flex items-center gap-1.5 text-foreground-secondary">
              <span className="w-2.5 h-2.5 rounded-sm bg-info" />
              Emitidas ({evolucion?.total_emitidas_evento ?? 0})
            </span>
            <span className="flex items-center gap-1.5 text-foreground-secondary">
              <span className="w-2.5 h-2.5 rounded-sm bg-primary" />
              Convertidas ({evolucion?.total_convertidas_evento ?? 0})
            </span>
          </div>
        </div>

        {/* Aviso metodológico obligatorio (Secciones 9 y 13) */}
        <div className="mb-3 rounded-xl border border-info/25 bg-info/5 px-3 py-2 flex items-start gap-2 text-[11px] font-mono text-foreground-secondary">
          <Info className="w-3.5 h-3.5 text-info shrink-0 mt-0.5" />
          <span>
            Este gráfico mide <strong>eventos reales ocurridos</strong> (fecha de emisión y fecha
            de conversión) dentro del período consultado, independientemente de cuándo fue creada
            cada cotización. No se utiliza para calcular directamente la tasa de conversión de la
            población.
          </span>
        </div>

        {isLoading ? (
          <div className="h-44 flex items-center justify-center font-mono text-xs text-foreground-muted">
            Cargando evolución de eventos comerciales...
          </div>
        ) : evoSeries.length === 0 || !hasAnyEventActivity ? (
          <div className="h-36 flex flex-col items-center justify-center gap-2 font-mono text-xs text-foreground-muted">
            <BarChart3 className="w-6 h-6 opacity-50" />
            <span>No se registraron emisiones ni conversiones dentro del período seleccionado.</span>
          </div>
        ) : (
          <div className="relative pt-2">
            <div className="flex items-stretch h-44">
              {/* Eje Y */}
              <div className="w-8 shrink-0 flex flex-col justify-between pb-8 pr-2 select-none">
                {yTicks.map((tick, i) => (
                  <span
                    key={i}
                    className="text-[10px] font-mono font-bold text-foreground-disabled text-right leading-none"
                  >
                    {tick}
                  </span>
                ))}
              </div>

              {/* Área de barras con scroll horizontal cuando hay muchos períodos */}
              <div className="flex-1 overflow-x-auto pb-1 relative flex flex-col justify-end">
                <div
                  style={{
                    minWidth: evoSeries.length > 14 ? `${evoSeries.length * 52}px` : "100%",
                  }}
                  className="h-full flex flex-col justify-end relative"
                >
                  {/* Líneas guía horizontales */}
                  <div className="absolute inset-x-0 top-0 bottom-7 flex flex-col justify-between pointer-events-none">
                    {yTicks.map((_, i) => (
                      <div key={i} className="w-full border-t border-border/50 h-0" />
                    ))}
                  </div>

                  {/* Columnas agrupadas */}
                  <div className="w-full h-32 flex items-end justify-around gap-1.5 px-2 z-10">
                    {evoSeries.map((pt, idx) => {
                      const hEmit =
                        pt.emitidas_evento > 0
                          ? Math.max(8, Math.round((pt.emitidas_evento / yAxisMax) * 100))
                          : 0;
                      const hConv =
                        pt.convertidas_evento > 0
                          ? Math.max(8, Math.round((pt.convertidas_evento / yAxisMax) * 100))
                          : 0;
                      const barW =
                        evoSeries.length <= 10 ? "w-4 sm:w-5" : evoSeries.length <= 20 ? "w-3 sm:w-4" : "w-2.5";

                      return (
                        <div
                          key={pt.bucket_key}
                          onMouseEnter={() => setHoveredIdx(idx)}
                          onMouseLeave={() => setHoveredIdx(null)}
                          className="relative flex-1 flex flex-col items-center justify-end h-full min-w-[36px] group"
                        >
                          {hoveredIdx === idx && (
                            <div className="absolute -top-14 left-1/2 -translate-x-1/2 z-30 bg-surface-elevated border border-primary/40 rounded-lg px-2.5 py-1.5 shadow-lg text-[10px] font-mono whitespace-nowrap pointer-events-none">
                              <div className="font-bold text-primary">{pt.rango_etiqueta}</div>
                              <div className="text-info">Emitidas: {pt.emitidas_evento}</div>
                              <div className="text-primary">Convertidas: {pt.convertidas_evento}</div>
                            </div>
                          )}

                          <div className="flex items-end justify-center gap-1 h-full w-full">
                            <div
                              className={`${barW} rounded-t bg-info/85 group-hover:bg-info transition-all`}
                              style={{ height: `${hEmit}%` }}
                              title={`${pt.rango_etiqueta} — Emitidas: ${pt.emitidas_evento}`}
                            />
                            <div
                              className={`${barW} rounded-t bg-primary/85 group-hover:bg-primary transition-all`}
                              style={{ height: `${hConv}%` }}
                              title={`${pt.rango_etiqueta} — Convertidas: ${pt.convertidas_evento}`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Etiquetas del eje X */}
                  <div className="h-7 flex items-center justify-around gap-1.5 px-2 border-t border-border/70">
                    {evoSeries.map((pt) => (
                      <div
                        key={`${pt.bucket_key}-lbl`}
                        className="flex-1 min-w-[36px] text-center text-[10px] font-mono text-foreground-muted truncate"
                        title={pt.rango_etiqueta}
                      >
                        {pt.etiqueta}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
      )}
    </div>
  );
}
