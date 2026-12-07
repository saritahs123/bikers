import { PoolClient } from "pg";
import { query } from "@/lib/db";
import { getScreenPermissions } from "@/lib/workshop-session";
import { QuoteError } from "./quoteErrors";
import { authorizeQuoteOperation } from "./quotePermissions";
import type { QuoteActorContext } from "./quoteTypes";
import type {
  QuoteConversionCapabilitiesDto,
  QuoteConversionOperation,
} from "./quoteConversionTypes";

export interface ConversionInfraStatus {
  ready: boolean;
  rbacReady: boolean;
  schema054Ready: boolean;
  missingItems: string[];
}

const REQUIRED_054_COLUMNS: Array<{ table: string; column: string }> = [
  { table: "cotizacion_conversion", column: "idempotency_key" },
  { table: "cotizacion_conversion", column: "payload_hash" },
  { table: "facturas", column: "origen_cotizacion_id" },
  { table: "facturas", column: "porciento_impuesto" },
  { table: "facturas", column: "importes_congelados" },
  { table: "detalle_factura", column: "cotizacion_detalle_id" },
  { table: "detalle_factura", column: "origen_cotizacion" },
  { table: "detalle_factura", column: "descuento_manual" },
  { table: "detalle_factura", column: "descuento_nivel" },
  { table: "ordenes_trabajo", column: "origen_cotizacion_id" },
  { table: "ordenes_trabajo", column: "cotizacion_codigo" },
  { table: "ordenes_trabajo", column: "nivel_cliente_cotizado_id" },
  { table: "ordenes_trabajo", column: "porciento_desc_servicio_cotizado" },
  { table: "ordenes_trabajo", column: "porciento_desc_producto_cotizado" },
  { table: "ordenes_trabajo", column: "porciento_impuesto_cotizado" },
  { table: "orden_servicios", column: "cotizacion_detalle_id" },
  { table: "orden_servicios", column: "origen_cotizacion" },
  { table: "orden_servicios", column: "descuento_manual_cotizado" },
  { table: "orden_servicios", column: "descuento_nivel_cotizado" },
  { table: "orden_servicios", column: "precio_unitario_cotizado" },
  { table: "orden_servicios", column: "cantidad_cotizada" },
  { table: "orden_productos", column: "cotizacion_detalle_id" },
  { table: "orden_productos", column: "origen_cotizacion" },
  { table: "orden_productos", column: "descuento_manual_cotizado" },
  { table: "orden_productos", column: "descuento_nivel_cotizado" },
  { table: "orden_productos", column: "precio_unitario_cotizado" },
  { table: "orden_productos", column: "cantidad_cotizada" },
];

/**
 * Verifica dinámicamente si las migraciones 053 (RBAC acciones de conversión) y
 * 054 (trazabilidad e inmutabilidad en Facturación y Taller) están aplicadas en la BD activa.
 * En bikers_dbtest, mientras 053/054 no hayan sido aprobadas, retorna ready=false (fail-closed).
 */
