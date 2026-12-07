"use client";

import React from "react";
import { Package, Wrench, Trash2 } from "lucide-react";
import { formatMoneyRD } from "@/components/quotes/quoteFormatters";
import {
  AssignedProductWarehouse,
  getAssignedProductWarehouses,
} from "@/components/quotes/quoteWarehouseHelpers";
import {
  CalculatedQuoteLineDto,
  QuoteCatalogsResponseDto,
  QuoteDetailLinePublicDto,
} from "@/lib/quotes/quoteTypes";
import { QuoteDraftLineRow } from "@/hooks/quotes/useQuoteForm";

interface EditableModeProps {
  editable: true;
  lines: QuoteDraftLineRow[];
  calculatedLines: CalculatedQuoteLineDto[] | null;
  almacenes: QuoteCatalogsResponseDto["almacenes"];
  productos?: QuoteCatalogsResponseDto["productos"];
  onUpdateQuantity: (localKey: string, qty: string) => void;
  onUpdateWarehouse: (localKey: string, almacenId: number | null) => void;
  onRemoveLine: (localKey: string) => void;
  disabled?: boolean;
}

interface ReadonlyModeProps {
  editable: false;
  lines: QuoteDetailLinePublicDto[];
  almacenes?: QuoteCatalogsResponseDto["almacenes"];
}

type QuoteItemsTableProps = EditableModeProps | ReadonlyModeProps;

interface EditableLineWarehouseProps {
  lineIndex: number;
  line: QuoteDraftLineRow;
  assignedWarehouses: AssignedProductWarehouse[];
  allWarehouses: QuoteCatalogsResponseDto["almacenes"];
  almacenNameMap: Map<number, string>;
  disabled?: boolean;
  onChange: (localKey: string, almacenId: number | null) => void;
}

function EditableLineWarehouse({
  lineIndex,
  line,
  assignedWarehouses,
  allWarehouses,
  almacenNameMap,
  disabled,
  onChange,
}: EditableLineWarehouseProps) {
  if (
    assignedWarehouses.length === 1 &&
    line.almacen_id === assignedWarehouses[0].almacen_id
  ) {
    return (
      <span className="block font-mono text-[11px] text-foreground-muted">
        {assignedWarehouses[0].label}
      </span>
    );
  }

  const hasLegacyOtherWarehouse =
    line.almacen_id !== null &&
    assignedWarehouses.length > 0 &&
    !assignedWarehouses.some((a) => a.almacen_id === line.almacen_id);

  const selectClass =
    "block w-full max-w-[200px] rounded-md border border-border bg-input px-2 py-1 text-[11px] font-mono text-foreground focus:outline-none focus:border-primary";

  if (assignedWarehouses.length > 0) {
    return (
      <select
        aria-label={`Almacén de línea ${lineIndex + 1}`}
        value={line.almacen_id ? String(line.almacen_id) : ""}
        onChange={(e) =>
          onChange(line.localKey, e.target.value ? Number(e.target.value) : null)
        }
        disabled={disabled}
        className={selectClass}
      >
        {line.almacen_id === null && <option value="">Sin almacén</option>}
        {hasLegacyOtherWarehouse && line.almacen_id !== null && (
          <option value={String(line.almacen_id)}>
            {almacenNameMap.get(line.almacen_id) || `Almacén #${line.almacen_id}`}
          </option>
        )}
        {assignedWarehouses.map((a) => (
          <option key={a.almacen_id} value={String(a.almacen_id)}>
            {a.label}
          </option>
        ))}
      </select>
    );
  }

  return (
    <select
      aria-label={`Almacén de línea ${lineIndex + 1}`}
      value={line.almacen_id ? String(line.almacen_id) : ""}
      onChange={(e) =>
        onChange(line.localKey, e.target.value ? Number(e.target.value) : null)
      }
      disabled={disabled}
      className={selectClass}
    >
      <option value="">Sin almacén</option>
      {allWarehouses.map((a) => (
        <option key={a.almacen_id} value={String(a.almacen_id)}>
          {a.codigo} — {a.nombre}
        </option>
      ))}
    </select>
  );
}

