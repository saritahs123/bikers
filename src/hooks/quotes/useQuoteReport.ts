"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseQuoteApiError } from "@/components/quotes/quoteFormatters";
import type {
  DestinoConversionFiltro,
  QuoteReportDetailResponseDto,
  QuoteReportExportFormat,
  QuoteReportFilterOptionsDto,
  QuoteReportSortField,
  QuoteReportSortOrder,
  QuoteReportSummaryResponseDto,
  QuoteReportUiCapabilities,
  TipoCotizacionFiltro,
} from "@/lib/quotes/quoteReportTypes";
import type { EstadoCotizacionCodigo } from "@/lib/quotes/quoteTypes";

export interface QuoteReportFilterUiState {
  empresa_id: string;
  fecha_desde: string;
  fecha_hasta: string;
  estado: "" | EstadoCotizacionCodigo;
  cliente_id: string;
  tipo_cotizacion: TipoCotizacionFiltro;
  usuario_id: string;
  destino_conversion: DestinoConversionFiltro;
  codigo: string;
  sortBy: QuoteReportSortField;
  sortOrder: QuoteReportSortOrder;
  limit: number;
}

function getClientDefaultMonthRange(): { fecha_desde: string; fecha_hasta: string } {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santo_Domingo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [y, m] = today.split("-");
  return {
    fecha_desde: `${y}-${m}-01`,
    fecha_hasta: today,
  };
}

function createInitialFilters(initialEmpresaId: number): QuoteReportFilterUiState {
  const { fecha_desde, fecha_hasta } = getClientDefaultMonthRange();
  return {
    empresa_id: String(initialEmpresaId),
    fecha_desde,
    fecha_hasta,
    estado: "",
    cliente_id: "",
    tipo_cotizacion: "TODOS",
    usuario_id: "",
    destino_conversion: "TODOS",
    codigo: "",
    sortBy: "fecha_creacion",
    sortOrder: "DESC",
    limit: 10,
  };
}

function filtersMatch(a: QuoteReportFilterUiState, b: QuoteReportFilterUiState): boolean {
  return (
    a.empresa_id === b.empresa_id &&
    a.fecha_desde === b.fecha_desde &&
    a.fecha_hasta === b.fecha_hasta &&
    a.estado === b.estado &&
    a.cliente_id === b.cliente_id &&
    a.tipo_cotizacion === b.tipo_cotizacion &&
    a.usuario_id === b.usuario_id &&
    a.destino_conversion === b.destino_conversion &&
    a.codigo.trim() === b.codigo.trim()
  );
}

function buildReportSearchParams(
  f: QuoteReportFilterUiState,
  includePagination: boolean,
  page: number,
  isSuperAdmin: boolean
): URLSearchParams {
  const params = new URLSearchParams();
  if (isSuperAdmin && f.empresa_id) {
    params.set("empresa_id", f.empresa_id);
  }
  if (f.fecha_desde) params.set("fecha_desde", f.fecha_desde);
  if (f.fecha_hasta) params.set("fecha_hasta", f.fecha_hasta);
  if (f.estado) params.set("estado", f.estado);
  if (f.cliente_id) params.set("cliente_id", f.cliente_id);
  if (f.tipo_cotizacion && f.tipo_cotizacion !== "TODOS") {
    params.set("tipo_cotizacion", f.tipo_cotizacion);
  }
  if (f.usuario_id) params.set("usuario_id", f.usuario_id);
  if (f.destino_conversion && f.destino_conversion !== "TODOS") {
    params.set("destino_conversion", f.destino_conversion);
  }
  if (f.codigo.trim()) params.set("codigo", f.codigo.trim());

  if (includePagination) {
    params.set("page", String(page));
    params.set("limit", String(f.limit));
    params.set("sortBy", f.sortBy);
    params.set("sortOrder", f.sortOrder);
  }
  return params;
}

