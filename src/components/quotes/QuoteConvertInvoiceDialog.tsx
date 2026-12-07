"use client";

import React, { useEffect, useId, useMemo, useState } from "react";
import { Receipt, X, Loader2, Lock, Banknote, CreditCard } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import {
  formatMoneyRD,
  generateIdempotencyKey,
  parseQuoteApiError,
} from "./quoteFormatters";
import type { QuoteDetailDto } from "@/lib/quotes/quoteTypes";
import type { QuoteConversionResultDto } from "@/lib/quotes/quoteConversionTypes";

interface TipoFacturaCatalogItem {
  tipo_factura_id: number;
  codigo: string;
  nombre: string;
  activo: boolean;
}

interface TipoPagoCatalogItem {
  tipo_pago_id: number;
  codigo: string;
  nombre: string;
  activo: boolean;
}

interface AlmacenCatalogItem {
  almacen_id: number;
  codigo: string;
  nombre: string;
}

interface QuoteConvertInvoiceDialogProps {
  isOpen: boolean;
  quote: QuoteDetailDto;
  almacenesFallback?: AlmacenCatalogItem[];
  onClose: () => void;
  onConvertedSuccess: (result: QuoteConversionResultDto) => void;
}

export function QuoteConvertInvoiceDialog(props: QuoteConvertInvoiceDialogProps) {
  if (!props.isOpen) return null;
  return (
    <QuoteConvertInvoiceDialogBody
      key={`conv-inv-${props.quote.cotizacion_id}-${props.quote.codigo_cotizacion || "q"}`}
      {...props}
    />
  );
}

