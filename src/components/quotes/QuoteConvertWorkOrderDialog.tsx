"use client";

import React, { useEffect, useId, useMemo, useState } from "react";
import { Wrench, X, Loader2, Lock, Bike } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import {
  formatMoneyRD,
  generateIdempotencyKey,
  parseQuoteApiError,
} from "./quoteFormatters";
import type { QuoteCatalogsResponseDto, QuoteDetailDto } from "@/lib/quotes/quoteTypes";
import type { QuoteConversionResultDto } from "@/lib/quotes/quoteConversionTypes";

interface TallerPriorityItem {
  prioridad_id: number;
  codigo: string;
  nombre: string;
}

interface TallerMechanicItem {
  usuario_id: number;
  nombre_completo: string;
}

interface QuoteConvertWorkOrderDialogProps {
  isOpen: boolean;
  quote: QuoteDetailDto;
  catalogs: QuoteCatalogsResponseDto | null;
  onClose: () => void;
  onConvertedSuccess: (result: QuoteConversionResultDto) => void;
}

export function QuoteConvertWorkOrderDialog(props: QuoteConvertWorkOrderDialogProps) {
  if (!props.isOpen) return null;
  return (
    <QuoteConvertWorkOrderDialogBody
      key={`conv-ot-${props.quote.cotizacion_id}-${props.quote.codigo_cotizacion || "q"}`}
      {...props}
    />
  );
}

