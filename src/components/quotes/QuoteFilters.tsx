"use client";

import React, { useId, useState } from "react";
import { Search, Filter, RotateCcw, ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EstadoCotizacionCodigo, QuoteCatalogsResponseDto } from "@/lib/quotes/quoteTypes";

export interface QuoteFilterUiState {
  search: string;
  cliente_id: string;
  estado: "" | EstadoCotizacionCodigo;
  fecha_creacion_desde: string;
  fecha_creacion_hasta: string;
  fecha_emision_desde: string;
  fecha_emision_hasta: string;
  fecha_vencimiento_desde: string;
  fecha_vencimiento_hasta: string;
  usuario_creacion: string;
  sortBy:
    | "fecha_creacion"
    | "fecha_emision"
    | "fecha_vencimiento"
    | "total"
    | "codigo_cotizacion"
    | "cotizacion_id";
  sortOrder: "DESC" | "ASC";
  limit: number;
}

interface QuoteFiltersProps {
  filters: QuoteFilterUiState;
  catalogs: QuoteCatalogsResponseDto | null;
  loading?: boolean;
  onChange: (next: QuoteFilterUiState) => void;
  onSubmit: () => void;
  onReset: () => void;
}

const ESTADOS_OPTIONS: Array<{ value: EstadoCotizacionCodigo; label: string }> = [
  { value: "BORRADOR", label: "Borrador" },
  { value: "EMITIDA", label: "Emitida" },
  { value: "APROBADA", label: "Aprobada" },
  { value: "RECHAZADA", label: "Rechazada" },
  { value: "VENCIDA", label: "Vencida" },
  { value: "CONVERTIDA", label: "Convertida" },
  { value: "ANULADA", label: "Anulada" },
];

