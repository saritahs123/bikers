"use client";

import React, { useId, useMemo } from "react";
import { User, Award, Phone, Mail, CreditCard } from "lucide-react";
import { SearchableSelect, SearchableSelectOption } from "@/components/ui/SearchableSelect";
import { QuoteCatalogsResponseDto } from "@/lib/quotes/quoteTypes";

interface QuoteCustomerSelectorProps {
  clientes: QuoteCatalogsResponseDto["clientes"];
  value: number | null;
  onChange: (clienteId: number | null) => void;
  disabled?: boolean;
}

export function QuoteCustomerSelector({
  clientes,
  value,
  onChange,
  disabled = false,
}: QuoteCustomerSelectorProps) {
  const selectId = useId();
  const options: SearchableSelectOption[] = useMemo(
    () =>
      clientes.map((c) => {
        const subParts: string[] = [];
        if (c.identificacion) subParts.push(`ID: ${c.identificacion}`);
        if (c.telefono_principal) subParts.push(c.telefono_principal);
        if (c.correo) subParts.push(c.correo);
        return {
          value: String(c.cliente_id),
          label: c.nombre_completo,
          sublabel: subParts.join(" · ") || undefined,
          badge: c.nivel_cliente_nombre || undefined,
        };
      }),
    [clientes]
  );

  const selected = useMemo(
    () => clientes.find((c) => c.cliente_id === value) || null,
    [clientes, value]
  );

  return (
    <div className="space-y-2.5">
      <label
        htmlFor={selectId}
        className="flex items-center gap-1.5 text-xs font-mono font-bold uppercase tracking-wider text-foreground-secondary"
      >
        <User className="w-3.5 h-3.5 text-primary" />
        <span>Cliente *</span>
      </label>

      <SearchableSelect
        id={selectId}
        value={value ? String(value) : ""}
        onChange={(val) => onChange(val ? Number(val) : null)}
        options={options}
        placeholder="Buscar cliente por nombre, cédula, RNC o teléfono..."
        searchPlaceholder="Filtrar cliente..."
        emptyMessage="No hay clientes activos en esta empresa."
        disabled={disabled}
        allowClear
      />

      {selected && (
        <div className="rounded-xl border border-border bg-surface-subtle p-3 text-xs space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground">{selected.nombre_completo}</span>
            {selected.nivel_cliente_nombre ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary-muted px-2 py-0.5 font-mono text-[11px] font-semibold text-primary">
                <Award className="w-3 h-3" />
                Nivel {selected.nivel_cliente_nombre} ({selected.descuento_producto}% Prod /{" "}
                {selected.descuento_servicio}% Serv)
              </span>
            ) : (
              <span className="font-mono text-[11px] text-foreground-muted">Sin nivel de descuento</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-foreground-secondary font-mono">
            {selected.identificacion && (
              <span className="inline-flex items-center gap-1">
                <CreditCard className="w-3 h-3 opacity-70" />
                {selected.identificacion}
              </span>
            )}
            {selected.telefono_principal && (
              <span className="inline-flex items-center gap-1">
                <Phone className="w-3 h-3 opacity-70" />
                {selected.telefono_principal}
              </span>
            )}
            {selected.correo && (
              <span className="inline-flex items-center gap-1">
                <Mail className="w-3 h-3 opacity-70" />
                {selected.correo}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
