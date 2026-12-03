import React, { Suspense } from "react";
import { ProtectedServerPage } from "@/components/auth/ProtectedServerPage";
import { QuoteDetailView } from "@/components/quotes/QuoteDetailView";
import { getQuoteConversionCapabilitiesForUser } from "@/lib/quotes/quoteConversionPermissions";
import type { QuoteConversionCapabilitiesDto } from "@/lib/quotes/quoteConversionTypes";
import {
  EMPTY_QUOTE_DOCUMENT_CAPABILITIES,
  getQuoteDocumentCapabilitiesForUser,
} from "@/lib/quotes/quoteDocumentPermissions";
import { EMPTY_QUOTE_CAPABILITIES, getQuoteUiCapabilitiesForUser } from "@/lib/quotes/quotePermissions";
import { getWorkshopSession } from "@/lib/workshop-session";

export const dynamic = "force-dynamic";

const EMPTY_CONVERSION_CAPABILITIES: QuoteConversionCapabilitiesDto = {
  conversionInfraReady: false,
  canConvertToInvoice: false,
  canConvertToWorkOrder: false,
  canViewTargetBilling: false,
  canViewTargetWorkshop: false,
};

export default async function QuoteDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getWorkshopSession();
  const [capabilities, documentCapabilities, conversionCapabilities] = session?.usuario_id
    ? await Promise.all([
        getQuoteUiCapabilitiesForUser(session.usuario_id),
        getQuoteDocumentCapabilitiesForUser(session.usuario_id),
        getQuoteConversionCapabilitiesForUser(session.usuario_id),
      ])
    : [EMPTY_QUOTE_CAPABILITIES, EMPTY_QUOTE_DOCUMENT_CAPABILITIES, EMPTY_CONVERSION_CAPABILITIES];

  return (
    <ProtectedServerPage
      screenCode="COTIZACIONES_DETALLE"
      title="Acceso Restringido al Detalle de Cotización"
      message="No tienes permiso para visualizar el detalle de cotizaciones."
    >
      <Suspense
        fallback={
          <div className="p-8 text-xs font-mono text-foreground-muted">
            Cargando detalle de cotización...
          </div>
        }
      >
        <QuoteDetailView
          rawId={id}
          serverCapabilities={capabilities}
          serverDocumentCapabilities={documentCapabilities}
          serverConversionCapabilities={conversionCapabilities}
        />
      </Suspense>
    </ProtectedServerPage>
  );
}
