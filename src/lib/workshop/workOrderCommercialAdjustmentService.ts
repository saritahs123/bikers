/* eslint-disable @typescript-eslint/no-explicit-any */
import { PoolClient } from "pg";
import { getPool, query } from "@/lib/db";
import { getWorkshopSession, getScreenPermissions } from "@/lib/workshop-session";
import { recalculateWorkOrderTotals, QueryExecutor } from "@/lib/workshop/recalculateWorkOrderTotals";
import {
  reserveProductsForNewWorkOrder,
  WorkshopReservationError,
} from "@/lib/workshop/workshopInventoryReservationService";
import {
  MAX_NUMERIC_10_2_SCALED,
  parseDecimalToScale2Exact,
  roundBigIntHalfAwayFromZero,
  scaled2ToSafeNumber,
} from "@/lib/quotes/quoteMonetary";
import { extractClientInfo, recordUserActivity, recordUserAudit } from "@/lib/auditLogger";

export interface AdjustmentInfraStatus {
  ready: boolean;
  rbacReady: boolean;
  schema054Ready: boolean;
  schema057Ready: boolean;
  missingItems: string[];
}

export class WorkOrderCommercialAdjustmentError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "WorkOrderCommercialAdjustmentError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface AdjustmentLineInput {
  tipo_linea: "SERVICIO" | "PRODUCTO";
  linea_id: number;
  cantidad_nueva: number | string;
  motivo_linea?: string | null;
}

export interface AdjustmentSubstitutionInput {
  orden_servicio_id?: number | null;
  producto_id: number;
  almacen_id?: number | null;
  cantidad: number | string;
  observacion?: string | null;
}

export interface ExecuteWorkOrderAdjustmentParams {
  ordenTrabajoId: number;
  empresaId: number;
  usuarioId: number;
  motivo: string;
  ajustes: AdjustmentLineInput[];
  sustitucion?: AdjustmentSubstitutionInput | null;
  req?: Request;
}

export interface AdjustmentHistoryItem {
  ajuste_comercial_id: number;
  orden_trabajo_id: number;
  cotizacion_id: number;
  cotizacion_detalle_id: number;
  tipo_linea: "SERVICIO" | "PRODUCTO";
  orden_servicio_id: number | null;
  orden_producto_id: number | null;
  linea_codigo: string;
  linea_descripcion: string;
  tipo_ajuste: "EXCLUSION_TOTAL" | "EXCLUSION_PARCIAL" | "RESTAURACION_ALCANCE";
  cantidad_cotizada: number;
  cantidad_anterior: number;
  cantidad_nueva: number;
  delta_cantidad: number;
  reserva_liberada: number;
  importe_original_cotizado: number;
  importe_anterior: number;
  importe_ajustado: number;
  motivo: string;
  usuario_autorizacion_id: number;
  usuario_autorizacion_nombre: string;
  fecha_ajuste: string;
  metadatos: Record<string, unknown> | null;
}

export interface WorkOrderCommercialComparativeSummary {
  es_orden_cotizada: boolean;
  cotizacion_id: number | null;
  codigo_cotizacion: string | null;
  porciento_impuesto: number;
  cotizacion_base_imponible_original: number;
  cotizacion_impuesto_original: number;
  cotizacion_total_original: number;
  importe_original_cotizado_lineas: number;
  ajustes_autorizados_neto: number;
  conceptos_cotizados_alcance_vigente: number;
  conceptos_cotizados_ejecutados_facturables: number;
  productos_cotizados_pendientes_consumo: number;
  conceptos_adicionales_vigentes: number;
  conceptos_adicionales_facturables: number;
  descuentos_cotizados_originales: number;
  descuentos_vigentes: number;
  subtotal_vigente_sin_impuesto: number;
  impuesto_vigente: number;
  total_orden_vigente: number;
  subtotal_facturable_actual: number;
  impuesto_facturable_actual: number;
  total_final_a_facturar: number;
  lineas_cotizadas_totales: number;
  lineas_cotizadas_excluidas: number;
  lineas_cotizadas_parciales: number;
  lineas_adicionales_activas: number;
  sin_conceptos_en_alcance: boolean;
  sin_conceptos_facturables: boolean;
  tratamiento_comercial_requerido: string | null;
}

export interface WorkOrderCommercialOverview {
  infra_ready: boolean;
  rbac_ajustar_comercial: boolean;
  puede_ajustar_comercial: boolean;
  bloqueo_ajuste_motivo: string | null;
  resumen_comparativo: WorkOrderCommercialComparativeSummary | null;
  historial_ajustes: AdjustmentHistoryItem[];
}

