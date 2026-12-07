"use client";

import { useCallback, useEffect, useState } from "react";
import { parseQuoteApiError } from "@/components/quotes/quoteFormatters";
import { QuoteCatalogsResponseDto, QuoteUiCapabilities } from "@/lib/quotes/quoteTypes";

export interface UseQuoteCatalogsResult {
  catalogs: QuoteCatalogsResponseDto | null;
  capabilities: QuoteUiCapabilities | null;
  loading: boolean;
  error: string | null;
  isForbidden: boolean;
  reload: () => Promise<void>;
}

export function useQuoteCatalogs(enabled = true): UseQuoteCatalogsResult {
  const [catalogs, setCatalogs] = useState<QuoteCatalogsResponseDto | null>(null);
  const [capabilities, setCapabilities] = useState<QuoteUiCapabilities | null>(null);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [error, setError] = useState<string | null>(null);
  const [isForbidden, setIsForbidden] = useState<boolean>(false);

  const performFetch = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/cotizaciones/catalogos", {
        method: "GET",
        cache: "no-store",
        signal,
      });
      const json = await res.json().catch(() => ({}));
      if (signal?.aborted) return;

      if (!res.ok) {
        const parsed = parseQuoteApiError(res.status, json);
        setIsForbidden(parsed.isForbidden);
        setError(parsed.message);
        return;
      }
      setCatalogs(json as QuoteCatalogsResponseDto);
      if (json.capabilities) {
        setCapabilities(json.capabilities as QuoteUiCapabilities);
      }
      setError(null);
      setIsForbidden(false);
    } catch (err) {
      if ((err as Error)?.name === "AbortError" || signal?.aborted) return;
      setError("No se pudieron cargar los catálogos de cotizaciones.");
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        void performFetch(controller.signal);
      }
    });
    return () => controller.abort();
  }, [enabled, performFetch]);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    await performFetch();
  }, [performFetch]);

  return {
    catalogs,
    capabilities,
    loading: enabled ? loading : false,
    error,
    isForbidden,
    reload,
  };
}
