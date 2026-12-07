"use client";

import React, { useId } from "react";
import {
  Building2,
  Calendar,
  Filter,
  RotateCcw,
  Search,
  AlertCircle,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import type { QuoteReportFilterUiState } from "@/hooks/quotes/useQuoteReport";
import type {
  DestinoConversionFiltro,
  QuoteReportFilterOptionsDto,
  QuoteReportUiCapabilities,
  TipoCotizacionFiltro,
} from "@/lib/quotes/quoteReportTypes";
import type { EstadoCotizacionCodigo } from "@/lib/quotes/quoteTypes";

interface QuoteReportFiltersProps {
  filters: QuoteReportFilterUiState;
  options: QuoteReportFilterOptionsDto | null;
  capabilities: QuoteReportUiCapabilities;
  hasPendingChanges: boolean;
  isLoading: boolean;
  loadingOptions: boolean;
  validationError: string | null;
  onChange: (next: QuoteReportFilterUiState) => void;
  onConsult: () => void;
  onReset: () => void;
}

function getTodaySD(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santo_Domingo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function shiftDaysSD(baseYmd: string, deltaDays: number): string {
  const [y, m, d] = baseYmd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function QuoteReportFilters({
  filters,
  options,
  capabilities,
  hasPendingChanges,
  isLoading,
  loadingOptions,
  validationError,
  onChange,
  onConsult,
  onReset,
}: QuoteReportFiltersProps) {
  const uid = useId();
  const clienteFilterId = `${uid}-cliente`;
  const usuarioFilterId = `${uid}-usuario`;

  const updateField = <K extends keyof QuoteReportFilterUiState>(
    key: K,
    val: QuoteReportFilterUiState[K]
  ) => {
    onChange({ ...filters, [key]: val });
  };

  const applyPreset = (
    preset: "THIS_MONTH" | "TODAY" | "LAST_7_DAYS" | "LAST_MONTH" | "THIS_YEAR"
  ) => {
    const today = getTodaySD();
    const [yStr, mStr] = today.split("-");
    const y = Number(yStr);
    const m = Number(mStr);
    const pad = (n: number) => String(n).padStart(2, "0");

    if (preset === "TODAY") {
      onChange({ ...filters, fecha_desde: today, fecha_hasta: today });
      return;
    }
    if (preset === "LAST_7_DAYS") {
      onChange({ ...filters, fecha_desde: shiftDaysSD(today, -6), fecha_hasta: today });
      return;
    }
    if (preset === "THIS_MONTH") {
      onChange({ ...filters, fecha_desde: `${y}-${pad(m)}-01`, fecha_hasta: today });
      return;
    }
    if (preset === "LAST_MONTH") {
      let py = y;
      let pm = m - 1;
      if (pm === 0) {
        pm = 12;
        py -= 1;
      }
      const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
      onChange({
        ...filters,
        fecha_desde: `${py}-${pad(pm)}-01`,
        fecha_hasta: `${py}-${pad(pm)}-${pad(lastDay)}`,
      });
      return;
    }
    onChange({ ...filters, fecha_desde: `${y}-01-01`, fecha_hasta: today });
  };

  const clientOptions = (options?.clientes || []).map((c) => ({
    value: String(c.cliente_id),
    label: c.nombre_completo,
    sublabel: c.identificacion || undefined,
  }));

  const userOptions = (options?.usuarios || []).map((u) => ({
    value: String(u.usuario_id),
    label: u.nombre_completo,
  }));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onConsult();
      }}
      className="rounded-2xl border border-border bg-card px-3.5 py-2.5 shadow-sm space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-border/70">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-foreground-secondary flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-primary" />
            Filtros de Consulta Comercial
          </span>
          {hasPendingChanges && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9.5px] font-mono font-semibold bg-warning/15 text-warning border border-warning/30">
              Cambios pendientes por consultar
            </span>
          )}
        </div>

        {/* Presets de fecha en America/Santo_Domingo */}
        <div className="flex flex-wrap items-center gap-1">
          {[
            { id: "THIS_MONTH", label: "Mes actual" },
            { id: "TODAY", label: "Hoy" },
            { id: "LAST_7_DAYS", label: "Últimos 7 días" },
            { id: "LAST_MONTH", label: "Mes anterior" },
            { id: "THIS_YEAR", label: "Este año" },
          ].map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() =>
                applyPreset(
                  preset.id as "THIS_MONTH" | "TODAY" | "LAST_7_DAYS" | "LAST_MONTH" | "THIS_YEAR"
                )
              }
              disabled={isLoading}
              className="px-2 py-0.5 rounded-md border border-border bg-surface-subtle text-[10px] font-mono font-medium text-foreground-secondary hover:text-primary hover:border-primary/40 hover:bg-hover transition-colors cursor-pointer disabled:opacity-50"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Grid compacto de 2 filas en escritorio (12 columnas) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-x-2.5 gap-y-2 items-end">
        {/* 1. Fecha desde */}
        <div className="lg:col-span-2">
          <label
            htmlFor="qr-fecha-desde"
            className="block text-[9.5px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-0.5"
          >
            Fecha desde (registro)
          </label>
          <input
            id="qr-fecha-desde"
            type="date"
            value={filters.fecha_desde}
            onChange={(e) => updateField("fecha_desde", e.target.value)}
            className="w-full h-8 rounded-lg border border-border bg-input px-2 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
          />
        </div>

        {/* 2. Fecha hasta */}
        <div className="lg:col-span-2">
          <label
            htmlFor="qr-fecha-hasta"
            className="block text-[9.5px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-0.5"
          >
            Fecha hasta (registro)
          </label>
          <input
            id="qr-fecha-hasta"
            type="date"
            value={filters.fecha_hasta}
            onChange={(e) => updateField("fecha_hasta", e.target.value)}
            className="w-full h-8 rounded-lg border border-border bg-input px-2 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
          />
        </div>

        {/* 3. Estado */}
        <div className="lg:col-span-2">
          <label
            htmlFor="qr-estado"
            className="block text-[9.5px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-0.5"
          >
            Estado actual
          </label>
          <select
            id="qr-estado"
            value={filters.estado}
            onChange={(e) =>
              updateField("estado", e.target.value as "" | EstadoCotizacionCodigo)
            }
            className="w-full h-8 rounded-lg border border-border bg-input px-2 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
          >
            <option value="">Todos los estados</option>
            {(options?.estados || []).map((est) => (
              <option key={est.codigo} value={est.codigo}>
                {est.nombre}
              </option>
            ))}
          </select>
        </div>

        {/* 4. Cliente */}
        <div className="lg:col-span-3">
          <label
            htmlFor={clienteFilterId}
            className="block text-[9.5px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-0.5"
          >
            Cliente
          </label>
          <SearchableSelect
            id={clienteFilterId}
            value={filters.cliente_id}
            onChange={(v) => updateField("cliente_id", v)}
            options={clientOptions}
            allOption={{ value: "", label: "Todos los clientes" }}
            placeholder={loadingOptions ? "Cargando clientes..." : "Todos los clientes"}
            searchPlaceholder="Buscar por nombre o RNC/Cédula..."
            disabled={loadingOptions}
          />
        </div>

        {/* 5a. Empresa (solo Administrador General) */}
        {capabilities.isSuperAdmin && (
          <div className="lg:col-span-3">
            <label
              htmlFor="qr-empresa"
              className="flex items-center gap-1 text-[9.5px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-0.5"
            >
              <Building2 className="w-3 h-3 text-primary" />
              Empresa (multiempresa)
            </label>
            <select
              id="qr-empresa"
              value={filters.empresa_id}
              onChange={(e) => updateField("empresa_id", e.target.value)}
              className="w-full h-8 rounded-lg border border-border bg-input px-2 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
            >
              {(options?.empresas || []).map((emp) => (
                <option key={emp.empresa_id} value={String(emp.empresa_id)}>
                  {emp.nombre_comercial}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* 5b. Tipo de cotización */}
        <div className={capabilities.isSuperAdmin ? "lg:col-span-2" : "lg:col-span-3"}>
          <label
            htmlFor="qr-tipo"
            className="block text-[9.5px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-0.5"
          >
            Tipo de cotización
          </label>
          <select
            id="qr-tipo"
            value={filters.tipo_cotizacion}
            onChange={(e) =>
              updateField("tipo_cotizacion", e.target.value as TipoCotizacionFiltro)
            }
            className="w-full h-8 rounded-lg border border-border bg-input px-2 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
          >
            <option value="TODOS">Todos los tipos</option>
            <option value="PRODUCTOS">Productos</option>
            <option value="SERVICIOS">Servicios</option>
            <option value="PRODUCTOS_Y_SERVICIOS">Productos y servicios</option>
          </select>
        </div>

        {/* 6. Usuario responsable */}
        <div className="lg:col-span-3">
          <label
            htmlFor={usuarioFilterId}
            className="block text-[9.5px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-0.5"
          >
            Usuario responsable
          </label>
          <SearchableSelect
            id={usuarioFilterId}
            value={filters.usuario_id}
            onChange={(v) => updateField("usuario_id", v)}
            options={userOptions}
            allOption={{ value: "", label: "Todos los usuarios" }}
            placeholder={loadingOptions ? "Cargando usuarios..." : "Todos los usuarios"}
            searchPlaceholder="Buscar asesor o usuario..."
            disabled={loadingOptions}
          />
        </div>

        {/* 7. Destino de conversión */}
        <div className={capabilities.isSuperAdmin ? "lg:col-span-2" : "lg:col-span-3"}>
          <label
            htmlFor="qr-destino"
            className="block text-[9.5px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-0.5"
          >
            Destino de conversión
          </label>
          <select
            id="qr-destino"
            value={filters.destino_conversion}
            onChange={(e) =>
              updateField("destino_conversion", e.target.value as DestinoConversionFiltro)
            }
            className="w-full h-8 rounded-lg border border-border bg-input px-2 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
          >
            <option value="TODOS">Todos</option>
            <option value="FACTURA_DIRECTA">Factura directa</option>
            <option value="ORDEN_TRABAJO">Orden de trabajo</option>
            <option value="SIN_CONVERTIR">Sin convertir</option>
          </select>
        </div>

        {/* 8. Código de cotización */}
        <div className={capabilities.isSuperAdmin ? "lg:col-span-2" : "lg:col-span-3"}>
          <label
            htmlFor="qr-codigo"
            className="block text-[9.5px] font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-0.5"
          >
            Código de cotización
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-foreground-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              id="qr-codigo"
              type="text"
              maxLength={64}
              value={filters.codigo}
              onChange={(e) => updateField("codigo", e.target.value)}
              placeholder="Ej. COT-1-202612-..."
              className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-border bg-input text-xs font-mono text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-primary"
            />
          </div>
        </div>

        {/* 9. Acciones integradas en la misma fila */}
        <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={isLoading}
            onClick={onReset}
            icon={<RotateCcw className="w-3.5 h-3.5" />}
            className="h-8 whitespace-nowrap"
          >
            Limpiar filtros
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={isLoading}
            icon={<Filter className="w-3.5 h-3.5" />}
            className="h-8 whitespace-nowrap"
          >
            Consultar
          </Button>
        </div>
      </div>

      {validationError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-1.5 text-xs text-warning font-mono"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}
    </form>
  );
}
