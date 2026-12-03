import React from "react";
import { ProtectedServerPage } from "@/components/auth/ProtectedServerPage";
import { QuoteReportView } from "@/components/quotes/QuoteReportView";
import { query } from "@/lib/db";
import {
  EMPTY_QUOTE_REPORT_CAPABILITIES,
  getQuoteReportCapabilitiesForUser,
} from "@/lib/quotes/quoteReportPermissions";
import { getWorkshopSession } from "@/lib/workshop-session";

export const dynamic = "force-dynamic";

export default async function QuoteReportsPage() {
  const session = await getWorkshopSession();
  const capabilities = session?.usuario_id
    ? await getQuoteReportCapabilitiesForUser(session.usuario_id)
    : EMPTY_QUOTE_REPORT_CAPABILITIES;

  let companyName = "Ride Lab";
  if (session?.empresa_id) {
    const empRows = await query<{ nombre_comercial: string }>(
      `SELECT nombre_comercial FROM admin.empresa WHERE empresa_id = $1 LIMIT 1`,
      [session.empresa_id]
    );
    if (empRows[0]?.nombre_comercial) {
      companyName = empRows[0].nombre_comercial;
    }
  }

  return (
    <ProtectedServerPage
      screenCode="COTIZACIONES_REPORTE"
      title="Acceso Restringido a Reportes de Cotizaciones"
      message="No tienes permiso para acceder a los reportes de Cotizaciones."
    >
      <QuoteReportView
        initialEmpresaId={session?.empresa_id ? Number(session.empresa_id) : 1}
        initialCompany={companyName}
        serverCapabilities={capabilities}
      />
    </ProtectedServerPage>
  );
}
