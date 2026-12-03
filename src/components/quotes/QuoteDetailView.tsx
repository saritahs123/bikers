"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ChevronRight,
  FileText,
  User,
  Bike,
  Building2,
  Calendar,
  EyeOff,
  AlertTriangle,
  Receipt,
  Wrench,
  ExternalLink,
  CheckCircle2,
} from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { QuoteStatusBadge } from "@/components/quotes/QuoteStatusBadge";
import { QuoteItemsTable } from "@/components/quotes/QuoteItemsTable";
import { QuoteTotalsSummary } from "@/components/quotes/QuoteTotalsSummary";
import { QuoteHistoryTimeline } from "@/components/quotes/QuoteHistoryTimeline";
import { QuoteActionMenu } from "@/components/quotes/QuoteActionMenu";
import { QuoteDocumentActions } from "@/components/quotes/QuoteDocumentActions";
import { QuotePdfPreview } from "@/components/quotes/QuotePdfPreview";
import { QuoteEmailDialog } from "@/components/quotes/QuoteEmailDialog";
import { QuoteConvertInvoiceDialog } from "@/components/quotes/QuoteConvertInvoiceDialog";
import { QuoteConvertWorkOrderDialog } from "@/components/quotes/QuoteConvertWorkOrderDialog";
import {
  QuoteActionDialog,
  QuoteDialogActionType,
} from "@/components/quotes/QuoteActionDialog";
import { NewQuoteView } from "@/components/quotes/NewQuoteView";
import {
  formatDateRD,
  formatDateTimeRD,
  formatMoneyRD,
  generateIdempotencyKey,
  parseQuoteApiError,
} from "@/components/quotes/quoteFormatters";
import { useQuoteCatalogs } from "@/hooks/quotes/useQuoteCatalogs";
import { QuoteDocumentCapabilities } from "@/lib/quotes/quotePdfTypes";
import { QuoteConversionCapabilitiesDto } from "@/lib/quotes/quoteConversionTypes";
import {
  QuoteDetailDto,
  QuoteHistorialItemDto,
  QuoteUiCapabilities,
} from "@/lib/quotes/quoteTypes";

const DEFAULT_CONVERSION_CAPABILITIES: QuoteConversionCapabilitiesDto = {
  conversionInfraReady: false,
  canConvertToInvoice: false,
  canConvertToWorkOrder: false,
  canViewTargetBilling: false,
  canViewTargetWorkshop: false,
};

interface QuoteDetailViewProps {
  rawId: string;
  serverCapabilities: QuoteUiCapabilities;
  serverDocumentCapabilities: QuoteDocumentCapabilities;
  serverConversionCapabilities?: QuoteConversionCapabilitiesDto;
}