export async function checkConversionInfraReady(
  client?: PoolClient
): Promise<ConversionInfraStatus> {
  const exec = async <T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<T[]> => {
    if (client) {
      const r = await client.query(sql, params);
      return (r.rows || []) as T[];
    }
    return query<T>(sql, params);
  };

  const missingItems: string[] = [];

  const modRows = await exec<{ codigo: string }>(
    `SELECT UPPER(codigo) AS codigo
     FROM admin.pantalla_sistema
     WHERE UPPER(codigo) IN ('COTIZACIONES_CONVERTIR_FACTURA', 'COTIZACIONES_CONVERTIR_ORDEN')
       AND activo = true`
  );
  const foundMods = new Set((modRows || []).map((r) => String(r.codigo)));
  if (!foundMods.has("COTIZACIONES_CONVERTIR_FACTURA")) {
    missingItems.push("RBAC:COTIZACIONES_CONVERTIR_FACTURA");
  }
  if (!foundMods.has("COTIZACIONES_CONVERTIR_ORDEN")) {
    missingItems.push("RBAC:COTIZACIONES_CONVERTIR_ORDEN");
  }
  const rbacReady = foundMods.size === 2;

  const tables = Array.from(new Set(REQUIRED_054_COLUMNS.map((c) => c.table)));
  const colRows = await exec<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = 'admin'
       AND table_name = ANY($1::text[])`,
    [tables]
  );
  const colSet = new Set(
    (colRows || []).map((r) => `${r.table_name}.${r.column_name}`)
  );
  for (const reqCol of REQUIRED_054_COLUMNS) {
    const key = `${reqCol.table}.${reqCol.column}`;
    if (!colSet.has(key)) {
      missingItems.push(`COLUMN:${key}`);
    }
  }
  const schema054Ready = missingItems.filter((m) => m.startsWith("COLUMN:")).length === 0;

  return {
    ready: rbacReady && schema054Ready,
    rbacReady,
    schema054Ready,
    missingItems,
  };
}

/**
 * Evalúa autorización RBAC compuesta para un actor autenticado ya validado.
 */
export async function checkConversionAuthorizationForActor(
  actor: QuoteActorContext,
  operation: QuoteConversionOperation,
  client?: PoolClient
): Promise<void> {
  const infra = await checkConversionInfraReady(client);
  if (!infra.ready) {
    throw new QuoteError(
      "CONVERSION_INFRA_NOT_READY",
      "Las capacidades de conversión de cotizaciones requieren las migraciones 053 y 054 habilitadas en base de datos.",
      503
    );
  }

  if (operation === "VIEW_CONVERSION") {
    return;
  }

  if (operation === "CONVERT_TO_INVOICE") {
    const [pDet, pConvFac, pFacNueva] = await Promise.all([
      getScreenPermissions("COTIZACIONES_DETALLE", actor.usuario_id),
      getScreenPermissions("COTIZACIONES_CONVERTIR_FACTURA", actor.usuario_id),
      getScreenPermissions("FACTURACION_NUEVA", actor.usuario_id),
    ]);
    if (!pDet.puede_ver || !pConvFac.puede_ver || !pConvFac.puede_crear) {
      throw new QuoteError(
        "FORBIDDEN",
        "Tu rol no tiene autorización para convertir cotizaciones en facturas.",
        403
      );
    }
    if (!pFacNueva.puede_ver || !pFacNueva.puede_crear) {
      throw new QuoteError(
        "FORBIDDEN",
        "Tu rol no posee permiso en Facturación (FACTURACION_NUEVA) para emitir la factura destino.",
        403
      );
    }
    return;
  }

  if (operation === "CONVERT_TO_WORK_ORDER") {
    const [pDet, pConvOt, pTallerOrd] = await Promise.all([
      getScreenPermissions("COTIZACIONES_DETALLE", actor.usuario_id),
      getScreenPermissions("COTIZACIONES_CONVERTIR_ORDEN", actor.usuario_id),
      getScreenPermissions("TALLER_ORDENES", actor.usuario_id),
    ]);
    if (!pDet.puede_ver || !pConvOt.puede_ver || !pConvOt.puede_crear) {
      throw new QuoteError(
        "FORBIDDEN",
        "Tu rol no tiene autorización para convertir cotizaciones en órdenes de trabajo.",
        403
      );
    }
    if (!pTallerOrd.puede_ver || !pTallerOrd.puede_crear) {
      throw new QuoteError(
        "FORBIDDEN",
        "Tu rol no posee permiso en Taller (TALLER_ORDENES) para generar la orden de trabajo destino.",
        403
      );
    }
  }
}

export async function authorizeQuoteConversionOperation(
  operation: QuoteConversionOperation,
  requestedEmpresaId?: number
): Promise<QuoteActorContext> {
  const actor = await authorizeQuoteOperation("VIEW_DETAIL", requestedEmpresaId);
  await checkConversionAuthorizationForActor(actor, operation);
  return actor;
}

export async function getQuoteConversionCapabilitiesForUser(
  usuarioId: number
): Promise<QuoteConversionCapabilitiesDto> {
  const infra = await checkConversionInfraReady();
  const [pFacNueva, pFacHist, pTallerOrd] = await Promise.all([
    getScreenPermissions("FACTURACION_NUEVA", usuarioId),
    getScreenPermissions("FACTURACION_HISTORIAL", usuarioId),
    getScreenPermissions("TALLER_ORDENES", usuarioId),
  ]);

  const canViewTargetBilling = Boolean(pFacNueva.puede_ver || pFacHist.puede_ver);
  const canViewTargetWorkshop = Boolean(pTallerOrd.puede_ver);

  if (!infra.ready) {
    return {
      conversionInfraReady: false,
      canConvertToInvoice: false,
      canConvertToWorkOrder: false,
      canViewTargetBilling,
      canViewTargetWorkshop,
    };
  }

  const [pDet, pConvFac, pConvOt] = await Promise.all([
    getScreenPermissions("COTIZACIONES_DETALLE", usuarioId),
    getScreenPermissions("COTIZACIONES_CONVERTIR_FACTURA", usuarioId),
    getScreenPermissions("COTIZACIONES_CONVERTIR_ORDEN", usuarioId),
  ]);

  return {
    conversionInfraReady: true,
    canConvertToInvoice: Boolean(
      pDet.puede_ver &&
        pConvFac.puede_ver &&
        pConvFac.puede_crear &&
        pFacNueva.puede_ver &&
        pFacNueva.puede_crear
    ),
    canConvertToWorkOrder: Boolean(
      pDet.puede_ver &&
        pConvOt.puede_ver &&
        pConvOt.puede_crear &&
        pTallerOrd.puede_ver &&
        pTallerOrd.puede_crear
    ),
    canViewTargetBilling,
    canViewTargetWorkshop,
  };
}