export function useQuoteReport(params: {
  initialEmpresaId: number;
  serverCapabilities: QuoteReportUiCapabilities;
}) {
  const { initialEmpresaId, serverCapabilities } = params;

  const initialFilters = useMemo(
    () => createInitialFilters(initialEmpresaId),
    [initialEmpresaId]
  );

  const [draftFilters, setDraftFilters] = useState<QuoteReportFilterUiState>(initialFilters);
  const [appliedFilters, setAppliedFilters] = useState<QuoteReportFilterUiState>(initialFilters);
  const [page, setPage] = useState<number>(1);

  const [capabilities, setCapabilities] =
    useState<QuoteReportUiCapabilities>(serverCapabilities);
  const [options, setOptions] = useState<QuoteReportFilterOptionsDto | null>(null);
  const [loadingOptions, setLoadingOptions] = useState<boolean>(serverCapabilities.canView);

  const [summary, setSummary] = useState<QuoteReportSummaryResponseDto | null>(null);
  const [detail, setDetail] = useState<QuoteReportDetailResponseDto | null>(null);

  const [loadingSummary, setLoadingSummary] = useState<boolean>(serverCapabilities.canView);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(serverCapabilities.canView);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState<boolean>(!serverCapabilities.canView);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);

  const queryAbortRef = useRef<AbortController | null>(null);
  const querySeqRef = useRef<number>(0);
  const optionsAbortRef = useRef<AbortController | null>(null);

  const hasPendingFilterChanges = useMemo(
    () => !filtersMatch(draftFilters, appliedFilters),
    [draftFilters, appliedFilters]
  );

  const loadFilterOptionsAsync = useCallback(
    async (targetEmpresaId: string, signal: AbortSignal) => {
      try {
        const sp = new URLSearchParams();
        if (serverCapabilities.isSuperAdmin && targetEmpresaId) {
          sp.set("empresa_id", targetEmpresaId);
        }
        const qs = sp.toString();
        const res = await fetch(
          qs ? `/api/cotizaciones/reportes/filtros?${qs}` : `/api/cotizaciones/reportes/filtros`,
          { signal, cache: "no-store" }
        );
        if (signal.aborted) return;
        if (res.status === 403) {
          setAccessDenied(true);
          return;
        }
        if (!res.ok) return;
        const json = (await res.json()) as QuoteReportFilterOptionsDto & { success?: boolean };
        if (signal.aborted) return;
        setOptions(json);
        if (json.capabilities) {
          setCapabilities(json.capabilities);
          if (!json.capabilities.canView) setAccessDenied(true);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
      } finally {
        if (!signal.aborted) {
          setLoadingOptions(false);
        }
      }
    },
    [serverCapabilities.isSuperAdmin]
  );

  const runReportRequestsAsync = useCallback(
    async (
      filters: QuoteReportFilterUiState,
      targetPage: number,
      mode: "both" | "detailOnly",
      signal: AbortSignal,
      reqSeq: number,
      isSuperAdminFlag: boolean
    ) => {
      try {
        const detailQs = buildReportSearchParams(
          filters,
          true,
          targetPage,
          isSuperAdminFlag
        ).toString();

        const summaryPromise =
          mode === "both"
            ? fetch(
                `/api/cotizaciones/reportes/resumen?${buildReportSearchParams(
                  filters,
                  false,
                  1,
                  isSuperAdminFlag
                ).toString()}`,
                { signal, cache: "no-store" }
              )
            : Promise.resolve(null);

        const detailPromise = fetch(`/api/cotizaciones/reportes/detalle?${detailQs}`, {
          signal,
          cache: "no-store",
        });

        const [sumRes, detRes] = await Promise.all([summaryPromise, detailPromise]);

        if (reqSeq !== querySeqRef.current || signal.aborted) {
          return;
        }

        if (detRes.status === 403 || (sumRes && sumRes.status === 403)) {
          setAccessDenied(true);
          return;
        }

        if (sumRes) {
          const sumJson = await sumRes.json().catch(() => null);
          if (!sumRes.ok) {
            const parsed = parseQuoteApiError(sumRes.status, sumJson);
            setApiError(parsed.message);
            return;
          }
          setSummary(sumJson as QuoteReportSummaryResponseDto);
          if (sumJson?.capabilities) {
            setCapabilities(sumJson.capabilities);
          }
        }

        const detJson = await detRes.json().catch(() => null);
        if (!detRes.ok) {
          const parsed = parseQuoteApiError(detRes.status, detJson);
          setApiError(parsed.message);
          return;
        }
        setDetail(detJson as QuoteReportDetailResponseDto);
        if (detJson?.capabilities) {
          setCapabilities(detJson.capabilities);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        if (reqSeq !== querySeqRef.current) return;
        setApiError("No se pudo conectar con el servidor para consultar el reporte.");
      } finally {
        if (reqSeq === querySeqRef.current && !signal.aborted) {
          setLoadingSummary(false);
          setLoadingDetail(false);
        }
      }
    },
    []
  );

  const triggerQuery = useCallback(
    (filters: QuoteReportFilterUiState, targetPage: number, mode: "both" | "detailOnly") => {
      if (!serverCapabilities.canView) {
        setAccessDenied(true);
        setLoadingSummary(false);
        setLoadingDetail(false);
        return;
      }

      if (queryAbortRef.current) {
        queryAbortRef.current.abort();
      }
      const controller = new AbortController();
      queryAbortRef.current = controller;
      const reqSeq = ++querySeqRef.current;

      setApiError(null);
      if (mode === "both") {
        setLoadingSummary(true);
      }
      setLoadingDetail(true);

      void runReportRequestsAsync(
        filters,
        targetPage,
        mode,
        controller.signal,
        reqSeq,
        capabilities.isSuperAdmin
      );
    },
    [capabilities.isSuperAdmin, runReportRequestsAsync, serverCapabilities.canView]
  );

  // Carga inicial sin setState síncrono dentro del cuerpo de useEffect (patrón useQuoteCatalogs)
  useEffect(() => {
    if (!serverCapabilities.canView) return;

    const optController = new AbortController();
    optionsAbortRef.current = optController;
    const reqController = new AbortController();
    queryAbortRef.current = reqController;
    const reqSeq = ++querySeqRef.current;

    void Promise.resolve().then(() => {
      if (optController.signal.aborted || reqController.signal.aborted) return;
      void loadFilterOptionsAsync(initialFilters.empresa_id, optController.signal);
      void runReportRequestsAsync(
        initialFilters,
        1,
        "both",
        reqController.signal,
        reqSeq,
        serverCapabilities.isSuperAdmin
      );
    });

    return () => {
      optController.abort();
      reqController.abort();
    };
  }, [
    initialFilters,
    loadFilterOptionsAsync,
    runReportRequestsAsync,
    serverCapabilities.canView,
    serverCapabilities.isSuperAdmin,
  ]);

  const validateClientFilters = (f: QuoteReportFilterUiState): string | null => {
    if (!f.fecha_desde || !f.fecha_hasta) {
      return "Debe seleccionar tanto la fecha desde como la fecha hasta.";
    }
    if (f.fecha_desde > f.fecha_hasta) {
      return "La fecha desde no puede ser posterior a la fecha hasta.";
    }
    const [y1, m1, d1] = f.fecha_desde.split("-").map(Number);
    const [y2, m2, d2] = f.fecha_hasta.split("-").map(Number);
    const span =
      Math.floor((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000) + 1;
    if (!Number.isFinite(span) || span > 732) {
      return "El rango máximo permitido es de 732 días calendario por consulta.";
    }
    return null;
  };

  const handleDraftChange = useCallback(
    (next: QuoteReportFilterUiState) => {
      if (next.empresa_id !== draftFilters.empresa_id && capabilities.isSuperAdmin) {
        const updated: QuoteReportFilterUiState = {
          ...next,
          cliente_id: "",
          usuario_id: "",
        };
        setDraftFilters(updated);

        if (optionsAbortRef.current) optionsAbortRef.current.abort();
        const optCtrl = new AbortController();
        optionsAbortRef.current = optCtrl;
        setLoadingOptions(true);
        void loadFilterOptionsAsync(next.empresa_id, optCtrl.signal);
      } else {
        setDraftFilters(next);
      }
      setValidationError(null);
    },
    [capabilities.isSuperAdmin, draftFilters.empresa_id, loadFilterOptionsAsync]
  );

  const handleConsult = useCallback(() => {
    const err = validateClientFilters(draftFilters);
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError(null);
    const nextApplied = { ...draftFilters };
    setAppliedFilters(nextApplied);
    setPage(1);
    triggerQuery(nextApplied, 1, "both");
  }, [draftFilters, triggerQuery]);

  const handleReset = useCallback(() => {
    const resetFilters = createInitialFilters(initialEmpresaId);
    setValidationError(null);
    setDraftFilters(resetFilters);
    setAppliedFilters(resetFilters);
    setPage(1);
    if (capabilities.isSuperAdmin) {
      if (optionsAbortRef.current) optionsAbortRef.current.abort();
      const optCtrl = new AbortController();
      optionsAbortRef.current = optCtrl;
      setLoadingOptions(true);
      void loadFilterOptionsAsync(resetFilters.empresa_id, optCtrl.signal);
    }
    triggerQuery(resetFilters, 1, "both");
  }, [capabilities.isSuperAdmin, initialEmpresaId, loadFilterOptionsAsync, triggerQuery]);

  const handleRefresh = useCallback(() => {
    setValidationError(null);
    triggerQuery(appliedFilters, page, "both");
  }, [appliedFilters, page, triggerQuery]);

  const handlePageChange = useCallback(
    (newPage: number) => {
      setPage(newPage);
      triggerQuery(appliedFilters, newPage, "detailOnly");
    },
    [appliedFilters, triggerQuery]
  );

  const handlePageSizeChange = useCallback(
    (newLimit: number) => {
      const updatedApplied = { ...appliedFilters, limit: Math.min(100, Math.max(5, newLimit)) };
      setDraftFilters((prev) => ({ ...prev, limit: updatedApplied.limit }));
      setAppliedFilters(updatedApplied);
      setPage(1);
      triggerQuery(updatedApplied, 1, "detailOnly");
    },
    [appliedFilters, triggerQuery]
  );

  const handleSort = useCallback(
    (field: QuoteReportSortField) => {
      const nextOrder: QuoteReportSortOrder =
        appliedFilters.sortBy === field && appliedFilters.sortOrder === "DESC" ? "ASC" : "DESC";
      const updatedApplied: QuoteReportFilterUiState = {
        ...appliedFilters,
        sortBy: field,
        sortOrder: nextOrder,
      };
      setDraftFilters((prev) => ({
        ...prev,
        sortBy: field,
        sortOrder: nextOrder,
      }));
      setAppliedFilters(updatedApplied);
      setPage(1);
      triggerQuery(updatedApplied, 1, "detailOnly");
    },
    [appliedFilters, triggerQuery]
  );

  const handleExport = useCallback(
    async (formato: QuoteReportExportFormat) => {
      if (!capabilities.canExport) {
        setExportError("No tienes permiso para exportar el reporte de cotizaciones.");
        return;
      }

      setExportError(null);
      if (formato === "excel") setIsExportingExcel(true);
      else setIsExportingPdf(true);

      try {
        const sp = buildReportSearchParams(
          appliedFilters,
          false,
          1,
          capabilities.isSuperAdmin
        );
        sp.set("formato", formato);
        sp.set("sortBy", appliedFilters.sortBy);
        sp.set("sortOrder", appliedFilters.sortOrder);

        const res = await fetch(`/api/cotizaciones/reportes/exportar?${sp.toString()}`, {
          cache: "no-store",
        });

        if (!res.ok) {
          const errJson = await res.json().catch(() => null);
          const parsed = parseQuoteApiError(res.status, errJson);
          setExportError(parsed.message);
          return;
        }

        const blob = await res.blob();
        const cd = res.headers.get("Content-Disposition") || "";
        const fnameMatch = cd.match(/filename="([^"]+)"/);
        const ext = formato === "excel" ? "xlsx" : "pdf";
        const filename =
          fnameMatch?.[1] ||
          `reporte_cotizaciones_${appliedFilters.fecha_desde}_${appliedFilters.fecha_hasta}.${ext}`;

        const url = window.URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        window.URL.revokeObjectURL(url);
      } catch {
        setExportError("Ocurrió un error al descargar el archivo exportado.");
      } finally {
        if (formato === "excel") setIsExportingExcel(false);
        else setIsExportingPdf(false);
      }
    },
    [appliedFilters, capabilities.canExport, capabilities.isSuperAdmin]
  );

  return {
    draftFilters,
    appliedFilters,
    hasPendingFilterChanges,
    page,
    options,
    loadingOptions,
    summary,
    detail,
    loadingSummary,
    loadingDetail,
    isLoading: loadingSummary || loadingDetail,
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
  };
}
