"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  generateIdempotencyKey,
  parseQuoteApiError,
} from "@/components/quotes/quoteFormatters";
import {
  QuoteCatalogsResponseDto,
  QuoteDetailDto,
  QuoteLineInputDto,
  TipoLineaCotizacion,
} from "@/lib/quotes/quoteTypes";
import { useQuoteCalculation } from "./useQuoteCalculation";

export interface QuoteDraftLineRow {
  localKey: string;
  tipo_linea: TipoLineaCotizacion;
  producto_id: number | null;
  tipo_servicio_id: number | null;
  almacen_id: number | null;
  codigo: string;
  descripcion: string;
  cantidad: string;
  precio_unitario: number;
  permite_decimales?: boolean;
  unidad_codigo?: string | null;
}

const WHOLE_NUMBER_DECIMAL_ZERO_RE = /^\d+(?:\.0{1,2})?$/;

export interface UseQuoteFormOptions {
  mode: "create" | "edit";
  initialQuote?: QuoteDetailDto | null;
  catalogs: QuoteCatalogsResponseDto | null;
}

function buildInitialLines(
  initialQuote?: QuoteDetailDto | null,
  catalogs?: QuoteCatalogsResponseDto | null
): QuoteDraftLineRow[] {
  if (!initialQuote || !Array.isArray(initialQuote.lineas)) return [];
  const productById = new Map<number, QuoteCatalogsResponseDto["productos"][number]>();
  if (catalogs?.productos) {
    for (const p of catalogs.productos) {
      productById.set(p.producto_id, p);
    }
  }
  return initialQuote.lineas.map((l, idx) => {
    const matchedProd =
      l.tipo_linea === "PRODUCTO" && l.producto_id ? productById.get(l.producto_id) : undefined;
    return {
      localKey: `db-${l.cotizacion_detalle_id}-${idx}`,
      tipo_linea: l.tipo_linea,
      producto_id: l.producto_id,
      tipo_servicio_id: l.tipo_servicio_id,
      almacen_id: l.almacen_id,
      codigo: l.codigo,
      descripcion: l.descripcion,
      cantidad: String(l.cantidad),
      precio_unitario: Number(l.precio_unitario),
      permite_decimales: matchedProd ? matchedProd.permite_decimales : true,
      unidad_codigo: matchedProd?.unidad_codigo ?? null,
    };
  });
}

