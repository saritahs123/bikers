"use client";

import React, { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronRight,
  FileText,
  Save,
  Send,
  X,
  Lock,
  Calendar,
  Percent,
  MessageSquare,
  FileCheck2,
  EyeOff,
  Info,
  Hash,
  PackageCheck,
} from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { QuoteStatusBadge } from "@/components/quotes/QuoteStatusBadge";
import { QuoteCustomerSelector } from "@/components/quotes/QuoteCustomerSelector";
import { QuoteBicycleSelector } from "@/components/quotes/QuoteBicycleSelector";
import { QuoteItemSelector } from "@/components/quotes/QuoteItemSelector";
import { QuoteItemsTable } from "@/components/quotes/QuoteItemsTable";
import { QuoteTotalsSummary } from "@/components/quotes/QuoteTotalsSummary";
import { QuoteActionDialog } from "@/components/quotes/QuoteActionDialog";
import { useQuoteCatalogs } from "@/hooks/quotes/useQuoteCatalogs";
import { useQuoteForm } from "@/hooks/quotes/useQuoteForm";
import { QuoteDetailDto, QuoteUiCapabilities } from "@/lib/quotes/quoteTypes";

interface NewQuoteViewProps {
  mode?: "create" | "edit";
  initialQuote?: QuoteDetailDto | null;
  serverCapabilities: QuoteUiCapabilities;
  onCancelEdit?: () => void;
  onSavedSuccess?: (quote: QuoteDetailDto) => void;
}