const REQUIRED_054_COLS: Array<{ table: string; column: string }> = [
  { table: "ordenes_trabajo", column: "origen_cotizacion_id" },
  { table: "ordenes_trabajo", column: "cotizacion_codigo" },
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

const REQUIRED_057_COLS: Array<{ table: string; column: string }> = [
  { table: "orden_servicios", column: "excluida_alcance" },
  { table: "orden_servicios", column: "cantidad_ajustada" },
  { table: "orden_servicios", column: "descuento_manual_ajustado" },
  { table: "orden_servicios", column: "descuento_nivel_ajustado" },
  { table: "orden_servicios", column: "motivo_ajuste_cotizacion" },
  { table: "orden_servicios", column: "usuario_ajuste_id" },
  { table: "orden_servicios", column: "fecha_ajuste" },
  { table: "orden_productos", column: "excluida_alcance" },
  { table: "orden_productos", column: "cantidad_ajustada" },
  { table: "orden_productos", column: "descuento_manual_ajustado" },
  { table: "orden_productos", column: "descuento_nivel_ajustado" },
  { table: "orden_productos", column: "motivo_ajuste_cotizacion" },
  { table: "orden_productos", column: "usuario_ajuste_id" },
  { table: "orden_productos", column: "fecha_ajuste" },
];

async function execRows<T = Record<string, any>>(
  executor: QueryExecutor | null | undefined,
  sql: string,
  params?: unknown[]
): Promise<T[]> {
  if (executor) {
    const res = await executor.query(sql, params);
    return (Array.isArray(res) ? res : res?.rows || []) as T[];
  }
  return query<T>(sql, params);
}

/**
 * Verifies dynamically whether migrations 054 and proposal 057 (RBAC, audit table, columns)
 * are installed in the active database. Returns fail-closed when 057 is not installed (e.g. bikers_dbtest).
 */
export async function checkWorkOrderAdjustmentInfraReady(
  executor?: QueryExecutor | null
): Promise<AdjustmentInfraStatus> {
  const missingItems: string[] = [];

  const rbacRows = await execRows<{ codigo: string }>(
    executor,
    `SELECT UPPER(codigo) AS codigo
     FROM admin.pantalla_sistema
     WHERE UPPER(codigo) = 'TALLER_AJUSTE_COMERCIAL'
       AND activo = true
     LIMIT 1`
  );
  const rbacReady = rbacRows.length > 0;
  if (!rbacReady) {
    missingItems.push("RBAC:TALLER_AJUSTE_COMERCIAL");
  }

  const regRows = await execRows<{ oid: string | null }>(
    executor,
    `SELECT to_regclass('admin.orden_trabajo_ajuste_comercial')::text AS oid`
  );
  const hasAuditTable = Boolean(regRows[0]?.oid);
  if (!hasAuditTable) {
    missingItems.push("TABLE:admin.orden_trabajo_ajuste_comercial");
  }

  const colRows = await execRows<{ table_name: string; column_name: string }>(
    executor,
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = 'admin'
       AND table_name IN ('ordenes_trabajo', 'orden_servicios', 'orden_productos')`
  );
  const colSet = new Set(colRows.map((r) => `${r.table_name}.${r.column_name}`));

  let missing054 = 0;
  for (const c of REQUIRED_054_COLS) {
    const key = `${c.table}.${c.column}`;
    if (!colSet.has(key)) {
      missingItems.push(`COLUMN_054:${key}`);
      missing054++;
    }
  }

  let missing057 = 0;
  for (const c of REQUIRED_057_COLS) {
    const key = `${c.table}.${c.column}`;
    if (!colSet.has(key)) {
      missingItems.push(`COLUMN_057:${key}`);
      missing057++;
    }
  }

  const schema054Ready = missing054 === 0;
  const schema057Ready = hasAuditTable && missing057 === 0;

  return {
    ready: rbacReady && schema054Ready && schema057Ready,
    rbacReady,
    schema054Ready,
    schema057Ready,
    missingItems,
  };
}

export async function canUserAdjustWorkOrderCommercial(
  usuarioId: number,
  executor?: QueryExecutor | null
): Promise<{ infraReady: boolean; rbacAllowed: boolean }> {
  const infra = await checkWorkOrderAdjustmentInfraReady(executor);
  if (!infra.ready) {
    return { infraReady: false, rbacAllowed: false };
  }
  const [pTaller, pAjuste] = await Promise.all([
    getScreenPermissions("TALLER_ORDENES", usuarioId),
    getScreenPermissions("TALLER_AJUSTE_COMERCIAL", usuarioId),
  ]);
  const rbacAllowed = Boolean(
    pTaller.puede_ver &&
      pTaller.puede_editar &&
      pAjuste.puede_ver &&
      (pAjuste.puede_editar || pAjuste.puede_aprobar)
  );
  return { infraReady: true, rbacAllowed };
}

export async function authorizeWorkOrderAdjustmentRequest(
  requireWrite: boolean,
  executor?: QueryExecutor | null
) {
  const session = await getWorkshopSession();
  if (!session || !session.usuario_id) {
    throw new WorkOrderCommercialAdjustmentError(
      "UNAUTHORIZED",
      "Sesión inválida o expirada.",
      401
    );
  }

  const pTaller = await getScreenPermissions("TALLER_ORDENES", session.usuario_id);
  if (!pTaller.puede_ver || (requireWrite && !pTaller.puede_editar)) {
    throw new WorkOrderCommercialAdjustmentError(
      "FORBIDDEN",
      "No tienes permisos suficientes en el módulo de Taller.",
      403
    );
  }

  if (requireWrite) {
    const infra = await checkWorkOrderAdjustmentInfraReady(executor);
    if (!infra.ready) {
      throw new WorkOrderCommercialAdjustmentError(
        "ADJUSTMENT_INFRA_NOT_READY",
        "La infraestructura de ajustes comerciales supervisados (propuesta 057) no está habilitada en la base de datos activa.",
        503,
        { missingItems: infra.missingItems }
      );
    }

    const pAjuste = await getScreenPermissions("TALLER_AJUSTE_COMERCIAL", session.usuario_id);
    if (!pAjuste.puede_ver || !(pAjuste.puede_editar || pAjuste.puede_aprobar)) {
      throw new WorkOrderCommercialAdjustmentError(
        "FORBIDDEN",
        "Tu rol no cuenta con autorización RBAC (TALLER_AJUSTE_COMERCIAL) para ajustar conceptos cotizados.",
        403
      );
    }
  }

  return session;
}

function calcTaxAndTotalFromNet(
  netScaled2: bigint,
  porcientoImpuestoScaled2: bigint
): { net: number; impuesto: number; total: number } {
  const taxScaled2 =
    porcientoImpuestoScaled2 > BigInt(0) && netScaled2 > BigInt(0)
      ? roundBigIntHalfAwayFromZero(netScaled2 * porcientoImpuestoScaled2, BigInt(10000))
      : BigInt(0);
  return {
    net: scaled2ToSafeNumber(netScaled2, "subtotal_neto"),
    impuesto: scaled2ToSafeNumber(taxScaled2, "impuesto"),
    total: scaled2ToSafeNumber(netScaled2 + taxScaled2, "total_final"),
  };
}

/**
 * Computes comparative financial breakdown and immutable adjustment history for a Work Order.
 */
export async function getWorkOrderCommercialOverview(
  executor: QueryExecutor | null,
  ordenTrabajoId: number,
  empresaId: number,
  usuarioId?: number
): Promise<WorkOrderCommercialOverview> {
  const infra = await checkWorkOrderAdjustmentInfraReady(executor);
  let rbacAllowed = false;
  if (infra.ready && usuarioId) {
    const [pTaller, pAjuste] = await Promise.all([
      getScreenPermissions("TALLER_ORDENES", usuarioId),
      getScreenPermissions("TALLER_AJUSTE_COMERCIAL", usuarioId),
    ]);
    rbacAllowed = Boolean(
      pTaller.puede_ver &&
        pTaller.puede_editar &&
        pAjuste.puede_ver &&
        (pAjuste.puede_editar || pAjuste.puede_aprobar)
    );
  }

  if (!infra.schema054Ready) {
    return {
      infra_ready: false,
      rbac_ajustar_comercial: false,
      puede_ajustar_comercial: false,
      bloqueo_ajuste_motivo: "Infraestructura 054/057 no habilitada en esta base de datos.",
      resumen_comparativo: null,
      historial_ajustes: [],
    };
  }

  const otRows = await execRows<any>(
    executor,
    `SELECT
       ot.orden_trabajo_id,
       ot.origen_cotizacion_id,
       ot.cotizacion_codigo,
       COALESCE(ot.porciento_impuesto_cotizado, 0)::numeric AS porciento_impuesto_cotizado,
       COALESCE(ot.facturado, false) OR EXISTS (
         SELECT 1 FROM admin.facturas f
         WHERE f.orden_trabajo_id = ot.orden_trabajo_id
           AND f.empresa_id = c.empresa_id
           AND f.estado <> 'ANULADA'
       ) AS tiene_factura_activa,
       UPPER(COALESCE(eot.codigo, '')) AS estado_codigo,
       cot.base_imponible AS cot_base_imponible,
       cot.impuesto_total AS cot_impuesto_total,
       cot.total AS cot_total
     FROM admin.ordenes_trabajo ot
     JOIN admin.clientes c ON c.cliente_id = ot.cliente_id
     LEFT JOIN admin.estado_orden_trabajo eot ON eot.estado_orden_id = ot.estado_orden_id
     LEFT JOIN admin.cotizaciones cot ON cot.cotizacion_id = ot.origen_cotizacion_id AND cot.empresa_id = c.empresa_id
     WHERE ot.orden_trabajo_id = $1
       AND c.empresa_id = $2
       AND ot.activo = true
     LIMIT 1`,
    [ordenTrabajoId, empresaId]
  );

  if (otRows.length === 0) {
    throw new WorkOrderCommercialAdjustmentError("NOT_FOUND", "Orden de trabajo no encontrada.", 404);
  }

  const ot = otRows[0];
  if (!ot.origen_cotizacion_id) {
    return {
      infra_ready: infra.ready,
      rbac_ajustar_comercial: rbacAllowed,
      puede_ajustar_comercial: false,
      bloqueo_ajuste_motivo: "Esta orden de trabajo no proviene de una cotización.",
      resumen_comparativo: null,
      historial_ajustes: [],
    };
  }

  let bloqueoAjusteMotivo: string | null = null;
  if (!infra.ready) {
    bloqueoAjusteMotivo = "La migración 057 no está aplicada en la base de datos activa.";
  } else if (ot.tiene_factura_activa || ot.estado_codigo === "ENTREGADA") {
    bloqueoAjusteMotivo =
      "La orden ya se encuentra facturada o entregada. Cualquier variación posterior debe gestionarse mediante el procedimiento comercial/administrativo sobre la factura.";
  } else if (!rbacAllowed) {
    bloqueoAjusteMotivo =
      "Tu rol no posee permiso TALLER_AJUSTE_COMERCIAL para ajustar conceptos cotizados.";
  }

  const has057Cols = infra.schema057Ready;
  const srvRows = await execRows<any>(
    executor,
    `SELECT
       os.orden_servicio_id,
       COALESCE(os.origen_cotizacion, false) AS origen_cotizacion,
       COALESCE(os.cantidad, 1)::numeric AS cantidad,
       COALESCE(os.precio_unitario, 0)::numeric AS precio_unitario,
       COALESCE(os.valor_descuento, 0)::numeric AS valor_descuento,
       COALESCE(os.subtotal, 0)::numeric AS subtotal,
       COALESCE(os.cantidad_cotizada, os.cantidad, 1)::numeric AS cantidad_cotizada,
       COALESCE(os.precio_unitario_cotizado, os.precio_unitario, 0)::numeric AS precio_unitario_cotizado,
       COALESCE(os.descuento_manual_cotizado, 0)::numeric AS descuento_manual_cotizado,
       COALESCE(os.descuento_nivel_cotizado, 0)::numeric AS descuento_nivel_cotizado
       ${has057Cols ? `, COALESCE(os.excluida_alcance, false) AS excluida_alcance, os.cantidad_ajustada` : `, false AS excluida_alcance, NULL::numeric AS cantidad_ajustada`}
     FROM admin.orden_servicios os
     WHERE os.orden_trabajo_id = $1
       AND (os.activo IS DISTINCT FROM false)`,
    [ordenTrabajoId]
  );

  const laborRows = await execRows<any>(
    executor,
    `SELECT COALESCE(mo.costo_total, 0)::numeric AS costo_total
     FROM admin.orden_servicio_mano_obra mo
     JOIN admin.orden_servicios os ON os.orden_servicio_id = mo.orden_servicio_id
     WHERE os.orden_trabajo_id = $1
       AND (os.activo IS DISTINCT FROM false)
       ${has057Cols ? `AND COALESCE(os.excluida_alcance, false) = false` : ``}
       AND (mo.activo IS DISTINCT FROM false)
       AND mo.detalle_mano_obra IS NOT NULL
       AND BTRIM(mo.detalle_mano_obra) <> ''`,
    [ordenTrabajoId]
  );

  const prodRows = await execRows<any>(
    executor,
    `SELECT
       op.orden_producto_id,
       COALESCE(op.origen_cotizacion, false) AS origen_cotizacion,
       COALESCE(op.utilizado, false) AS utilizado,
       COALESCE(op.cantidad, 1)::numeric AS cantidad,
       COALESCE(op.precio_unitario, 0)::numeric AS precio_unitario,
       COALESCE(op.valor_descuento, 0)::numeric AS valor_descuento,
       COALESCE(op.subtotal, 0)::numeric AS subtotal,
       COALESCE(op.cantidad_cotizada, op.cantidad, 1)::numeric AS cantidad_cotizada,
       COALESCE(op.precio_unitario_cotizado, op.precio_unitario, 0)::numeric AS precio_unitario_cotizado,
       COALESCE(op.descuento_manual_cotizado, 0)::numeric AS descuento_manual_cotizado,
       COALESCE(op.descuento_nivel_cotizado, 0)::numeric AS descuento_nivel_cotizado
       ${has057Cols ? `, COALESCE(op.excluida_alcance, false) AS excluida_alcance, op.cantidad_ajustada` : `, false AS excluida_alcance, NULL::numeric AS cantidad_ajustada`}
     FROM admin.orden_productos op
     WHERE op.orden_trabajo_id = $1`,
    [ordenTrabajoId]
  );

  let importeOrigCotScaled = BigInt(0);
  let descCotOrigScaled = BigInt(0);
  let cotAlcanceVigScaled = BigInt(0);
  let cotEjecFactScaled = BigInt(0);
  let cotPendConsumScaled = BigInt(0);
  let adicVigScaled = BigInt(0);
  let adicFactScaled = BigInt(0);
  let descVigScaled = BigInt(0);

  let lineasCotTotales = 0;
  let lineasCotExcluidas = 0;
  let lineasCotParciales = 0;
  let lineasAdicActivas = 0;
  let conceptosEnAlcanceCount = 0;
  let conceptosFacturablesCount = 0;

  for (const s of srvRows) {
    const subScaled = parseDecimalToScale2Exact(s.subtotal ?? 0, "srv.subtotal");
    const descScaled = parseDecimalToScale2Exact(s.valor_descuento ?? 0, "srv.descuento");
    const isQuoted = Boolean(s.origen_cotizacion);
    const isExcluded = Boolean(s.excluida_alcance);

    if (isQuoted) {
      lineasCotTotales++;
      const cCot = parseDecimalToScale2Exact(s.cantidad_cotizada ?? 0, "srv.cantidad_cotizada");
      const pCot = parseDecimalToScale2Exact(s.precio_unitario_cotizado ?? 0, "srv.precio_cotizado");
      const dmCot = parseDecimalToScale2Exact(s.descuento_manual_cotizado ?? 0, "srv.dm_cot");
      const dnCot = parseDecimalToScale2Exact(s.descuento_nivel_cotizado ?? 0, "srv.dn_cot");
      const brutoOrig = roundBigIntHalfAwayFromZero(cCot * pCot, BigInt(100));
      const dOrig = dmCot + dnCot;
      const netOrig = brutoOrig >= dOrig ? brutoOrig - dOrig : BigInt(0);
      importeOrigCotScaled += netOrig;
      descCotOrigScaled += dOrig;

      if (isExcluded) {
        lineasCotExcluidas++;
      } else {
        if (s.cantidad_ajustada != null) lineasCotParciales++;
        cotAlcanceVigScaled += subScaled;
        cotEjecFactScaled += subScaled;
        descVigScaled += descScaled;
        conceptosEnAlcanceCount++;
        conceptosFacturablesCount++;
      }
    } else if (!isExcluded) {
      lineasAdicActivas++;
      adicVigScaled += subScaled;
      adicFactScaled += subScaled;
      descVigScaled += descScaled;
      conceptosEnAlcanceCount++;
      conceptosFacturablesCount++;
    }
  }

  for (const l of laborRows) {
    const costScaled = parseDecimalToScale2Exact(l.costo_total ?? 0, "mano_obra.costo_total");
    if (costScaled > BigInt(0)) {
      lineasAdicActivas++;
      adicVigScaled += costScaled;
      adicFactScaled += costScaled;
      conceptosEnAlcanceCount++;
      conceptosFacturablesCount++;
    }
  }

  for (const p of prodRows) {
    const subScaled = parseDecimalToScale2Exact(p.subtotal ?? 0, "prod.subtotal");
    const descScaled = parseDecimalToScale2Exact(p.valor_descuento ?? 0, "prod.descuento");
    const isQuoted = Boolean(p.origen_cotizacion);
    const isExcluded = Boolean(p.excluida_alcance);
    const isUsed = Boolean(p.utilizado);

    if (isQuoted) {
      lineasCotTotales++;
      const cCot = parseDecimalToScale2Exact(p.cantidad_cotizada ?? 0, "prod.cantidad_cotizada");
      const pCot = parseDecimalToScale2Exact(p.precio_unitario_cotizado ?? 0, "prod.precio_cotizado");
      const dmCot = parseDecimalToScale2Exact(p.descuento_manual_cotizado ?? 0, "prod.dm_cot");
      const dnCot = parseDecimalToScale2Exact(p.descuento_nivel_cotizado ?? 0, "prod.dn_cot");
      const brutoOrig = roundBigIntHalfAwayFromZero(cCot * pCot, BigInt(100));
      const dOrig = dmCot + dnCot;
      const netOrig = brutoOrig >= dOrig ? brutoOrig - dOrig : BigInt(0);
      importeOrigCotScaled += netOrig;
      descCotOrigScaled += dOrig;

      if (isExcluded) {
        lineasCotExcluidas++;
      } else {
        if (p.cantidad_ajustada != null) lineasCotParciales++;
        cotAlcanceVigScaled += subScaled;
        descVigScaled += descScaled;
        conceptosEnAlcanceCount++;
        if (isUsed) {
          cotEjecFactScaled += subScaled;
          conceptosFacturablesCount++;
        } else {
          cotPendConsumScaled += subScaled;
        }
      }
    } else if (!isExcluded) {
      lineasAdicActivas++;
      adicVigScaled += subScaled;
      descVigScaled += descScaled;
      conceptosEnAlcanceCount++;
      if (isUsed) {
        adicFactScaled += subScaled;
        conceptosFacturablesCount++;
      }
    }
  }

  const porcImpScaled = parseDecimalToScale2Exact(
    ot.porciento_impuesto_cotizado ?? 0,
    "porciento_impuesto_cotizado"
  );
  const subVigScaled = cotAlcanceVigScaled + adicVigScaled;
  const vigTotals = calcTaxAndTotalFromNet(subVigScaled, porcImpScaled);
  const subFactScaled = cotEjecFactScaled + adicFactScaled;
  const factTotals = calcTaxAndTotalFromNet(subFactScaled, porcImpScaled);

  const ajustesNetoScaled = cotAlcanceVigScaled - importeOrigCotScaled;
  const sinConceptosEnAlcance = conceptosEnAlcanceCount === 0;
  const sinConceptosFacturables = conceptosFacturablesCount === 0;
  const tratamientoMsg =
    sinConceptosEnAlcance || (sinConceptosFacturables && cotPendConsumScaled === BigInt(0))
      ? "Todos los conceptos cotizados fueron excluidos del alcance y no existen conceptos adicionales ejecutados facturables. Registre un concepto adicional o gestione el cierre comercial sin facturación."
      : sinConceptosFacturables && cotPendConsumScaled > BigInt(0)
        ? "Existen repuestos en alcance pendientes de consumo pero aún no hay conceptos consumidos o servicios activos para facturar."
        : null;

  let historial: AdjustmentHistoryItem[] = [];
  if (infra.schema057Ready) {
    const histRows = await execRows<any>(
      executor,
      `SELECT
         ac.ajuste_comercial_id,
         ac.orden_trabajo_id,
         ac.cotizacion_id,
         ac.cotizacion_detalle_id,
         ac.tipo_linea,
         ac.orden_servicio_id,
         ac.orden_producto_id,
         ac.tipo_ajuste,
         ac.cantidad_cotizada,
         ac.cantidad_anterior,
         ac.cantidad_nueva,
         ac.delta_cantidad,
         ac.reserva_liberada,
         ac.importe_original_cotizado,
         ac.importe_anterior,
         ac.importe_ajustado,
         ac.motivo,
         ac.usuario_autorizacion_id,
         ac.fecha_ajuste,
         ac.metadatos,
         COALESCE(cd.codigo, os.codigo_servicio, pr.codigo_producto, ('#' || COALESCE(ac.orden_servicio_id, ac.orden_producto_id)::text)) AS linea_codigo,
         COALESCE(cd.descripcion, ts.nombre, pr.nombre, 'Línea cotizada') AS linea_descripcion,
         COALESCE(
           NULLIF(TRIM(CONCAT_WS(' ', ui.nombre, ui.apellido)), ''),
           ui.correo_electronico,
           ('Usuario #' || ac.usuario_autorizacion_id::text)
         ) AS usuario_autorizacion_nombre
       FROM admin.orden_trabajo_ajuste_comercial ac
       LEFT JOIN admin.cotizacion_detalle cd ON cd.cotizacion_detalle_id = ac.cotizacion_detalle_id
       LEFT JOIN admin.orden_servicios os ON os.orden_servicio_id = ac.orden_servicio_id
       LEFT JOIN admin.tipo_servicio ts ON ts.tipo_servicio_id = os.tipo_servicio_id
       LEFT JOIN admin.orden_productos op ON op.orden_producto_id = ac.orden_producto_id
       LEFT JOIN admin.productos pr ON pr.producto_id = op.producto_id
       LEFT JOIN admin.usuario u ON u.usuario_id = ac.usuario_autorizacion_id
       LEFT JOIN admin.usuario_identidad ui ON ui.usuario_id = u.usuario_id
       WHERE ac.orden_trabajo_id = $1
         AND ac.empresa_id = $2
       ORDER BY ac.fecha_ajuste DESC, ac.ajuste_comercial_id DESC`,
      [ordenTrabajoId, empresaId]
    );

    historial = histRows.map((h) => ({
      ajuste_comercial_id: Number(h.ajuste_comercial_id),
      orden_trabajo_id: Number(h.orden_trabajo_id),
      cotizacion_id: Number(h.cotizacion_id),
      cotizacion_detalle_id: Number(h.cotizacion_detalle_id),
      tipo_linea: h.tipo_linea,
      orden_servicio_id: h.orden_servicio_id != null ? Number(h.orden_servicio_id) : null,
      orden_producto_id: h.orden_producto_id != null ? Number(h.orden_producto_id) : null,
      linea_codigo: String(h.linea_codigo || ""),
      linea_descripcion: String(h.linea_descripcion || ""),
      tipo_ajuste: h.tipo_ajuste,
      cantidad_cotizada: Number(h.cantidad_cotizada),
      cantidad_anterior: Number(h.cantidad_anterior),
      cantidad_nueva: Number(h.cantidad_nueva),
      delta_cantidad: Number(h.delta_cantidad),
      reserva_liberada: Number(h.reserva_liberada),
      importe_original_cotizado: Number(h.importe_original_cotizado),
      importe_anterior: Number(h.importe_anterior),
      importe_ajustado: Number(h.importe_ajustado),
      motivo: String(h.motivo || ""),
      usuario_autorizacion_id: Number(h.usuario_autorizacion_id),
      usuario_autorizacion_nombre: String(h.usuario_autorizacion_nombre || ""),
      fecha_ajuste: h.fecha_ajuste instanceof Date ? h.fecha_ajuste.toISOString() : String(h.fecha_ajuste),
      metadatos: h.metadatos && typeof h.metadatos === "object" ? h.metadatos : null,
    }));
  }

  return {
    infra_ready: infra.ready,
    rbac_ajustar_comercial: rbacAllowed,
    puede_ajustar_comercial: infra.ready && rbacAllowed && bloqueoAjusteMotivo === null,
    bloqueo_ajuste_motivo: bloqueoAjusteMotivo,
    resumen_comparativo: {
      es_orden_cotizada: true,
      cotizacion_id: Number(ot.origen_cotizacion_id),
      codigo_cotizacion: ot.cotizacion_codigo ? String(ot.cotizacion_codigo) : null,
      porciento_impuesto: Number(ot.porciento_impuesto_cotizado || 0),
      cotizacion_base_imponible_original: Number(ot.cot_base_imponible || 0),
      cotizacion_impuesto_original: Number(ot.cot_impuesto_total || 0),
      cotizacion_total_original: Number(ot.cot_total || 0),
      importe_original_cotizado_lineas: scaled2ToSafeNumber(importeOrigCotScaled, "orig_lineas"),
      ajustes_autorizados_neto:
        ajustesNetoScaled < BigInt(0)
          ? -scaled2ToSafeNumber(-ajustesNetoScaled, "ajustes_neto")
          : scaled2ToSafeNumber(ajustesNetoScaled, "ajustes_neto"),
      conceptos_cotizados_alcance_vigente: scaled2ToSafeNumber(cotAlcanceVigScaled, "cot_alcance"),
      conceptos_cotizados_ejecutados_facturables: scaled2ToSafeNumber(cotEjecFactScaled, "cot_ejec"),
      productos_cotizados_pendientes_consumo: scaled2ToSafeNumber(cotPendConsumScaled, "cot_pend"),
      conceptos_adicionales_vigentes: scaled2ToSafeNumber(adicVigScaled, "adic_vig"),
      conceptos_adicionales_facturables: scaled2ToSafeNumber(adicFactScaled, "adic_fact"),
      descuentos_cotizados_originales: scaled2ToSafeNumber(descCotOrigScaled, "desc_orig"),
      descuentos_vigentes: scaled2ToSafeNumber(descVigScaled, "desc_vig"),
      subtotal_vigente_sin_impuesto: vigTotals.net,
      impuesto_vigente: vigTotals.impuesto,
      total_orden_vigente: vigTotals.total,
      subtotal_facturable_actual: factTotals.net,
      impuesto_facturable_actual: factTotals.impuesto,
      total_final_a_facturar: factTotals.total,
      lineas_cotizadas_totales: lineasCotTotales,
      lineas_cotizadas_excluidas: lineasCotExcluidas,
      lineas_cotizadas_parciales: lineasCotParciales,
      lineas_adicionales_activas: lineasAdicActivas,
      sin_conceptos_en_alcance: sinConceptosEnAlcance,
      sin_conceptos_facturables: sinConceptosFacturables,
      tratamiento_comercial_requerido: tratamientoMsg,
    },
    historial_ajustes: historial,
  };
}

/**
 * Executes supervised commercial scope adjustments atomically within a single PostgreSQL transaction:
 * - Preserves original quote and *_cotizado columns 100% intact.
 * - Blocks adjustments on already invoiced/delivered orders or consumed spare parts.
 * - Releases/restores inventory reservations deterministically.
 * - Supports optional atomic spare-part substitution via reserveProductsForNewWorkOrder.
 * - Records append-only commercial adjustment logs and user security audit trail.
 */
export async function executeWorkOrderCommercialAdjustment(
  params: ExecuteWorkOrderAdjustmentParams
) {
  const motivoPrincipal = String(params.motivo || "").trim();
  if (motivoPrincipal.length < 5 || motivoPrincipal.length > 1000) {
    throw new WorkOrderCommercialAdjustmentError(
      "MOTIVO_INVALIDO",
      "El motivo del ajuste comercial supervisado es obligatorio (entre 5 y 1000 caracteres).",
      400
    );
  }

  if (!Array.isArray(params.ajustes) || params.ajustes.length === 0) {
    throw new WorkOrderCommercialAdjustmentError(
      "AJUSTES_REQUERIDOS",
      "Debe seleccionar al menos un servicio o repuesto cotizado para ajustar.",
      400
    );
  }

  const seenKeys = new Set<string>();
  const normalizedAjustes = params.ajustes.map((a, idx) => {
    const tipo = String(a?.tipo_linea || "").toUpperCase();
    if (tipo !== "SERVICIO" && tipo !== "PRODUCTO") {
      throw new WorkOrderCommercialAdjustmentError(
        "TIPO_LINEA_INVALIDO",
        `Tipo de línea inválido en posición ${idx + 1}.`,
        400
      );
    }
    const lineaId = Number(a?.linea_id);
    if (!Number.isSafeInteger(lineaId) || lineaId <= 0) {
      throw new WorkOrderCommercialAdjustmentError(
        "LINEA_INVALIDA",
        `Identificador de línea inválido en posición ${idx + 1}.`,
        400
      );
    }
    const key = `${tipo}:${lineaId}`;
    if (seenKeys.has(key)) {
      throw new WorkOrderCommercialAdjustmentError(
        "LINEA_DUPLICADA",
        `La línea ${key} aparece duplicada en la solicitud de ajuste.`,
        400
      );
    }
    seenKeys.add(key);

    if (a.cantidad_nueva === undefined || a.cantidad_nueva === null || String(a.cantidad_nueva).trim() === "") {
      throw new WorkOrderCommercialAdjustmentError(
        "CANTIDAD_INVALIDA",
        `La nueva cantidad para ${key} es obligatoria.`,
        400
      );
    }
    let cantNuevaScaled: bigint;
    try {
      cantNuevaScaled = parseDecimalToScale2Exact(
        a.cantidad_nueva as string | number,
        `cantidad_nueva (${key})`,
        MAX_NUMERIC_10_2_SCALED
      );
    } catch (err: any) {
      throw new WorkOrderCommercialAdjustmentError(
        err?.code || "CANTIDAD_INVALIDA",
        err?.message || `Cantidad inválida para ${key}.`,
        err?.statusCode || 422
      );
    }

    const lineReason = a.motivo_linea ? String(a.motivo_linea).trim() : "";
    if (lineReason && (lineReason.length < 5 || lineReason.length > 1000)) {
      throw new WorkOrderCommercialAdjustmentError(
        "MOTIVO_INVALIDO",
        `El motivo específico para ${key} debe tener entre 5 y 1000 caracteres.`,
        400
      );
    }

    return {
      tipo_linea: tipo as "SERVICIO" | "PRODUCTO",
      linea_id: lineaId,
      cantidadNuevaScaled: cantNuevaScaled,
      motivo: lineReason || motivoPrincipal,
    };
  });

  // Deterministic processing order to eliminate intra-order lock inversion
  normalizedAjustes.sort((x, y) => {
    if (x.tipo_linea !== y.tipo_linea) return x.tipo_linea < y.tipo_linea ? -1 : 1;
    return x.linea_id - y.linea_id;
  });

  if (params.sustitucion) {
    const prodSubId = Number(params.sustitucion.producto_id);
    if (!Number.isSafeInteger(prodSubId) || prodSubId <= 0) {
      throw new WorkOrderCommercialAdjustmentError(
        "SUSTITUCION_PRODUCTO_INVALIDO",
        "Debe seleccionar un producto válido para la sustitución.",
        400
      );
    }
    const hasProdReduction = normalizedAjustes.some((a) => a.tipo_linea === "PRODUCTO");
    if (!hasProdReduction) {
      throw new WorkOrderCommercialAdjustmentError(
        "SUSTITUCION_SIN_EXCLUSION_PRODUCTO",
        "La sustitución atómica de repuesto requiere excluir o reducir un repuesto cotizado.",
        400
      );
    }
  }

  const clientInfo = await extractClientInfo(params.req);
  const pool = getPool();
  const client: PoolClient = await pool.connect();

  try {
    await client.query("BEGIN");

    const infra = await checkWorkOrderAdjustmentInfraReady(client);
    if (!infra.ready) {
      throw new WorkOrderCommercialAdjustmentError(
        "ADJUSTMENT_INFRA_NOT_READY",
        "La migración 057 no está habilitada en esta base de datos.",
        503,
        { missingItems: infra.missingItems }
      );
    }

    // 1. Lock Work Order FIRST (canonical deadlock-free lock order)
    const otRes = await client.query(
      `SELECT
         ot.orden_trabajo_id,
         ot.codigo_orden,
         ot.estado_orden_id,
         ot.facturado,
         ot.origen_cotizacion_id,
         ot.cotizacion_codigo,
         c.empresa_id,
         UPPER(COALESCE(eot.codigo, '')) AS estado_codigo
       FROM admin.ordenes_trabajo ot
       JOIN admin.clientes c ON c.cliente_id = ot.cliente_id
       LEFT JOIN admin.estado_orden_trabajo eot ON eot.estado_orden_id = ot.estado_orden_id
       WHERE ot.orden_trabajo_id = $1 AND ot.activo = true
       FOR UPDATE OF ot`,
      [params.ordenTrabajoId]
    );

    if (!otRes.rows || otRes.rows.length === 0) {
      throw new WorkOrderCommercialAdjustmentError("NOT_FOUND", "Orden de trabajo no encontrada.", 404);
    }
    const ot = otRes.rows[0];
    if (Number(ot.empresa_id) !== Number(params.empresaId)) {
      throw new WorkOrderCommercialAdjustmentError("NOT_FOUND", "Orden de trabajo no encontrada.", 404);
    }
    if (!ot.origen_cotizacion_id) {
      throw new WorkOrderCommercialAdjustmentError(
        "OT_NO_ES_COTIZADA",
        "Esta orden de trabajo no proviene de una cotización. Use la edición estándar de taller.",
        409
      );
    }
    if (ot.facturado === true || ot.estado_codigo === "ENTREGADA") {
      throw new WorkOrderCommercialAdjustmentError(
        "ORDEN_FACTURADA_O_ENTREGADA",
        "No se permiten ajustes de alcance comercial sobre una orden ya facturada o entregada.",
        409
      );
    }

    // 2. Lock and verify NO active invoice exists
    const invRes = await client.query(
      `SELECT factura_id, COALESCE(numero_factura, codigo_factura, factura_id::text) AS numero_factura
       FROM admin.facturas
       WHERE orden_trabajo_id = $1
         AND empresa_id = $2
         AND estado <> 'ANULADA'
       FOR UPDATE`,
      [params.ordenTrabajoId, params.empresaId]
    );
    if (invRes.rows && invRes.rows.length > 0) {
      throw new WorkOrderCommercialAdjustmentError(
        "ORDEN_CON_FACTURA_ACTIVA",
        `La orden tiene la factura activa ${invRes.rows[0].numero_factura}. Debe gestionar la factura existente antes de ajustar el alcance.`,
        409
      );
    }

    const totalBeforeRes = await client.query(
      `SELECT total_orden, subtotal_general FROM admin.ordenes_trabajo WHERE orden_trabajo_id = $1`,
      [params.ordenTrabajoId]
    );
    const totalOrdenAnterior = Number(totalBeforeRes.rows[0]?.total_orden || 0);

    // 3. Process service and product adjustments
    const serviceChanges: any[] = [];
    const productChanges: any[] = [];
    const stockAdjustments: Array<{
      existenciaId: number;
      productoId: number;
      almacenId: number;
      deltaReserva: number;
      lineLabel: string;
    }> = [];
    const recordedAdjustments: any[] = [];

    for (const adj of normalizedAjustes) {
      if (adj.tipo_linea === "SERVICIO") {
        const srvRes = await client.query(
          `SELECT
             os.*,
             UPPER(COALESCE(eos.codigo, '')) AS estado_servicio_codigo,
             COALESCE(ts.nombre, os.codigo_servicio, 'Servicio') AS servicio_nombre
           FROM admin.orden_servicios os
           LEFT JOIN admin.estado_orden_servicio eos ON eos.estado_orden_servicio_id = os.estado_orden_servicio_id
           LEFT JOIN admin.tipo_servicio ts ON ts.tipo_servicio_id = os.tipo_servicio_id
           WHERE os.orden_servicio_id = $1
             AND os.orden_trabajo_id = $2
             AND (os.activo IS DISTINCT FROM false)
           FOR UPDATE OF os`,
          [adj.linea_id, params.ordenTrabajoId]
        );
        if (!srvRes.rows || srvRes.rows.length === 0) {
          throw new WorkOrderCommercialAdjustmentError(
            "LINEA_NO_ENCONTRADA",
            `El servicio #${adj.linea_id} no pertenece a esta orden o fue inactivado.`,
            404
          );
        }
        const srv = srvRes.rows[0];
        if (!srv.origen_cotizacion || !srv.cotizacion_detalle_id) {
          throw new WorkOrderCommercialAdjustmentError(
            "LINEA_NO_COTIZADA",
            `El servicio ${srv.codigo_servicio || `#${adj.linea_id}`} es adicional (no cotizado). Modifíquelo con el flujo estándar de taller.`,
            409
          );
        }

        const cantCotScaled = parseDecimalToScale2Exact(srv.cantidad_cotizada, "srv.cantidad_cotizada");
        const cantAntScaled = parseDecimalToScale2Exact(srv.cantidad, "srv.cantidad");
        if (adj.cantidadNuevaScaled > cantCotScaled) {
          throw new WorkOrderCommercialAdjustmentError(
            "CANTIDAD_SUPERA_COTIZADA",
            `La cantidad ajustada para el servicio ${srv.servicio_nombre} no puede superar la cantidad original cotizada (${srv.cantidad_cotizada}).`,
            422
          );
        }
        if (adj.cantidadNuevaScaled === cantAntScaled) {
          throw new WorkOrderCommercialAdjustmentError(
            "SIN_CAMBIOS_EN_LINEA",
            `La cantidad nueva del servicio ${srv.servicio_nombre} coincide con su cantidad actual.`,
            400
          );
        }

        if (adj.cantidadNuevaScaled < cantAntScaled) {
          const timerRes = await client.query(
            `SELECT 1 FROM admin.orden_servicio_mano_obra
             WHERE orden_servicio_id = $1
               AND fecha_finalizacion IS NULL
               AND (activo IS DISTINCT FROM false)
             FOR UPDATE LIMIT 1`,
            [adj.linea_id]
          );
          if (timerRes.rows && timerRes.rows.length > 0) {
            throw new WorkOrderCommercialAdjustmentError(
              "SERVICIO_CON_CRONOMETRO_ACTIVO",
              `El servicio ${srv.servicio_nombre} tiene un cronómetro abierto. Deténgalo antes de ajustar o excluir.`,
              409
            );
          }

          if (adj.cantidadNuevaScaled === BigInt(0) && srv.estado_servicio_codigo === "COMPLETADO") {
            throw new WorkOrderCommercialAdjustmentError(
              "SERVICIO_YA_COMPLETADO",
              `El servicio ${srv.servicio_nombre} ya está marcado como COMPLETADO. No puede excluirse salvo que primero sea reabierto.`,
              409
            );
          }
        }

        const precioCotScaled = parseDecimalToScale2Exact(srv.precio_unitario_cotizado, "srv.precio_unitario_cotizado");
        const dmCotScaled = parseDecimalToScale2Exact(srv.descuento_manual_cotizado ?? 0, "srv.dm_cot");
        const dnCotScaled = parseDecimalToScale2Exact(srv.descuento_nivel_cotizado ?? 0, "srv.dn_cot");
        const brutoOrigScaled = roundBigIntHalfAwayFromZero(cantCotScaled * precioCotScaled, BigInt(100));
        const descOrigScaled = dmCotScaled + dnCotScaled;
        const origNetScaled = brutoOrigScaled >= descOrigScaled ? brutoOrigScaled - descOrigScaled : BigInt(0);
        const prevNetScaled = parseDecimalToScale2Exact(srv.subtotal ?? 0, "srv.subtotal_anterior");

        let excluida = false;
        let tipoAjuste: "EXCLUSION_TOTAL" | "EXCLUSION_PARCIAL" | "RESTAURACION_ALCANCE";
        let dmNewScaled = BigInt(0);
        let dnNewScaled = BigInt(0);
        let subtotalNewScaled = BigInt(0);
        let cantAjCol: number | null = null;
        let dmAjCol: number | null = null;
        let dnAjCol: number | null = null;

        if (adj.cantidadNuevaScaled === BigInt(0)) {
          excluida = true;
          tipoAjuste = "EXCLUSION_TOTAL";
          cantAjCol = 0;
          dmAjCol = 0;
          dnAjCol = 0;
        } else if (adj.cantidadNuevaScaled === cantCotScaled) {
          excluida = false;
          tipoAjuste = "RESTAURACION_ALCANCE";
          dmNewScaled = dmCotScaled;
          dnNewScaled = dnCotScaled;
          subtotalNewScaled = origNetScaled;
          cantAjCol = null;
          dmAjCol = null;
          dnAjCol = null;
        } else {
          excluida = false;
          tipoAjuste = adj.cantidadNuevaScaled < cantAntScaled ? "EXCLUSION_PARCIAL" : "RESTAURACION_ALCANCE";
          const brutoNew = roundBigIntHalfAwayFromZero(adj.cantidadNuevaScaled * precioCotScaled, BigInt(100));
          dmNewScaled = roundBigIntHalfAwayFromZero(dmCotScaled * adj.cantidadNuevaScaled, cantCotScaled);
          dnNewScaled = roundBigIntHalfAwayFromZero(dnCotScaled * adj.cantidadNuevaScaled, cantCotScaled);
          if (dmNewScaled + dnNewScaled > brutoNew) {
            const excess = dmNewScaled + dnNewScaled - brutoNew;
            if (dnNewScaled >= excess) {
              dnNewScaled -= excess;
            } else {
              const rem = excess - dnNewScaled;
              dnNewScaled = BigInt(0);
              dmNewScaled = dmNewScaled >= rem ? dmNewScaled - rem : BigInt(0);
            }
          }
          subtotalNewScaled = brutoNew - dmNewScaled - dnNewScaled;
          cantAjCol = scaled2ToSafeNumber(adj.cantidadNuevaScaled, "cantidad_ajustada");
          dmAjCol = scaled2ToSafeNumber(dmNewScaled, "descuento_manual_ajustado");
          dnAjCol = scaled2ToSafeNumber(dnNewScaled, "descuento_nivel_ajustado");
        }

        const valDescNewScaled = dmNewScaled + dnNewScaled;
        const brutoNewScaled = roundBigIntHalfAwayFromZero(adj.cantidadNuevaScaled * precioCotScaled, BigInt(100));
        const pctDescNewScaled =
          brutoNewScaled > BigInt(0)
            ? roundBigIntHalfAwayFromZero(valDescNewScaled * BigInt(10000), brutoNewScaled)
            : BigInt(0);

        serviceChanges.push({
          ordenServicioId: adj.linea_id,
          cotizacionDetalleId: Number(srv.cotizacion_detalle_id),
          codigo: srv.codigo_servicio || `SRV-${adj.linea_id}`,
          descripcion: srv.servicio_nombre,
          tipoAjuste,
          excluida,
          cantidadCotizada: scaled2ToSafeNumber(cantCotScaled, "cantidad_cotizada"),
          cantidadAnterior: scaled2ToSafeNumber(cantAntScaled, "cantidad_anterior"),
          cantidadNueva: scaled2ToSafeNumber(adj.cantidadNuevaScaled, "cantidad_nueva"),
          deltaExact:
            adj.cantidadNuevaScaled >= cantAntScaled
              ? scaled2ToSafeNumber(adj.cantidadNuevaScaled - cantAntScaled, "delta")
              : -scaled2ToSafeNumber(cantAntScaled - adj.cantidadNuevaScaled, "delta"),
          pctDesc: scaled2ToSafeNumber(pctDescNewScaled, "porcentaje_descuento"),
          valDesc: scaled2ToSafeNumber(valDescNewScaled, "valor_descuento"),
          subtotalNew: scaled2ToSafeNumber(subtotalNewScaled, "subtotal_ajustado"),
          origNet: scaled2ToSafeNumber(origNetScaled, "importe_original_cotizado"),
          prevNet: scaled2ToSafeNumber(prevNetScaled, "importe_anterior"),
          cantAjCol,
          dmAjCol,
          dnAjCol,
          motivo: adj.motivo,
        });
      } else {
        // PRODUCTO
        const prodRes = await client.query(
          `SELECT
             op.*,
             COALESCE(p.nombre, 'Repuesto #' || op.producto_id::text) AS producto_nombre,
             COALESCE(p.codigo_producto, 'PRD-' || op.producto_id::text) AS codigo_producto,
             COALESCE(um.permite_decimales, false) AS permite_decimales,
             COALESCE(um.codigo, 'UND') AS unidad_medida
           FROM admin.orden_productos op
           LEFT JOIN admin.productos p ON p.producto_id = op.producto_id
           LEFT JOIN admin.unidad_medida um ON um.unidad_medida_id = p.unidad_medida_id
           WHERE op.orden_producto_id = $1
             AND op.orden_trabajo_id = $2
           FOR UPDATE OF op`,
          [adj.linea_id, params.ordenTrabajoId]
        );
        if (!prodRes.rows || prodRes.rows.length === 0) {
          throw new WorkOrderCommercialAdjustmentError(
            "LINEA_NO_ENCONTRADA",
            `El repuesto #${adj.linea_id} no pertenece a esta orden.`,
            404
          );
        }
        const prod = prodRes.rows[0];
        if (!prod.origen_cotizacion || !prod.cotizacion_detalle_id) {
          throw new WorkOrderCommercialAdjustmentError(
            "LINEA_NO_COTIZADA",
            `El repuesto ${prod.producto_nombre} es adicional (no cotizado). Modifíquelo con el flujo estándar de taller.`,
            409
          );
        }
        if (prod.utilizado === true) {
          throw new WorkOrderCommercialAdjustmentError(
            "PRODUCTO_CON_CONSUMO_ACTIVO",
            `El repuesto ${prod.producto_nombre} ya fue consumido. Debe revertir su consumo autorizado (/reversar) antes de excluirlo o reducir su cantidad.`,
            409
          );
        }
        if (!prod.permite_decimales && adj.cantidadNuevaScaled % BigInt(100) !== BigInt(0)) {
          throw new WorkOrderCommercialAdjustmentError(
            "DECIMALS_NOT_ALLOWED",
            `La unidad de medida (${prod.unidad_medida}) del repuesto "${prod.producto_nombre}" no admite cantidades decimales.`,
            422
          );
        }

        const cantCotScaled = parseDecimalToScale2Exact(prod.cantidad_cotizada, "prod.cantidad_cotizada");
        const cantAntScaled = parseDecimalToScale2Exact(prod.cantidad, "prod.cantidad");
        if (adj.cantidadNuevaScaled > cantCotScaled) {
          throw new WorkOrderCommercialAdjustmentError(
            "CANTIDAD_SUPERA_COTIZADA",
            `La cantidad ajustada para el repuesto ${prod.producto_nombre} no puede superar la cantidad original cotizada (${prod.cantidad_cotizada}).`,
            422
          );
        }
        if (adj.cantidadNuevaScaled === cantAntScaled) {
          throw new WorkOrderCommercialAdjustmentError(
            "SIN_CAMBIOS_EN_LINEA",
            `La cantidad nueva del repuesto ${prod.producto_nombre} coincide con su cantidad actual.`,
            400
          );
        }

        const precioCotScaled = parseDecimalToScale2Exact(prod.precio_unitario_cotizado, "prod.precio_unitario_cotizado");
        const dmCotScaled = parseDecimalToScale2Exact(prod.descuento_manual_cotizado ?? 0, "prod.dm_cot");
        const dnCotScaled = parseDecimalToScale2Exact(prod.descuento_nivel_cotizado ?? 0, "prod.dn_cot");
        const brutoOrigScaled = roundBigIntHalfAwayFromZero(cantCotScaled * precioCotScaled, BigInt(100));
        const descOrigScaled = dmCotScaled + dnCotScaled;
        const origNetScaled = brutoOrigScaled >= descOrigScaled ? brutoOrigScaled - descOrigScaled : BigInt(0);
        const prevNetScaled = parseDecimalToScale2Exact(prod.subtotal ?? 0, "prod.subtotal_anterior");

        let excluida = false;
        let tipoAjuste: "EXCLUSION_TOTAL" | "EXCLUSION_PARCIAL" | "RESTAURACION_ALCANCE";
        let dmNewScaled = BigInt(0);
        let dnNewScaled = BigInt(0);
        let subtotalNewScaled = BigInt(0);
        let cantAjCol: number | null = null;
        let dmAjCol: number | null = null;
        let dnAjCol: number | null = null;

        if (adj.cantidadNuevaScaled === BigInt(0)) {
          excluida = true;
          tipoAjuste = "EXCLUSION_TOTAL";
          cantAjCol = 0;
          dmAjCol = 0;
          dnAjCol = 0;
        } else if (adj.cantidadNuevaScaled === cantCotScaled) {
          excluida = false;
          tipoAjuste = "RESTAURACION_ALCANCE";
          dmNewScaled = dmCotScaled;
          dnNewScaled = dnCotScaled;
          subtotalNewScaled = origNetScaled;
          cantAjCol = null;
          dmAjCol = null;
          dnAjCol = null;
        } else {
          excluida = false;
          tipoAjuste = adj.cantidadNuevaScaled < cantAntScaled ? "EXCLUSION_PARCIAL" : "RESTAURACION_ALCANCE";
          const brutoNew = roundBigIntHalfAwayFromZero(adj.cantidadNuevaScaled * precioCotScaled, BigInt(100));
          dmNewScaled = roundBigIntHalfAwayFromZero(dmCotScaled * adj.cantidadNuevaScaled, cantCotScaled);
          dnNewScaled = roundBigIntHalfAwayFromZero(dnCotScaled * adj.cantidadNuevaScaled, cantCotScaled);
          if (dmNewScaled + dnNewScaled > brutoNew) {
            const excess = dmNewScaled + dnNewScaled - brutoNew;
            if (dnNewScaled >= excess) {
              dnNewScaled -= excess;
            } else {
              const rem = excess - dnNewScaled;
              dnNewScaled = BigInt(0);
              dmNewScaled = dmNewScaled >= rem ? dmNewScaled - rem : BigInt(0);
            }
          }
          subtotalNewScaled = brutoNew - dmNewScaled - dnNewScaled;
          cantAjCol = scaled2ToSafeNumber(adj.cantidadNuevaScaled, "cantidad_ajustada");
          dmAjCol = scaled2ToSafeNumber(dmNewScaled, "descuento_manual_ajustado");
          dnAjCol = scaled2ToSafeNumber(dnNewScaled, "descuento_nivel_ajustado");
        }

        const valDescNewScaled = dmNewScaled + dnNewScaled;
        const brutoNewScaled = roundBigIntHalfAwayFromZero(adj.cantidadNuevaScaled * precioCotScaled, BigInt(100));
        const pctDescNewScaled =
          brutoNewScaled > BigInt(0)
            ? roundBigIntHalfAwayFromZero(valDescNewScaled * BigInt(10000), brutoNewScaled)
            : BigInt(0);

        const deltaExact =
          adj.cantidadNuevaScaled >= cantAntScaled
            ? scaled2ToSafeNumber(adj.cantidadNuevaScaled - cantAntScaled, "delta")
            : -scaled2ToSafeNumber(cantAntScaled - adj.cantidadNuevaScaled, "delta");

        const reservaLiberada =
          adj.cantidadNuevaScaled < cantAntScaled
            ? scaled2ToSafeNumber(cantAntScaled - adj.cantidadNuevaScaled, "reserva_liberada")
            : 0;

        productChanges.push({
          ordenProductoId: adj.linea_id,
          cotizacionDetalleId: Number(prod.cotizacion_detalle_id),
          productoId: Number(prod.producto_id),
          almacenId: Number(prod.almacen_id),
          codigo: prod.codigo_producto,
          descripcion: prod.producto_nombre,
          tipoAjuste,
          excluida,
          cantidadCotizada: scaled2ToSafeNumber(cantCotScaled, "cantidad_cotizada"),
          cantidadAnterior: scaled2ToSafeNumber(cantAntScaled, "cantidad_anterior"),
          cantidadNueva: scaled2ToSafeNumber(adj.cantidadNuevaScaled, "cantidad_nueva"),
          deltaExact,
          reservaLiberada,
          pctDesc: scaled2ToSafeNumber(pctDescNewScaled, "porcentaje_descuento"),
          valDesc: scaled2ToSafeNumber(valDescNewScaled, "valor_descuento"),
          subtotalNew: scaled2ToSafeNumber(subtotalNewScaled, "subtotal_ajustado"),
          origNet: scaled2ToSafeNumber(origNetScaled, "importe_original_cotizado"),
          prevNet: scaled2ToSafeNumber(prevNetScaled, "importe_anterior"),
          cantAjCol,
          dmAjCol,
          dnAjCol,
          motivo: adj.motivo,
        });
      }
    }

    // 4. Deterministic inventory reservation locks for products in sorted (producto_id, almacen_id) order
    const netByStockKey = new Map<string, { productoId: number; almacenId: number; netDelta: number; labels: string[] }>();
    for (const p of productChanges) {
      const key = `${p.productoId}_${p.almacenId}`;
      const prev = netByStockKey.get(key);
      if (prev) {
        prev.netDelta = Math.round((prev.netDelta + p.deltaExact) * 100) / 100;
        prev.labels.push(p.descripcion);
      } else {
        netByStockKey.set(key, {
          productoId: p.productoId,
          almacenId: p.almacenId,
          netDelta: p.deltaExact,
          labels: [p.descripcion],
        });
      }
    }

    const sortedStockEntries = Array.from(netByStockKey.values()).sort((a, b) =>
      a.productoId !== b.productoId ? a.productoId - b.productoId : a.almacenId - b.almacenId
    );

    for (const entry of sortedStockEntries) {
      if (Math.abs(entry.netDelta) < 0.0001) continue;
      const exRes = await client.query(
        `SELECT existencia_producto_id, cantidad_actual, cantidad_reservada
         FROM admin.existencias_producto
         WHERE producto_id = $1 AND almacen_id = $2 AND empresa_id = $3
         FOR UPDATE`,
        [entry.productoId, entry.almacenId, params.empresaId]
      );
      if (!exRes.rows || exRes.rows.length === 0) {
        throw new WorkOrderCommercialAdjustmentError(
          "INVENTARIO_NO_ENCONTRADO",
          `No existe registro de inventario para el producto #${entry.productoId} en el almacén #${entry.almacenId}.`,
          404
        );
      }
      const ex = exRes.rows[0];
      const cantAct = Number(ex.cantidad_actual || 0);
      const cantRes = Number(ex.cantidad_reservada || 0);

      if (entry.netDelta < 0) {
        const releaseQty = Math.round(Math.abs(entry.netDelta) * 100) / 100;
        if (cantRes + 0.0001 < releaseQty) {
          throw new WorkOrderCommercialAdjustmentError(
            "RESERVA_INCONSISTENTE",
            `La reserva actual (${cantRes}) es menor a la cantidad a liberar (${releaseQty}) para ${entry.labels[0]}.`,
            409
          );
        }
        await client.query(
          `UPDATE admin.existencias_producto
           SET cantidad_reservada = GREATEST(0, cantidad_reservada - $1),
               fecha_actualizacion = clock_timestamp(),
               usuario_actualizacion = $2
           WHERE existencia_producto_id = $3`,
          [releaseQty, params.usuarioId, ex.existencia_producto_id]
        );
      } else {
        const reserveQty = Math.round(entry.netDelta * 100) / 100;
        const disponible = Math.round((cantAct - cantRes) * 100) / 100;
        if (disponible + 0.0001 < reserveQty) {
          throw new WorkOrderCommercialAdjustmentError(
            "STOCK_INSUFICIENTE",
            `Stock disponible insuficiente (${disponible}) para restaurar ${reserveQty} unidad(es) de ${entry.labels[0]}.`,
            409
          );
        }
        await client.query(
          `UPDATE admin.existencias_producto
           SET cantidad_reservada = cantidad_reservada + $1,
               fecha_actualizacion = clock_timestamp(),
               usuario_actualizacion = $2
           WHERE existencia_producto_id = $3`,
          [reserveQty, params.usuarioId, ex.existencia_producto_id]
        );
      }
      stockAdjustments.push({
        existenciaId: Number(ex.existencia_producto_id),
        productoId: entry.productoId,
        almacenId: entry.almacenId,
        deltaReserva: entry.netDelta,
        lineLabel: entry.labels.join(", "),
      });
    }

    // 5. Authorize supervised trigger window ONLY inside this validated transaction
    await client.query(`SELECT set_config('app.taller_ajuste_supervisado', 'AUTHORIZED', true)`);

    try {
      for (const s of serviceChanges) {
        await client.query(
          `UPDATE admin.orden_servicios
           SET
             cantidad = $1,
             porcentaje_descuento = $2,
             valor_descuento = $3,
             subtotal = $4,
             excluida_alcance = $5,
             cantidad_ajustada = $6,
             descuento_manual_ajustado = $7,
             descuento_nivel_ajustado = $8,
             motivo_ajuste_cotizacion = $9,
             usuario_ajuste_id = $10,
             fecha_ajuste = clock_timestamp(),
             fecha_actualizacion = clock_timestamp(),
             usuario_actualizacion = $10
           WHERE orden_servicio_id = $11`,
          [
            s.cantidadNueva,
            s.pctDesc,
            s.valDesc,
            s.subtotalNew,
            s.excluida,
            s.cantAjCol,
            s.dmAjCol,
            s.dnAjCol,
            s.motivo,
            params.usuarioId,
            s.ordenServicioId,
          ]
        );

        const insAj = await client.query(
          `INSERT INTO admin.orden_trabajo_ajuste_comercial (
             empresa_id, orden_trabajo_id, cotizacion_id, cotizacion_detalle_id,
             tipo_linea, orden_servicio_id, tipo_ajuste,
             cantidad_cotizada, cantidad_anterior, cantidad_nueva, delta_cantidad, reserva_liberada,
             importe_original_cotizado, importe_anterior, importe_ajustado,
             motivo, usuario_autorizacion_id, ip_origen, metadatos
           ) VALUES (
             $1, $2, $3, $4,
             'SERVICIO', $5, $6,
             $7, $8, $9, $10, 0,
             $11, $12, $13,
             $14, $15, $16, $17::jsonb
           )
           RETURNING ajuste_comercial_id, fecha_ajuste`,
          [
            params.empresaId,
            params.ordenTrabajoId,
            Number(ot.origen_cotizacion_id),
            s.cotizacionDetalleId,
            s.ordenServicioId,
            s.tipoAjuste,
            s.cantidadCotizada,
            s.cantidadAnterior,
            s.cantidadNueva,
            s.deltaExact,
            s.origNet,
            s.prevNet,
            s.subtotalNew,
            s.motivo,
            params.usuarioId,
            clientInfo.ip || null,
            JSON.stringify({
              codigo_linea: s.codigo,
              descripcion: s.descripcion,
              descuento_manual_ajustado: s.dmAjCol,
              descuento_nivel_ajustado: s.dnAjCol,
            }),
          ]
        );
        recordedAdjustments.push({
          ...insAj.rows[0],
          tipo_linea: "SERVICIO",
          linea_id: s.ordenServicioId,
          tipo_ajuste: s.tipoAjuste,
        });
      }

      for (const p of productChanges) {
        await client.query(
          `UPDATE admin.orden_productos
           SET
             cantidad = $1,
             porcentaje_descuento = $2,
             valor_descuento = $3,
             subtotal = $4,
             excluida_alcance = $5,
             cantidad_ajustada = $6,
             descuento_manual_ajustado = $7,
             descuento_nivel_ajustado = $8,
             motivo_ajuste_cotizacion = $9,
             usuario_ajuste_id = $10,
             fecha_ajuste = clock_timestamp(),
             fecha_actualizacion = clock_timestamp(),
             usuario_actualizacion = $10
           WHERE orden_producto_id = $11`,
          [
            p.cantidadNueva,
            p.pctDesc,
            p.valDesc,
            p.subtotalNew,
            p.excluida,
            p.cantAjCol,
            p.dmAjCol,
            p.dnAjCol,
            p.motivo,
            params.usuarioId,
            p.ordenProductoId,
          ]
        );

        const insAj = await client.query(
          `INSERT INTO admin.orden_trabajo_ajuste_comercial (
             empresa_id, orden_trabajo_id, cotizacion_id, cotizacion_detalle_id,
             tipo_linea, orden_producto_id, tipo_ajuste,
             cantidad_cotizada, cantidad_anterior, cantidad_nueva, delta_cantidad, reserva_liberada,
             importe_original_cotizado, importe_anterior, importe_ajustado,
             motivo, usuario_autorizacion_id, ip_origen, metadatos
           ) VALUES (
             $1, $2, $3, $4,
             'PRODUCTO', $5, $6,
             $7, $8, $9, $10, $11,
             $12, $13, $14,
             $15, $16, $17, $18::jsonb
           )
           RETURNING ajuste_comercial_id, fecha_ajuste`,
          [
            params.empresaId,
            params.ordenTrabajoId,
            Number(ot.origen_cotizacion_id),
            p.cotizacionDetalleId,
            p.ordenProductoId,
            p.tipoAjuste,
            p.cantidadCotizada,
            p.cantidadAnterior,
            p.cantidadNueva,
            p.deltaExact,
            p.reservaLiberada,
            p.origNet,
            p.prevNet,
            p.subtotalNew,
            p.motivo,
            params.usuarioId,
            clientInfo.ip || null,
            JSON.stringify({
              codigo_linea: p.codigo,
              descripcion: p.descripcion,
              descuento_manual_ajustado: p.dmAjCol,
              descuento_nivel_ajustado: p.dnAjCol,
              almacen_id: p.almacenId,
              sustitucion_solicitada: Boolean(params.sustitucion),
            }),
          ]
        );
        recordedAdjustments.push({
          ...insAj.rows[0],
          tipo_linea: "PRODUCTO",
          linea_id: p.ordenProductoId,
          tipo_ajuste: p.tipoAjuste,
          reserva_liberada: p.reservaLiberada,
        });
      }
    } finally {
      await client.query(`SELECT set_config('app.taller_ajuste_supervisado', '', true)`);
    }

    // 6. Optional atomic spare-part substitution using standard workshop inventory reservation
    let substitutionInserted: Record<string, any> | null = null;
    if (params.sustitucion) {
      let targetServicioId: number | null = null;
      if (params.sustitucion.orden_servicio_id != null) {
        const srvCheck = await client.query(
          `SELECT orden_servicio_id, COALESCE(excluida_alcance, false) AS excluida_alcance
           FROM admin.orden_servicios
           WHERE orden_servicio_id = $1 AND orden_trabajo_id = $2 AND (activo IS DISTINCT FROM false)
           FOR SHARE`,
          [Number(params.sustitucion.orden_servicio_id), params.ordenTrabajoId]
        );
        if (!srvCheck.rows || srvCheck.rows.length === 0) {
          throw new WorkOrderCommercialAdjustmentError(
            "SERVICIO_SUSTITUCION_INVALIDO",
            "El servicio destino de la sustitución no existe o está inactivo.",
            404
          );
        }
        if (srvCheck.rows[0].excluida_alcance) {
          throw new WorkOrderCommercialAdjustmentError(
            "SERVICIO_SUSTITUCION_EXCLUIDO",
            "No puede asociar un repuesto sustituto a un servicio excluido del alcance.",
            409
          );
        }
        targetServicioId = Number(params.sustitucion.orden_servicio_id);
      }

      const subObs = `[Sustitución autorizada] ${
        params.sustitucion.observacion ? String(params.sustitucion.observacion).trim() : motivoPrincipal
      }`;

      const subRes = await reserveProductsForNewWorkOrder({
        client,
        ordenTrabajoId: params.ordenTrabajoId,
        empresaId: params.empresaId,
        usuarioId: params.usuarioId,
        productos: [
          {
            producto_id: params.sustitucion.producto_id,
            almacen_id: params.sustitucion.almacen_id ?? null,
            cantidad: params.sustitucion.cantidad,
            observacion: subObs,
            origen_cotizacion: false,
          },
        ],
      });

      const inserted = subRes.insertedProducts[0];
      if (inserted && targetServicioId) {
        await client.query(
          `UPDATE admin.orden_productos
           SET orden_servicio_id = $1,
               fecha_actualizacion = clock_timestamp(),
               usuario_actualizacion = $2
           WHERE orden_producto_id = $3`,
          [targetServicioId, params.usuarioId, inserted.orden_producto_id]
        );
      }
      substitutionInserted = inserted ? { ...inserted, orden_servicio_id: targetServicioId } : null;
    }

    // 7. Recalculate OT totals using updated 057-aware logic
    const summary = await recalculateWorkOrderTotals(client, params.ordenTrabajoId, params.usuarioId);

    // 8. Register status history timeline note & security audit
    const summaryLinesDesc = [
      ...serviceChanges.map((s) => `${s.tipoAjuste} srv ${s.codigo} (${s.cantidadAnterior}->${s.cantidadNueva})`),
      ...productChanges.map((p) => `${p.tipoAjuste} prod ${p.codigo} (${p.cantidadAnterior}->${p.cantidadNueva})`),
      ...(substitutionInserted ? [`Sustitución producto #${substitutionInserted.producto_id} x${substitutionInserted.cantidad}`] : []),
    ].join("; ");

    await client.query(
      `INSERT INTO admin.orden_historial_estado (
         orden_trabajo_id, estado_anterior_id, estado_nuevo_id,
         usuario_cambio, comentario, fecha_cambio, activo, fecha_registro
       ) VALUES ($1, $2, $2, $3, $4, clock_timestamp(), true, clock_timestamp())`,
      [
        params.ordenTrabajoId,
        ot.estado_orden_id,
        params.usuarioId,
        `[Ajuste comercial supervisado] ${summaryLinesDesc}. Motivo: ${motivoPrincipal}`,
      ]
    );

    await recordUserAudit({
      userId: params.usuarioId,
      accion: "TALLER_AJUSTE_COMERCIAL",
      valorAnterior: {
        orden_trabajo_id: params.ordenTrabajoId,
        codigo_orden: ot.codigo_orden,
        total_orden: totalOrdenAnterior,
      },
      valorNuevo: {
        orden_trabajo_id: params.ordenTrabajoId,
        codigo_orden: ot.codigo_orden,
        total_orden: summary.total_orden,
        ajustes: recordedAdjustments,
        sustitucion: substitutionInserted,
      },
      motivo: motivoPrincipal,
      resultado: "COMPLETADO",
      req: params.req,
      ip: clientInfo.ip,
      dispositivo: clientInfo.dispositivo,
      client,
      throwOnError: true,
    });

    await recordUserActivity({
      userId: params.usuarioId,
      evento: "TALLER_AJUSTE_COMERCIAL",
      modulo: "TALLER_ORDENES",
      descripcion: `Ajuste comercial supervisado en orden ${ot.codigo_orden}: ${summaryLinesDesc}`,
      req: params.req,
      ip: clientInfo.ip,
      dispositivo: clientInfo.dispositivo,
      client,
    });

    const overview = await getWorkOrderCommercialOverview(
      client,
      params.ordenTrabajoId,
      params.empresaId,
      params.usuarioId
    );

    await client.query("COMMIT");

    return {
      orden_trabajo_id: params.ordenTrabajoId,
      codigo_orden: ot.codigo_orden,
      ajustes_aplicados: recordedAdjustments,
      sustitucion: substitutionInserted,
      stock_ajustes: stockAdjustments,
      resumen_financiero_orden: summary,
      overview,
    };
  } catch (err: any) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback secondary errors
    }

    if (err instanceof WorkOrderCommercialAdjustmentError) {
      throw err;
    }
    if (err instanceof WorkshopReservationError) {
      throw new WorkOrderCommercialAdjustmentError(err.code, err.message, err.status, {
        productoId: err.productoId,
        almacenId: err.almacenId,
        cantidadDisponible: err.cantidadDisponible,
        cantidadSolicitada: err.cantidadSolicitada,
      });
    }
    const msg = String(err?.message || "");
    if (msg.includes("[BLOQUEO 057]") || msg.includes("[INMUTABILIDAD 054]") || msg.includes("[INTEGRIDAD 057]")) {
      throw new WorkOrderCommercialAdjustmentError("INTEGRITY_GUARD_BLOCKED", msg, 409);
    }
    throw err;
  } finally {
    client.release();
  }
}
