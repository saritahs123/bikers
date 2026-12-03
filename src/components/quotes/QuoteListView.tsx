"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FileText, ChevronRight, RefreshCw } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { ReportPagination } from "@/components/reports/ReportPagination";
import { QuoteStatusBadge } from "@/components/quotes/QuoteStatusBadge";
import { QuoteFilters, QuoteFilterUiState } from "@/components/quotes/QuoteFilters";
import { QuoteActionMenu } from "@/components/quotes/QuoteActionMenu";
import {
  QuoteActionDialog,
  QuoteDialogActionType,
} from "@/components/quotes/QuoteActionDialog";
import {
  formatDateRD,
  formatDateTimeRD,
  formatMoneyRD,
  generateIdempotencyKey,
  parseQuoteApiError,
} from "@/components/quotes/quoteFormatters";
import { useQuoteCatalogs } from "@/hooks/quotes/useQuoteCatalogs";
import {
  EstadoCotizacionCodigo,
  QuoteListResponseDto,
  QuoteSummaryDto,
  QuoteUiCapabilities,
} from "@/lib/quotes/quoteTypes";

interface QuoteListViewProps {
  serverCapabilities: QuoteUiCapabilities;
}

const DEFAULT_FILTERS: QuoteFilterUiState = {
  search: "",
  cliente_id: "",
  estado: "",
  fecha_creacion_desde: "",
  fecha_creacion_hasta: "",
  fecha_emision_desde: "",
  fecha_emision_hasta: "",
  fecha_vencimiento_desde: "",
  fecha_vencimiento_hasta: "",
  usuario_creacion: "",
  sortBy: "fecha_creacion",
  sortOrder: "DESC",
  limit: 20,
};

function readInitialFiltersFromSearchParams(sp: URLSearchParams | null): {
  filters: QuoteFilterUiState;
  page: number;
} {
  if (!sp) return { filters: DEFAULT_FILTERS, page: 1 };
  const limitNum = Number(sp.get("limit") || "20");
  const pageNum = Number(sp.get("page") || "1");
  return {
    page: Number.isInteger(pageNum) && pageNum >= 1 ? pageNum : 1,
    filters: {
      search: sp.get("search") || "",
      cliente_id: sp.get("cliente_id") || "",
      estado: (sp.get("estado") as "" | EstadoCotizacionCodigo) || "",
      fecha_creacion_desde: sp.get("fecha_creacion_desde") || "",
      fecha_creacion_hasta: sp.get("fecha_creacion_hasta") || "",
      fecha_emision_desde: sp.get("fecha_emision_desde") || "",
      fecha_emision_hasta: sp.get("fecha_emision_hasta") || "",
      fecha_vencimiento_desde: sp.get("fecha_vencimiento_desde") || "",
      fecha_vencimiento_hasta: sp.get("fecha_vencimiento_hasta") || "",
      usuario_creacion: sp.get("usuario_creacion") || "",
      sortBy:
        (sp.get("sortBy") as QuoteFilterUiState["sortBy"]) || "fecha_creacion",
      sortOrder: sp.get("sortOrder") === "ASC" ? "ASC" : "DESC",
      limit: Number.isInteger(limitNum) && limitNum >= 1 && limitNum <= 100 ? limitNum : 20,
    },
  };
}