export function QuoteDetailView({
  rawId,
  serverCapabilities,
  serverDocumentCapabilities,
  serverConversionCapabilities = DEFAULT_CONVERSION_CAPABILITIES,
}: QuoteDetailViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isValidNumericId = /^[1-9]\d*$/.test(rawId);
  const cotizacionId = isValidNumericId ? Number(rawId) : null;

  const returnToRaw = searchParams?.get("return_to") || "";
  const safeReturnTo =
    returnToRaw.startsWith("/quotes") && !returnToRaw.startsWith("//")
      ? returnToRaw
      : "/quotes";

  const initialEditParam = searchParams?.get("edit") === "1";

  const [quote, setQuote] = useState<QuoteDetailDto | null>(null);
  const [historial, setHistorial] = useState<QuoteHistorialItemDto[]>([]);
  const [capabilities, setCapabilities] = useState<QuoteUiCapabilities>(serverCapabilities);
  const [docCapabilities, setDocCapabilities] = useState<QuoteDocumentCapabilities>(
    serverDocumentCapabilities
  );
  const [conversionCapabilities, setConversionCapabilities] = useState<QuoteConversionCapabilitiesDto>(
    serverConversionCapabilities
  );
  const [loading, setLoading] = useState<boolean>(Boolean(cotizacionId));
  const [errorInfo, setErrorInfo] = useState<{ status: number; message: string } | null>(null);
  const [isEditingDraft, setIsEditingDraft] = useState<boolean>(initialEditParam);
  const [feedback, setFeedback] = useState<{ variant: "success" | "error"; text: string } | null>(
    null
  );
  const [showPdfPreview, setShowPdfPreview] = useState<boolean>(false);
  const [showEmailDialog, setShowEmailDialog] = useState<boolean>(false);
  const [showConvertInvoiceDialog, setShowConvertInvoiceDialog] = useState<boolean>(false);
  const [showConvertWorkOrderDialog, setShowConvertWorkOrderDialog] = useState<boolean>(false);

  const [dialogAction, setDialogAction] = useState<
    Exclude<QuoteDialogActionType, "leave_dirty"> | null
  >(null);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const emitIdempotencyKeyRef = useRef<string>(
    generateIdempotencyKey(`quote-detail-emit-${rawId}`)
  );

  // Catálogos ligeros para mostrar nombres de almacén si hay líneas con almacén
  const { catalogs } = useQuoteCatalogs(Boolean(cotizacionId));

  const fetchDetailAndHistory = useCallback(async (signal?: AbortSignal) => {
    if (!cotizacionId) return;
    try {
      const [detailRes, histRes] = await Promise.all([
        fetch(`/api/cotizaciones/${cotizacionId}`, { cache: "no-store", signal }),
        fetch(`/api/cotizaciones/${cotizacionId}/historial`, { cache: "no-store", signal }),
      ]);
      const detailJson = await detailRes.json().catch(() => ({}));
      if (signal?.aborted) return;

      if (!detailRes.ok) {
        const parsed = parseQuoteApiError(detailRes.status, detailJson);
        setErrorInfo({ status: parsed.status, message: parsed.message });
        setQuote(null);
        return;
      }

      const loadedQuote = detailJson.cotizacion as QuoteDetailDto;
      setQuote(loadedQuote);
      setErrorInfo(null);
      if (detailJson.capabilities) {
        setCapabilities(detailJson.capabilities as QuoteUiCapabilities);
      }
      if (detailJson.documentCapabilities) {
        setDocCapabilities(detailJson.documentCapabilities as QuoteDocumentCapabilities);
      }
      if (detailJson.conversionCapabilities) {
        setConversionCapabilities(detailJson.conversionCapabilities as QuoteConversionCapabilitiesDto);
      }
      if (loadedQuote.estado_codigo !== "BORRADOR") {
        setIsEditingDraft(false);
      }

      if (histRes.ok) {
        const histJson = await histRes.json().catch(() => ({}));
        if (!signal?.aborted) {
          setHistorial(histJson.historial || []);
        }
      }
    } catch (err) {
      if ((err as Error)?.name === "AbortError" || signal?.aborted) return;
      setErrorInfo({
        status: 0,
        message: "No se pudo cargar el detalle de la cotización desde el servidor.",
      });
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, [cotizacionId]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        void fetchDetailAndHistory(controller.signal);
      }
    });
    return () => controller.abort();
  }, [fetchDetailAndHistory]);

  if (!isValidNumericId) {
    return (
      <div className="max-w-[1520px] mx-auto space-y-5 pb-16 font-sans text-foreground">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs text-foreground-muted font-mono"
        >
          <Link href="/quotes" className="hover:text-foreground transition-colors">
            COTIZACIONES
          </Link>
          <ChevronRight className="w-3.5 h-3.5 opacity-60" />
          <span className="text-foreground-secondary font-medium uppercase">
            Detalle de Cotización
          </span>
        </nav>

        <Alert variant="warning" title="Identificador de cotización inválido">
          La referencia solicitada (<span className="font-mono font-bold">{rawId}</span>) no
          corresponde a un identificador numérico positivo válido.
        </Alert>

        <Link
          href="/quotes"
          className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-xs font-mono font-semibold text-foreground hover:border-primary/40"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Volver a Consulta de Cotizaciones
        </Link>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="max-w-[1520px] mx-auto p-6 font-mono text-xs text-foreground-muted">
        Cargando detalle e historial de cotización #{cotizacionId}...
      </div>
    );
  }

  if (errorInfo || !quote) {
    return (
      <div className="max-w-[1520px] mx-auto space-y-5 pb-16 font-sans text-foreground">
        <Alert
          variant="error"
          title={
            errorInfo?.status === 404
              ? "Cotización No Encontrada"
              : errorInfo?.status === 403
                ? "Acceso Restringido"
                : "Error Cargando Detalle"
          }
        >
          {errorInfo?.message || "No se encontró la cotización solicitada."}
        </Alert>

        <Link
          href={safeReturnTo}
          className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-xs font-mono font-semibold text-foreground hover:border-primary/40"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Volver a Consulta
        </Link>
      </div>
    );
  }

  // Reutilizar formulario oficial cuando el borrador está en edición
  if (isEditingDraft && quote.estado_codigo === "BORRADOR" && capabilities.canEdit) {
    return (
      <NewQuoteView
        mode="edit"
        initialQuote={quote}
        serverCapabilities={capabilities}
        onCancelEdit={() => setIsEditingDraft(false)}
        onSavedSuccess={(updated) => {
          setQuote(updated);
          setIsEditingDraft(false);
          void fetchDetailAndHistory();
        }}
      />
    );
  }

  const handleConfirmAction = async (payload?: { motivo?: string; observaciones?: string }) => {
    if (!dialogAction) return;
    setActionLoading(true);
    setFeedback(null);

    const routeMap: Record<Exclude<QuoteDialogActionType, "leave_dirty">, string> = {
      emit: `/api/cotizaciones/${quote.cotizacion_id}/emitir`,
      approve: `/api/cotizaciones/${quote.cotizacion_id}/aprobar`,
      reject: `/api/cotizaciones/${quote.cotizacion_id}/rechazar`,
      cancel: `/api/cotizaciones/${quote.cotizacion_id}/anular`,
      duplicate: `/api/cotizaciones/${quote.cotizacion_id}/duplicar`,
    };

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (dialogAction === "emit") {
      headers["Idempotency-Key"] = emitIdempotencyKeyRef.current;
    }

    try {
      const res = await fetch(routeMap[dialogAction], {
        method: "POST",
        headers,
        body:
          dialogAction === "duplicate"
            ? undefined
            : JSON.stringify(
                dialogAction === "emit"
                  ? { dias_vigencia: quote.dias_vigencia }
                  : payload || {}
              ),
      });
      const json = await res.json().catch(() => ({}));

      if (!res.ok) {
        const parsed = parseQuoteApiError(res.status, json);
        setFeedback({ variant: "error", text: parsed.message });
        setDialogAction(null);
        // Ante conflicto de estado 409, recargar cotización e historial para sincronizar
        if (parsed.isStateConflict) {
          await fetchDetailAndHistory();
        }
        return;
      }

      setDialogAction(null);

      if (dialogAction === "duplicate" && json.cotizacion?.cotizacion_id) {
        router.push(`/quotes/${json.cotizacion.cotizacion_id}`);
        return;
      }

      if (dialogAction === "emit") {
        emitIdempotencyKeyRef.current = generateIdempotencyKey(
          `quote-detail-emit-${quote.cotizacion_id}`
        );
      }

      setFeedback({
        variant: "success",
        text: json.message || "Operación ejecutada correctamente.",
      });
      await fetchDetailAndHistory();
    } catch {
      setFeedback({
        variant: "error",
        text: "Error de comunicación al ejecutar la operación.",
      });
      setDialogAction(null);
    } finally {
      setActionLoading(false);
    }
  };

  // Usar snapshots históricos cuando estén disponibles para documentos emitidos
  const snapCliente = quote.snapshot_cliente;
  const snapEmpresa = quote.snapshot_empresa;
  const displayClientName = snapCliente?.nombre_completo || quote.cliente_nombre;
  const displayClientIdent = snapCliente?.identificacion || quote.cliente_identificacion;
  const hasQuoteServices = quote.lineas.some((l) => l.tipo_linea === "SERVICIO");
  const canShowConversionBar =
    conversionCapabilities.conversionInfraReady &&
    quote.estado_codigo === "APROBADA" &&
    !quote.vigencia_expirada &&
    !quote.conversion &&
    (conversionCapabilities.canConvertToInvoice || conversionCapabilities.canConvertToWorkOrder);

  return (
    <div className="max-w-[1520px] mx-auto space-y-6 pb-16 font-sans text-foreground">
      {/* Encabezado */}
      <div className="flex flex-col gap-4 border-b border-border pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <Link
              href={safeReturnTo}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-subtle px-2.5 py-1 text-xs font-mono text-foreground-secondary hover:text-foreground hover:border-primary/40 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Volver
            </Link>

            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-1.5 text-xs text-foreground-muted font-mono"
            >
              <Link href={safeReturnTo} className="hover:text-foreground transition-colors">
                COTIZACIONES
              </Link>
              <ChevronRight className="w-3.5 h-3.5 opacity-60" />
              <span className="text-foreground-secondary font-medium uppercase">
                {quote.codigo_cotizacion || `Borrador #${quote.cotizacion_id}`}
              </span>
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary-muted text-primary">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">
                  {quote.codigo_cotizacion || `Borrador #${quote.cotizacion_id} (Sin emitir)`}
                </h1>
                <QuoteStatusBadge
                  estado={quote.estado_codigo}
                  vigenciaExpirada={quote.vigencia_expirada}
                  size="md"
                />
              </div>
              <p className="text-xs font-mono text-foreground-muted mt-0.5">
                Creada por {quote.usuario_creacion_nombre} el{" "}
                {formatDateTimeRD(quote.fecha_creacion)} · Vigencia: {quote.dias_vigencia} días
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-col items-start lg:items-end gap-2">
          <QuoteActionMenu
            cotizacionId={quote.cotizacion_id}
            estado={quote.estado_codigo}
            vigenciaExpirada={quote.vigencia_expirada}
            totalLineas={quote.lineas.length}
            totalMonto={quote.total}
            capabilities={capabilities}
            onStartEdit={() => setIsEditingDraft(true)}
            onTriggerDialog={(action) => setDialogAction(action)}
            disabled={actionLoading}
          />
          {canShowConversionBar && (
            <div className="flex flex-wrap items-center gap-2">
              {conversionCapabilities.canConvertToInvoice && (
                <Button
                  type="button"
                  size="sm"
                  disabled={actionLoading}
                  onClick={() => setShowConvertInvoiceDialog(true)}
                >
                  <Receipt className="w-3.5 h-3.5 mr-1.5" />
                  Convertir a Factura
                </Button>
              )}
              {conversionCapabilities.canConvertToWorkOrder && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={actionLoading || !hasQuoteServices}
                  title={
                    !hasQuoteServices
                      ? "Esta cotización no incluye servicios; debe convertirse en Factura."
                      : "Generar recepción y orden de trabajo desde esta cotización"
                  }
                  onClick={() => setShowConvertWorkOrderDialog(true)}
                >
                  <Wrench className="w-3.5 h-3.5 mr-1.5" />
                  Convertir a Orden de Trabajo
                </Button>
              )}
            </div>
          )}
          <QuoteDocumentActions
            cotizacionId={quote.cotizacion_id}
            codigoCotizacion={quote.codigo_cotizacion}
            estado={quote.estado_codigo}
            vigenciaExpirada={quote.vigencia_expirada}
            docCapabilities={docCapabilities}
            onOpenPreview={() => setShowPdfPreview(true)}
            onOpenEmail={() => setShowEmailDialog(true)}
            onErrorFeedback={(msg) => setFeedback({ variant: "error", text: msg })}
            disabled={actionLoading}
          />
        </div>
      </div>

      {feedback && (
        <Alert
          variant={feedback.variant}
          title={feedback.variant === "success" ? "Completado" : "Aviso"}
          onClose={() => setFeedback(null)}
        >
          {feedback.text}
        </Alert>
      )}

      {quote.estado_codigo === "BORRADOR" && quote.total <= 0 && (
        <Alert variant="info" title="Borrador en RD$ 0.00 (Emisión restringida)">
          Esta cotización tiene un total de RD$ 0.00. Puede conservarla y editarla como borrador,
          pero no puede emitirse hasta registrar un total mayor a cero.
        </Alert>
      )}

      {quote.estado_codigo === "CONVERTIDA" && quote.conversion && (
        <section className="rounded-2xl border border-success/30 bg-success/5 p-4 sm:p-5 shadow-sm flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-success/30 bg-success/15 px-2.5 py-0.5 text-[11px] font-mono font-bold text-success uppercase">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Conversión Comercial Registrada
              </span>
              <span className="text-sm font-bold text-foreground font-mono">
                {quote.conversion.tipo_destino === "FACTURA"
                  ? `Factura ${quote.conversion.codigo_factura || `#${quote.conversion.factura_id}`}`
                  : `Orden de Trabajo ${quote.conversion.codigo_orden || `#${quote.conversion.orden_trabajo_id}`}`}
              </span>
              {quote.conversion.codigo_recepcion && (
                <span className="text-xs font-mono text-foreground-muted">
                  (Recepción {quote.conversion.codigo_recepcion})
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-foreground-secondary">
              <span>
                Estado destino:{" "}
                <strong className="text-foreground">
                  {quote.conversion.tipo_destino === "FACTURA"
                    ? quote.conversion.factura_estado || "EMITIDA"
                    : quote.conversion.orden_estado_nombre || quote.conversion.orden_estado_codigo || "RECIBIDA"}
                </strong>
              </span>
              <span>
                Importe:{" "}
                <strong className="text-foreground">
                  {formatMoneyRD(
                    quote.conversion.tipo_destino === "FACTURA"
                      ? quote.conversion.factura_total ?? quote.total
                      : quote.conversion.orden_total ?? quote.total
                  )}
                </strong>
              </span>
              <span>
                Convertida el {formatDateTimeRD(quote.conversion.fecha_conversion)}
                {quote.conversion.usuario_conversion_nombre
                  ? ` por ${quote.conversion.usuario_conversion_nombre}`
                  : ""}
              </span>
            </div>
            {quote.conversion.ot_factura_vinculada && (
              <div className="text-xs font-mono text-foreground-secondary pt-0.5">
                Factura vinculada a la OT:{" "}
                <strong className="text-foreground">
                  {quote.conversion.ot_factura_vinculada.codigo_factura}
                </strong>{" "}
                ({quote.conversion.ot_factura_vinculada.estado} ·{" "}
                {formatMoneyRD(quote.conversion.ot_factura_vinculada.total)})
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {quote.conversion.tipo_destino === "FACTURA" &&
              quote.conversion.factura_id &&
              conversionCapabilities.canViewTargetBilling && (
                <Link
                  href={`/billing/invoices/${quote.conversion.factura_id}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary-muted px-3.5 py-2 text-xs font-mono font-semibold text-primary hover:bg-primary/15 transition-colors"
                >
                  Ver Factura
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              )}
            {quote.conversion.tipo_destino === "ORDEN_TRABAJO" &&
              quote.conversion.orden_trabajo_id &&
              conversionCapabilities.canViewTargetWorkshop && (
                <Link
                  href="/workshop?view=work_orders"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary-muted px-3.5 py-2 text-xs font-mono font-semibold text-primary hover:bg-primary/15 transition-colors"
                >
                  Ir a Orden de Trabajo
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              )}
            {quote.conversion.ot_factura_vinculada &&
              conversionCapabilities.canViewTargetBilling && (
                <Link
                  href={`/billing/invoices/${quote.conversion.ot_factura_vinculada.factura_id}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-mono font-semibold text-foreground hover:border-primary/40 transition-colors"
                >
                  Ver Factura de OT
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              )}
          </div>
        </section>
      )}

      {quote.estado_codigo === "APROBADA" && quote.vigencia_expirada && (
        <Alert variant="warning" title="Aprobación histórica con vigencia expirada">
          Esta cotización conserva su aprobación histórica, pero superó la fecha límite de vigencia (
          {formatDateRD(quote.fecha_vencimiento)}). No es elegible para conversión directa; puedes
          duplicarla a un nuevo borrador con vigencia y precios actuales.
        </Alert>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-6">
          {/* Datos Generales y Snapshots Históricos */}
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-2.5">
              <div className="flex items-center justify-between border-b border-border pb-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold uppercase text-foreground-secondary">
                  <User className="w-3.5 h-3.5 text-primary" />
                  Cliente {snapCliente ? "(Snapshot Histórico)" : ""}
                </span>
                {snapCliente?.nivel_cliente_nombre && (
                  <span className="rounded-md bg-primary-muted px-2 py-0.5 font-mono text-[10px] font-bold text-primary">
                    {snapCliente.nivel_cliente_nombre}
                  </span>
                )}
              </div>
              <div className="text-sm font-bold text-foreground">{displayClientName}</div>
              <div className="space-y-1 text-xs font-mono text-foreground-secondary">
                {displayClientIdent && <div>Identificación: {displayClientIdent}</div>}
                {snapCliente?.telefono_principal && <div>Tel: {snapCliente.telefono_principal}</div>}
                {snapCliente?.correo && <div>Correo: {snapCliente.correo}</div>}
              </div>

              {quote.bicicleta_descripcion && (
                <div className="mt-2 pt-2 border-t border-border/70 flex items-center gap-2 text-xs text-foreground">
                  <Bike className="w-4 h-4 text-primary shrink-0" />
                  <span>{quote.bicicleta_descripcion}</span>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-2.5">
              <div className="border-b border-border pb-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold uppercase text-foreground-secondary">
                  <Calendar className="w-3.5 h-3.5 text-primary" />
                  Fechas y Emisor
                </span>
              </div>
              <div className="grid grid-cols-2 gap-y-2 text-xs font-mono">
                <span className="text-foreground-muted">Fecha Creación:</span>
                <span className="text-foreground text-right">{formatDateTimeRD(quote.fecha_creacion)}</span>

                <span className="text-foreground-muted">Fecha Emisión:</span>
                <span className="text-foreground text-right">
                  {quote.fecha_emision ? formatDateTimeRD(quote.fecha_emision) : "Sin emitir"}
                </span>

                <span className="text-foreground-muted">Fecha Vencimiento:</span>
                <span className="text-foreground text-right">
                  {quote.fecha_vencimiento ? formatDateTimeRD(quote.fecha_vencimiento) : "—"}
                </span>

                {snapEmpresa && (
                  <>
                    <span className="text-foreground-muted inline-flex items-center gap-1">
                      <Building2 className="w-3 h-3" /> Empresa:
                    </span>
                    <span className="text-foreground text-right">{snapEmpresa.nombre_comercial}</span>
                  </>
                )}
              </div>
            </div>
          </section>

          {/* Detalle de Ítems */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-foreground uppercase font-mono tracking-wider">
                Líneas de Productos y Servicios ({quote.lineas.length})
              </h2>
              {quote.estado_codigo !== "BORRADOR" && (
                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-foreground-muted">
                  <AlertTriangle className="w-3 h-3 text-info" />
                  Documento emitido inmutable
                </span>
              )}
            </div>

            <QuoteItemsTable
              editable={false}
              lines={quote.lineas}
              almacenes={catalogs?.almacenes}
            />
          </section>

          {/* Observaciones / Términos / Nota interna */}
          {(quote.observaciones_cliente || quote.terminos_condiciones || quote.nota_interna) && (
            <section className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
              {quote.observaciones_cliente && (
                <div>
                  <h3 className="text-xs font-mono font-bold uppercase text-foreground-secondary mb-1">
                    Observaciones para el Cliente
                  </h3>
                  <p className="text-xs text-foreground whitespace-pre-wrap leading-relaxed">
                    {quote.observaciones_cliente}
                  </p>
                </div>
              )}

              {quote.terminos_condiciones && (
                <div className={quote.observaciones_cliente ? "pt-3 border-t border-border/70" : ""}>
                  <h3 className="text-xs font-mono font-bold uppercase text-foreground-secondary mb-1">
                    Términos y Condiciones
                  </h3>
                  <p className="text-xs text-foreground-secondary whitespace-pre-wrap leading-relaxed">
                    {quote.terminos_condiciones}
                  </p>
                </div>
              )}

              {quote.nota_interna && (
                <div className="rounded-xl border border-warning/30 bg-warning/5 p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-mono font-bold uppercase text-warning mb-1">
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Nota Interna (Uso Exclusivo del Personal)</span>
                  </div>
                  <p className="text-xs text-foreground whitespace-pre-wrap">{quote.nota_interna}</p>
                </div>
              )}
            </section>
          )}

          {/* Historial */}
          <QuoteHistoryTimeline items={historial} />
        </div>

        <div className="xl:col-span-4 xl:sticky xl:top-4 space-y-4">
          <QuoteTotalsSummary
            subtotalBruto={quote.subtotal_bruto}
            descuentoManual={quote.descuento_manual}
            descuentoNivel={quote.descuento_nivel}
            descuentoTotal={quote.descuento_total}
            baseImponible={quote.base_imponible}
            porcientoImpuesto={quote.porciento_impuesto}
            impuestoTotal={quote.impuesto_total}
            total={quote.total}
            porcientoDescuentoServicio={quote.porciento_descuento_servicio}
            porcientoDescuentoProducto={quote.porciento_descuento_producto}
          />
        </div>
      </div>

      <QuoteActionDialog
        isOpen={Boolean(dialogAction)}
        actionType={dialogAction}
        quoteSummary={{
          codigo: quote.codigo_cotizacion,
          clienteNombre: displayClientName,
          total: quote.total,
          diasVigencia: quote.dias_vigencia,
        }}
        isLoading={actionLoading}
        onClose={() => setDialogAction(null)}
        onConfirm={(p) => void handleConfirmAction(p)}
      />

      <QuotePdfPreview
        isOpen={showPdfPreview}
        cotizacionId={quote.cotizacion_id}
        codigoCotizacion={quote.codigo_cotizacion}
        estado={quote.estado_codigo}
        docCapabilities={docCapabilities}
        onClose={() => {
          setShowPdfPreview(false);
          void fetchDetailAndHistory();
        }}
      />

      <QuoteEmailDialog
        isOpen={showEmailDialog}
        cotizacionId={quote.cotizacion_id}
        codigoCotizacion={quote.codigo_cotizacion}
        empresaNombre={snapEmpresa?.nombre_comercial || "RideLab RD"}
        clienteNombre={displayClientName}
        clienteCorreo={snapCliente?.correo ?? null}
        totalFormateado={formatMoneyRD(quote.total)}
        fechaVencimientoFormateada={formatDateRD(quote.fecha_vencimiento)}
        docCapabilities={docCapabilities}
        onClose={() => setShowEmailDialog(false)}
        onSentSuccess={(msg) => {
          setFeedback({ variant: "success", text: msg });
          void fetchDetailAndHistory();
        }}
      />

      <QuoteConvertInvoiceDialog
        isOpen={showConvertInvoiceDialog}
        quote={quote}
        almacenesFallback={catalogs?.almacenes || []}
        onClose={() => setShowConvertInvoiceDialog(false)}
        onConvertedSuccess={(res) => {
          setFeedback({
            variant: "success",
            text: `Cotización convertida exitosamente a factura ${res.destino.codigo_factura || `#${res.destino.factura_id}`}.`,
          });
          void fetchDetailAndHistory();
        }}
      />

      <QuoteConvertWorkOrderDialog
        isOpen={showConvertWorkOrderDialog}
        quote={quote}
        catalogs={catalogs}
        onClose={() => setShowConvertWorkOrderDialog(false)}
        onConvertedSuccess={(res) => {
          setFeedback({
            variant: "success",
            text: `Cotización convertida exitosamente a Orden de Trabajo ${res.destino.codigo_orden || `#${res.destino.orden_trabajo_id}`}.`,
          });
          void fetchDetailAndHistory();
        }}
      />
    </div>
  );
}
