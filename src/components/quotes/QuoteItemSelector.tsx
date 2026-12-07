"use client";

import React, { useId, useMemo, useState } from "react";
import { Package, Wrench, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SearchableSelect, SearchableSelectOption } from "@/components/ui/SearchableSelect";
import { formatMoneyRD } from "@/components/quotes/quoteFormatters";
import {
  getAssignedProductWarehouses,
  resolveDefaultProductWarehouseId,
} from "@/components/quotes/quoteWarehouseHelpers";
import { QuoteCatalogsResponseDto, TipoLineaCotizacion } from "@/lib/quotes/quoteTypes";
import { QuoteDraftLineRow } from "@/hooks/quotes/useQuoteForm";

interface QuoteItemSelectorProps {
  productos: QuoteCatalogsResponseDto["productos"];
  servicios: QuoteCatalogsResponseDto["servicios"];
  almacenes: QuoteCatalogsResponseDto["almacenes"];
  onAddLine: (line: Omit<QuoteDraftLineRow, "localKey">) => void;
  disabled?: boolean;
}

export function QuoteItemSelector({
  productos,
  servicios,
  almacenes,
  onAddLine,
  disabled = false,
}: QuoteItemSelectorProps) {
  const uid = useId();
  const itemSelectId = `${uid}-item`;
  const warehouseSelectId = `${uid}-almacen`;
  const quantityInputId = `${uid}-cantidad`;

  const [tipoLinea, setTipoLinea] = useState<TipoLineaCotizacion>("PRODUCTO");
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [selectedAlmacenId, setSelectedAlmacenId] = useState<string>("");
  const [cantidad, setCantidad] = useState<string>("1");
  const [localError, setLocalError] = useState<string | null>(null);

  const productOptions: SearchableSelectOption[] = useMemo(
    () =>
      productos.map((p) => {
        const totalStock = p.stock_referencial.reduce(
          (acc, s) => acc + Number(s.cantidad_disponible || 0),
          0
        );
        return {
          value: String(p.producto_id),
          label: `${p.codigo_producto} — ${p.nombre}`,
          badge: formatMoneyRD(p.precio_venta),
          sublabel: `Disp. ref: ${totalStock}${p.unidad_codigo ? ` ${p.unidad_codigo}` : ""}`,
        };
      }),
    [productos]
  );

  const serviceOptions: SearchableSelectOption[] = useMemo(
    () =>
      servicios.map((s) => ({
        value: String(s.tipo_servicio_id),
        label: `${s.codigo} — ${s.nombre}`,
        badge: formatMoneyRD(s.precio_base),
        sublabel: s.descripcion || undefined,
      })),
    [servicios]
  );

  const selectedProduct = useMemo(
    () =>
      tipoLinea === "PRODUCTO" && selectedItemId
        ? productos.find((p) => String(p.producto_id) === selectedItemId) || null
        : null,
    [tipoLinea, selectedItemId, productos]
  );

  const selectedService = useMemo(
    () =>
      tipoLinea === "SERVICIO" && selectedItemId
        ? servicios.find((s) => String(s.tipo_servicio_id) === selectedItemId) || null
        : null,
    [tipoLinea, selectedItemId, servicios]
  );

  const assignedWarehouses = useMemo(
    () => getAssignedProductWarehouses(selectedProduct, almacenes),
    [selectedProduct, almacenes]
  );

  const effectiveAlmacenId = useMemo(() => {
    if (tipoLinea !== "PRODUCTO" || !selectedProduct) return "";
    if (assignedWarehouses.length === 1) {
      return String(assignedWarehouses[0].almacen_id);
    }
    if (assignedWarehouses.length > 1) {
      const matchesAssigned = assignedWarehouses.some(
        (a) => String(a.almacen_id) === selectedAlmacenId
      );
      return matchesAssigned
        ? selectedAlmacenId
        : resolveDefaultProductWarehouseId(assignedWarehouses);
    }
    return selectedAlmacenId;
  }, [tipoLinea, selectedProduct, assignedWarehouses, selectedAlmacenId]);

  const isIntegerOnlyProduct =
    tipoLinea === "PRODUCTO" && Boolean(selectedProduct && !selectedProduct.permite_decimales);

  const handleTypeSwitch = (nextType: TipoLineaCotizacion) => {
    setTipoLinea(nextType);
    setSelectedItemId("");
    setSelectedAlmacenId("");
    setLocalError(null);
  };

  const handleAdd = () => {
    setLocalError(null);
    const trimmedCantidad = cantidad.trim();
    const qty = Number(trimmedCantidad);
    if (!Number.isFinite(qty) || qty <= 0) {
      setLocalError("La cantidad debe ser mayor a 0.");
      return;
    }
    if (!/^\d+(?:\.\d{1,2})?$/.test(trimmedCantidad)) {
      setLocalError("La cantidad admite hasta 2 decimales.");
      return;
    }

    if (tipoLinea === "PRODUCTO") {
      if (!selectedProduct) {
        setLocalError("Selecciona un producto del catálogo.");
        return;
      }
      if (!selectedProduct.permite_decimales && !/^\d+(?:\.0{1,2})?$/.test(trimmedCantidad)) {
        const uomLabel = selectedProduct.unidad_codigo || selectedProduct.unidad_nombre || "UND";
        setLocalError(
          `El producto '${selectedProduct.nombre}' (${uomLabel}) solo admite cantidades enteras.`
        );
        return;
      }
      onAddLine({
        tipo_linea: "PRODUCTO",
        producto_id: selectedProduct.producto_id,
        tipo_servicio_id: null,
        almacen_id: effectiveAlmacenId ? Number(effectiveAlmacenId) : null,
        codigo: selectedProduct.codigo_producto,
        descripcion: selectedProduct.nombre,
        cantidad: trimmedCantidad,
        precio_unitario: Number(selectedProduct.precio_venta),
        permite_decimales: selectedProduct.permite_decimales,
        unidad_codigo: selectedProduct.unidad_codigo,
      });
    } else {
      if (!selectedService) {
        setLocalError("Selecciona un servicio activo del catálogo.");
        return;
      }
      onAddLine({
        tipo_linea: "SERVICIO",
        producto_id: null,
        tipo_servicio_id: selectedService.tipo_servicio_id,
        almacen_id: null,
        codigo: selectedService.codigo,
        descripcion: selectedService.nombre,
        cantidad: trimmedCantidad,
        precio_unitario: Number(selectedService.precio_base),
        permite_decimales: true,
        unidad_codigo: null,
      });
    }

    setSelectedItemId("");
    setSelectedAlmacenId("");
    setCantidad("1");
  };

  return (
    <div className="rounded-xl border border-border bg-surface-subtle p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleTypeSwitch("PRODUCTO")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-mono font-bold transition-colors cursor-pointer ${
              tipoLinea === "PRODUCTO"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-foreground-secondary hover:text-foreground"
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            <span>Producto</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleTypeSwitch("SERVICIO")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-mono font-bold transition-colors cursor-pointer ${
              tipoLinea === "SERVICIO"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-foreground-secondary hover:text-foreground"
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>Servicio</span>
          </button>
        </div>

        {(selectedProduct || selectedService) && (
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-foreground-secondary">
            {selectedProduct && (
              <span>
                Unidad:{" "}
                <strong className="text-foreground">
                  {selectedProduct.unidad_codigo || selectedProduct.unidad_nombre || "UND"}
                </strong>{" "}
                ({selectedProduct.permite_decimales ? "Permite decimales" : "Solo enteros"})
              </span>
            )}
            <span>
              Precio catálogo:{" "}
              <strong className="text-foreground">
                {formatMoneyRD(
                  selectedProduct ? selectedProduct.precio_venta : selectedService?.precio_base
                )}
              </strong>
            </span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className={tipoLinea === "PRODUCTO" ? "md:col-span-5" : "md:col-span-8"}>
          <label
            htmlFor={itemSelectId}
            className="block text-[11px] font-mono font-semibold uppercase text-foreground-secondary mb-1"
          >
            {tipoLinea === "PRODUCTO" ? "Producto autorizado" : "Tipo de servicio"}
          </label>
          <SearchableSelect
            id={itemSelectId}
            value={selectedItemId}
            onChange={(v) => {
              setSelectedItemId(v);
              if (tipoLinea === "PRODUCTO") {
                const nextProduct = v
                  ? productos.find((p) => String(p.producto_id) === v) ?? null
                  : null;
                const nextAssigned = getAssignedProductWarehouses(nextProduct, almacenes);
                setSelectedAlmacenId(resolveDefaultProductWarehouseId(nextAssigned));
              } else {
                setSelectedAlmacenId("");
              }
              setLocalError(null);
            }}
            options={tipoLinea === "PRODUCTO" ? productOptions : serviceOptions}
            placeholder={
              tipoLinea === "PRODUCTO"
                ? "Buscar producto por código o nombre..."
                : "Buscar servicio por código o nombre..."
            }
            disabled={disabled}
            allowClear
          />
        </div>

        {tipoLinea === "PRODUCTO" && (
          <div className="md:col-span-3">
            <label
              htmlFor={warehouseSelectId}
              className="block text-[11px] font-mono font-semibold uppercase text-foreground-secondary mb-1"
            >
              {selectedProduct && assignedWarehouses.length === 0
                ? "Almacén (Opc.)"
                : "Almacén asignado"}
            </label>
            {!selectedProduct ? (
              <input
                id={warehouseSelectId}
                type="text"
                readOnly
                value=""
                placeholder="Selecciona un producto..."
                disabled={disabled}
                className="w-full h-10 rounded-lg border border-border bg-surface/60 px-2.5 text-xs font-mono text-foreground-muted placeholder:text-foreground-muted focus:outline-none cursor-default"
              />
            ) : assignedWarehouses.length === 1 ? (
              <input
                id={warehouseSelectId}
                type="text"
                readOnly
                value={`${assignedWarehouses[0].label} (Disp: ${assignedWarehouses[0].cantidad_disponible})`}
                title={assignedWarehouses[0].label}
                disabled={disabled}
                className="w-full h-10 rounded-lg border border-border bg-surface/70 px-2.5 text-xs font-mono text-foreground focus:outline-none cursor-default"
              />
            ) : assignedWarehouses.length > 1 ? (
              <select
                id={warehouseSelectId}
                value={effectiveAlmacenId}
                onChange={(e) => setSelectedAlmacenId(e.target.value)}
                disabled={disabled}
                className="w-full h-10 rounded-lg border border-border bg-input px-2.5 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
              >
                {assignedWarehouses.map((a) => (
                  <option key={a.almacen_id} value={String(a.almacen_id)}>
                    {a.label} (Disp: {a.cantidad_disponible})
                  </option>
                ))}
              </select>
            ) : (
              <select
                id={warehouseSelectId}
                value={effectiveAlmacenId}
                onChange={(e) => setSelectedAlmacenId(e.target.value)}
                disabled={disabled}
                className="w-full h-10 rounded-lg border border-border bg-input px-2.5 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
              >
                <option value="">Sin almacén asignado</option>
                {almacenes.map((a) => (
                  <option key={a.almacen_id} value={String(a.almacen_id)}>
                    {a.codigo} — {a.nombre}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        <div className="md:col-span-2">
          <label
            htmlFor={quantityInputId}
            className="block text-[11px] font-mono font-semibold uppercase text-foreground-secondary mb-1"
          >
            Cantidad
          </label>
          <input
            id={quantityInputId}
            type="number"
            min={isIntegerOnlyProduct ? "1" : "0.01"}
            step={isIntegerOnlyProduct ? "1" : "0.01"}
            value={cantidad}
            onChange={(e) => {
              setCantidad(e.target.value);
              setLocalError(null);
            }}
            disabled={disabled}
            className="w-full h-10 rounded-lg border border-border bg-input px-3 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
          />
        </div>

        <div className="md:col-span-2">
          <Button
            type="button"
            variant="primary"
            size="md"
            disabled={disabled || !selectedItemId}
            onClick={handleAdd}
            icon={<Plus className="w-3.5 h-3.5" />}
            className="w-full h-10"
          >
            Agregar
          </Button>
        </div>
      </div>

      {localError && (
        <p className="text-xs font-mono text-error">{localError}</p>
      )}
    </div>
  );
}