function QuoteConvertInvoiceDialogBody({
  quote,
  almacenesFallback = [],
  onClose,
  onConvertedSuccess,
}: QuoteConvertInvoiceDialogProps) {
  const [loadingCatalogs, setLoadingCatalogs] = useState(true);
  const [tiposFactura, setTiposFactura] = useState<TipoFacturaCatalogItem[]>([]);
  const [tiposPago, setTiposPago] = useState<TipoPagoCatalogItem[]>([]);
  const [almacenes, setAlmacenes] = useState<AlmacenCatalogItem[]>(almacenesFallback);

  const [tipoFacturaId, setTipoFacturaId] = useState<string>("");
  const [condicionVenta, setCondicionVenta] = useState<"CONTADO" | "CREDITO">("CONTADO");
  const [fechaVencimiento, setFechaVencimiento] = useState<string>("");
  const [tipoPagoId, setTipoPagoId] = useState<string>("");
  const [montoRecibido, setMontoRecibido] = useState<string>(quote.total.toFixed(2));
  const [referenciaPago, setReferenciaPago] = useState<string>("");
  const [observacion, setObservacion] = useState<string>("");
  const [warehouseByDetail, setWarehouseByDetail] = useState<Record<number, string>>({});

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [idempotencyKey] = useState<string>(() =>
    generateIdempotencyKey(`quote-conv-fac-${quote.cotizacion_id}`)
  );
  const uid = useId();
  const ids = {
    tipoFactura: `${uid}-tipo-factura`,
    condLabel: `${uid}-condicion-label`,
    tipoPago: `${uid}-tipo-pago`,
    montoRecibido: `${uid}-monto-recibido`,
    referenciaPago: `${uid}-referencia-pago`,
    fechaVencimiento: `${uid}-fecha-venc`,
    observacion: `${uid}-observacion`,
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

  const productLinesMissingWarehouse = useMemo(
    () => quote.lineas.filter((l) => l.tipo_linea === "PRODUCTO" && l.almacen_id == null),
    [quote.lineas]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/facturacion/catalogos", { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok) {
          setErrorMsg(json.message || "No se pudieron cargar los catálogos de Facturación.");
          return;
        }

        const rawTf = Array.isArray(json.tipos_factura) ? (json.tipos_factura as TipoFacturaCatalogItem[]) : [];
        const validTf = rawTf.filter((tf) => {
          const cod = String(tf.codigo || "").trim().toUpperCase();
          return tf.activo !== false && cod !== "COT" && cod !== "NC" && cod !== "COTIZACION" && cod !== "NOTA_CREDITO";
        });
        setTiposFactura(validTf);
        if (validTf.length > 0) {
          const preferred = validTf.find((t) => t.codigo === "FCF" || t.codigo === "VENTA_DIRECTA") || validTf[0];
          setTipoFacturaId(String(preferred.tipo_factura_id));
        }

        const rawTp = Array.isArray(json.tipos_pago) ? (json.tipos_pago as TipoPagoCatalogItem[]) : [];
        const validTp = rawTp.filter(
          (tp) => tp.activo !== false && String(tp.codigo || "").toUpperCase() !== "CREDITO"
        );
        setTiposPago(validTp);
        if (validTp.length > 0) {
          const cash = validTp.find((t) => String(t.codigo || "").toUpperCase() === "EFECTIVO") || validTp[0];
          setTipoPagoId(String(cash.tipo_pago_id));
        }

        const almList = Array.isArray(json.almacenes) ? (json.almacenes as AlmacenCatalogItem[]) : almacenesFallback;
        setAlmacenes(almList);

        if (almList.length === 1) {
          const autoMap: Record<number, string> = {};
          for (const line of productLinesMissingWarehouse) {
            autoMap[line.cotizacion_detalle_id] = String(almList[0].almacen_id);
          }
          setWarehouseByDetail(autoMap);
        }
      } catch {
        if (active) setErrorMsg("Error de conexión cargando catálogos de Facturación.");
      } finally {
        if (active) setLoadingCatalogs(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [almacenesFallback, productLinesMissingWarehouse]);

  const selectedTipoPago = tiposPago.find((t) => String(t.tipo_pago_id) === tipoPagoId);
  const isCash = String(selectedTipoPago?.codigo || "").toUpperCase() === "EFECTIVO";
  const parsedRecibido = Number(montoRecibido || 0);
  const cambioCalculado =
    condicionVenta === "CONTADO" && isCash && Number.isFinite(parsedRecibido)
      ? Math.max(0, parsedRecibido - quote.total)
      : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || loadingCatalogs) return;
    setErrorMsg(null);

    if (!tipoFacturaId) {
      setErrorMsg("Debe seleccionar un tipo de factura válido.");
      return;
    }

    const almacenes_por_detalle = [];
    for (const line of productLinesMissingWarehouse) {
      const selAlm = warehouseByDetail[line.cotizacion_detalle_id];
      if (!selAlm) {
        setErrorMsg(`Debe seleccionar un almacén para el producto "${line.descripcion}".`);
        return;
      }
      almacenes_por_detalle.push({
        cotizacion_detalle_id: line.cotizacion_detalle_id,
        almacen_id: Number(selAlm),
      });
    }

    if (condicionVenta === "CONTADO") {
      if (!tipoPagoId) {
        setErrorMsg("Debe seleccionar un método de pago para venta al contado.");
        return;
      }
      if (isCash && (!Number.isFinite(parsedRecibido) || parsedRecibido + 0.0001 < quote.total)) {
        setErrorMsg(
          `El monto recibido en efectivo no puede ser menor al total cotizado (${formatMoneyRD(quote.total)}).`
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/cotizaciones/${quote.cotizacion_id}/convertir-factura`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          tipo_factura_id: Number(tipoFacturaId),
          condicion_venta: condicionVenta,
          fecha_vencimiento: condicionVenta === "CREDITO" && fechaVencimiento ? fechaVencimiento : null,
          observacion: observacion.trim() || null,
          ...(almacenes_por_detalle.length > 0 ? { almacenes_por_detalle } : {}),
          ...(condicionVenta === "CONTADO"
            ? {
                pago_inicial: {
                  tipo_pago_id: Number(tipoPagoId),
                  monto_recibido: isCash ? parsedRecibido : quote.total,
                  referencia: referenciaPago.trim() || null,
                },
              }
            : {}),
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
      setErrorMsg("Error de red al convertir la cotización a factura. Intente nuevamente.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Convertir cotización a factura"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-surface-elevated border border-border rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-surface-subtle">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-success/10 border border-success/30 text-success">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-foreground">Convertir Cotización a Factura</h3>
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
            <Alert variant="error" title="No se pudo emitir la factura">
              {errorMsg}
            </Alert>
          )}

          {/* Resumen inmutable de la cotización */}
          <div className="rounded-xl border border-border bg-surface-subtle/70 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold uppercase text-foreground-secondary">
                <Lock className="w-3.5 h-3.5 text-primary" />
                Importes Comerciales Congelados (Solo lectura)
              </span>
              <span className="text-[11px] font-mono text-foreground-muted">
                {quote.lineas.length} {quote.lineas.length === 1 ? "línea" : "líneas"}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs font-mono">
              <div>
                <div className="text-foreground-muted text-[10px]">Subtotal Bruto</div>
                <div className="font-semibold text-foreground">{formatMoneyRD(quote.subtotal_bruto)}</div>
              </div>
              <div>
                <div className="text-foreground-muted text-[10px]">Descuentos</div>
                <div className="font-semibold text-foreground">-{formatMoneyRD(quote.descuento_total)}</div>
              </div>
              <div>
                <div className="text-foreground-muted text-[10px]">ITBIS ({quote.porciento_impuesto}%)</div>
                <div className="font-semibold text-foreground">{formatMoneyRD(quote.impuesto_total)}</div>
              </div>
              <div>
                <div className="text-foreground-muted text-[10px]">Total Exacto</div>
                <div className="font-bold text-primary text-sm">{formatMoneyRD(quote.total)}</div>
              </div>
            </div>
          </div>

          {loadingCatalogs ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs font-mono text-foreground-muted">
              <Loader2 className="w-4 h-4 animate-spin" />
              Cargando catálogos autorizados de Facturación...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor={ids.tipoFactura} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1.5">
                    Tipo de Comprobante / Factura *
                  </label>
                  <select
                    id={ids.tipoFactura}
                    value={tipoFacturaId}
                    onChange={(e) => setTipoFacturaId(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                  >
                    {tiposFactura.map((tf) => (
                      <option key={tf.tipo_factura_id} value={tf.tipo_factura_id}>
                        {tf.codigo} — {tf.nombre}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span id={ids.condLabel} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1.5">
                    Condición de Venta *
                  </span>
                  <div role="group" aria-labelledby={ids.condLabel} className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => setCondicionVenta("CONTADO")}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-mono font-semibold transition-colors cursor-pointer ${
                        condicionVenta === "CONTADO"
                          ? "border-primary bg-primary-muted text-primary"
                          : "border-border bg-surface text-foreground-secondary hover:text-foreground"
                      }`}
                    >
                      <Banknote className="w-3.5 h-3.5" />
                      CONTADO
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => setCondicionVenta("CREDITO")}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-mono font-semibold transition-colors cursor-pointer ${
                        condicionVenta === "CREDITO"
                          ? "border-primary bg-primary-muted text-primary"
                          : "border-border bg-surface text-foreground-secondary hover:text-foreground"
                      }`}
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      CRÉDITO
                    </button>
                  </div>
                </div>
              </div>

              {condicionVenta === "CONTADO" ? (
                <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor={ids.tipoPago} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1">
                        Forma de Pago *
                      </label>
                      <select
                        id={ids.tipoPago}
                        value={tipoPagoId}
                        onChange={(e) => setTipoPagoId(e.target.value)}
                        disabled={submitting}
                        className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                      >
                        {tiposPago.map((tp) => (
                          <option key={tp.tipo_pago_id} value={tp.tipo_pago_id}>
                            {tp.nombre}
                          </option>
                        ))}
                      </select>
                    </div>

                    {isCash ? (
                      <div>
                        <label htmlFor={ids.montoRecibido} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1">
                          Monto Recibido (RD$) *
                        </label>
                        <input
                          id={ids.montoRecibido}
                          type="number"
                          step="0.01"
                          min={quote.total}
                          value={montoRecibido}
                          onChange={(e) => setMontoRecibido(e.target.value)}
                          disabled={submitting}
                          className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                        />
                        <p className="text-[11px] font-mono text-foreground-muted mt-1">
                          Devuelta calculada: <strong className="text-foreground">{formatMoneyRD(cambioCalculado)}</strong>
                        </p>
                      </div>
                    ) : (
                      <div>
                        <label htmlFor={ids.referenciaPago} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1">
                          Referencia de Pago (opcional)
                        </label>
                        <input
                          id={ids.referenciaPago}
                          type="text"
                          value={referenciaPago}
                          onChange={(e) => setReferenciaPago(e.target.value)}
                          placeholder="No. autorización o transferencia"
                          disabled={submitting}
                          className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                        />
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-info/30 bg-info/5 p-4 space-y-2.5">
                  <div className="text-xs font-mono text-foreground-secondary">
                    La factura se emitirá en estado <strong className="text-foreground">PENDIENTE</strong> con balance por cobrar de{" "}
                    <strong className="text-foreground">{formatMoneyRD(quote.total)}</strong> y sin pago inicial.
                  </div>
                  <div className="max-w-xs">
                    <label htmlFor={ids.fechaVencimiento} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1">
                      Fecha de Vencimiento (opcional)
                    </label>
                    <input
                      id={ids.fechaVencimiento}
                      type="date"
                      value={fechaVencimiento}
                      onChange={(e) => setFechaVencimiento(e.target.value)}
                      disabled={submitting}
                      className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>
                </div>
              )}

              {productLinesMissingWarehouse.length > 0 && (
                <div className="rounded-xl border border-warning/30 bg-warning/5 p-4 space-y-2.5">
                  <div className="text-xs font-mono font-bold uppercase text-warning">
                    Selección de Almacén para Salida de Inventario
                  </div>
                  <div className="space-y-2">
                    {productLinesMissingWarehouse.map((line) => (
                      <div key={line.cotizacion_detalle_id} className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                        <div className="text-xs text-foreground font-medium">
                          {line.descripcion} <span className="font-mono text-foreground-muted">(Cant: {line.cantidad})</span>
                        </div>
                        <select
                          aria-label={`Almacén para ${line.descripcion}`}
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

              <div>
                <label htmlFor={ids.observacion} className="block text-xs font-mono font-semibold text-foreground-secondary mb-1">
                  Observación de Factura (opcional)
                </label>
                <textarea
                  id={ids.observacion}
                  rows={2}
                  value={observacion}
                  onChange={(e) => setObservacion(e.target.value)}
                  disabled={submitting}
                  placeholder={`Factura generada desde cotización ${quote.codigo_cotizacion || `#${quote.cotizacion_id}`}`}
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                />
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 px-5 py-4 border-t border-border bg-surface-subtle">
          <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={submitting || loadingCatalogs}>
            {submitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                Emitiendo Factura...
              </>
            ) : (
              "Confirmar y Emitir Factura"
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}
