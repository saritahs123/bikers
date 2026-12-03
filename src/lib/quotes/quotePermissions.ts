import { query } from "@/lib/db";
import {
  getModulePermissions,
  getScreenPermissions,
  getWorkshopSession,
  isSuperAdmin,
  ModulePermissions,
  validateCompanyAccess,
} from "@/lib/workshop-session";
import { QuoteError } from "./quoteErrors";
import { QuoteActorContext, QuoteOperation, QuoteUiCapabilities } from "./quoteTypes";

/**
 * Capa de autorización server-side del módulo Cotizaciones.
 * Reutiliza estrictamente getWorkshopSession, getModulePermissions, getScreenPermissions,
 * validateCompanyAccess y la matriz RBAC registrada en la migración 051.
 */

export async function authorizeQuoteOperation(
  operation: QuoteOperation,
  requestedEmpresaId?: number
): Promise<QuoteActorContext> {
  const session = await getWorkshopSession();
  if (!session || !session.usuario_id || !session.empresa_id) {
    throw new QuoteError(
      "UNAUTHORIZED",
      "Sesión no válida o expirada.",
      401
    );
  }

  // Verificar rol principal o adicional activo
  const activeRoleRows = await query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt
     FROM admin.rol_funcional rf
     WHERE rf.estado = 'ACTIVO'
       AND rf.rol_funcional_id IN (
         SELECT u.rol_principal_id FROM admin.usuario u WHERE u.usuario_id = $1 AND u.estado = 'ACTIVO'
         UNION
         SELECT ura.rol_funcional_id FROM admin.usuario_rol_adicional ura JOIN admin.usuario u ON ura.usuario_id = u.usuario_id WHERE ura.usuario_id = $1 AND u.estado = 'ACTIVO'
       )`,
    [session.usuario_id]
  );
  if (!activeRoleRows[0] || Number(activeRoleRows[0].cnt) === 0) {
    throw new QuoteError(
      "FORBIDDEN",
      "El usuario no posee un rol funcional activo para operar el módulo.",
      403
    );
  }

  const superAdmin = await isSuperAdmin(session.usuario_id);

  // Resolver y validar contexto empresarial explícito (prevención de IDOR entre empresas)
  let effectiveEmpresaId = Number(session.empresa_id);
  if (requestedEmpresaId !== undefined) {
    if (!validateCompanyAccess(session.empresa_id, requestedEmpresaId, superAdmin)) {
      throw new QuoteError(
        "COMPANY_ACCESS_DENIED",
        "No tienes autorización para operar sobre la empresa solicitada.",
        403
      );
    }
    effectiveEmpresaId = Number(requestedEmpresaId);
  }

  // Validar que la empresa efectiva exista y esté activa en admin.empresa
  const empRows = await query<{ empresa_id: number }>(
    `SELECT empresa_id FROM admin.empresa WHERE empresa_id = $1 AND UPPER(COALESCE(estado, '')) = 'ACTIVO' LIMIT 1`,
    [effectiveEmpresaId]
  );
  if (!empRows || empRows.length === 0) {
    throw new QuoteError(
      "COMPANY_ACCESS_DENIED",
      "La empresa seleccionada no existe o no se encuentra activa.",
      403
    );
  }

  // Verificar permisos efectivos sobre módulo y pantallas del módulo Cotizaciones
  const [modPerms, pCrear, pConsulta, pDetalle, pReporte] = await Promise.all([
    getModulePermissions("COTIZACIONES", session.usuario_id),
    getScreenPermissions("COTIZACIONES_CREAR", session.usuario_id),
    getScreenPermissions("COTIZACIONES_CONSULTA", session.usuario_id),
    getScreenPermissions("COTIZACIONES_DETALLE", session.usuario_id),
    getScreenPermissions("COTIZACIONES_REPORTE", session.usuario_id),
  ]);

  const hasModuleEntry =
    modPerms.puede_ver ||
    pCrear.puede_ver ||
    pConsulta.puede_ver ||
    pDetalle.puede_ver ||
    pReporte.puede_ver;

  if (!hasModuleEntry) {
    throw new QuoteError(
      "FORBIDDEN",
      "No tienes acceso autorizado al módulo de Cotizaciones.",
      403
    );
  }

  const allowed = checkOperationPermission(operation, {
    pCrear,
    pConsulta,
    pDetalle,
    pReporte,
  });

  if (!allowed) {
    throw new QuoteError(
      "FORBIDDEN",
      "No tienes permisos suficientes para ejecutar esta operación sobre Cotizaciones.",
      403
    );
  }

  const capabilities = buildUiCapabilitiesFromScreenPerms({
    pCrear,
    pConsulta,
    pDetalle,
    pReporte,
  });

  return {
    usuario_id: Number(session.usuario_id),
    empresa_id: effectiveEmpresaId,
    rol_principal_id: Number(session.rol_principal_id),
    nombre_usuario: session.nombre_usuario,
    email: session.email,
    is_super_admin: superAdmin,
    // Restricción Fase 04 Sección 10: sin permiso específico aprobado, costos internos y descuentos manuales permanecen bloqueados
    can_view_costs: false,
    can_apply_manual_discount: false,
    capabilities,
  };
}

export const EMPTY_QUOTE_CAPABILITIES: QuoteUiCapabilities = {
  canCreate: false,
  canEdit: false,
  canEmit: false,
  canApprove: false,
  canReject: false,
  canCancel: false,
  canDuplicate: false,
  canViewDetail: false,
  canViewHistory: false,
  canViewReports: false,
  canViewCosts: false,
  canApplyManualDiscount: false,
};

export function buildUiCapabilitiesFromScreenPerms(perms: {
  pCrear: ModulePermissions;
  pConsulta: ModulePermissions;
  pDetalle: ModulePermissions;
  pReporte: ModulePermissions;
}): QuoteUiCapabilities {
  return {
    canCreate: checkOperationPermission("CREATE_DRAFT", perms),
    canEdit: checkOperationPermission("EDIT_DRAFT", perms),
    canEmit: checkOperationPermission("EMIT", perms),
    canApprove: checkOperationPermission("APPROVE", perms),
    canReject: checkOperationPermission("REJECT", perms),
    canCancel: checkOperationPermission("CANCEL", perms),
    canDuplicate: checkOperationPermission("DUPLICATE", perms),
    canViewDetail: checkOperationPermission("VIEW_DETAIL", perms),
    canViewHistory: checkOperationPermission("VIEW_HISTORY", perms),
    canViewReports: Boolean(perms.pReporte.puede_ver),
    canViewCosts: false,
    canApplyManualDiscount: false,
  };
}

/**
 * Obtiene capacidades efectivas de interfaz directamente desde el motor RBAC server-side
 * (para páginas App Router y respuestas iniciales sin hardcodear roles ni consultar en cliente).
 */
export async function getQuoteUiCapabilitiesForUser(
  usuarioId: number
): Promise<QuoteUiCapabilities> {
  const [pCrear, pConsulta, pDetalle, pReporte] = await Promise.all([
    getScreenPermissions("COTIZACIONES_CREAR", usuarioId),
    getScreenPermissions("COTIZACIONES_CONSULTA", usuarioId),
    getScreenPermissions("COTIZACIONES_DETALLE", usuarioId),
    getScreenPermissions("COTIZACIONES_REPORTE", usuarioId),
  ]);
  return buildUiCapabilitiesFromScreenPerms({
    pCrear,
    pConsulta,
    pDetalle,
    pReporte,
  });
}

function checkOperationPermission(
  operation: QuoteOperation,
  perms: {
    pCrear: ModulePermissions;
    pConsulta: ModulePermissions;
    pDetalle: ModulePermissions;
    pReporte: ModulePermissions;
  }
): boolean {
  const { pCrear, pConsulta, pDetalle, pReporte } = perms;

  switch (operation) {
    case "LIST":
      return Boolean(pConsulta.puede_ver || pReporte.puede_ver);
    case "VIEW_DETAIL":
    case "VIEW_HISTORY":
      return Boolean(pDetalle.puede_ver);
    case "VIEW_CATALOGS":
      return Boolean((pCrear.puede_ver && pCrear.puede_crear) || pConsulta.puede_ver);
    case "CREATE_DRAFT":
      return Boolean(pCrear.puede_ver && pCrear.puede_crear);
    case "CALCULATE":
      return Boolean(
        (pCrear.puede_ver && pCrear.puede_crear) ||
          (pConsulta.puede_ver && pConsulta.puede_editar) ||
          (pDetalle.puede_ver && pDetalle.puede_editar)
      );
    case "EDIT_DRAFT":
    case "EMIT":
      return Boolean(
        (pDetalle.puede_ver && pDetalle.puede_editar) ||
          (pConsulta.puede_ver && pConsulta.puede_editar)
      );
    case "APPROVE":
      return Boolean(
        (pDetalle.puede_ver && pDetalle.puede_aprobar) ||
          (pConsulta.puede_ver && pConsulta.puede_aprobar)
      );
    case "REJECT":
      return Boolean(
        (pDetalle.puede_ver && pDetalle.puede_cerrar) ||
          (pConsulta.puede_ver && pConsulta.puede_cerrar)
      );
    case "CANCEL":
      return Boolean(
        (pDetalle.puede_ver && pDetalle.puede_inactivar) ||
          (pConsulta.puede_ver && pConsulta.puede_inactivar)
      );
    case "DUPLICATE":
      return Boolean(
        pCrear.puede_ver &&
          pCrear.puede_crear &&
          (pDetalle.puede_ver || pConsulta.puede_ver)
      );
    case "VIEW_COSTS":
    case "APPLY_MANUAL_DISCOUNT":
      return false;
    default:
      return false;
  }
}
