"use client";

import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  History,
  Info,
  Loader2,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";

const emptySubscribe = () => () => {};
function useIsMounted() {
  return useSyncExternalStore(emptySubscribe, () => true, () => false);
}

function formatMoney(value) {
  return `RD$ ${(Number(value) || 0).toLocaleString("es-DO", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateTime(dateStr) {
  if (!dateStr) return "—";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    return d.toLocaleDateString("es-DO", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return String(dateStr);
  }
}

function AdjustmentModalShell({ open, title, subtitle, onClose, children, footer }) {
  const mounted = useIsMounted();

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open || !mounted || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100000] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-card border border-border rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden text-foreground">
        <div className="px-6 py-4 border-b border-border bg-surface-subtle flex items-center justify-between gap-4 shrink-0">
          <div>
            <h3 className="font-mono text-sm font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-primary" />
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-foreground-muted font-sans mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-foreground-muted hover:text-foreground hover:bg-hover transition-colors cursor-pointer"
            aria-label="Cerrar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
          {children}
        </div>

        {footer && (
          <div className="px-6 py-4 border-t border-border bg-surface-subtle shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

export default function WorkOrderCommercialScopeSection({
  ordenId,
  order,
  onAdjusted,
  onNotify,
}) {
  const overview = order?.commercial_overview || null;
  const resumen = overview?.resumen_comparativo || null;
  const historial = Array.isArray(overview?.historial_ajustes)
    ? overview.historial_ajustes
    : [];

  const [modalOpen, setModalOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState("");
  const [mode, setMode] = useState("EXCLUSION_TOTAL"); // EXCLUSION_TOTAL | PARCIAL | RESTAURAR
  const [cantidadInput, setCantidadInput] = useState("0");
  const [motivo, setMotivo] = useState("");

  // Optional atomic spare-part substitution
  const [enableSub, setEnableSub] = useState(false);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogProducts, setCatalogProducts] = useState([]);
  const [catalogWarehouses, setCatalogWarehouses] = useState([]);
  const [catalogStock, setCatalogStock] = useState([]);
  const [subProductoId, setSubProductoId] = useState("");
  const [subAlmacenId, setSubAlmacenId] = useState("");
  const [subCantidad, setSubCantidad] = useState("1");
  const [subServicioId, setSubServicioId] = useState("");
  const [subObservacion, setSubObservacion] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState(null);

  const quotedItems = useMemo(() => {
    const services = (order?.servicios || [])
      .filter((s) => Boolean(s.origen_cotizacion) && s.activo !== false)
      .map((s) => {
        const cantCot = Number(s.cantidad_cotizada ?? s.cantidad ?? 1);
        const cantVig = Number(s.cantidad ?? 0);
        const pu = Number(s.precio_unitario_cotizado ?? s.precio_unitario ?? 0);
        const descCot =
          Number(s.descuento_manual_cotizado || 0) + Number(s.descuento_nivel_cotizado || 0);
        const origNet = Math.max(0, Math.round((cantCot * pu - descCot) * 100) / 100);
        return {
          key: `SERVICIO:${s.orden_servicio_id}`,
          tipo_linea: "SERVICIO",
          linea_id: Number(s.orden_servicio_id),
          codigo: s.codigo_servicio || `SRV-${s.orden_servicio_id}`,
          descripcion: s.tipo_servicio_nombre || s.descripcion_servicio || "Servicio cotizado",
          cantidad_cotizada: cantCot,
          cantidad_vigente: cantVig,
          precio_unitario: pu,
          importe_original: origNet,
          importe_vigente: Number(s.subtotal ?? 0),
          excluida_alcance: Boolean(s.excluida_alcance),
          utilizado: false,
          estado_label: s.estado_servicio_codigo || "PENDIENTE",
          permite_decimales: true,
        };
      });

    const allProds = [
      ...(order?.productos || []),
      ...(order?.servicios || []).flatMap((s) => s.productos || []),
    ].filter(
      (p, idx, arr) =>
        arr.findIndex((x) => (x.orden_producto_id || x.id) === (p.orden_producto_id || p.id)) ===
        idx
    );

    const products = allProds
      .filter((p) => Boolean(p.origen_cotizacion))
      .map((p) => {
        const cantCot = Number(p.cantidad_cotizada ?? p.cantidad ?? 1);
        const cantVig = Number(p.cantidad ?? 0);
        const pu = Number(p.precio_unitario_cotizado ?? p.precio_unitario ?? 0);
        const descCot =
          Number(p.descuento_manual_cotizado || 0) + Number(p.descuento_nivel_cotizado || 0);
        const origNet = Math.max(0, Math.round((cantCot * pu - descCot) * 100) / 100);
        return {
          key: `PRODUCTO:${p.orden_producto_id}`,
          tipo_linea: "PRODUCTO",
          linea_id: Number(p.orden_producto_id),
          codigo: p.codigo_producto || p.codigo || `PRD-${p.producto_id}`,
          descripcion: p.producto_nombre || p.nombre || "Repuesto cotizado",
          cantidad_cotizada: cantCot,
          cantidad_vigente: cantVig,
          precio_unitario: pu,
          importe_original: origNet,
          importe_vigente: Number(p.subtotal ?? 0),
          excluida_alcance: Boolean(p.excluida_alcance),
          utilizado: Boolean(p.utilizado),
          almacen_nombre: p.almacen_nombre || null,
          almacen_id: p.almacen_id ? Number(p.almacen_id) : null,
          permite_decimales: false,
        };
      });

    return [...services, ...products];
  }, [order?.servicios, order?.productos]);

  const activeServicesForLink = useMemo(
    () =>
      (order?.servicios || []).filter(
        (s) => s.activo !== false && !Boolean(s.excluida_alcance)
      ),
    [order?.servicios]
  );

  const selectedLine = useMemo(
    () => quotedItems.find((i) => i.key === selectedKey) || null,
    [quotedItems, selectedKey]
  );

  const handleToggleSubstitution = async (checked) => {
    setEnableSub(checked);
    setModalError(null);
    if (!checked || catalogLoaded || catalogLoading) return;
    setCatalogLoading(true);
    try {
      const r = await fetch("/api/taller/catalogos");
      const json = await r.json();
      const d = json?.data || json || {};
      setCatalogProducts(Array.isArray(d.productos) ? d.productos : []);
      const alms = Array.isArray(d.almacenes) ? d.almacenes : [];
      setCatalogWarehouses(alms);
      setCatalogStock(Array.isArray(d.existencias) ? d.existencias : []);
      if (alms.length === 1) {
        setSubAlmacenId(String(alms[0].almacen_id));
      }
      setCatalogLoaded(true);
    } catch {
      setModalError("No se pudo cargar el catálogo de productos/almacenes para sustitución.");
    } finally {
      setCatalogLoading(false);
    }
  };

  if (!order?.origen_cotizacion_id) {
    return null;
  }

  const openAdjustmentModal = (preselectKey = null) => {
    const firstEligible =
      (preselectKey && quotedItems.find((i) => i.key === preselectKey)) ||
      quotedItems.find((i) => !i.utilizado) ||
      quotedItems[0] ||
      null;

    setModalError(null);
    setMotivo("");
    setEnableSub(false);
    setSubProductoId("");
    setSubCantidad("1");
    setSubServicioId("");
    setSubObservacion("");

    if (firstEligible) {
      setSelectedKey(firstEligible.key);
      if (firstEligible.excluida_alcance) {
        setMode("RESTAURAR");
        setCantidadInput(String(firstEligible.cantidad_cotizada));
      } else {
        setMode("EXCLUSION_TOTAL");
        setCantidadInput("0");
      }
    } else {
      setSelectedKey("");
    }
    setModalOpen(true);
  };

  const handleSelectLine = (newKey) => {
    setSelectedKey(newKey);
    setModalError(null);
    const found = quotedItems.find((i) => i.key === newKey);
    if (!found) return;
    if (found.tipo_linea !== "PRODUCTO") {
      setEnableSub(false);
    }
    if (found.excluida_alcance) {
      setMode("RESTAURAR");
      setCantidadInput(String(found.cantidad_cotizada));
    } else {
      setMode("EXCLUSION_TOTAL");
      setCantidadInput("0");
    }
  };

  const handleModeChange = (nextMode) => {
    setMode(nextMode);
    setModalError(null);
    if (!selectedLine) return;
    if (nextMode === "EXCLUSION_TOTAL") {
      setCantidadInput("0");
    } else if (nextMode === "RESTAURAR") {
      setCantidadInput(String(selectedLine.cantidad_cotizada));
      setEnableSub(false);
    } else {
      const suggested =
        selectedLine.cantidad_cotizada > 1
          ? Math.max(1, selectedLine.cantidad_vigente - 1)
          : selectedLine.cantidad_cotizada;
      setCantidadInput(String(suggested));
    }
  };

  const getAvailableStockForSub = (prodId, almId) => {
    if (!prodId || !almId) return null;
    const match = catalogStock.find(
      (e) =>
        Number(e.producto_id) === Number(prodId) &&
        Number(e.almacen_id) === Number(almId)
    );
    if (!match) return 0;
    return Math.max(
      0,
      Math.round((Number(match.cantidad_actual || 0) - Number(match.cantidad_reservada || 0)) * 100) /
        100
    );
  };

  const handleSubmitAdjustment = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setModalError(null);

    if (!selectedLine) {
      setModalError("Seleccione una línea cotizada válida.");
      return;
    }
    if (selectedLine.tipo_linea === "PRODUCTO" && selectedLine.utilizado) {
      setModalError(
        "Este repuesto ya fue consumido. Debe revertir el consumo autorizado (/reversar) en Servicios y Repuestos antes de excluirlo o reducirlo."
      );
      return;
    }

    const reasonTrimmed = motivo.trim();
    if (reasonTrimmed.length < 5) {
      setModalError("El motivo del ajuste supervisado debe tener al menos 5 caracteres.");
      return;
    }

    const cantTarget =
      mode === "EXCLUSION_TOTAL"
        ? 0
        : mode === "RESTAURAR"
          ? selectedLine.cantidad_cotizada
          : Number(cantidadInput);

    if (isNaN(cantTarget) || cantTarget < 0 || cantTarget > selectedLine.cantidad_cotizada) {
      setModalError(
        `La cantidad debe estar entre 0 y ${selectedLine.cantidad_cotizada}.`
      );
      return;
    }
    if (Math.abs(cantTarget - selectedLine.cantidad_vigente) < 0.0001) {
      setModalError("La cantidad indicada coincide con el alcance vigente de la línea.");
      return;
    }

    let sustitucionPayload = null;
    if (enableSub && selectedLine.tipo_linea === "PRODUCTO" && cantTarget < selectedLine.cantidad_vigente) {
      const subProd = Number(subProductoId);
      const subCant = Number(subCantidad);
      if (!subProd || isNaN(subCant) || subCant <= 0) {
        setModalError("Complete el repuesto sustituto y una cantidad mayor a cero.");
        return;
      }
      if (catalogWarehouses.length > 1 && !subAlmacenId) {
        setModalError("Seleccione el almacén para el repuesto sustituto.");
        return;
      }
      sustitucionPayload = {
        producto_id: subProd,
        almacen_id: subAlmacenId ? Number(subAlmacenId) : undefined,
        cantidad: subCant,
        orden_servicio_id: subServicioId ? Number(subServicioId) : undefined,
        observacion: subObservacion.trim() || undefined,
      };
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/taller/ordenes/${ordenId}/ajustes-comerciales`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          motivo: reasonTrimmed,
          ajustes: [
            {
              tipo_linea: selectedLine.tipo_linea,
              linea_id: selectedLine.linea_id,
              cantidad_nueva: cantTarget,
            },
          ],
          sustitucion: sustitucionPayload,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        setModalError(json?.message || json?.error || "No se pudo aplicar el ajuste comercial.");
        return;
      }

      setModalOpen(false);
      if (onNotify) {
        onNotify("success", json.message || "Ajuste comercial supervisado aplicado correctamente.");
      }
      if (onAdjusted) {
        await onAdjusted();
      }
    } catch {
      setModalError("Error de conexión al guardar el ajuste comercial supervisado.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Zero-Billable / All-Excluded Warning Alert */}
      {(resumen?.sin_conceptos_en_alcance || resumen?.sin_conceptos_facturables) && (
        <div className="bg-rose-500/10 border border-rose-500/40 rounded-xl p-4 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-mono font-bold uppercase tracking-wider text-rose-500">
              BLOQUEO COMERCIAL: ORDEN SIN CONCEPTOS FACTURABLES
            </p>
            <p className="text-foreground font-sans leading-relaxed">
              {resumen?.tratamiento_comercial_requerido ||
                "Todos los conceptos cotizados fueron excluidos del alcance y no existen conceptos adicionales ejecutados para facturar."}
            </p>
          </div>
        </div>
      )}

      {/* Comparative Commercial Scope Card */}
      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
        <div className="p-5 border-b border-border bg-surface-subtle flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <ClipboardCheck className="w-4 h-4 text-primary" />
              <h3 className="font-mono text-xs font-bold text-foreground uppercase tracking-widest">
                ALCANCE COMERCIAL DE COTIZACIÓN Y AJUSTES SUPERVISADOS
              </h3>
              <span className="px-2 py-0.5 rounded bg-primary/15 text-primary border border-primary/30 font-mono text-[10px] font-bold uppercase">
                {order.cotizacion_codigo || `COT #${order.origen_cotizacion_id}`}
              </span>
            </div>
            <p className="text-xs text-foreground-muted font-sans">
              La cotización original y sus importes aprobados permanecen intactos. Solo conceptos vigentes/consumidos se facturan.
            </p>
          </div>

          {overview?.puede_ajustar_comercial ? (
            <button
              type="button"
              onClick={() => openAdjustmentModal()}
              className="flex items-center gap-2 px-3.5 py-2 bg-amber-500/15 hover:bg-amber-500/25 text-amber-500 border border-amber-500/40 rounded-xl font-mono text-xs font-bold uppercase tracking-wider transition-all cursor-pointer shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              AJUSTAR ALCANCE COTIZADO
            </button>
          ) : (
            <span
              className="px-3 py-1.5 rounded-lg bg-surface border border-border text-[11px] font-mono text-foreground-muted flex items-center gap-1.5"
              title={overview?.bloqueo_ajuste_motivo || "Solo lectura"}
            >
              <Info className="w-3.5 h-3.5 text-primary" />
              {overview?.infra_ready === false
                ? "Propuesta 057 pendiente en BD"
                : order.facturado || Number(order.estado_orden_id) === 8
                  ? "Orden facturada / entregada"
                  : "Ajuste supervisado restringido"}
            </span>
          )}
        </div>

        {/* Comparative Financial KPI Strip */}
        {resumen && (
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-px bg-border border-b border-border">
            <div className="bg-card p-3.5">
              <div className="text-[10px] font-mono uppercase text-foreground-muted">Cotizado Original</div>
              <div className="font-mono text-sm font-bold text-foreground mt-1">
                {formatMoney(resumen.importe_original_cotizado_lineas)}
              </div>
              <div className="text-[10px] font-mono text-foreground-muted mt-0.5">
                c/ITBIS: {formatMoney(resumen.cotizacion_total_original)}
              </div>
            </div>
            <div className="bg-card p-3.5">
              <div className="text-[10px] font-mono uppercase text-foreground-muted">Ajustes Autorizados</div>
              <div
                className={`font-mono text-sm font-bold mt-1 ${
                  resumen.ajustes_autorizados_neto < 0
                    ? "text-rose-500"
                    : resumen.ajustes_autorizados_neto > 0
                      ? "text-emerald-500"
                      : "text-foreground-muted"
                }`}
              >
                {resumen.ajustes_autorizados_neto < 0
                  ? `-${formatMoney(Math.abs(resumen.ajustes_autorizados_neto))}`
                  : formatMoney(resumen.ajustes_autorizados_neto)}
              </div>
              <div className="text-[10px] font-mono text-foreground-muted mt-0.5">
                {resumen.lineas_cotizadas_excluidas} excl. / {resumen.lineas_cotizadas_parciales} parc.
              </div>
            </div>
            <div className="bg-card p-3.5">
              <div className="text-[10px] font-mono uppercase text-foreground-muted">Cotizado Vigente</div>
              <div className="font-mono text-sm font-bold text-foreground mt-1">
                {formatMoney(resumen.conceptos_cotizados_alcance_vigente)}
              </div>
              <div className="text-[10px] font-mono text-foreground-muted mt-0.5">
                Pend. consumo: {formatMoney(resumen.productos_cotizados_pendientes_consumo)}
              </div>
            </div>
            <div className="bg-card p-3.5">
              <div className="text-[10px] font-mono uppercase text-foreground-muted">Adicionales Taller</div>
              <div className="font-mono text-sm font-bold text-cyan-500 mt-1">
                {formatMoney(resumen.conceptos_adicionales_vigentes)}
              </div>
              <div className="text-[10px] font-mono text-foreground-muted mt-0.5">
                {resumen.lineas_adicionales_activas} concepto(s)
              </div>
            </div>
            <div className="bg-card p-3.5">
              <div className="text-[10px] font-mono uppercase text-foreground-muted">
                Descuentos & ITBIS ({resumen.porciento_impuesto}%)
              </div>
              <div className="font-mono text-sm font-bold text-foreground mt-1">
                {formatMoney(resumen.impuesto_vigente)}
              </div>
              <div className="text-[10px] font-mono text-foreground-muted mt-0.5">
                Desc. vig.: {formatMoney(resumen.descuentos_vigentes)}
              </div>
            </div>
            <div className="bg-surface-subtle p-3.5">
              <div className="text-[10px] font-mono uppercase text-primary font-bold">
                Total Final A Facturar
              </div>
              <div className="font-mono text-sm font-extrabold text-primary mt-1">
                {formatMoney(resumen.total_orden_vigente)}
              </div>
              <div className="text-[10px] font-mono text-foreground-muted mt-0.5">
                Facturable hoy: {formatMoney(resumen.total_final_a_facturar)}
              </div>
            </div>
          </div>
        )}

        {/* Quoted Line-by-Line Scope Status Table */}
        {quotedItems.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono text-xs">
              <thead>
                <tr className="bg-surface-subtle border-b border-border text-foreground-muted uppercase text-[10px]">
                  <th className="py-2.5 px-4">Concepto Cotizado</th>
                  <th className="py-2.5 px-3 text-right">Cant. Cot.</th>
                  <th className="py-2.5 px-3 text-right">Cant. Vig.</th>
                  <th className="py-2.5 px-3 text-center">Estado Alcance</th>
                  <th className="py-2.5 px-3 text-right">Orig. Cot.</th>
                  <th className="py-2.5 px-3 text-right">Neto Vig.</th>
                  {overview?.puede_ajustar_comercial && (
                    <th className="py-2.5 px-4 text-center">Acción</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {quotedItems.map((item) => {
                  const isPartial =
                    !item.excluida_alcance &&
                    Math.abs(item.cantidad_vigente - item.cantidad_cotizada) > 0.001;
                  return (
                    <tr
                      key={item.key}
                      className={`transition-colors ${
                        item.excluida_alcance ? "bg-rose-500/5 opacity-80" : "bg-card hover:bg-hover"
                      }`}
                    >
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-2">
                          <span className="px-1.5 py-0.5 rounded bg-surface-subtle border border-border text-[9px] font-bold">
                            {item.tipo_linea}
                          </span>
                          <span
                            className={`font-semibold ${
                              item.excluida_alcance ? "line-through text-foreground-muted" : "text-foreground"
                            }`}
                          >
                            {item.descripcion}
                          </span>
                        </div>
                        <div className="text-[10px] text-foreground-muted mt-0.5">
                          {item.codigo} • P.U. {formatMoney(item.precio_unitario)}
                          {item.tipo_linea === "PRODUCTO" && item.utilizado ? " • CONSUMIDO" : ""}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right text-foreground-muted">
                        {item.cantidad_cotizada}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-foreground">
                        {item.cantidad_vigente}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {item.excluida_alcance ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 text-rose-500 border border-rose-500/30 text-[10px] font-bold uppercase">
                            <Ban className="w-3 h-3" />
                            EXCLUIDO
                          </span>
                        ) : isPartial ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-500 border border-amber-500/30 text-[10px] font-bold uppercase">
                            PARCIAL
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-500 border border-emerald-500/30 text-[10px] font-bold uppercase">
                            <CheckCircle2 className="w-3 h-3" />
                            VIGENTE
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right text-foreground-muted">
                        {formatMoney(item.importe_original)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-foreground">
                        {formatMoney(item.importe_vigente)}
                      </td>
                      {overview?.puede_ajustar_comercial && (
                        <td className="py-2.5 px-4 text-center">
                          {item.tipo_linea === "PRODUCTO" && item.utilizado ? (
                            <span
                              className="text-[10px] text-amber-500 font-sans italic"
                              title="Revierta primero el consumo desde Servicios y Repuestos"
                            >
                              Reversar primero
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openAdjustmentModal(item.key)}
                              className="px-2.5 py-1 rounded-lg bg-surface-subtle hover:bg-hover border border-border text-[10px] font-bold uppercase text-primary transition-colors cursor-pointer"
                            >
                              {item.excluida_alcance ? "Restaurar" : "Ajustar"}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Append-only Audit History of Commercial Adjustments */}
        {historial.length > 0 && (
          <div className="border-t border-border bg-surface-subtle/50 p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-[11px] font-mono font-bold uppercase tracking-wider text-foreground-secondary">
              <History className="w-3.5 h-3.5 text-primary" />
              BITÁCORA AUDITABLE DE AJUSTES COMERCIALES ({historial.length})
            </div>
            <div className="space-y-2">
              {historial.map((h) => (
                <div
                  key={h.ajuste_comercial_id}
                  className="bg-card border border-border rounded-lg p-3 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase border ${
                          h.tipo_ajuste === "EXCLUSION_TOTAL"
                            ? "bg-rose-500/15 text-rose-500 border-rose-500/30"
                            : h.tipo_ajuste === "RESTAURACION_ALCANCE"
                              ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30"
                              : "bg-amber-500/15 text-amber-500 border-amber-500/30"
                        }`}
                      >
                        {h.tipo_ajuste}
                      </span>
                      <span className="font-bold text-foreground">
                        {h.linea_codigo} — {h.linea_descripcion}
                      </span>
                      <span className="text-foreground-muted">
                        ({h.cantidad_anterior} → {h.cantidad_nueva}
                        {h.reserva_liberada > 0 ? ` • Reserva lib.: ${h.reserva_liberada}` : ""})
                      </span>
                    </div>
                    <div className="font-sans text-foreground-secondary">
                      <span className="font-semibold text-foreground">Motivo:</span> {h.motivo}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <div className="font-bold text-foreground">
                      {formatMoney(h.importe_anterior)} → {formatMoney(h.importe_ajustado)}
                    </div>
                    <div className="text-[10px] text-foreground-muted">
                      {h.usuario_autorizacion_nombre} • {formatDateTime(h.fecha_ajuste)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Supervised Commercial Adjustment Modal */}
      <AdjustmentModalShell
        open={modalOpen}
        title="Ajuste Comercial Supervisado de Alcance"
        subtitle={`Orden ${order.codigo_orden} • Cotización origen ${order.cotizacion_codigo || `#${order.origen_cotizacion_id}`}`}
        onClose={() => !submitting && setModalOpen(false)}
        footer={
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 font-mono text-xs">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-border text-foreground-secondary hover:bg-hover transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="form-commercial-adjustment"
              disabled={submitting || !selectedLine || selectedLine.utilizado}
              className="px-5 py-2 rounded-xl bg-primary text-primary-foreground hover:bg-primary-hover font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              Autorizar y Aplicar Ajuste
            </button>
          </div>
        }
      >
        <form id="form-commercial-adjustment" onSubmit={handleSubmitAdjustment} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-500 text-xs font-sans flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{modalError}</span>
            </div>
          )}

          {/* Target Line */}
          <div className="space-y-1.5">
            <label className="block font-mono text-[11px] font-bold uppercase text-foreground-secondary">
              Concepto Cotizado a Ajustar *
            </label>
            <select
              value={selectedKey}
              onChange={(e) => handleSelectLine(e.target.value)}
              className="w-full p-2.5 rounded-xl bg-input border border-border text-xs font-mono text-foreground focus:border-primary outline-none"
            >
              {quotedItems.map((item) => (
                <option key={item.key} value={item.key}>
                  [{item.tipo_linea}] {item.codigo} — {item.descripcion} (Cot: {item.cantidad_cotizada}, Vig: {item.cantidad_vigente}
                  {item.utilizado ? " • CONSUMIDO" : item.excluida_alcance ? " • EXCLUIDO" : ""})
                </option>
              ))}
            </select>
          </div>

          {selectedLine && selectedLine.tipo_linea === "PRODUCTO" && selectedLine.utilizado && (
            <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-500 text-xs font-sans flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Este repuesto ya fue marcado como consumido en taller. Debe ejecutar el reverso autorizado primero desde la pestaña Servicios y Repuestos antes de poder excluirlo.
              </span>
            </div>
          )}

          {selectedLine && !selectedLine.utilizado && (
            <>
              {/* Adjustment Action Mode */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-xs">
                <button
                  type="button"
                  onClick={() => handleModeChange("EXCLUSION_TOTAL")}
                  disabled={selectedLine.excluida_alcance}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    mode === "EXCLUSION_TOTAL"
                      ? "bg-rose-500/15 border-rose-500 text-rose-500 font-bold"
                      : "bg-surface-subtle border-border text-foreground-secondary hover:bg-hover"
                  }`}
                >
                  <div className="flex items-center gap-1.5 uppercase">
                    <Ban className="w-3.5 h-3.5" />
                    Exclusión Total
                  </div>
                  <div className="text-[10px] font-sans opacity-80 mt-0.5">Cantidad final = 0</div>
                </button>

                <button
                  type="button"
                  onClick={() => handleModeChange("PARCIAL")}
                  disabled={selectedLine.cantidad_cotizada <= 1 && selectedLine.tipo_linea === "PRODUCTO"}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    mode === "PARCIAL"
                      ? "bg-amber-500/15 border-amber-500 text-amber-500 font-bold"
                      : "bg-surface-subtle border-border text-foreground-secondary hover:bg-hover"
                  }`}
                >
                  <div className="flex items-center gap-1.5 uppercase">
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Ajuste Parcial
                  </div>
                  <div className="text-[10px] font-sans opacity-80 mt-0.5">
                    Entre 0 y {selectedLine.cantidad_cotizada}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleModeChange("RESTAURAR")}
                  disabled={Math.abs(selectedLine.cantidad_vigente - selectedLine.cantidad_cotizada) < 0.001}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    mode === "RESTAURAR"
                      ? "bg-emerald-500/15 border-emerald-500 text-emerald-500 font-bold"
                      : "bg-surface-subtle border-border text-foreground-secondary hover:bg-hover"
                  }`}
                >
                  <div className="flex items-center gap-1.5 uppercase">
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restaurar Alcance
                  </div>
                  <div className="text-[10px] font-sans opacity-80 mt-0.5">
                    Volver a {selectedLine.cantidad_cotizada}
                  </div>
                </button>
              </div>

              {mode === "PARCIAL" && (
                <div className="space-y-1.5">
                  <label className="block font-mono text-[11px] font-bold uppercase text-foreground-secondary">
                    Nueva Cantidad Ejecutada / En Alcance (Máx: {selectedLine.cantidad_cotizada}) *
                  </label>
                  <input
                    type="number"
                    step={selectedLine.tipo_linea === "SERVICIO" ? "0.01" : "1"}
                    min="0"
                    max={selectedLine.cantidad_cotizada}
                    value={cantidadInput}
                    onChange={(e) => setCantidadInput(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-input border border-border text-xs font-mono text-foreground focus:border-primary outline-none"
                    required
                  />
                </div>
              )}

              {/* Optional Atomic Spare-Part Substitution */}
              {selectedLine.tipo_linea === "PRODUCTO" && mode !== "RESTAURAR" && (
                <div className="border border-border rounded-xl p-4 bg-surface-subtle space-y-3">
                  <label className="flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={enableSub}
                      onChange={(e) => handleToggleSubstitution(e.target.checked)}
                      className="rounded border-border text-primary focus:ring-0"
                    />
                    <span className="font-mono text-xs font-bold uppercase text-foreground flex items-center gap-1.5">
                      <ArrowRightLeft className="w-3.5 h-3.5 text-cyan-500" />
                      Sustituir por otro repuesto en esta misma transacción (Opcional)
                    </span>
                  </label>

                  {enableSub && (
                    <div className="space-y-3 pt-2 border-t border-border">
                      {catalogLoading ? (
                        <div className="text-xs text-foreground-muted flex items-center gap-2 font-mono">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Cargando catálogo...
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block font-mono text-[10px] font-bold uppercase text-foreground-muted mb-1">
                                Repuesto Sustituto *
                              </label>
                              <select
                                value={subProductoId}
                                onChange={(e) => setSubProductoId(e.target.value)}
                                className="w-full p-2 rounded-lg bg-input border border-border text-xs font-mono text-foreground"
                                required
                              >
                                <option value="">Seleccionar producto...</option>
                                {catalogProducts.map((p) => (
                                  <option key={p.producto_id} value={p.producto_id}>
                                    {p.codigo_producto} — {p.nombre} ({formatMoney(p.precio_venta)})
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block font-mono text-[10px] font-bold uppercase text-foreground-muted mb-1">
                                Almacén {catalogWarehouses.length > 1 ? "*" : ""}
                              </label>
                              <select
                                value={subAlmacenId}
                                onChange={(e) => setSubAlmacenId(e.target.value)}
                                className="w-full p-2 rounded-lg bg-input border border-border text-xs font-mono text-foreground"
                                required={catalogWarehouses.length > 1}
                              >
                                <option value="">Seleccionar almacén...</option>
                                {catalogWarehouses.map((a) => (
                                  <option key={a.almacen_id} value={a.almacen_id}>
                                    {a.codigo} — {a.nombre}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block font-mono text-[10px] font-bold uppercase text-foreground-muted mb-1">
                                Cantidad Sustituta *
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                value={subCantidad}
                                onChange={(e) => setSubCantidad(e.target.value)}
                                className="w-full p-2 rounded-lg bg-input border border-border text-xs font-mono text-foreground"
                                required
                              />
                              {subProductoId && subAlmacenId && (
                                <div className="text-[10px] font-mono text-foreground-muted mt-1">
                                  Disp. almacén:{" "}
                                  <span className="font-bold text-cyan-500">
                                    {getAvailableStockForSub(subProductoId, subAlmacenId)}
                                  </span>
                                </div>
                              )}
                            </div>

                            <div className="sm:col-span-2">
                              <label className="block font-mono text-[10px] font-bold uppercase text-foreground-muted mb-1">
                                Asociar a Servicio Vigente (Opcional)
                              </label>
                              <select
                                value={subServicioId}
                                onChange={(e) => setSubServicioId(e.target.value)}
                                className="w-full p-2 rounded-lg bg-input border border-border text-xs font-mono text-foreground"
                              >
                                <option value="">Repuesto general de la orden</option>
                                {activeServicesForLink.map((s) => (
                                  <option key={s.orden_servicio_id} value={s.orden_servicio_id}>
                                    {s.codigo_servicio} — {s.tipo_servicio_nombre}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div>
                            <label className="block font-mono text-[10px] font-bold uppercase text-foreground-muted mb-1">
                              Observación de Sustitución (Opcional)
                            </label>
                            <input
                              type="text"
                              maxLength={250}
                              value={subObservacion}
                              onChange={(e) => setSubObservacion(e.target.value)}
                              placeholder="Detalle técnico del repuesto sustituto..."
                              className="w-full p-2 rounded-lg bg-input border border-border text-xs font-sans text-foreground"
                            />
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Mandatory Reason */}
              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] font-bold uppercase text-foreground-secondary">
                  Motivo de Autorización y Justificación Comercial * (mínimo 5 caracteres)
                </label>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Ej: Cliente desistió de instalación adicional / Diagnóstico final determinó componente en buen estado / Sustitución autorizada por compatibilidad..."
                  className="w-full p-3 rounded-xl bg-input border border-border text-xs font-sans text-foreground focus:border-primary outline-none"
                  required
                />
              </div>
            </>
          )}
        </form>
      </AdjustmentModalShell>
    </div>
  );
}