function QuoteConvertWorkOrderDialogBody({
  quote,
  catalogs,
  onClose,
  onConvertedSuccess,
}: QuoteConvertWorkOrderDialogProps) {
  const [loadingCatalogs, setLoadingCatalogs] = useState(true);
  const [prioridades, setPrioridades] = useState<TallerPriorityItem[]>([]);
  const [mecanicos, setMecanicos] = useState<TallerMechanicItem[]>([]);
  const [almacenes, setAlmacenes] = useState<QuoteCatalogsResponseDto["almacenes"]>(
    catalogs?.almacenes || []
  );

  const [bicicletaId, setBicicletaId] = useState<string>(
    quote.bicicleta_id ? String(quote.bicicleta_id) : ""
  );
  const [prioridadId, setPrioridadId] = useState<string>("");
  const [mecanicoId, setMecanicoId] = useState<string>("");
  const [fechaPrometida, setFechaPrometida] = useState<string>("");
  const [observacionesRecepcion, setObservacionesRecepcion] = useState<string>("");
  const [observacionInternaOt, setObservacionInternaOt] = useState<string>("");
  const [warehouseByDetail, setWarehouseByDetail] = useState<Record<number, string>>({});

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [idempotencyKey] = useState<string>(() =>
    generateIdempotencyKey(`quote-conv-ot-${quote.cotizacion_id}`)
  );
  const uid = useId();
  const ids = {
    bicicleta: `${uid}-bicicleta`,
    prioridad: `${uid}-prioridad`,
    mecanico: `${uid}-mecanico`,
    fechaPrometida: `${uid}-fecha-prometida`,
    obsRecepcion: `${uid}-obs-recepcion`,
    notaInterna: `${uid}-nota-interna`,
  };

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [submitting, onClose]);

  const clientBikes = useMemo(
    () => (catalogs?.bicicletas || []).filter((b) => Number(b.cliente_id) === Number(quote.cliente_id)),
    [catalogs?.bicicletas, quote.cliente_id]
  );

  const serviceLines = useMemo(
    () => quote.lineas.filter((l) => l.tipo_linea === "SERVICIO"),
    [quote.lineas]
  );
  const productLines = useMemo(
    () => quote.lineas.filter((l) => l.tipo_linea === "PRODUCTO"),
    [quote.lineas]
  );
  const productLinesMissingWarehouse = useMemo(
    () => productLines.filter((l) => l.almacen_id == null),
    [productLines]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/taller/catalogos", { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok) {
          setErrorMsg(json.message || "No se pudieron cargar los catálogos de Taller.");
          return;
        }

        const prioList = Array.isArray(json.prioridades) ? (json.prioridades as TallerPriorityItem[]) : [];
        setPrioridades(prioList);
        if (prioList.length > 0) {
          const normalPrio = prioList.find((p) => String(p.codigo).toUpperCase() === "NORMAL") || prioList[0];
          setPrioridadId(String(normalPrio.prioridad_id));
        }

        setMecanicos(Array.isArray(json.mecanicos) ? (json.mecanicos as TallerMechanicItem[]) : []);

        const almList = Array.isArray(json.almacenes)
          ? (json.almacenes as QuoteCatalogsResponseDto["almacenes"])
          : catalogs?.almacenes || [];
        setAlmacenes(almList);

        if (almList.length === 1) {
          const autoMap: Record<number, string> = {};
          for (const line of productLinesMissingWarehouse) {
            autoMap[line.cotizacion_detalle_id] = String(almList[0].almacen_id);
          }
          setWarehouseByDetail(autoMap);
        }
      } catch {
        if (active) setErrorMsg("Error de conexión cargando catálogos de Taller.");
      } finally {
        if (active) setLoadingCatalogs(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [catalogs?.almacenes, productLinesMissingWarehouse]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || loadingCatalogs) return;
    setErrorMsg(null);

    if (serviceLines.length === 0) {
      setErrorMsg("Esta cotización no contiene servicios y debe convertirse en Factura.");
      return;
    }

    if (!quote.bicicleta_id && !bicicletaId) {
      setErrorMsg("Debe seleccionar una bicicleta del cliente para generar la Orden de Trabajo.");
      return;
    }

    const almacenes_por_detalle = [];
    for (const line of productLinesMissingWarehouse) {
      const selAlm = warehouseByDetail[line.cotizacion_detalle_id];
      if (!selAlm) {
        setErrorMsg(`Debe seleccionar un almacén para reservar "${line.descripcion}".`);
        return;
      }
      almacenes_por_detalle.push({
        cotizacion_detalle_id: line.cotizacion_detalle_id,
        almacen_id: Number(selAlm),
      });
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/cotizaciones/${quote.cotizacion_id}/convertir-orden-trabajo`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          ...(quote.bicicleta_id == null ? { bicicleta_id: Number(bicicletaId) } : {}),
          prioridad_id: prioridadId ? Number(prioridadId) : null,
          mecanico_id: mecanicoId ? Number(mecanicoId) : null,
          fecha_prometida: fechaPrometida || null,
          observaciones_recepcion: observacionesRecepcion.trim() || null,
          observacion_interna_ot: observacionInternaOt.trim() || null,
          ...(almacenes_por_detalle.length > 0 ? { almacenes_por_detalle } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const parsed = parseQuoteApiError(res.status, json);
        setErrorMsg(parsed.message);
        return;
      }
      onConvertedSuccess(json as QuoteConversionResultDto);
      onClose();
    } catch {
      setErrorMsg("Error de red al convertir la cotización a Orden de Trabajo.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Convertir cotización a orden de trabajo"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-surface-elevated border border-border rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-surface-subtle">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-info/10 border border-info/30 text-info">
              <Wrench className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-foreground">
                Convertir Cotización a Orden de Trabajo
              </h3>
              <p className="text-xs font-mono text-foreground-muted">
                {quote.codigo_cotizacion || `COT-${quote.cotizacion_id}`} · {quote.snapshot_cliente?.nombre_completo || quote.cliente_nombre}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Cerrar diálogo"
            className="p-1.5 rounded-lg text-foreground-muted hover:text-foreground cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {errorMsg && (
            <Alert variant="error" title="No se pudo generar la Orden de Trabajo">
              {errorMsg}
            </Alert>
          )}

          {/* Resumen protegido */}
          <div className="rounded-xl border border-border bg-surface-subtle/70 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold uppercase text-foreground-secondary">
                <Lock className="w-3.5 h-3.5 text-primary" />
                Condiciones Cotizadas Protegidas
              </span>
              <span className="text-xs font-mono font-bold text-primary">
                Total: {formatMoneyRD(quote.total)}
              </span>
            </div>
            <p className="text-xs font-mono text-foreground-muted">
              Servicios: <strong className="text-foreground">{serviceLines.length}</strong> · Repuestos a reservar:{" "}
              <strong className="text-foreground">{productLines.length}</strong> · ITBIS cotizado:{" "}
              <strong className="text-foreground">{quote.porciento_impuesto}%</strong>
            </p>
          </div>

          {loadingCatalogs ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs font-mono text-foreground-muted">
              <Loader2 className="w-4 h-4 animate-spin" />
              Cargando catálogos operativos de Taller...
            </div>
          ) : (
            <>
              {/* Bicicleta */}
              <div className="rounded-xl border border-border bg-card p-4 space-y-2">
                {!quote.bicicleta_id && clientBikes.length > 0 ? (
                  <label htmlFor={ids.bicicleta} className="flex items-center gap-1.5 text-xs font-mono font-semibold text-foreground-secondary">
                    <Bike className="w-3.5 h-3.5 text-primary" />
                    Bicicleta del Cliente *
                  </label>
                ) : (
                  <span className="flex items-center gap-1.5 text-xs font-mono font-semibold text-foreground-secondary">
                    <Bike className="w-3.5 h-3.5 text-primary" />
                    Bicicleta del Cliente *
                  </span>
                )}
                {quote.bicicleta_id ? (
                  <div className="rounded-lg border border-border bg-surface-subtle px-3 py-2 text-xs font-mono text-foreground">
                    {quote.bicicleta_descripcion || `Bicicleta #${quote.bicicleta_id}`} (Fijada en cotización)
                  </div>
                ) : clientBikes.length === 0 ? (
                  <Alert variant="warning" title="Cliente sin bicicletas registradas">
                    Este cliente no posee bicicletas activas registradas. Registra una bicicleta en el perfil del cliente antes de convertir a Orden de Trabajo.
                  </Alert>
                ) : (
                  <select
                    id={ids.bicicleta}
                    value={bicicletaId}
                    onChange={(e) => setBicicletaId(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                  >
                    <option value="">Seleccionar bicicleta del cliente...</option>
                    {clientBikes.map((b) => (
                      <option key={b.bicicleta_id} value={b.bicicleta_id}>
                        {[b.marca, b.modelo, b.ano, b.color, b.numero_serie_cuadro].filter(Boolean).join(" · ") ||
                          `Bicicleta #${b.bicicleta_id}`}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {productLinesMissingWarehouse.length > 0 && (
                <div className="rounded-xl border border-warning/30 bg-warning/5 p-4 space-y-2.5">
                  <div className="text-xs font-mono font-bold uppercase text-warning">
                    Almacén para Reserva de Repuestos (utilizado = false)
                  </div>
                  <div className="space-y-2">
                    {productLinesMissingWarehouse.map((line) => (
                      <div key={line.cotizacion_detalle_id} className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                        <div className="text-xs text-foreground font-medium">
                          {line.descripcion} <span className="font-mono text-foreground-muted">(Cant: {line.cantidad})</span>
                        </div>
                        <select
                          aria-label={`Almacén de reserva para ${line.descripcion}`}
                          value={warehouseByDetail[line.cotizacion_detalle_id] || ""}
                          onChange={(e) =>
                            setWarehouseByDetail((prev) => ({
                              ...prev,
                              [line.cotizacion_detalle_id]: e.target.value,
                            }))
                          }
                          disabled={submitting}
                          className="w-full rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary"
                        >
                          <option value="">Seleccionar almacén...</option>
                          {almacenes.map((a) => (
                            <option key={a.almacen_id} value={a.almacen_id}>
                              {a.codigo} — {a.nombre}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor={ids.prioridad} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1">
                    Prioridad OT
                  </label>
                  <select
                    id={ids.prioridad}
                    value={prioridadId}
                    onChange={(e) => setPrioridadId(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                  >
                    {prioridades.map((p) => (
                      <option key={p.prioridad_id} value={p.prioridad_id}>
                        {p.nombre}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor={ids.mecanico} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1">
                    Mecánico (opcional)
                  </label>
                  <select
                    id={ids.mecanico}
                    value={mecanicoId}
                    onChange={(e) => setMecanicoId(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                  >
                    <option value="">Sin asignar</option>
                    {mecanicos.map((m) => (
                      <option key={m.usuario_id} value={m.usuario_id}>
                        {m.nombre_completo}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor={ids.fechaPrometida} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1">
                    Fecha Prometida (opcional)
                  </label>
                  <input
                    id={ids.fechaPrometida}
                    type="datetime-local"
                    value={fechaPrometida}
                    onChange={(e) => setFechaPrometida(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor={ids.obsRecepcion} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1">
                    Observaciones de Recepción (opcional)
                  </label>
                  <textarea
                    id={ids.obsRecepcion}
                    rows={2}
                    value={observacionesRecepcion}
                    onChange={(e) => setObservacionesRecepcion(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label htmlFor={ids.notaInterna} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1">
                    Nota Interna para Taller (opcional)
                  </label>
                  <textarea
                    id={ids.notaInterna}
                    rows={2}
                    value={observacionInternaOt}
                    onChange={(e) => setObservacionInternaOt(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                  />
                </div>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 px-5 py-4 border-t border-border bg-surface-subtle">
          <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="submit"
            disabled={submitting || loadingCatalogs || (!quote.bicicleta_id && clientBikes.length === 0)}
          >
            {submitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                Creando Orden de Trabajo...
              </>
            ) : (
              "Confirmar y Crear Orden de Trabajo"
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}
