"use client";

import React from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown, ExternalLink, FileSpreadsheet } from "lucide-react";
import { ReportPagination } from "@/components/reports/ReportPagination";
import { QuoteStatusBadge } from "@/components/quotes/QuoteStatusBadge";
import { formatDateRD, formatMoneyRD } from "@/components/quotes/quoteFormatters";
import type {
  QuoteReportDetailResponseDto,
  QuoteReportSortField,
  QuoteReportSortOrder,
  QuoteReportUiCapabilities,
} from "@/lib/quotes/quoteReportTypes";

interface QuoteReportTableProps {
  detail: QuoteReportDetailResponseDto | null;
  sortBy: QuoteReportSortField;
  sortOrder: QuoteReportSortOrder;
  capabilities: QuoteReportUiCapabilities;
  isLoading: boolean;
  onSort: (field: QuoteReportSortField) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (limit: number) => void;
}

function formatTimeOnlyRD(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("es-DO", {
    timeZone: "America/Santo_Domingo",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function SortIcon({
  field,
  activeField,
  activeOrder,
}: {
  field: QuoteReportSortField;
  activeField: QuoteReportSortField;
  activeOrder: QuoteReportSortOrder;
}) {
  if (activeField !== field) {
    return <ArrowUpDown className="w-3 h-3 opacity-45" />;
  }
  return activeOrder === "ASC" ? (
    <ArrowUp className="w-3 h-3 text-primary" />
  ) : (
    <ArrowDown className="w-3 h-3 text-primary" />
  );
}

export function QuoteReportTable({
  detail,
  sortBy,
  sortOrder,
  capabilities,
  isLoading,
  onSort,
  onPageChange,
  onPageSizeChange,
}: QuoteReportTableProps) {
  const items = detail?.items || [];
  const totals = detail?.totales || {
    cantidad: 0,
    subtotal: 0,
    descuento: 0,
    itbis: 0,
    total: 0,
  };
  const pagination = detail?.pagination || {
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  };

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-surface-subtle/50">
        <div>
          <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-primary" />
            Detalle de Cotizaciones Consultadas
          </h2>
          <p className="text-[11px] font-mono text-foreground-muted">
            Totales calculados sobre la población completa filtrada ({pagination.total} registros)
          </p>
        </div>

        <div className="text-xs font-mono text-foreground-secondary">
          Total consultado:{" "}
          <strong className="text-foreground">{formatMoneyRD(totals.total)}</strong>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-[11px]">
          <thead>
            <tr className="border-b border-border bg-surface-subtle text-[9.5px] font-mono uppercase tracking-tight text-foreground-secondary select-none">
              <th className="py-2 pl-3 pr-1.5 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => onSort("codigo_cotizacion")}
                  className="inline-flex items-center gap-0.5 hover:text-foreground cursor-pointer"
                >
                  <span>Código</span>
                  <SortIcon field="codigo_cotizacion" activeField={sortBy} activeOrder={sortOrder} />
                </button>
              </th>
              <th className="py-2 px-1.5 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => onSort("fecha_creacion")}
                  className="inline-flex items-center gap-0.5 hover:text-foreground cursor-pointer"
                >
                  <span>Registro</span>
                  <SortIcon field="fecha_creacion" activeField={sortBy} activeOrder={sortOrder} />
                </button>
              </th>
              <th className="py-2 px-1.5 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => onSort("fecha_emision")}
                  className="inline-flex items-center gap-0.5 hover:text-foreground cursor-pointer"
                >
                  <span>Emisión</span>
                  <SortIcon field="fecha_emision" activeField={sortBy} activeOrder={sortOrder} />
                </button>
              </th>
              <th className="py-2 px-1.5 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => onSort("cliente_nombre")}
                  className="inline-flex items-center gap-0.5 hover:text-foreground cursor-pointer"
                >
                  <span>Cliente</span>
                  <SortIcon field="cliente_nombre" activeField={sortBy} activeOrder={sortOrder} />
                </button>
              </th>
              <th className="py-2 px-1.5 whitespace-nowrap">Tipo</th>
              <th className="py-2 px-1.5 whitespace-nowrap">Estado</th>
              <th className="py-2 px-1.5 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => onSort("fecha_vencimiento")}
                  className="inline-flex items-center gap-0.5 hover:text-foreground cursor-pointer"
                >
                  <span>Vencim.</span>
                  <SortIcon field="fecha_vencimiento" activeField={sortBy} activeOrder={sortOrder} />
                </button>
              </th>
              <th className="py-2 px-1.5 text-right whitespace-nowrap">Subtotal</th>
              <th className="py-2 px-1.5 text-right whitespace-nowrap">Desc.</th>
              <th className="py-2 px-1.5 text-right whitespace-nowrap">ITBIS</th>
              <th className="py-2 px-1.5 text-right whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => onSort("total")}
                  className="inline-flex items-center gap-0.5 hover:text-foreground cursor-pointer ml-auto"
                >
                  <span>Total</span>
                  <SortIcon field="total" activeField={sortBy} activeOrder={sortOrder} />
                </button>
              </th>
              <th className="py-2 px-1.5 whitespace-nowrap">Responsable</th>
              <th className="py-2 px-1.5 whitespace-nowrap" title="Destino de conversión">Destino</th>
              <th className="py-2 pl-1.5 pr-3 whitespace-nowrap" title="Documento generado">Doc. gen.</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-border/70">
            {isLoading && items.length === 0 ? (
              <tr>
                <td colSpan={14} className="py-10 text-center font-mono text-foreground-muted">
                  Cargando información del reporte de cotizaciones...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={14} className="py-10 text-center space-y-1.5">
                  <div className="font-semibold text-foreground">
                    No se encontraron cotizaciones para los filtros seleccionados.
                  </div>
                  <div className="text-[11px] font-mono text-foreground-muted">
                    Modifica el rango de fechas o limpia los filtros activos para ampliar la consulta.
                  </div>
                </td>
              </tr>
            ) : (
              items.map((row) => (
                <tr key={row.cotizacion_id} className="hover:bg-hover/40 transition-colors">
                  <td className="py-2 pl-3 pr-1.5 font-mono whitespace-nowrap">
                    {capabilities.canViewDetail ? (
                      <Link
                        href={`/quotes/${row.cotizacion_id}?return_to=${encodeURIComponent("/quotes/reports")}`}
                        className="inline-flex items-center gap-1 font-bold text-primary hover:underline"
                        title="Abrir detalle de cotización"
                      >
                        <span>
                          {row.codigo_cotizacion || `Borrador #${row.cotizacion_id}`}
                        </span>
                        <ExternalLink className="w-3 h-3 opacity-70" />
                      </Link>
                    ) : (
                      <span className="font-semibold text-foreground">
                        {row.codigo_cotizacion || `Borrador #${row.cotizacion_id}`}
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-1.5 font-mono text-foreground-secondary whitespace-nowrap leading-tight">
                    <div>{formatDateRD(row.fecha_creacion)}</div>
                    <div className="text-[10px] text-foreground-muted">
                      {formatTimeOnlyRD(row.fecha_creacion)}
                    </div>
                  </td>
                  <td className="py-2 px-1.5 font-mono text-foreground-secondary whitespace-nowrap">
                    {formatDateRD(row.fecha_emision)}
                  </td>
                  <td className="py-2 px-1.5 font-medium text-foreground max-w-[115px] truncate" title={row.cliente_nombre}>
                    {row.cliente_nombre}
                  </td>
                  <td className="py-2 px-1.5 font-mono text-[10.5px] text-foreground-secondary max-w-[95px] truncate" title={row.tipo_cotizacion_label}>
                    {row.tipo_cotizacion_label}
                  </td>
                  <td className="py-2 px-1.5 whitespace-nowrap">
                    <QuoteStatusBadge
                      estado={row.estado_codigo}
                      vigenciaExpirada={row.vigencia_expirada}
                      size="sm"
                    />
                  </td>
                  <td className="py-2 px-1.5 font-mono text-foreground-secondary whitespace-nowrap">
                    {formatDateRD(row.fecha_vencimiento)}
                  </td>
                  <td className="py-2 px-1.5 text-right font-mono text-foreground whitespace-nowrap">
                    {formatMoneyRD(row.subtotal)}
                  </td>
                  <td className="py-2 px-1.5 text-right font-mono text-foreground-secondary whitespace-nowrap">
                    {row.descuento > 0 ? formatMoneyRD(row.descuento) : "—"}
                  </td>
                  <td className="py-2 px-1.5 text-right font-mono text-foreground-secondary whitespace-nowrap">
                    {formatMoneyRD(row.itbis)}
                  </td>
                  <td className="py-2 px-1.5 text-right font-mono font-bold text-foreground whitespace-nowrap">
                    {formatMoneyRD(row.total)}
                  </td>
                  <td className="py-2 px-1.5 text-foreground-secondary whitespace-nowrap max-w-[100px] truncate" title={row.usuario_nombre}>
                    {row.usuario_nombre}
                  </td>
                  <td className="py-2 px-1.5 font-mono whitespace-nowrap">
                    {row.destino_conversion === "FACTURA_DIRECTA" ? (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] bg-info/10 text-info border border-info/25">
                        Factura
                      </span>
                    ) : row.destino_conversion === "ORDEN_TRABAJO" ? (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] bg-primary/10 text-primary border border-primary/25">
                        Orden OT
                      </span>
                    ) : (
                      <span className="text-foreground-muted text-[10.5px]">Sin conv.</span>
                    )}
                  </td>
                  <td className="py-2 pl-1.5 pr-3 font-mono whitespace-nowrap text-foreground">
                    {row.documento_generado_codigo ? (
                      <span className="inline-flex items-center gap-1">
                        <span className="font-semibold">{row.documento_generado_codigo}</span>
                        {row.documento_generado_estado === "ANULADA" && (
                          <span className="text-[10px] text-error font-semibold">(Anul.)</span>
                        )}
                      </span>
                    ) : (
                      <span className="text-foreground-muted">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>

          {items.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-border bg-surface-subtle/80 font-mono text-[11px] font-bold text-foreground">
                <td colSpan={7} className="py-2 pl-3 pr-1.5 uppercase">
                  Totales de la consulta ({totals.cantidad}{" "}
                  {totals.cantidad === 1 ? "cotización" : "cotizaciones"})
                </td>
                <td className="py-2 px-1.5 text-right whitespace-nowrap">
                  {formatMoneyRD(totals.subtotal)}
                </td>
                <td className="py-2 px-1.5 text-right whitespace-nowrap">
                  {formatMoneyRD(totals.descuento)}
                </td>
                <td className="py-2 px-1.5 text-right whitespace-nowrap">
                  {formatMoneyRD(totals.itbis)}
                </td>
                <td className="py-2 px-1.5 text-right text-primary whitespace-nowrap">
                  {formatMoneyRD(totals.total)}
                </td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <div className="px-4 py-3 border-t border-border bg-surface/40">
        <ReportPagination
          page={pagination.page}
          pageSize={pagination.limit}
          total={pagination.total}
          totalPages={pagination.totalPages}
          isLoading={isLoading}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />
      </div>
    </div>
  );
}
