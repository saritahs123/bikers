import React from "react";
import { ProtectedServerPage } from "@/components/auth/ProtectedServerPage";
import { NewQuoteView } from "@/components/quotes/NewQuoteView";
import { EMPTY_QUOTE_CAPABILITIES, getQuoteUiCapabilitiesForUser } from "@/lib/quotes/quotePermissions";
import { getWorkshopSession } from "@/lib/workshop-session";

export const dynamic = "force-dynamic";

export default async function NewQuotePage() {
  const session = await getWorkshopSession();
  const capabilities = session?.usuario_id
    ? await getQuoteUiCapabilitiesForUser(session.usuario_id)
    : EMPTY_QUOTE_CAPABILITIES;

  return (
    <ProtectedServerPage
      screenCode="COTIZACIONES_CREAR"
      requiredAction="puede_crear"
      title="Acceso Restringido a Nueva Cotización"
      message="No tienes permiso para crear nuevas cotizaciones."
    >
      <NewQuoteView mode="create" serverCapabilities={capabilities} />
    </ProtectedServerPage>
  );
}