export function QuoteItemsTable(props: QuoteItemsTableProps) {
  const almacenNameMap = new Map<number, string>();
  if (props.almacenes) {
    for (const a of props.almacenes) {
      almacenNameMap.set(a.almacen_id, `${a.codigo} - ${a.nombre}`);
    }
  }
  const productById = new Map<number, QuoteCatalogsResponseDto["productos"][number]>();
  if (props.editable && props.productos) {
    for (const p of props.productos) {
      productById.set(p.producto_id, p);
    }
  }

  if (props.lines.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-surface-subtle/60 p-8 text-center text-xs text-foreground-muted font-mono">
        No hay productos ni servicios agregados en la cotización.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full text-left border-collapse text-xs">
        <thead>
          <tr className="border-b border-border bg-surface-subtle text-[11px] font-mono uppercase tracking-wider text-foreground-secondary">
            <th className="py-2.5 px-3">#</th>
            <th className="py-2.5 px-3">Ítem</th>
            <th className="py-2.5 px-3">Tipo / Almacén</th>
            <th className="py-2.5 px-3 text-right">Cant.</th>
            <th className="py-2.5 px-3 text-right">Precio Unit.</th>
            <th className="py-2.5 px-3 text-right">Bruto</th>
            <th className="py-2.5 px-3 text-right">Desc. Nivel</th>
            <th className="py-2.5 px-3 text-right">Neto</th>
            {props.editable && <th className="py-2.5 px-3 text-center">Quitar</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/70">
          {props.editable
            ? props.lines.map((line, idx) => {
                const calc = props.calculatedLines?.[idx];
                const prodInfo =
                  line.tipo_linea === "PRODUCTO" && line.producto_id
                    ? productById.get(line.producto_id)
                    : undefined;
                const assignedWarehouses =
                  line.tipo_linea === "PRODUCTO" && prodInfo
                    ? getAssignedProductWarehouses(prodInfo, props.almacenes)
                    : [];
                const isIntOnly =
                  line.tipo_linea === "PRODUCTO" &&
                  (prodInfo ? !prodInfo.permite_decimales : line.permite_decimales === false);
                const uomLabel = prodInfo?.unidad_codigo || prodInfo?.unidad_nombre || line.unidad_codigo || "UND";
                const hasInvalidDecimal =
                  isIntOnly &&
                  line.cantidad.trim().length > 0 &&
                  !/^\d+(?:\.0{1,2})?$/.test(line.cantidad.trim());
                return (
                  <tr key={line.localKey} className="hover:bg-hover/40 transition-colors">
                    <td className="py-2.5 px-3 font-mono text-foreground-muted">{idx + 1}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-foreground">{line.descripcion}</div>
                      <div className="font-mono text-[11px] text-foreground-muted">{line.codigo}</div>
                    </td>
                    <td className="py-2.5 px-3 space-y-1">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[10px] font-bold border ${
                          line.tipo_linea === "PRODUCTO"
                            ? "bg-info/10 text-info border-info/25"
                            : "bg-primary/10 text-primary border-primary/25"
                        }`}
                      >
                        {line.tipo_linea === "PRODUCTO" ? (
                          <Package className="w-3 h-3" />
                        ) : (
                          <Wrench className="w-3 h-3" />
                        )}
                        {line.tipo_linea}
                      </span>
                      {line.tipo_linea === "PRODUCTO" && (
                        <EditableLineWarehouse
                          lineIndex={idx}
                          line={line}
                          assignedWarehouses={assignedWarehouses}
                          allWarehouses={props.almacenes}
                          almacenNameMap={almacenNameMap}
                          disabled={props.disabled}
                          onChange={props.onUpdateWarehouse}
                        />
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <input
                        type="number"
                        aria-label={`Cantidad línea ${idx + 1}`}
                        min={isIntOnly ? "1" : "0.01"}
                        step={isIntOnly ? "1" : "0.01"}
                        value={line.cantidad}
                        onChange={(e) => props.onUpdateQuantity(line.localKey, e.target.value)}
                        disabled={props.disabled}
                        className={`w-20 rounded-md border bg-input px-2 py-1 text-right font-mono text-xs text-foreground focus:outline-none focus:border-primary ${
                          hasInvalidDecimal ? "border-error text-error" : "border-border"
                        }`}
                      />
                      {hasInvalidDecimal && (
                        <div className="text-[10px] font-mono text-error mt-0.5">
                          Solo enteros ({uomLabel})
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-foreground-secondary">
                      {formatMoneyRD(calc ? calc.precio_unitario : line.precio_unitario)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-foreground">
                      {calc ? formatMoneyRD(calc.importe_bruto) : "—"}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-success">
                      {calc ? `- ${formatMoneyRD(calc.descuento_nivel)}` : "—"}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-foreground">
                      {calc ? formatMoneyRD(calc.subtotal_neto) : "—"}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <button
                        type="button"
                        disabled={props.disabled}
                        onClick={() => props.onRemoveLine(line.localKey)}
                        className="inline-flex items-center justify-center rounded-lg p-1.5 text-error hover:bg-error/15 transition-colors cursor-pointer disabled:opacity-40"
                        title="Quitar línea del borrador"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })
            : props.lines.map((line, idx) => (
                <tr key={line.cotizacion_detalle_id} className="hover:bg-hover/40 transition-colors">
                  <td className="py-2.5 px-3 font-mono text-foreground-muted">{idx + 1}</td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-foreground">{line.descripcion}</div>
                    <div className="font-mono text-[11px] text-foreground-muted">{line.codigo}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="flex flex-col gap-1">
                      <span
                        className={`inline-flex w-fit items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[10px] font-bold border ${
                          line.tipo_linea === "PRODUCTO"
                            ? "bg-info/10 text-info border-info/25"
                            : "bg-primary/10 text-primary border-primary/25"
                        }`}
                      >
                        {line.tipo_linea === "PRODUCTO" ? (
                          <Package className="w-3 h-3" />
                        ) : (
                          <Wrench className="w-3 h-3" />
                        )}
                        {line.tipo_linea}
                      </span>
                      {line.almacen_id ? (
                        <span className="font-mono text-[11px] text-foreground-muted">
                          {almacenNameMap.get(line.almacen_id) || `Almacén #${line.almacen_id}`}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-foreground">
                    {Number(line.cantidad).toFixed(2)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-foreground-secondary">
                    {formatMoneyRD(line.precio_unitario)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-foreground">
                    {formatMoneyRD(line.importe_bruto)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-success">
                    - {formatMoneyRD(line.descuento_nivel)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-foreground">
                    {formatMoneyRD(line.subtotal_neto)}
                  </td>
                </tr>
              ))}
        </tbody>
      </table>
    </div>
  );
}
