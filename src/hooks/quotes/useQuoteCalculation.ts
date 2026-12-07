"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { parseQuoteApiError } from "@/components/quotes/quoteFormatters";
import {
  QuoteCalculateResultDto,
  QuoteLineInputDto,
} from "@/lib/quotes/quoteTypes";

interface UseQuoteCalculationParams {
  clienteId: number | null;
  porcientoImpuesto: number;
  lineas: QuoteLineInputDto[];
  enabled?: boolean;
}

export interface UseQuoteCalculationResult {
  calculated: QuoteCalculateResultDto | null;
  isCalculating: boolean;
  isStale: boolean;
  calculationError: string | null;
  recalculateNow: () => void;
}

/**
 * Consume POST /api/cotizaciones/calcular con debounce, AbortController e ID monotónico
 * para garantizar que respuestas tardías nunca sobrescriban cálculos más recientes.
 */
export function useQuoteCalculation({
  clienteId,
  porcientoImpuesto,
  lineas,
  enabled = true,
}: UseQuoteCalculationParams): UseQuoteCalculationResult {
  const [calculatedState, setCalculatedState] = useState<{
    payload: string;
    result: QuoteCalculateResultDto | null;
    error: string | null;
  }>({ payload: "", result: null, error: null });
  const [isCalculating, setIsCalculating] = useState<boolean>(false);
  const [manualNonce, setManualNonce] = useState<number>(0);

  const requestSeqRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);

  const hasLines = enabled && lineas.length > 0;
  const serializedPayload = hasLines
    ? JSON.stringify({
        cliente_id: clienteId,
        porciento_impuesto: porcientoImpuesto,
        lineas: lineas.map((l, idx) => ({
          tipo_linea: l.tipo_linea,
          producto_id: l.producto_id ?? null,
          tipo_servicio_id: l.tipo_servicio_id ?? null,
          almacen_id: l.almacen_id ?? null,
          cantidad: l.cantidad,
          orden_visual: idx + 1,
        })),
      })
    : "";

  useEffect(() => {
    if (!hasLines) {
      if (abortRef.current) abortRef.current.abort();
      requestSeqRef.current += 1;
      return;
    }

    const timer = setTimeout(async () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;
      const seqId = ++requestSeqRef.current;
      setIsCalculating(true);

      try {
        const res = await fetch("/api/cotizaciones/calcular", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: serializedPayload,
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));

        if (seqId !== requestSeqRef.current) return;

        if (!res.ok) {
          const parsed = parseQuoteApiError(res.status, json);
          setCalculatedState({
            payload: serializedPayload,
            result: null,
            error: parsed.message,
          });
          return;
        }

        setCalculatedState({
          payload: serializedPayload,
          result: {
            totales: json.totales,
            lineas: json.lineas,
          },
          error: null,
        });
      } catch (err) {
        if ((err as Error)?.name === "AbortError" || seqId !== requestSeqRef.current) {
          return;
        }
        setCalculatedState({
          payload: serializedPayload,
          result: null,
          error: "No se pudo recalcular los importes desde el servidor.",
        });
      } finally {
        if (seqId === requestSeqRef.current) {
          setIsCalculating(false);
        }
      }
    }, 220);

    return () => {
      clearTimeout(timer);
    };
  }, [hasLines, serializedPayload, manualNonce]);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const recalculateNow = useCallback(() => {
    setManualNonce((n) => n + 1);
  }, []);

  if (!hasLines) {
    return {
      calculated: null,
      isCalculating: false,
      isStale: false,
      calculationError: null,
      recalculateNow,
    };
  }

  const isStale = calculatedState.payload !== serializedPayload || Boolean(calculatedState.error);

  return {
    calculated: calculatedState.result,
    isCalculating,
    isStale,
    calculationError:
      calculatedState.payload === serializedPayload ? calculatedState.error : null,
    recalculateNow,
  };
}