export function NewQuoteView({
  mode = "create",
  initialQuote = null,
  serverCapabilities,
  onCancelEdit,
  onSavedSuccess,
}: NewQuoteViewProps) {
  const router = useRouter();
  const uid = useId();
  const vigenciaInputId = `${uid}-vigencia`;
  const itbisInputId = `${uid}-itbis`;
  const obsClienteId = `${uid}-obs-cliente`;
  const terminosId = `${uid}-terminos`;
  const notaInternaId = `${uid}-nota-interna`;
  const { catalogs, capabilities: catalogCapabilities, loading, error, isForbidden, reload } =
    useQuoteCatalogs(true);

  const effectiveCaps = catalogCapabilities || serverCapabilities;
  const canOperate = mode === "create" ? effectiveCaps.canCreate : effectiveCaps.canEdit;

  const form = useQuoteForm({
    mode,
    initialQuote,
    catalogs,
  });

  const [emitConfirmOpen, setEmitConfirmOpen] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isBusy = form.submittingAction !== null;

  const totalsData = form.calculated?.totales ?? {
    subtotal_bruto: initialQuote?.subtotal_bruto ?? 0,
    descuento_manual: 0,
    descuento_nivel: initialQuote?.descuento_nivel ?? 0,
    descuento_total: initialQuote?.descuento_total ?? 0,
    base_imponible: initialQuote?.base_imponible ?? 0,
    porciento_impuesto: Number(form.porcientoImpuesto || 18),
    impuesto_total: initialQuote?.impuesto_total ?? 0,
    total: initialQuote?.total ?? 0,
    porciento_descuento_servicio: form.selectedCliente?.descuento_servicio ?? 0,
    porciento_descuento_producto: form.selectedCliente?.descuento_producto ?? 0,
  };

  const handleSaveDraft = async () => {
    setSuccessMsg(null);
    const saved = await form.saveDraft();
    if (!saved) return;

    if (mode === "edit" && onSavedSuccess) {
      onSavedSuccess(saved);
      return;
    }

    setSuccessMsg(`Borrador #${saved.cotizacion_id} guardado correctamente.`);
    router.push(`/quotes/${saved.cotizacion_id}`);
  };

  const handleOpenEmit = () => {
    form.clearSubmitError();
    setSuccessMsg(null);
    setEmitConfirmOpen(true);
  };

  const handleConfirmEmit = async () => {
    const emitted = await form.saveAndEmit();
    setEmitConfirmOpen(false);
    if (!emitted) return;

    if (onSavedSuccess) {
      onSavedSuccess(emitted);
      return;
    }
    router.push(`/quotes/${emitted.cotizacion_id}`);
  };

  const handleCancelClick = () => {
    if (form.isDirty) {
      setLeaveConfirmOpen(true);
      return;
    }
    if (onCancelEdit) {
      onCancelEdit();
    } else {
      router.push("/quotes");
    }
  };

  const handleConfirmLeave = () => {
    setLeaveConfirmOpen(false);
    if (onCancelEdit) {
      onCancelEdit();
    } else {
      router.push("/quotes");
    }
  };

  if (loading) {
    return (
      <div className="max-w-[1520px] mx-auto p-6 font-mono text-xs text-foreground-muted">
        Cargando catálogos autorizados de Cotizaciones...
      </div>
    );
  }

  if (isForbidden || !canOperate) {
    return (
      <div className="max-w-[1520px] mx-auto space-y-4">
        <Alert variant="error" title="Acceso Restringido">
          {error || "No tienes permisos suficientes para crear o editar cotizaciones."}
        </Alert>
        <Link href="/quotes" className="text-xs font-mono text-primary hover:underline">
          Volver a Consulta de Cotizaciones
        </Link>
      </div>
    );
  }

  if (error || !catalogs) {
    return (
      <div className="max-w-[1520px] mx-auto space-y-4">
        <Alert variant="error" title="Error cargando catálogos">
          {error || "No fue posible obtener los catálogos desde el servidor."}
        </Alert>
        <Button type="button" variant="secondary" size="sm" onClick={() => void reload()}>
          Reintentar
        </Button>
      </div>
    );
  }

  const isZeroTotal = totalsData.total <= 0;
  const emitBlockedByCalculation =
    form.lineas.length === 0 ||
    form.isCalculating ||
    form.calculationStale ||
    Boolean(form.calculationError) ||
    isZeroTotal;

  return (
    <div className="max-w-[1520px] mx-auto space-y-6 pb-16 font-sans text-foreground">
      {/* Encabezado */}
      <div className="flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1.5">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-1.5 text-xs text-foreground-muted font-mono"
          >
            <Link href="/quotes" className="hover:text-foreground transition-colors">
              COTIZACIONES
            </Link>
            <ChevronRight className="w-3.5 h-3.5 opacity-60" />
            <span className="text-foreground-secondary font-medium uppercase">
              {mode === "edit" ? "Editar Borrador" : "Crear Cotización"}
            </span>
          </nav>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary-muted text-primary">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">
                  {mode === "edit" ? "Editar Borrador de Cotización" : "Crear Cotización"}
                </h1>
                <QuoteStatusBadge estado="BORRADOR" size="md" />
              </div>
              <p className="text-xs font-mono text-foreground-muted mt-0.5">
                {form.persistedDraftId
                  ? `Borrador #${form.persistedDraftId} · Código comercial pendiente de emisión`
                  : "Código de cotización pendiente de emisión · Empresa: " +
                    catalogs.empresa.nombre_comercial}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="md"
            disabled={isBusy}
            onClick={handleCancelClick}
            icon={<X className="w-4 h-4" />}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="md"
            loading={form.submittingAction === "save"}
            disabled={isBusy}
            onClick={() => void handleSaveDraft()}
            icon={<Save className="w-4 h-4" />}
          >
            Guardar Borrador
          </Button>
          {effectiveCaps.canEmit && (
            <Button
              type="button"
              variant="primary"
              size="md"
              loading={form.submittingAction === "emit"}
              disabled={isBusy || emitBlockedByCalculation}
              title={
                isZeroTotal && form.lineas.length > 0
                  ? "No se puede emitir una cotización con total RD$ 0.00; puede guardarla como borrador."
                  : undefined
              }
              onClick={handleOpenEmit}
              icon={<Send className="w-4 h-4" />}
            >
              Emitir Cotización
            </Button>
          )}
        </div>
      </div>

      {form.submitError && (
        <Alert
          variant="error"
          title={
            form.submitErrorStatus === 401
              ? "Sesión Expirada"
              : form.submitErrorStatus === 409
                ? "Conflicto Comercial"
                : "No se pudo completar la operación"
          }
          onClose={form.clearSubmitError}
        >
          {form.submitError}
        </Alert>
      )}

      {successMsg && (
        <Alert variant="success" title="Operación Exitosa" onClose={() => setSuccessMsg(null)}>
          {successMsg}
        </Alert>
      )}

      {form.lineas.length > 0 &&
        !form.isCalculating &&
        !form.calculationStale &&
        !form.calculationError &&
        isZeroTotal && (
          <Alert variant="info" title="Cotización en RD$ 0.00 (Solo Borrador)">
            Las cotizaciones con total RD$ 0.00 pueden guardarse y editarse como borrador, pero no
            pueden emitirse hasta registrar un total mayor a RD$ 0.00.
          </Alert>
        )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Columna principal (8 cols) */}
        <div className="xl:col-span-8 space-y-6">
          {/* Información del Cliente, Bicicleta y Condiciones de Vigencia */}
          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
            <h2 className="text-sm font-bold text-foreground uppercase font-mono tracking-wider border-b border-border pb-2.5">
              1. Información del Cliente y Vigencia
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <QuoteCustomerSelector
                clientes={catalogs.clientes}
                value={form.clienteId}
                onChange={form.setClienteId}
                disabled={isBusy}
              />

              <QuoteBicycleSelector
                clienteId={form.clienteId}
                bicicletas={form.availableBicyclesForClient}
                value={form.bicicletaId}
                onChange={form.setBicicletaId}
                disabled={isBusy}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div>
                <label
                  htmlFor={vigenciaInputId}
                  className="flex items-center gap-1.5 text-xs font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-1.5"
                >
                  <Calendar className="w-3.5 h-3.5 text-primary" />
                  <span>Vigencia Propuesta (Días: 1 - 180)</span>
                </label>
                <input
                  id={vigenciaInputId}
                  type="number"
                  min={1}
                  max={180}
                  step={1}
                  value={form.diasVigencia}
                  onChange={(e) => form.setDiasVigencia(e.target.value)}
                  disabled={isBusy}
                  className="w-full h-10 rounded-lg border border-border bg-input px-3 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                />
              </div>

              <div>
                <label
                  htmlFor={itbisInputId}
                  className="flex items-center gap-1.5 text-xs font-mono font-bold uppercase tracking-wider text-foreground-secondary mb-1.5"
                >
                  <Percent className="w-3.5 h-3.5 text-primary" />
                  <span>ITBIS (%)</span>
                </label>
                <input
                  id={itbisInputId}
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={form.porcientoImpuesto}
                  onChange={(e) => form.setPorcientoImpuesto(e.target.value)}
                  disabled={isBusy}
                  className="w-full h-10 rounded-lg border border-border bg-input px-3 text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                />
              </div>
            </div>
          </section>

          {/* Productos y Servicios */}
          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
              <h2 className="text-sm font-bold text-foreground uppercase font-mono tracking-wider">
                2. Productos y Servicios ({form.lineas.length})
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-foreground-muted">
                <Lock className="w-3 h-3" />
                Precios y niveles calculados por el servidor (sin reserva de stock)
              </span>
            </div>

            <QuoteItemSelector
              productos={catalogs.productos}
              servicios={catalogs.servicios}
              almacenes={catalogs.almacenes}
              onAddLine={form.addLine}
              disabled={isBusy}
            />

            <QuoteItemsTable
              editable
              lines={form.lineas}
              calculatedLines={form.calculated?.lineas ?? null}
              almacenes={catalogs.almacenes}
              productos={catalogs.productos}
              onUpdateQuantity={form.updateLineQuantity}
              onUpdateWarehouse={form.updateLineWarehouse}
              onRemoveLine={form.removeLine}
              disabled={isBusy}
            />
          </section>

          {/* Información Adicional */}
          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
            <h2 className="text-sm font-bold text-foreground uppercase font-mono tracking-wider border-b border-border pb-2.5">
              3. Observaciones, Términos y Nota Interna
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor={obsClienteId}
                  className="flex items-center gap-1.5 text-xs font-mono font-bold uppercase text-foreground-secondary mb-1.5"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-primary" />
                  <span>Observaciones para el Cliente</span>
                </label>
                <textarea
                  id={obsClienteId}
                  rows={3}
                  maxLength={2000}
                  value={form.observacionesCliente}
                  onChange={(e) => form.setObservacionesCliente(e.target.value)}
                  disabled={isBusy}
                  placeholder="Comentarios visibles para el cliente..."
                  className="w-full rounded-lg border border-border bg-input p-3 text-xs text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-primary"
                />
                <span className="text-[10px] font-mono text-foreground-muted">
                  {form.observacionesCliente.length} / 2000
                </span>
              </div>

              <div>
                <label
                  htmlFor={terminosId}
                  className="flex items-center gap-1.5 text-xs font-mono font-bold uppercase text-foreground-secondary mb-1.5"
                >
                  <FileCheck2 className="w-3.5 h-3.5 text-primary" />
                  <span>Términos y Condiciones</span>
                </label>
                <textarea
                  id={terminosId}
                  rows={3}
                  maxLength={4000}
                  value={form.terminosCondiciones}
                  onChange={(e) => form.setTerminosCondiciones(e.target.value)}
                  disabled={isBusy}
                  placeholder="Garantía, disponibilidad, condiciones comerciales..."
                  className="w-full rounded-lg border border-border bg-input p-3 text-xs text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-primary"
                />
                <span className="text-[10px] font-mono text-foreground-muted">
                  {form.terminosCondiciones.length} / 4000
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-warning/30 bg-warning/5 p-3.5">
              <label
                htmlFor={notaInternaId}
                className="flex items-center gap-1.5 text-xs font-mono font-bold uppercase text-warning mb-1.5"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>Nota Interna (No visible para el cliente)</span>
              </label>
              <textarea
                id={notaInternaId}
                rows={2}
                maxLength={2000}
                value={form.notaInterna}
                onChange={(e) => form.setNotaInterna(e.target.value)}
                disabled={isBusy}
                placeholder="Notas de taller o coordinación comercial interna..."
                className="w-full rounded-lg border border-border bg-input p-3 text-xs text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-primary"
              />
              <span className="text-[10px] font-mono text-foreground-muted">
                {form.notaInterna.length} / 2000
              </span>
            </div>
          </section>
        </div>

        {/* Columna lateral (4 cols): Resumen Monetario */}
        <div className="xl:col-span-4 xl:sticky xl:top-4 space-y-4">
          <QuoteTotalsSummary
            subtotalBruto={totalsData.subtotal_bruto}
            descuentoManual={totalsData.descuento_manual}
            descuentoNivel={totalsData.descuento_nivel}
            descuentoTotal={totalsData.descuento_total}
            baseImponible={totalsData.base_imponible}
            porcientoImpuesto={totalsData.porciento_impuesto}
            impuestoTotal={totalsData.impuesto_total}
            total={totalsData.total}
            porcientoDescuentoServicio={totalsData.porciento_descuento_servicio}
            porcientoDescuentoProducto={totalsData.porciento_descuento_producto}
            isCalculating={form.isCalculating}
            isStale={form.calculationStale}
            calculationError={form.calculationError}
          />

          <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2.5 border-b border-border pb-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-subtle border border-border text-primary">
                <Info className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-semibold text-foreground">Información importante</h3>
            </div>

            <div className="space-y-3.5">
              <div className="flex items-start gap-3">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-subtle text-foreground-secondary mt-0.5">
                  <Percent className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-semibold text-foreground">Descuentos</h4>
                  <p className="text-xs leading-relaxed text-foreground-secondary mt-0.5">
                    Los descuentos se aplican según el nivel del cliente y las autorizaciones
                    correspondientes.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-subtle text-foreground-secondary mt-0.5">
                  <Lock className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-semibold text-foreground">Precios y costos</h4>
                  <p className="text-xs leading-relaxed text-foreground-secondary mt-0.5">
                    Los precios se obtienen del catálogo vigente. Los costos internos son
                    confidenciales.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-subtle text-foreground-secondary mt-0.5">
                  <Hash className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-semibold text-foreground">
                    Numeración de cotizaciones
                  </h4>
                  <p className="text-xs leading-relaxed text-foreground-secondary mt-0.5">
                    El código definitivo se genera únicamente al emitir la cotización.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-subtle text-foreground-secondary mt-0.5">
                  <PackageCheck className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-semibold text-foreground">
                    Disponibilidad de productos
                  </h4>
                  <p className="text-xs leading-relaxed text-foreground-secondary mt-0.5">
                    Crear una cotización no reserva productos ni modifica las existencias.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Modales */}
      <QuoteActionDialog
        isOpen={emitConfirmOpen}
        actionType="emit"
        quoteSummary={{
          clienteNombre: form.selectedCliente?.nombre_completo || "Cliente seleccionado",
          total: totalsData.total,
          diasVigencia: Number(form.diasVigencia || 15),
        }}
        isLoading={form.submittingAction === "emit"}
        onClose={() => setEmitConfirmOpen(false)}
        onConfirm={() => void handleConfirmEmit()}
      />

      <QuoteActionDialog
        isOpen={leaveConfirmOpen}
        actionType="leave_dirty"
        onClose={() => setLeaveConfirmOpen(false)}
        onConfirm={handleConfirmLeave}
      />
    </div>
  );
}
