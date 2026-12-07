import React, { Suspense } from "react";
import { ProtectedServerPage } from "@/components/auth/ProtectedServerPage";
import { QuoteListView } from "@/components/quotes/QuoteListView";
import { EMPTY_QUOTE_CAPABILITIES, getQuoteUiCapabilitiesForUser } from "@/lib/quotes/quotePermissions";
import { getWorkshopSession } from "@/lib/workshop-session";

export const dynamic = "force-dynamic";

export default async function QuotesConsultPage() {
  const session = await getWorkshopSession();
  const capabilities = session?.usuario_id
    ? await getQuoteUiCapabilitiesForUser(session.usuario_id)
    : EMPTY_QUOTE_CAPABILITIES;

  return (
    <ProtectedServerPage
      screenCode="COTIZACIONES_CONSULTA"
      title="Acceso Restringido a Cotizaciones"
      message="No tienes permiso para consultar el módulo de Cotizaciones."
    >
      <Suspense
        fallback={
          <div className="p-8 text-xs font-mono text-foreground-muted">
            Cargando consulta de cotizaciones...
          </div>
        }
      >
        <QuoteListView serverCapabilities={capabilities} />
      </Suspense>
    </ProtectedServerPage>
  );
}
