"use client";

import React from "react";
import Link from "next/link";
import { ChevronRight, Info, Loader2 } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { ReportHeader } from "@/components/reports/ReportHeader";
import { ReportAccessDenied } from "@/components/reports/ReportAccessDenied";
import { QuoteReportFilters } from "@/components/quotes/QuoteReportFilters";
import { QuoteReportKpis } from "@/components/quotes/QuoteReportKpis";
import { QuoteReportCharts } from "@/components/quotes/QuoteReportCharts";
import { QuoteReportTable } from "@/components/quotes/QuoteReportTable";
import { useQuoteReport } from "@/hooks/quotes/useQuoteReport";
import type { QuoteReportUiCapabilities } from "@/lib/quotes/quoteReportTypes";

interface QuoteReportViewProps {
  initialEmpresaId: number;
  initialCompany?: string;
  serverCapabilities: QuoteReportUiCapabilities;
}

export function QuoteReportView({
  initialEmpresaId,
  initialCompany = "Ride Lab",
  serverCapabilities,
}: QuoteReportViewProps) {
  const {
    draftFilters,
    appliedFilters,
    hasPendingFilterChanges,
    options,
    loadingOptions,
    summary,
    detail,
    loadingSummary,
    loadingDetail,
    isLoading,
    validationError,
    apiError,
    exportError,
    setExportError,
    accessDenied,
    capabilities,
    isExportingExcel,
    isExportingPdf,
    handleDraftChange,
    handleConsult,
    handleReset,
    handleRefresh,
    handlePageChange,
    handlePageSizeChange,
    handleSort,
    handleExport,
  } = useQuoteReport({
    initialEmpresaId,
    serverCapabilities,
  });

  if (accessDenied) {
    return <ReportAccessDenied />;
  }

  const empresaActiva = summary?.empresa?.nombre_comercial || initialCompany;

  return (
    <div className="max-w-[1520px] mx-auto space-y-5 pb-16 font-sans text-foreground">
      {/* Breadcrumb */}
      <nav
        aria-label="Breadcrumb"
        className="flex items-center gap-1.5 text-xs text-foreground-muted font-mono"
      >
        <Link href="/quotes" className="hover:text-foreground transition-colors">
          COTIZACIONES
        </Link>
        <ChevronRight className="w-3.5 h-3.5 opacity-60" />
        <span className="text-foreground-secondary font-medium uppercase">
          Resumen de Cotizaciones
        </span>
      </nav>

      {/* Encabezado alineado al sistema oficial de reportes */}
      <ReportHeader
        title="Resumen de Cotizaciones"
        subtitle={`Consulta y análisis de la gestión comercial de cotizaciones · ${empresaActiva}`}
        canExport={capabilities.canExport}
        onRefresh={handleRefresh}
        onExportExcel={capabilities.canExport ? () => void handleExport("excel") : undefined}
        onExportPdf={capabilities.canExport ? () => void handleExport("pdf") : undefined}
        isExportingExcel={isExportingExcel}
        isExportingPdf={isExportingPdf}
        isLoading={isLoading}
        totalRecords={detail?.pagination?.total}
      />

      {/* Aviso de exportación en progreso */}
      {(isExportingExcel || isExportingPdf) && (
        <div className="rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-mono text-primary">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>
            {isExportingExcel
              ? "Exportación en proceso: generando archivo Excel (.xlsx)..."
              : "Exportación en proceso: generando documento PDF..."}
          </span>
        </div>
      )}

      {exportError && (
        <Alert
          variant="error"
          title="Error al exportar reporte"
          onClose={() => setExportError(null)}
        >
          {exportError}
        </Alert>
      )}

      {apiError && (
        <Alert variant="error" title="No se pudo completar la consulta">
          {apiError}
        </Alert>
      )}

      {/* Panel de Filtros */}
      <QuoteReportFilters
        filters={draftFilters}
        options={options}
        capabilities={capabilities}
        hasPendingChanges={hasPendingFilterChanges}
        isLoading={isLoading}
        loadingOptions={loadingOptions}
        validationError={validationError}
        onChange={handleDraftChange}
        onConsult={handleConsult}
        onReset={handleReset}
      />

      {/* Aclaración metodológica de Población vs Eventos */}
      <div className="rounded-2xl border border-border bg-surface-subtle/60 px-4 py-3 flex items-start gap-2.5 text-[11.5px] font-mono text-foreground-secondary">
        <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <div>
            <strong>Criterio principal (Población):</strong> los indicadores, distribución por
            estado, conversiones por destino y tabla de detalle corresponden a las cotizaciones{" "}
            <strong>registradas</strong> en el período seleccionado, reflejando su{" "}
            <strong>estado actual</strong> al momento de consulta.
          </div>
          <div className="text-foreground-muted">
            <strong>Criterio de evolución (Eventos):</strong> el gráfico de evolución contabiliza
            emisiones y conversiones que ocurrieron efectivamente en el período, sin recalcular ni
            distorsionar la tasa de conversión de la población.
          </div>
        </div>
      </div>

      {/* Indicadores principales y complementarios */}
      <QuoteReportKpis
        main={summary?.indicadores_principales}
        complementary={summary?.indicadores_complementarios}
        isLoading={loadingSummary}
      />

      {/* Distribución por estado y conversiones */}
      <QuoteReportCharts
        distribucionEstados={summary?.distribucion_estados || []}
        totalPoblacion={summary?.indicadores_principales?.total_cotizaciones || 0}
        evolucion={summary?.evolucion_comercial}
        conversiones={summary?.conversiones_por_destino}
        section="summary"
        isLoading={loadingSummary}
      />

      {/* Tabla de detalle con paginación server-side */}
      <QuoteReportTable
        detail={detail}
        sortBy={appliedFilters.sortBy}
        sortOrder={appliedFilters.sortOrder}
        capabilities={capabilities}
        isLoading={loadingDetail}
        onSort={handleSort}
        onPageChange={handlePageChange}
        onPageSizeChange={handlePageSizeChange}
      />
    </div>
  );
}
