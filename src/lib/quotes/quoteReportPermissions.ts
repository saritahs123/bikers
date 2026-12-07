import { NextRequest } from "next/server";
import { query } from "@/lib/db";
import {
  getScreenPermissions,
  getWorkshopSession,
  isSuperAdmin,
  validateCompanyAccess,
} from "@/lib/workshop-session";
import { QuoteError } from "./quoteErrors";
import { extractRequestedEmpresaId } from "./quoteHttp";
import type {
  QuoteReportActorContext,
  QuoteReportOperation,
  QuoteReportUiCapabilities,
} from "./quoteReportTypes";

/**
 * Capa de autorización server-side exclusiva del sub-módulo Reporte de Cotizaciones (Fase 08).
 * Reutiliza estrictamente COTIZACIONES_REPORTE (y COTIZACIONES_DETALLE solo para navegabilidad de UI),
 * validación multiempresa y verificación de roles activos sin otorgar privilegios implícitos.
 */

export const EMPTY_QUOTE_REPORT_CAPABILITIES: QuoteReportUiCapabilities = {
  canView: false,
  canExport: false,
  canViewDetail: false,
  isSuperAdmin: false,
};

export async function authorizeQuoteReportOperation(
  operation: QuoteReportOperation,
  requestedEmpresaId?: number
): Promise<QuoteReportActorContext> {
  const session = await getWorkshopSession();
  if (!session || !session.usuario_id || !session.empresa_id) {
    throw new QuoteError("UNAUTHORIZED", "Sesión no válida o expirada.", 401);
  }

  // Verificar al menos un rol funcional activo
  const activeRoleRows = await query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt
     FROM admin.rol_funcional rf
     WHERE rf.estado = 'ACTIVO'
       AND rf.rol_funcional_id IN (
         SELECT u.rol_principal_id FROM admin.usuario u WHERE u.usuario_id = $1 AND u.estado = 'ACTIVO'
         UNION
         SELECT ura.rol_funcional_id
         FROM admin.usuario_rol_adicional ura
         JOIN admin.usuario u ON ura.usuario_id = u.usuario_id
         WHERE ura.usuario_id = $1 AND u.estado = 'ACTIVO'
       )`,
    [session.usuario_id]
  );

  if (!activeRoleRows[0] || Number(activeRoleRows[0].cnt) === 0) {
    throw new QuoteError(
      "FORBIDDEN",
      "El usuario no posee un rol funcional activo para consultar reportes.",
      403
    );
  }

  const superAdmin = await isSuperAdmin(session.usuario_id);

  let effectiveEmpresaId = Number(session.empresa_id);
  if (requestedEmpresaId !== undefined) {
    if (!validateCompanyAccess(session.empresa_id, requestedEmpresaId, superAdmin)) {
      throw new QuoteError(
        "COMPANY_ACCESS_DENIED",
        "No tienes autorización para consultar o exportar información de la empresa solicitada.",
        403
      );
    }
    effectiveEmpresaId = Number(requestedEmpresaId);
  }

  const empRows = await query<{ empresa_id: number }>(
    `SELECT empresa_id
     FROM admin.empresa
     WHERE empresa_id = $1 AND UPPER(COALESCE(estado, '')) = 'ACTIVO'
     LIMIT 1`,
    [effectiveEmpresaId]
  );
  if (!empRows || empRows.length === 0) {
    throw new QuoteError(
      "COMPANY_ACCESS_DENIED",
      "La empresa seleccionada no existe o no se encuentra activa.",
      403
    );
  }

  const [pReporte, pDetalle] = await Promise.all([
    getScreenPermissions("COTIZACIONES_REPORTE", session.usuario_id),
    getScreenPermissions("COTIZACIONES_DETALLE", session.usuario_id),
  ]);

  const canView = Boolean(pReporte.puede_ver);
  const canExport = Boolean(pReporte.puede_ver && pReporte.puede_exportar);
  const canViewDetail = Boolean(pDetalle.puede_ver);

  if (!canView) {
    throw new QuoteError(
      "FORBIDDEN",
      "No tienes permisos para acceder al Reporte de cotizaciones.",
      403
    );
  }

  if (operation === "EXPORT_REPORT" && !canExport) {
    throw new QuoteError(
      "FORBIDDEN",
      "No tienes privilegio de exportación (puede_exportar) sobre Reporte de cotizaciones.",
      403
    );
  }

  return {
    usuario_id: Number(session.usuario_id),
    empresa_id: effectiveEmpresaId,
    rol_principal_id: Number(session.rol_principal_id),
    nombre_usuario: session.nombre_usuario,
    email: session.email,
    is_super_admin: superAdmin,
    can_view_detail: canViewDetail,
    can_export: canExport,
    capabilities: {
      canView,
      canExport,
      canViewDetail,
      isSuperAdmin: superAdmin,
    },
  };
}

export async function authorizeQuoteReportHttpRequest(
  request: NextRequest,
  operation: QuoteReportOperation
): Promise<QuoteReportActorContext> {
  // Autenticación + permisos RBAC antes de evaluar empresa/filtros solicitados (precedencia 401 -> 403 -> 422)
  const baseActor = await authorizeQuoteReportOperation(operation);
  const requestedEmpresaId = extractRequestedEmpresaId(request);
  if (requestedEmpresaId !== undefined && requestedEmpresaId !== baseActor.empresa_id) {
    return authorizeQuoteReportOperation(operation, requestedEmpresaId);
  }
  return baseActor;
}

export async function getQuoteReportCapabilitiesForUser(
  usuarioId: number
): Promise<QuoteReportUiCapabilities> {
  if (!usuarioId) return EMPTY_QUOTE_REPORT_CAPABILITIES;
  const [pReporte, pDetalle, superAdmin] = await Promise.all([
    getScreenPermissions("COTIZACIONES_REPORTE", usuarioId),
    getScreenPermissions("COTIZACIONES_DETALLE", usuarioId),
    isSuperAdmin(usuarioId),
  ]);
  return {
    canView: Boolean(pReporte.puede_ver),
    canExport: Boolean(pReporte.puede_ver && pReporte.puede_exportar),
    canViewDetail: Boolean(pDetalle.puede_ver),
    isSuperAdmin: superAdmin,
  };
}