export function QuoteFilters({
  filters,
  catalogs,
  loading = false,
  onChange,
  onSubmit,
  onReset,
}: QuoteFiltersProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const uid = useId();
  const ids = {
    search: `${uid}-search`,
    estado: `${uid}-estado`,
    cliente: `${uid}-cliente`,
    creaDesde: `${uid}-crea-desde`,
    creaHasta: `${uid}-crea-hasta`,
    emiDesde: `${uid}-emi-desde`,
    emiHasta: `${uid}-emi-hasta`,
    vencDesde: `${uid}-venc-desde`,
    vencHasta: `${uid}-venc-hasta`,
    usuario: `${uid}-usuario`,
    sortBy: `${uid}-sort-by`,
    sortOrder: `${uid}-sort-order`,
  };

  const updateField = <K extends keyof QuoteFilterUiState>(
    key: K,
    val: QuoteFilterUiState[K]
  ) => {
    onChange({ ...filters, [key]: val });
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="rounded-2xl border border-border bg-card p-4 shadow-sm space-y-3"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
        <div className="lg:col-span-4">
          <label
            htmlFor={ids.search}
            className="block text-[10px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-1"
          >
            Buscar (Código o Cliente)
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-foreground-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id={ids.search}
              type="text"
              value={filters.search}
              onChange={(e) => updateField("search", e.target.value)}
              placeholder="Ej. COT-1-202612-1 o nombre..."
              className="w-full h-9 pl-8 pr-3 rounded-lg border border-border bg-input text-xs text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-primary"
            />
          </div>
        </div>

        <div className="lg:col-span-2">
          <label
            htmlFor={ids.estado}
            className="block text-[10px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-1"
          >
            Estado
          </label>
          <select
            id={ids.estado}
            value={filters.estado}
            onChange={(e) =>
              updateField("estado", e.target.value as QuoteFilterUiState["estado"])
            }
            className="w-full h-9 rounded-lg border border-border bg-input px-2.5 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
          >
            <option value="">Todos los estados</option>
            {ESTADOS_OPTIONS.map((st) => (
              <option key={st.value} value={st.value}>
                {st.label}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-3">
          <label
            htmlFor={ids.cliente}
            className="block text-[10px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-1"
          >
            Cliente
          </label>
          <select
            id={ids.cliente}
            value={filters.cliente_id}
            onChange={(e) => updateField("cliente_id", e.target.value)}
            className="w-full h-9 rounded-lg border border-border bg-input px-2.5 text-xs text-foreground focus:outline-none focus:border-primary"
          >
            <option value="">Todos los clientes</option>
            {(catalogs?.clientes || []).map((c) => (
              <option key={c.cliente_id} value={String(c.cliente_id)}>
                {c.nombre_completo}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-3 flex flex-wrap items-center gap-2 justify-end">
          <Button type="submit" variant="primary" size="sm" loading={loading} icon={<Filter className="w-3.5 h-3.5" />}>
            Consultar
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={onReset}
            icon={<RotateCcw className="w-3.5 h-3.5" />}
          >
            Limpiar
          </Button>
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-mono text-foreground-secondary hover:text-primary px-2 py-1.5 rounded-lg border border-border cursor-pointer"
          >
            <span>Avanzados</span>
            {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {showAdvanced && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-border/70">
          <div>
            <label htmlFor={ids.creaDesde} className="block text-[10px] font-mono font-bold uppercase text-foreground-secondary mb-1">
              Creación Desde
            </label>
            <input
              id={ids.creaDesde}
              type="date"
              value={filters.fecha_creacion_desde}
              onChange={(e) => updateField("fecha_creacion_desde", e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-input px-2.5 text-xs font-mono text-foreground"
            />
          </div>
          <div>
            <label htmlFor={ids.creaHasta} className="block text-[10px] font-mono font-bold uppercase text-foreground-secondary mb-1">
              Creación Hasta
            </label>
            <input
              id={ids.creaHasta}
              type="date"
              value={filters.fecha_creacion_hasta}
              onChange={(e) => updateField("fecha_creacion_hasta", e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-input px-2.5 text-xs font-mono text-foreground"
            />
          </div>
          <div>
            <label htmlFor={ids.emiDesde} className="block text-[10px] font-mono font-bold uppercase text-foreground-secondary mb-1">
              Emisión Desde
            </label>
            <input
              id={ids.emiDesde}
              type="date"
              value={filters.fecha_emision_desde}
              onChange={(e) => updateField("fecha_emision_desde", e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-input px-2.5 text-xs font-mono text-foreground"
            />
          </div>
          <div>
            <label htmlFor={ids.emiHasta} className="block text-[10px] font-mono font-bold uppercase text-foreground-secondary mb-1">
              Emisión Hasta
            </label>
            <input
              id={ids.emiHasta}
              type="date"
              value={filters.fecha_emision_hasta}
              onChange={(e) => updateField("fecha_emision_hasta", e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-input px-2.5 text-xs font-mono text-foreground"
            />
          </div>
          <div>
            <label htmlFor={ids.vencDesde} className="block text-[10px] font-mono font-bold uppercase text-foreground-secondary mb-1">
              Vencimiento Desde
            </label>
            <input
              id={ids.vencDesde}
              type="date"
              value={filters.fecha_vencimiento_desde}
              onChange={(e) => updateField("fecha_vencimiento_desde", e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-input px-2.5 text-xs font-mono text-foreground"
            />
          </div>
          <div>
            <label htmlFor={ids.vencHasta} className="block text-[10px] font-mono font-bold uppercase text-foreground-secondary mb-1">
              Vencimiento Hasta
            </label>
            <input
              id={ids.vencHasta}
              type="date"
              value={filters.fecha_vencimiento_hasta}
              onChange={(e) => updateField("fecha_vencimiento_hasta", e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-input px-2.5 text-xs font-mono text-foreground"
            />
          </div>
          <div>
            <label htmlFor={ids.usuario} className="block text-[10px] font-mono font-bold uppercase text-foreground-secondary mb-1">
              Usuario Creador
            </label>
            <select
              id={ids.usuario}
              value={filters.usuario_creacion}
              onChange={(e) => updateField("usuario_creacion", e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-input px-2.5 text-xs text-foreground"
            >
              <option value="">Todos los usuarios</option>
              {(catalogs?.usuarios || []).map((u) => (
                <option key={u.usuario_id} value={String(u.usuario_id)}>
                  {u.nombre_completo}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={ids.sortBy} className="block text-[10px] font-mono font-bold uppercase text-foreground-secondary mb-1">
                Ordenar por
              </label>
              <select
                id={ids.sortBy}
                value={filters.sortBy}
                onChange={(e) =>
                  updateField("sortBy", e.target.value as QuoteFilterUiState["sortBy"])
                }
                className="w-full h-9 rounded-lg border border-border bg-input px-2 text-xs font-mono text-foreground"
              >
                <option value="fecha_creacion">F. Creación</option>
                <option value="fecha_emision">F. Emisión</option>
                <option value="fecha_vencimiento">F. Venc.</option>
                <option value="total">Total</option>
                <option value="codigo_cotizacion">Código</option>
              </select>
            </div>
            <div>
              <label htmlFor={ids.sortOrder} className="block text-[10px] font-mono font-bold uppercase text-foreground-secondary mb-1">
                Dirección
              </label>
              <select
                id={ids.sortOrder}
                value={filters.sortOrder}
                onChange={(e) =>
                  updateField("sortOrder", e.target.value as "ASC" | "DESC")
                }
                className="w-full h-9 rounded-lg border border-border bg-input px-2 text-xs font-mono text-foreground"
              >
                <option value="DESC">Descendente</option>
                <option value="ASC">Ascendente</option>
              </select>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}