export function QuoteListView({ serverCapabilities }: QuoteListViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialState = readInitialFiltersFromSearchParams(searchParams);
  const [draftFilters, setDraftFilters] = useState<QuoteFilterUiState>(initialState.filters);
  const [appliedFilters, setAppliedFilters] = useState<QuoteFilterUiState>(initialState.filters);
  const [page, setPage] = useState<number>(initialState.page);

  const [items, setItems] = useState<QuoteSummaryDto[]>([]);
  const [pagination, setPagination] = useState<QuoteListResponseDto["pagination"]>({
    page: initialState.page,
    limit: initialState.filters.limit,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ variant: "success" | "error"; text: string } | null>(
    null
  );
  const [capabilities, setCapabilities] = useState<QuoteUiCapabilities>(serverCapabilities);

  const { catalogs } = useQuoteCatalogs(true);

  const [dialogTarget, setDialogTarget] = useState<{
    quote: QuoteSummaryDto;
    action: Exclude<QuoteDialogActionType, "leave_dirty">;
  } | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const emitIdempotencyRef = useRef<Map<number, string>>(new Map());

  const buildQueryString = useCallback(
    (f: QuoteFilterUiState, targetPage: number) => {
      const params = new URLSearchParams();
      if (f.search.trim()) params.set("search", f.search.trim());
      if (f.cliente_id) params.set("cliente_id", f.cliente_id);
      if (f.estado) params.set("estado", f.estado);
      if (f.fecha_creacion_desde) params.set("fecha_creacion_desde", f.fecha_creacion_desde);
      if (f.fecha_creacion_hasta) params.set("fecha_creacion_hasta", f.fecha_creacion_hasta);
      if (f.fecha_emision_desde) params.set("fecha_emision_desde", f.fecha_emision_desde);
      if (f.fecha_emision_hasta) params.set("fecha_emision_hasta", f.fecha_emision_hasta);
      if (f.fecha_vencimiento_desde)
        params.set("fecha_vencimiento_desde", f.fecha_vencimiento_desde);
      if (f.fecha_vencimiento_hasta)
        params.set("fecha_vencimiento_hasta", f.fecha_vencimiento_hasta);
      if (f.usuario_creacion) params.set("usuario_creacion", f.usuario_creacion);
      params.set("sortBy", f.sortBy);
      params.set("sortOrder", f.sortOrder);
      params.set("page", String(targetPage));
      params.set("limit", String(f.limit));
      return params.toString();
    },
    []
  );

  const fetchQuotes = useCallback(
    async (f: QuoteFilterUiState, targetPage: number, syncUrl = true, signal?: AbortSignal) => {
      const qs = buildQueryString(f, targetPage);
      if (syncUrl && typeof window !== "undefined") {
        window.history.replaceState(null, "", `/quotes?${qs}`);
      }

      try {
        const res = await fetch(`/api/cotizaciones?${qs}`, { cache: "no-store", signal });
        const json = await res.json().catch(() => ({}));
        if (signal?.aborted) return;
        if (!res.ok) {
          const parsed = parseQuoteApiError(res.status, json);
          setError(parsed.message);
          return;
        }
        setItems(json.items || []);
        setPagination(
          json.pagination || {
            page: targetPage,
            limit: f.limit,
            total: 0,
            totalPages: 1,
          }
        );
        if (json.capabilities) {
          setCapabilities(json.capabilities as QuoteUiCapabilities);
        }
        setError(null);
      } catch (err) {
        if ((err as Error)?.name === "AbortError" || signal?.aborted) return;
        setError("Error de conexión al consultar cotizaciones.");
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [buildQueryString]
  );

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        void fetchQuotes(appliedFilters, page, false, controller.signal);
      }
    });
    return () => controller.abort();
  }, [appliedFilters, page, fetchQuotes]);

  const handleSearchSubmit = () => {
    setPage(1);
    setLoading(true);
    setAppliedFilters(draftFilters);
    void fetchQuotes(draftFilters, 1, true);
  };

  const handleResetFilters = () => {
    setDraftFilters(DEFAULT_FILTERS);
    setPage(1);
    setLoading(true);
    setAppliedFilters(DEFAULT_FILTERS);
    void fetchQuotes(DEFAULT_FILTERS, 1, true);
  };

  const handleOpenDetail = (id: number, editMode = false) => {
    const returnTo = encodeURIComponent(`/quotes?${buildQueryString(appliedFilters, page)}`);
    router.push(`/quotes/${id}?${editMode ? "edit=1&" : ""}return_to=${returnTo}`);
  };

  const handleDialogConfirm = async (payload?: { motivo?: string; observaciones?: string }) => {
    if (!dialogTarget) return;
    const { quote, action } = dialogTarget;
    setActionLoading(true);
    setFeedback(null);

    const routeMap: Record<Exclude<QuoteDialogActionType, "leave_dirty">, string> = {
      emit: `/api/cotizaciones/${quote.cotizacion_id}/emitir`,
      approve: `/api/cotizaciones/${quote.cotizacion_id}/aprobar`,
      reject: `/api/cotizaciones/${quote.cotizacion_id}/rechazar`,
      cancel: `/api/cotizaciones/${quote.cotizacion_id}/anular`,
      duplicate: `/api/cotizaciones/${quote.cotizacion_id}/duplicar`,
    };

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (action === "emit") {
      if (!emitIdempotencyRef.current.has(quote.cotizacion_id)) {
        emitIdempotencyRef.current.set(
          quote.cotizacion_id,
          generateIdempotencyKey(`quote-list-emit-${quote.cotizacion_id}`)
        );
      }
      headers["Idempotency-Key"] = emitIdempotencyRef.current.get(quote.cotizacion_id)!;
    }

    try {
      const res = await fetch(routeMap[action], {
        method: "POST",
        headers,
        body:
          action === "duplicate"
            ? undefined
            : JSON.stringify(
                action === "emit" ? { dias_vigencia: quote.dias_vigencia } : payload || {}
              ),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const parsed = parseQuoteApiError(res.status, json);
        setFeedback({ variant: "error", text: parsed.message });
        setDialogTarget(null);
        // Ante conflicto de estado 409, recargar la tabla para sincronizar con el servidor
        if (parsed.isStateConflict) {
          void fetchQuotes(appliedFilters, page, false);
        }
        return;
      }

      if (action === "emit") {
        emitIdempotencyRef.current.delete(quote.cotizacion_id);
      }
      setDialogTarget(null);

      if (action === "duplicate" && json.cotizacion?.cotizacion_id) {
        router.push(`/quotes/${json.cotizacion.cotizacion_id}`);
        return;
      }

      setFeedback({
        variant: "success",
        text: json.message || "Operación completada correctamente.",
      });
      await fetchQuotes(appliedFilters, page, false);
    } catch {
      setFeedback({
        variant: "error",
        text: "Error de comunicación ejecutando la operación.",
      });
      setDialogTarget(null);
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="max-w-[1520px] mx-auto space-y-6 pb-16 font-sans text-foreground">
      {/* Encabezado */}
      <div className="flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1.5">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-1.5 text-xs text-foreground-muted font-mono"
          >
            <span>COTIZACIONES</span>
            <ChevronRight className="w-3.5 h-3.5 opacity-60" />
            <span className="text-foreground-secondary font-medium uppercase">
              Consulta de Cotizaciones
            </span>
          </nav>

          <div className="flex items-center gap-3 pt-1">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary-muted text-primary">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                Consulta de Cotizaciones
              </h1>
              <p className="text-xs text-foreground-secondary mt-0.5">
                Gestión, seguimiento de vigencia e historial de cotizaciones de servicios y productos
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void fetchQuotes(appliedFilters, page, false)}
          disabled={loading}
          className="self-end md:self-auto inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs font-mono font-semibold text-foreground hover:bg-hover transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-primary" : ""}`} />
          <span>Actualizar</span>
        </button>
      </div>

      <QuoteFilters
        filters={draftFilters}
        catalogs={catalogs}
        loading={loading}
        onChange={setDraftFilters}
        onSubmit={handleSearchSubmit}
        onReset={handleResetFilters}
      />

      {feedback && (
        <Alert
          variant={feedback.variant}
          title={feedback.variant === "success" ? "Completado" : "Aviso"}
          onClose={() => setFeedback(null)}
        >
          {feedback.text}
        </Alert>
      )}

      {error && (
        <Alert variant="error" title="Error en consulta">
          {error}
        </Alert>
      )}

      {/* Tabla de resultados */}
      <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-surface-subtle text-[11px] font-mono uppercase tracking-wider text-foreground-secondary">
                <th className="py-3 px-3.5">Código</th>
                <th className="py-3 px-3.5">Cliente / Bicicleta</th>
                <th className="py-3 px-3.5">Creación</th>
                <th className="py-3 px-3.5">Emisión</th>
                <th className="py-3 px-3.5">Vencimiento</th>
                <th className="py-3 px-3.5">Estado</th>
                <th className="py-3 px-3.5 text-right">Total</th>
                <th className="py-3 px-3.5">Creador</th>
                <th className="py-3 px-3.5 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center font-mono text-foreground-muted">
                    Consultando cotizaciones en servidor...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center space-y-2">
                    <div className="font-semibold text-foreground">
                      No se encontraron cotizaciones
                    </div>
                    <div className="text-[11px] font-mono text-foreground-muted">
                      Ajusta los filtros de búsqueda para consultar los registros
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((q) => (
                  <tr key={q.cotizacion_id} className="hover:bg-hover/40 transition-colors">
                    <td className="py-3 px-3.5 font-mono">
                      {q.codigo_cotizacion ? (
                        <button
                          type="button"
                          onClick={() => handleOpenDetail(q.cotizacion_id, false)}
                          className="font-bold text-primary hover:underline cursor-pointer"
                        >
                          {q.codigo_cotizacion}
                        </button>
                      ) : (
                        <span className="inline-flex items-center rounded-md border border-border bg-surface-subtle px-2 py-0.5 text-[11px] italic text-foreground-muted">
                          Sin emitir (#{q.cotizacion_id})
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3.5">
                      <div className="font-medium text-foreground">{q.cliente_nombre}</div>
                      {q.bicicleta_descripcion && (
                        <div className="text-[11px] font-mono text-foreground-muted">
                          {q.bicicleta_descripcion}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3.5 font-mono text-foreground-secondary whitespace-nowrap">
                      {formatDateTimeRD(q.fecha_creacion)}
                    </td>
                    <td className="py-3 px-3.5 font-mono text-foreground-secondary whitespace-nowrap">
                      {formatDateRD(q.fecha_emision)}
                    </td>
                    <td className="py-3 px-3.5 font-mono text-foreground-secondary whitespace-nowrap">
                      {formatDateRD(q.fecha_vencimiento)}
                    </td>
                    <td className="py-3 px-3.5">
                      <QuoteStatusBadge
                        estado={q.estado_codigo}
                        vigenciaExpirada={q.vigencia_expirada}
                      />
                    </td>
                    <td className="py-3 px-3.5 text-right font-mono font-bold text-foreground whitespace-nowrap">
                      {formatMoneyRD(q.total)}
                    </td>
                    <td className="py-3 px-3.5 text-foreground-secondary">
                      {q.usuario_creacion_nombre}
                    </td>
                    <td className="py-3 px-3.5 text-right">
                      <QuoteActionMenu
                        compact
                        cotizacionId={q.cotizacion_id}
                        estado={q.estado_codigo}
                        vigenciaExpirada={q.vigencia_expirada}
                        totalLineas={q.total_lineas}
                        totalMonto={q.total}
                        capabilities={capabilities}
                        onOpenDetail={(id) => handleOpenDetail(id, false)}
                        onStartEdit={(id) => handleOpenDetail(id, true)}
                        onTriggerDialog={(action) => setDialogTarget({ quote: q, action })}
                        disabled={actionLoading}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-border bg-surface/40">
          <ReportPagination
            page={pagination.page}
            pageSize={pagination.limit}
            total={pagination.total}
            totalPages={pagination.totalPages}
            isLoading={loading}
            onPageChange={(newPage) => {
              setPage(newPage);
              void fetchQuotes(appliedFilters, newPage, true);
            }}
            onPageSizeChange={(newSize) => {
              const updated = { ...appliedFilters, limit: Math.min(100, newSize) };
              setDraftFilters(updated);
              setAppliedFilters(updated);
              setPage(1);
              void fetchQuotes(updated, 1, true);
            }}
          />
        </div>
      </div>

      <QuoteActionDialog
        isOpen={Boolean(dialogTarget)}
        actionType={dialogTarget?.action ?? null}
        quoteSummary={
          dialogTarget
            ? {
                codigo: dialogTarget.quote.codigo_cotizacion,
                clienteNombre: dialogTarget.quote.cliente_nombre,
                total: dialogTarget.quote.total,
                diasVigencia: dialogTarget.quote.dias_vigencia,
              }
            : null
        }
        isLoading={actionLoading}
        onClose={() => setDialogTarget(null)}
        onConfirm={(p) => void handleDialogConfirm(p)}
      />
    </div>
  );
}
