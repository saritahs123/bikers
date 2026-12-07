"use client";

import React, { useId, useMemo } from "react";
import { Bike } from "lucide-react";
import { SearchableSelect, SearchableSelectOption } from "@/components/ui/SearchableSelect";
import { QuoteCatalogsResponseDto } from "@/lib/quotes/quoteTypes";

interface QuoteBicycleSelectorProps {
  clienteId: number | null;
  bicicletas: QuoteCatalogsResponseDto["bicicletas"];
  value: number | null;
  onChange: (bicicletaId: number | null) => void;
  disabled?: boolean;
}

export function QuoteBicycleSelector({
  clienteId,
  bicicletas,
  value,
  onChange,
  disabled = false,
}: QuoteBicycleSelectorProps) {
  const selectId = useId();
  const options: SearchableSelectOption[] = useMemo(
    () =>
      bicicletas.map((b) => {
        const title = [b.marca, b.modelo, b.ano ? String(b.ano) : null]
          .filter(Boolean)
          .join(" ") || `Bicicleta #${b.bicicleta_id}`;
        const sub = [
          b.tipo_bicicleta,
          b.color ? `Color ${b.color}` : null,
          b.numero_serie_cuadro ? `Serie: ${b.numero_serie_cuadro}` : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return {
          value: String(b.bicicleta_id),
          label: title,
          sublabel: sub || undefined,
        };
      }),
    [bicicletas]
  );

  return (
    <div className="space-y-2.5">
      <label
        htmlFor={selectId}
        className="flex items-center gap-1.5 text-xs font-mono font-bold uppercase tracking-wider text-foreground-secondary"
      >
        <Bike className="w-3.5 h-3.5 text-primary" />
        <span>Bicicleta (Opcional)</span>
      </label>

      <SearchableSelect
        id={selectId}
        value={value ? String(value) : ""}
        onChange={(val) => onChange(val ? Number(val) : null)}
        options={options}
        placeholder={
          !clienteId
            ? "Selecciona primero un cliente..."
            : options.length === 0
              ? "El cliente no tiene bicicletas activas"
              : "Seleccionar bicicleta del cliente..."
        }
        searchPlaceholder="Filtrar por marca, modelo o serie..."
        emptyMessage={
          !clienteId
            ? "Selecciona un cliente para listar sus bicicletas"
            : "Sin bicicletas registradas para este cliente"
        }
        disabled={disabled || !clienteId}
        allowClear
      />
    </div>
  );
}