export function useQuoteForm({ mode, initialQuote, catalogs }: UseQuoteFormOptions) {
  const [persistedDraftId, setPersistedDraftId] = useState<number | null>(
    mode === "edit" && initialQuote ? initialQuote.cotizacion_id : null
  );

  const [clienteId, setClienteIdState] = useState<number | null>(
    initialQuote?.cliente_id ?? null
  );
  const [bicicletaId, setBicicletaId] = useState<number | null>(
    initialQuote?.bicicleta_id ?? null
  );
  const [diasVigencia, setDiasVigencia] = useState<string>(
    String(initialQuote?.dias_vigencia ?? 15)
  );
  const [porcientoImpuesto, setPorcientoImpuesto] = useState<string>(
    String(initialQuote?.porciento_impuesto ?? 18)
  );
  const [observacionesCliente, setObservacionesCliente] = useState<string>(
    initialQuote?.observaciones_cliente ?? ""
  );
  const [terminosCondiciones, setTerminosCondiciones] = useState<string>(
    initialQuote?.terminos_condiciones ?? ""
  );
  const [notaInterna, setNotaInterna] = useState<string>(
    initialQuote?.nota_interna ?? ""
  );
  const [lineas, setLineas] = useState<QuoteDraftLineRow[]>(() =>
    buildInitialLines(initialQuote, catalogs)
  );

  const [submittingAction, setSubmittingAction] = useState<null | "save" | "emit">(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitErrorStatus, setSubmitErrorStatus] = useState<number | null>(null);

  // Claves lógicas de idempotencia: se conservan ante reintentos de red del mismo envío
  // y solo se regeneran cuando cambia el borrador lógico o se inicia una nueva operación.
  const saveIdempotencyKeyRef = useRef<string>(generateIdempotencyKey("quote-save"));
  const emitIdempotencyKeyRef = useRef<string>(generateIdempotencyKey("quote-emit"));
  const lineCounterRef = useRef<number>(1);
  const [baselineSnapshot, setBaselineSnapshot] = useState<string>(() =>
    JSON.stringify({
      clienteId: initialQuote?.cliente_id ?? null,
      bicicletaId: initialQuote?.bicicleta_id ?? null,
      diasVigencia: String(initialQuote?.dias_vigencia ?? 15),
      porcientoImpuesto: String(initialQuote?.porciento_impuesto ?? 18),
      observacionesCliente: initialQuote?.observaciones_cliente ?? "",
      terminosCondiciones: initialQuote?.terminos_condiciones ?? "",
      notaInterna: initialQuote?.nota_interna ?? "",
      lineas: buildInitialLines(initialQuote).map((l) => ({
        t: l.tipo_linea,
        p: l.producto_id,
        s: l.tipo_servicio_id,
        a: l.almacen_id,
        c: l.cantidad,
      })),
    })
  );

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        clienteId,
        bicicletaId,
        diasVigencia,
        porcientoImpuesto,
        observacionesCliente,
        terminosCondiciones,
        notaInterna,
        lineas: lineas.map((l) => ({
          t: l.tipo_linea,
          p: l.producto_id,
          s: l.tipo_servicio_id,
          a: l.almacen_id,
          c: l.cantidad,
        })),
      }),
    [
      clienteId,
      bicicletaId,
      diasVigencia,
      porcientoImpuesto,
      observacionesCliente,
      terminosCondiciones,
      notaInterna,
      lineas,
    ]
  );

  const isDirty = currentSnapshot !== baselineSnapshot;

  // Si cambian datos tras un fallo parcial, rotar claves únicamente para el nuevo contenido lógico
  const prevSnapshotForKeyRef = useRef<string>("");
  useEffect(() => {
    if (prevSnapshotForKeyRef.current && prevSnapshotForKeyRef.current !== currentSnapshot) {
      saveIdempotencyKeyRef.current = generateIdempotencyKey("quote-save");
      emitIdempotencyKeyRef.current = generateIdempotencyKey("quote-emit");
    }
    prevSnapshotForKeyRef.current = currentSnapshot;
  }, [currentSnapshot]);

  const selectedCliente = useMemo(() => {
    if (!catalogs || !clienteId) return null;
    return catalogs.clientes.find((c) => c.cliente_id === clienteId) || null;
  }, [catalogs, clienteId]);

  const availableBicyclesForClient = useMemo(() => {
    if (!catalogs || !clienteId) return [];
    return catalogs.bicicletas.filter((b) => b.cliente_id === clienteId);
  }, [catalogs, clienteId]);

  const setClienteId = useCallback(
    (nextClientId: number | null) => {
      setClienteIdState(nextClientId);
      setSubmitError(null);
      // Limpiar bicicleta si no pertenece al nuevo cliente
      if (!nextClientId || !catalogs) {
        setBicicletaId(null);
        return;
      }
      setBicicletaId((prevBikeId) => {
        if (!prevBikeId) return null;
        const belongs = catalogs.bicicletas.some(
          (b) => b.bicicleta_id === prevBikeId && b.cliente_id === nextClientId
        );
        return belongs ? prevBikeId : null;
      });
    },
    [catalogs]
  );

  const addLine = useCallback((newLine: Omit<QuoteDraftLineRow, "localKey">) => {
    const key = `local-${Date.now()}-${lineCounterRef.current++}`;
    setLineas((prev) => [...prev, { ...newLine, localKey: key }]);
    setSubmitError(null);
  }, []);

  const updateLineQuantity = useCallback((localKey: string, cantidad: string) => {
    setLineas((prev) =>
      prev.map((l) => (l.localKey === localKey ? { ...l, cantidad } : l))
    );
    setSubmitError(null);
  }, []);

  const updateLineWarehouse = useCallback((localKey: string, almacenId: number | null) => {
    setLineas((prev) =>
      prev.map((l) => (l.localKey === localKey ? { ...l, almacen_id: almacenId } : l))
    );
    setSubmitError(null);
  }, []);

  const removeLine = useCallback((localKey: string) => {
    setLineas((prev) => prev.filter((l) => l.localKey !== localKey));
    setSubmitError(null);
  }, []);

  const calcLinesPayload: QuoteLineInputDto[] = useMemo(
    () =>
      lineas.map((l, idx) => ({
        tipo_linea: l.tipo_linea,
        producto_id: l.producto_id,
        tipo_servicio_id: l.tipo_servicio_id,
        almacen_id: l.almacen_id,
        cantidad: l.cantidad,
        orden_visual: idx + 1,
      })),
    [lineas]
  );

  const parsedImpuesto = Number(porcientoImpuesto);
  const { calculated, isCalculating, isStale, calculationError, recalculateNow } =
    useQuoteCalculation({
      clienteId,
      porcientoImpuesto: Number.isFinite(parsedImpuesto) ? parsedImpuesto : 18,
      lineas: calcLinesPayload,
      enabled: true,
    });

  const validateBeforeSubmit = useCallback(
    (requireLinesForEmit: boolean): string | null => {
      if (!clienteId || clienteId <= 0) {
        return "Debe seleccionar un cliente válido perteneciente a la empresa.";
      }
      const vig = Number(diasVigencia);
      if (!Number.isInteger(vig) || vig < 1 || vig > 180) {
        return "La vigencia debe ser un número entero entre 1 y 180 días.";
      }
      const tax = Number(porcientoImpuesto);
      if (!Number.isFinite(tax) || tax < 0 || tax > 100) {
        return "El porcentaje de ITBIS debe encontrarse entre 0% y 100%.";
      }
      if (requireLinesForEmit && lineas.length === 0) {
        return "Debe agregar al menos un producto o servicio para emitir la cotización.";
      }
      for (let i = 0; i < lineas.length; i++) {
        const line = lineas[i];
        const qty = Number(line.cantidad);
        if (!Number.isFinite(qty) || qty <= 0) {
          return `La cantidad de la línea #${i + 1} (${line.descripcion}) debe ser mayor a 0.`;
        }
        if (line.tipo_linea === "PRODUCTO") {
          const catProd =
            line.producto_id && catalogs?.productos
              ? catalogs.productos.find((p) => p.producto_id === line.producto_id)
              : undefined;
          const permiteDecimales = catProd ? catProd.permite_decimales : line.permite_decimales !== false;
          if (!permiteDecimales && !WHOLE_NUMBER_DECIMAL_ZERO_RE.test(line.cantidad.trim())) {
            const uomLabel = catProd?.unidad_codigo || catProd?.unidad_nombre || line.unidad_codigo || "UND";
            return `El producto '${line.descripcion}' (${uomLabel}) no permite cantidades decimales. Ingrese una cantidad entera.`;
          }
        }
      }
      if (lineas.length > 0 && (isCalculating || isStale || calculationError)) {
        return (
          calculationError ||
          "Espere a que el servidor confirme el cálculo actualizado antes de continuar."
        );
      }
      if (requireLinesForEmit && calculated && calculated.totales.total <= 0) {
        return "No se puede emitir una cotización con total RD$ 0.00. Puede conservarla como borrador o ajustar sus líneas o descuentos.";
      }
      return null;
    },
    [
      clienteId,
      diasVigencia,
      porcientoImpuesto,
      lineas,
      catalogs,
      isCalculating,
      isStale,
      calculationError,
      calculated,
    ]
  );

  const buildPayload = useCallback(() => {
    return {
      cliente_id: clienteId!,
      bicicleta_id: bicicletaId,
      dias_vigencia: Number(diasVigencia),
      porciento_impuesto: Number(porcientoImpuesto),
      observaciones_cliente: observacionesCliente.trim() || null,
      terminos_condiciones: terminosCondiciones.trim() || null,
      nota_interna: notaInterna.trim() || null,
      lineas: calcLinesPayload,
    };
  }, [
    clienteId,
    bicicletaId,
    diasVigencia,
    porcientoImpuesto,
    observacionesCliente,
    terminosCondiciones,
    notaInterna,
    calcLinesPayload,
  ]);

  const saveDraft = useCallback(async (): Promise<QuoteDetailDto | null> => {
    const valErr = validateBeforeSubmit(false);
    if (valErr) {
      setSubmitError(valErr);
      setSubmitErrorStatus(422);
      return null;
    }

    setSubmittingAction("save");
    setSubmitError(null);
    setSubmitErrorStatus(null);

    try {
      const targetId = persistedDraftId;
      const url = targetId ? `/api/cotizaciones/${targetId}` : "/api/cotizaciones";
      const method = targetId ? "PATCH" : "POST";
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (!targetId) {
        headers["Idempotency-Key"] = saveIdempotencyKeyRef.current;
      }

      const res = await fetch(url, {
        method,
        headers,
        body: JSON.stringify(buildPayload()),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const parsed = parseQuoteApiError(res.status, json);
        setSubmitError(parsed.message);
        setSubmitErrorStatus(parsed.status);
        return null;
      }

      const saved = json.cotizacion as QuoteDetailDto;
      setPersistedDraftId(saved.cotizacion_id);
      setBaselineSnapshot(currentSnapshot);
      return saved;
    } catch {
      setSubmitError("Error de red al guardar el borrador. Puedes reintentar sin duplicar registros.");
      setSubmitErrorStatus(0);
      return null;
    } finally {
      setSubmittingAction(null);
    }
  }, [validateBeforeSubmit, persistedDraftId, buildPayload, currentSnapshot]);

  const saveAndEmit = useCallback(async (): Promise<QuoteDetailDto | null> => {
    const valErr = validateBeforeSubmit(true);
    if (valErr) {
      setSubmitError(valErr);
      setSubmitErrorStatus(422);
      return null;
    }

    setSubmittingAction("emit");
    setSubmitError(null);
    setSubmitErrorStatus(null);

    try {
      let draftId = persistedDraftId;

      // Si no hay borrador persistido o tiene cambios pendientes, guardar primero
      if (!draftId || isDirty) {
        const url = draftId ? `/api/cotizaciones/${draftId}` : "/api/cotizaciones";
        const method = draftId ? "PATCH" : "POST";
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (!draftId) {
          headers["Idempotency-Key"] = saveIdempotencyKeyRef.current;
        }

        const saveRes = await fetch(url, {
          method,
          headers,
          body: JSON.stringify(buildPayload()),
        });
        const saveJson = await saveRes.json().catch(() => ({}));
        if (!saveRes.ok) {
          const parsed = parseQuoteApiError(saveRes.status, saveJson);
          setSubmitError(parsed.message);
          setSubmitErrorStatus(parsed.status);
          return null;
        }
        const saved = saveJson.cotizacion as QuoteDetailDto;
        draftId = saved.cotizacion_id;
        // Conservar inmediatamente el ID creado para que un reintento tras fallo de emisión NO cree otro borrador
        setPersistedDraftId(draftId);
        setBaselineSnapshot(currentSnapshot);
      }

      const emitRes = await fetch(`/api/cotizaciones/${draftId}/emitir`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": emitIdempotencyKeyRef.current,
        },
        body: JSON.stringify({ dias_vigencia: Number(diasVigencia) }),
      });
      const emitJson = await emitRes.json().catch(() => ({}));
      if (!emitRes.ok) {
        const parsed = parseQuoteApiError(emitRes.status, emitJson);
        setSubmitError(
          `El borrador #${draftId} quedó guardado, pero la emisión no pudo completarse: ${parsed.message}`
        );
        setSubmitErrorStatus(parsed.status);
        return null;
      }

      const emitted = emitJson.cotizacion as QuoteDetailDto;
      setBaselineSnapshot(currentSnapshot);
      return emitted;
    } catch {
      setSubmitError(
        persistedDraftId
          ? `Error de comunicación durante la emisión del borrador #${persistedDraftId}. Puedes reintentar la emisión con seguridad.`
          : "Error de comunicación al emitir la cotización. Reintenta sin recargar la página."
      );
      setSubmitErrorStatus(0);
      return null;
    } finally {
      setSubmittingAction(null);
    }
  }, [
    validateBeforeSubmit,
    persistedDraftId,
    isDirty,
    buildPayload,
    currentSnapshot,
    diasVigencia,
  ]);

  return {
    persistedDraftId,
    clienteId,
    setClienteId,
    selectedCliente,
    bicicletaId,
    setBicicletaId,
    availableBicyclesForClient,
    diasVigencia,
    setDiasVigencia,
    porcientoImpuesto,
    setPorcientoImpuesto,
    observacionesCliente,
    setObservacionesCliente,
    terminosCondiciones,
    setTerminosCondiciones,
    notaInterna,
    setNotaInterna,
    lineas,
    addLine,
    updateLineQuantity,
    updateLineWarehouse,
    removeLine,
    calculated,
    isCalculating,
    calculationStale: isStale,
    calculationError,
    recalculateNow,
    isDirty,
    submittingAction,
    submitError,
    submitErrorStatus,
    clearSubmitError: () => {
      setSubmitError(null);
      setSubmitErrorStatus(null);
    },
    saveDraft,
    saveAndEmit,
  };
}
