/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import { getPool, query } from "@/lib/db";
import { PoolClient } from "pg";
import { recalculateWorkOrderTotals } from "@/lib/workshop/recalculateWorkOrderTotals";
import { syncProductsForWorkOrderUpdate } from "@/lib/workshop/workshopInventoryReservationService";
import { syncWorkOrderInvoice } from "@/lib/workshop/syncWorkOrderInvoice";
import { getCronometroStatus } from "@/lib/workshop/getCronometroStatus";
import { getWorkshopSession, getScreenPermissions } from "@/lib/workshop-session";
import { queryIncompleteServicesAndTimers } from "@/lib/workshop/validateOrderState";
import { recordUserActivity, recordUserAudit, computeDiff } from "@/lib/auditLogger";
import { deleteWorkOrderWithSnapshot } from "@/lib/workshop/workOrderDeletionService";
import { generarCodigoMovimiento, INVENTORY_SYSTEM_CODES } from "@/lib/inventory/inventoryConstants";
import { getOrCreateInvoiceForWorkOrder } from "@/lib/billing/billingService";
import {
  checkWorkOrderAdjustmentInfraReady,
  getWorkOrderCommercialOverview,
} from "@/lib/workshop/workOrderCommercialAdjustmentService";
import {
  sendCompletionNotification,
  syncOrderPendingNotifications,
} from "@/lib/notifications/workOrderNotificationService";

// Helper for cleaning dates safely
function cleanFecha(val: any) {
  if (!val || typeof val !== 'string' || !val.trim()) return null;
  try {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d.toISOString();
  } catch {
    return null;
  }
}

// GET /api/taller/ordenes/[id]
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    if (!id || typeof id !== "string" || !/^\d+$/.test(id.trim())) {
      return NextResponse.json(
        { error: "INVALID_ID", message: "Identificador de orden inválido." },
        { status: 400 }
      );
    }
    const ordenId = Number(id.trim());
    if (!Number.isSafeInteger(ordenId) || ordenId <= 0) {
      return NextResponse.json(
        { error: "INVALID_ID", message: "Identificador de orden inválido." },
        { status: 400 }
      );
    }

    const session = await getWorkshopSession();
    if (!session || !session.usuario_id) {
      return NextResponse.json(
        { error: "UNAUTHORIZED", message: "Sesión inválida o expirada." },
        { status: 401 }
      );
    }

    const perms = await getScreenPermissions("TALLER_ORDENES", session.usuario_id);
    if (!perms.puede_ver) {
      return NextResponse.json(
        { error: "FORBIDDEN", message: "No tienes permiso para consultar esta orden." },
        { status: 403 }
      );
    }

    const existenceCheckSql = `
      SELECT
        ot.orden_trabajo_id,
        ot.recepcion_id,
        ot.cliente_id,
        ot.estado_orden_id,
        ot.activo,
        c.empresa_id AS order_empresa_id
      FROM admin.ordenes_trabajo ot
      JOIN admin.clientes c ON ot.cliente_id = c.cliente_id
      WHERE ot.orden_trabajo_id = $1 AND ot.activo = true
    `;
    const existenceRes = await query<any>(existenceCheckSql, [ordenId]);
    if (!existenceRes || existenceRes.length === 0) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "La orden solicitada no existe." },
        { status: 404 }
      );
    }

    const otCheck = existenceRes[0];

    const orderEmpresaId = otCheck.order_empresa_id ?? null;
    if (
      session.empresa_id == null ||
      orderEmpresaId == null ||
      Number(session.empresa_id) !== Number(orderEmpresaId)
    ) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "La orden solicitada no existe o no pertenece a su empresa." },
        { status: 404 }
      );
    }

    // Sincronización on-demand de notificaciones TextBee pendientes (Sección 4)
    try {
      await syncOrderPendingNotifications(ordenId);
    } catch (syncErr) {
      console.warn(`Error no bloqueante en sincronización on-demand de OT ${ordenId}:`, syncErr);
    }

    const adjInfra = await checkWorkOrderAdjustmentInfraReady();
    const hasQuoteCols054 = adjInfra.schema054Ready;
    const hasAdjCols057 = adjInfra.schema057Ready;

    // Load full order details joining mecanico_id from admin.ordenes_trabajo
    const orderSql = `
      SELECT 
        ot.orden_trabajo_id AS orden_id,
        ot.codigo_orden,
        ot.recepcion_id,
        r.codigo_recepcion,
        ${hasQuoteCols054 ? `
        ot.origen_cotizacion_id,
        ot.cotizacion_codigo,
        ot.porciento_impuesto_cotizado,
        ` : `
        NULL::integer AS origen_cotizacion_id,
        NULL::text AS cotizacion_codigo,
        NULL::numeric AS porciento_impuesto_cotizado,
        `}
        ot.estado_orden_id,
        eot.nombre AS estado_nombre,
        eot.codigo AS estado_codigo,
        eot.color_estado AS estado_color,
        ot.prioridad_orden_id AS prioridad_id,
        pot.nombre AS prioridad_nombre,
        pot.color_estado AS prioridad_color,
        ot.diagnostico_inicial,
        ot.descripcion_cliente,
        ot.observacion_interna AS observaciones,
        ot.fecha_recepcion AS fecha_ingreso,
        ot.fecha_entrega_estimada AS fecha_prometida,
        ot.fecha_inicio_trabajo AS fecha_inicio,
        ot.fecha_finalizacion AS fecha_termino,

        COALESCE(cliente_ot.cliente_id, cliente_recepcion.cliente_id) AS cliente_id,
        COALESCE(cliente_ot.nombre_completo, cliente_recepcion.nombre_completo) AS cliente_nombre,
        COALESCE(cliente_ot.telefono_principal, cliente_recepcion.telefono_principal) AS cliente_telefono,
        COALESCE(cliente_ot.correo, cliente_recepcion.correo) AS cliente_correo,
        COALESCE(cliente_ot.direccion, cliente_recepcion.direccion) AS cliente_direccion,

        COALESCE(bicicleta_ot.bicicleta_id, bicicleta_recepcion.bicicleta_id) AS bicicleta_id,
        COALESCE(bicicleta_ot.marca, bicicleta_recepcion.marca) AS bicicleta_marca,
        COALESCE(bicicleta_ot.modelo, bicicleta_recepcion.modelo) AS bicicleta_modelo,
        COALESCE(bicicleta_ot.ano, bicicleta_recepcion.ano) AS bicicleta_ano,
        COALESCE(bicicleta_ot.numero_serie_cuadro, bicicleta_recepcion.numero_serie_cuadro) AS bicicleta_serie,

        ot.subtotal_servicios,
        ot.subtotal_productos,
        ot.descuento_servicios,
        ot.descuento_productos,
        ot.subtotal_general,
        ot.impuesto,
        ot.total_orden,
        ot.mecanico_id,
        ot.total_tiempo_transcurrido,
        COALESCE(ot.facturado, false) OR EXISTS (
          SELECT 1 FROM admin.facturas f
          WHERE f.orden_trabajo_id = ot.orden_trabajo_id AND f.empresa_id = c.empresa_id AND f.estado <> 'ANULADA'
        ) AS facturado,
        (
          SELECT f.factura_id
          FROM admin.facturas f
          WHERE f.orden_trabajo_id = ot.orden_trabajo_id AND f.empresa_id = c.empresa_id AND f.estado <> 'ANULADA'
          ORDER BY f.factura_id DESC LIMIT 1
        ) AS factura_id,
        (
          SELECT COALESCE(f.codigo_factura, f.numero_factura, f.factura_id::text)
          FROM admin.facturas f
          WHERE f.orden_trabajo_id = ot.orden_trabajo_id AND f.empresa_id = c.empresa_id AND f.estado <> 'ANULADA'
          ORDER BY f.factura_id DESC LIMIT 1
        ) AS codigo_factura,
        (
          SELECT COALESCE(f.total, f.total_factura, 0)::numeric
          FROM admin.facturas f
          WHERE f.orden_trabajo_id = ot.orden_trabajo_id AND f.empresa_id = c.empresa_id AND f.estado <> 'ANULADA'
          ORDER BY f.factura_id DESC LIMIT 1
        ) AS factura_total,
        (
          SELECT COALESCE(f.monto_pagado, 0)::numeric
          FROM admin.facturas f
          WHERE f.orden_trabajo_id = ot.orden_trabajo_id AND f.empresa_id = c.empresa_id AND f.estado <> 'ANULADA'
          ORDER BY f.factura_id DESC LIMIT 1
        ) AS factura_monto_pagado,
        (
          SELECT COALESCE(f.balance_pendiente, 0)::numeric
          FROM admin.facturas f
          WHERE f.orden_trabajo_id = ot.orden_trabajo_id AND f.empresa_id = c.empresa_id AND f.estado <> 'ANULADA'
          ORDER BY f.factura_id DESC LIMIT 1
        ) AS factura_balance_pendiente,
        (
          SELECT f.estado
          FROM admin.facturas f
          WHERE f.orden_trabajo_id = ot.orden_trabajo_id AND f.empresa_id = c.empresa_id AND f.estado <> 'ANULADA'
          ORDER BY f.factura_id DESC LIMIT 1
        ) AS factura_estado,
        COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ui_mec.nombre, ui_mec.apellido)), ''), ui_mec.correo_electronico, ('Mecánico #' || u_mec.usuario_id::text)) AS mecanico_nombre,
        c_mec.nombre AS mecanico_cargo,
        tu_mec.nombre AS mecanico_tipo,
        u_mec.usuario_id AS mecanico_id_val,
        c.empresa_id AS empresa_id
      FROM admin.ordenes_trabajo ot
      JOIN admin.clientes c ON ot.cliente_id = c.cliente_id
      LEFT JOIN admin.recepciones r ON ot.recepcion_id = r.recepcion_id
      LEFT JOIN admin.clientes cliente_ot ON cliente_ot.cliente_id = ot.cliente_id
      LEFT JOIN admin.clientes cliente_recepcion ON cliente_recepcion.cliente_id = r.cliente_id
      LEFT JOIN admin.bicicletas bicicleta_ot ON bicicleta_ot.bicicleta_id = ot.bicicleta_id
      LEFT JOIN admin.bicicletas bicicleta_recepcion ON bicicleta_recepcion.bicicleta_id = r.bicicleta_id
      LEFT JOIN admin.estado_orden_trabajo eot ON ot.estado_orden_id = eot.estado_orden_id
      LEFT JOIN admin.prioridad_orden_trabajo pot ON ot.prioridad_orden_id = pot.prioridad_orden_trabajo_id
      LEFT JOIN admin.usuario u_mec ON ot.mecanico_id = u_mec.usuario_id
      LEFT JOIN admin.usuario_identidad ui_mec ON u_mec.usuario_id = ui_mec.usuario_id
      LEFT JOIN admin.cargo c_mec ON ui_mec.cargo_id = c_mec.cargo_id
      LEFT JOIN admin.tipo_usuario tu_mec ON u_mec.tipo_usuario_id = tu_mec.tipo_usuario_id
      WHERE ot.orden_trabajo_id = $1 AND ot.activo = true
    `;

    const orderRes = await query<any>(orderSql, [ordenId]);
    if (!orderRes || orderRes.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND", message: "La orden solicitada no existe." }, { status: 404 });
    }

    const order = orderRes[0];

    // Services query joining bicicleta_componentes & estado_componente
    const servSql = `
      SELECT 
        os.orden_servicio_id AS servicio_id,
        os.orden_servicio_id,
        COALESCE(ts.codigo, os.codigo_servicio) AS codigo_servicio,
        os.tipo_servicio_id,
        ts.nombre AS tipo_servicio_nombre,
        os.estado_orden_servicio_id AS estado_servicio_id,
        eos.nombre AS estado_servicio_nombre,
        eos.codigo AS estado_servicio_codigo,
        os.cantidad,
        os.precio_unitario,
        os.porcentaje_descuento,
        os.valor_descuento,
        COALESCE(NULLIF(os.subtotal, 0), ROUND((os.cantidad * os.precio_unitario) - COALESCE(os.valor_descuento, 0), 2)) AS subtotal,
        os.observacion_tecnica AS motivo_sin_mano_obra,
        os.observacion_tecnica,
        os.fecha_inicio,
        os.fecha_finalizacion,
        COALESCE(os.tiempo_transcurrido, 0) AS tiempo_transcurrido,
        os.bicicleta_componente_id,
        cat.nombre AS componente_categoria,
        bc.marca AS componente_marca,
        bc.modelo AS componente_modelo,
        bc.numero_serie AS componente_numero_serie,
        bc.estado_componente_id AS componente_estado_actual_id,
        est_actual.nombre AS componente_estado_actual_nombre,
        est_actual.nivel_desgaste AS componente_estado_actual_porcentaje,
        os.nuevo_estado_componente_id,
        est_nuevo.nombre AS nuevo_estado_componente_nombre
        ${hasQuoteCols054 ? `,
        os.cotizacion_detalle_id,
        COALESCE(os.origen_cotizacion, false) AS origen_cotizacion,
        os.cantidad_cotizada,
        os.precio_unitario_cotizado,
        COALESCE(os.descuento_manual_cotizado, 0) AS descuento_manual_cotizado,
        COALESCE(os.descuento_nivel_cotizado, 0) AS descuento_nivel_cotizado` : `,
        NULL::integer AS cotizacion_detalle_id,
        false AS origen_cotizacion`}
        ${hasAdjCols057 ? `,
        COALESCE(os.excluida_alcance, false) AS excluida_alcance,
        os.cantidad_ajustada,
        os.descuento_manual_ajustado,
        os.descuento_nivel_ajustado,
        os.motivo_ajuste_cotizacion,
        os.usuario_ajuste_id,
        os.fecha_ajuste` : `,
        false AS excluida_alcance,
        NULL::numeric AS cantidad_ajustada,
        NULL::text AS motivo_ajuste_cotizacion,
        NULL::timestamptz AS fecha_ajuste`}
      FROM admin.orden_servicios os
      LEFT JOIN admin.tipo_servicio ts ON os.tipo_servicio_id = ts.tipo_servicio_id
      LEFT JOIN admin.estado_orden_servicio eos ON os.estado_orden_servicio_id = eos.estado_orden_servicio_id
      LEFT JOIN admin.bicicleta_componentes bc ON os.bicicleta_componente_id = bc.bicicleta_componente_id
      LEFT JOIN admin.categoria_componente cat ON bc.categoria_componente_id = cat.categoria_componente_id
      LEFT JOIN admin.estado_componente est_actual ON bc.estado_componente_id = est_actual.estado_componente_id
      LEFT JOIN admin.estado_componente est_nuevo ON os.nuevo_estado_componente_id = est_nuevo.estado_componente_id
      WHERE os.orden_trabajo_id = $1 AND (os.activo IS DISTINCT FROM false)
      ORDER BY os.orden_servicio_id ASC
    `;
    const servRes = await query<any>(servSql, [ordenId]);

    // Populate mano_obra and productos for each service
    const srvIds = (servRes || []).map((s: any) => s.servicio_id);
    let allManoObra: any[] = [];
    let allProductos: any[] = [];

    if (srvIds.length > 0) {
      allManoObra = await query<any>(`
        SELECT 
          mo.orden_servicio_mano_obra_id AS mano_obra_id,
          mo.orden_servicio_mano_obra_id AS id,
          mo.orden_servicio_id,
          mo.usuario_id AS mecanico_usuario_id,
          mo.usuario_id,
          COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ui.nombre, ui.apellido)), ''), ui.correo_electronico, u.usuario_id::text) AS mecanico_nombre,
          COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ui.nombre, ui.apellido)), ''), ui.correo_electronico, u.usuario_id::text) AS usuario_nombre,
          mo.fecha_inicio,
          mo.fecha_finalizacion,
          mo.minutos_trabajados,
          ROUND(mo.minutos_trabajados / 60.0, 2) AS horas_trabajadas,
          ROUND(mo.minutos_trabajados / 60.0, 2) AS horas_reales,
          mo.costo_hora,
          mo.costo_total AS subtotal,
          COALESCE(mo.detalle_mano_obra, mo.observacion) AS detalle_mano_obra,
          mo.observacion AS descripcion,
          mo.observacion AS observaciones,
          (mo.fecha_finalizacion IS NULL) AS es_abierta
        FROM admin.orden_servicio_mano_obra mo
        LEFT JOIN admin.usuario u ON mo.usuario_id = u.usuario_id
        LEFT JOIN admin.usuario_identidad ui ON u.usuario_id = ui.usuario_id
        WHERE mo.orden_servicio_id = ANY($1) 
          AND (mo.activo IS DISTINCT FROM false)
          AND mo.detalle_mano_obra IS NOT NULL
          AND BTRIM(mo.detalle_mano_obra) <> ''
        ORDER BY mo.orden_servicio_mano_obra_id ASC
      `, [srvIds]);
    }

    allProductos = await query<Record<string, unknown>>(`
      SELECT
        op.orden_producto_id,
        op.orden_producto_id AS id,
        op.orden_trabajo_id,
        op.orden_servicio_id,
        op.producto_id,
        op.almacen_id,
        alm.codigo AS almacen_codigo,
        COALESCE(alm.nombre, 'Almacén #' || op.almacen_id::text) AS almacen_nombre,
        op.utilizado,
        CASE WHEN op.utilizado = true THEN 'Consumido' ELSE 'Reservado' END AS estado_inventario,
        COALESCE(p.codigo_producto, 'PRD-' || LPAD(op.producto_id::text, 3, '0')) AS codigo,
        COALESCE(p.nombre, 'Producto #' || op.producto_id::text) AS producto_nombre,
        COALESCE(p.nombre, 'Producto #' || op.producto_id::text) AS nombre,
        p.codigo_producto,
        p.descripcion AS producto_descripcion,
        op.cantidad,
        op.precio_unitario,
        op.porcentaje_descuento,
        op.valor_descuento,
        op.subtotal,
        op.observacion
        ${hasQuoteCols054 ? `,
        op.cotizacion_detalle_id,
        COALESCE(op.origen_cotizacion, false) AS origen_cotizacion,
        op.cantidad_cotizada,
        op.precio_unitario_cotizado,
        COALESCE(op.descuento_manual_cotizado, 0) AS descuento_manual_cotizado,
        COALESCE(op.descuento_nivel_cotizado, 0) AS descuento_nivel_cotizado` : `,
        NULL::integer AS cotizacion_detalle_id,
        false AS origen_cotizacion`}
        ${hasAdjCols057 ? `,
        COALESCE(op.excluida_alcance, false) AS excluida_alcance,
        op.cantidad_ajustada,
        op.descuento_manual_ajustado,
        op.descuento_nivel_ajustado,
        op.motivo_ajuste_cotizacion,
        op.usuario_ajuste_id,
        op.fecha_ajuste` : `,
        false AS excluida_alcance,
        NULL::numeric AS cantidad_ajustada,
        NULL::text AS motivo_ajuste_cotizacion,
        NULL::timestamptz AS fecha_ajuste`}
      FROM admin.orden_productos op
      LEFT JOIN admin.productos p ON op.producto_id = p.producto_id
      LEFT JOIN admin.almacenes alm ON op.almacen_id = alm.almacen_id
      WHERE op.orden_trabajo_id = $1
      ORDER BY op.orden_producto_id ASC
    `, [ordenId]);

    const pool = getPool();
    const serviciosEnriquecidos = await Promise.all((servRes || []).map(async (s: any) => {
      const serviceManoObra = allManoObra.filter((m: any) => m.orden_servicio_id === s.servicio_id);
      const serviceProductos = allProductos.filter((p: any) => p.orden_servicio_id === s.servicio_id);
      const cronStatus = await getCronometroStatus(pool, s.servicio_id);
      return {
        ...s,
        componente: s.bicicleta_componente_id ? {
          id: s.bicicleta_componente_id,
          categoria: s.componente_categoria || "Componente",
          marca: s.componente_marca || "",
          modelo: s.componente_modelo || "",
          numero_serie: s.componente_numero_serie || "",
          estado_actual_id: s.componente_estado_actual_id,
          estado_actual_nombre: s.componente_estado_actual_nombre || "",
          estado_actual_porcentaje: s.componente_estado_actual_porcentaje || 0
        } : null,
        en_proceso_cronometro: cronStatus.activo,
        cronometro: cronStatus,
        mano_obra: serviceManoObra,
        productos: serviceProductos
      };
    }));

    // History query
    const histSql = `
      SELECT 
        ohe.orden_historial_estado_id AS historial_id,
        ohe.estado_anterior_id,
        e1.codigo AS estado_anterior_codigo,
        e1.nombre AS estado_anterior_nombre,
        e1.color_estado AS estado_anterior_color,
        ohe.estado_nuevo_id,
        e2.codigo AS estado_nuevo_codigo,
        e2.nombre AS estado_nuevo_nombre,
        e2.color_estado AS estado_nuevo_color,
        ohe.usuario_cambio AS usuario_id,
        COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ui.nombre, ui.apellido)), ''), u.usuario_id::text) AS usuario_nombre,
        ohe.comentario,
        COALESCE(ohe.comentario, 'Cambio de estado de la orden') AS observaciones,
        COALESCE(ohe.fecha_cambio, ohe.fecha_registro) AS fecha
      FROM admin.orden_historial_estado ohe
      LEFT JOIN admin.estado_orden_trabajo e1 ON ohe.estado_anterior_id = e1.estado_orden_id
      LEFT JOIN admin.estado_orden_trabajo e2 ON ohe.estado_nuevo_id = e2.estado_orden_id
      LEFT JOIN admin.usuario u ON ohe.usuario_cambio = u.usuario_id
      LEFT JOIN admin.usuario_identidad ui ON u.usuario_id = ui.usuario_id
      WHERE ohe.orden_trabajo_id = $1 AND (ohe.activo IS DISTINCT FROM false)
      ORDER BY COALESCE(ohe.fecha_cambio, ohe.fecha_registro) DESC
    `;
    const histRes = await query<any>(histSql, [ordenId]);

    // Recalculate financial summary
    const summary = await recalculateWorkOrderTotals({ query }, ordenId);

    // Query all active open timer sessions grouped by service, calculating live seconds since start
    const openSessions = await query<any>(`
      SELECT
          osm.orden_servicio_id,
          COUNT(*)::integer AS sesiones_abiertas,
          MIN(osm.fecha_inicio) AS fecha_inicio_abierta,
          EXTRACT(EPOCH FROM (NOW() - MIN(osm.fecha_inicio)))::bigint AS segundos_abiertos
      FROM admin.orden_servicio_mano_obra osm
      JOIN admin.orden_servicios os ON os.orden_servicio_id = osm.orden_servicio_id
      JOIN admin.estado_orden_servicio eos ON eos.estado_orden_servicio_id = os.estado_orden_servicio_id
      WHERE os.orden_trabajo_id = $1
        AND os.activo IS DISTINCT FROM false
        AND eos.codigo = 'EN_PROCESO'
        AND osm.fecha_finalizacion IS NULL
        AND osm.activo IS DISTINCT FROM false
        AND (osm.detalle_mano_obra IS NULL OR BTRIM(osm.detalle_mano_obra) = '')
        AND (osm.observacion IS NULL OR BTRIM(osm.observacion) = '')
      GROUP BY osm.orden_servicio_id
    `, [ordenId]);

    const duplicados: number[] = [];
    let segundosAbiertosSum = 0;
    let tiempoTotalConfiable = true;

    for (const row of openSessions) {
      if (row.sesiones_abiertas > 1) {
        duplicados.push(row.orden_servicio_id);
        tiempoTotalConfiable = false;
      } else if (tiempoTotalConfiable) {
        segundosAbiertosSum += Number(row.segundos_abiertos || 0);
      }
    }

    const totalPersistido = Number(order.total_tiempo_transcurrido || 0);
    const totalVivo = tiempoTotalConfiable ? (totalPersistido + segundosAbiertosSum) : totalPersistido;

    const nowRes = await query<any>(`SELECT NOW() AS calculado_en`);
    const calculadoEn = nowRes[0]?.calculado_en || new Date();

    const resumen_financiero = {
      servicios: (servRes || []).map((s: any) => ({
        servicio_id: s.servicio_id,
        descripcion: s.tipo_servicio_nombre || s.descripcion_servicio || "Servicio",
        observacion_tecnica: s.observacion_tecnica || s.motivo_sin_mano_obra || "",
        cantidad: Number(s.cantidad ?? 1),
        precio_unitario: Number(s.precio_unitario || s.precio_acordado || 0),
        descuento: Number(s.valor_descuento || 0),
        subtotal: Number(s.subtotal || 0),
        origen_cotizacion: Boolean(s.origen_cotizacion),
        excluida_alcance: Boolean(s.excluida_alcance),
        cantidad_cotizada: s.cantidad_cotizada != null ? Number(s.cantidad_cotizada) : null,
        cantidad_ajustada: s.cantidad_ajustada != null ? Number(s.cantidad_ajustada) : null,
      })),
      mano_obra: allManoObra.map((m: any) => ({
        mano_obra_id: m.mano_obra_id,
        servicio_id: m.orden_servicio_id,
        detalle_mano_obra: m.detalle_mano_obra || m.descripcion || m.observacion || "Mano de obra",
        horas_reales: Number(m.horas_reales || m.horas_trabajadas || 0),
        costo_hora: Number(m.costo_hora || 0),
        subtotal: Number(m.subtotal || 0)
      })),
      productos: allProductos.map((p: any) => ({
        orden_producto_id: p.orden_producto_id,
        servicio_id: p.orden_servicio_id,
        producto_nombre: p.producto_nombre || p.nombre || "Producto",
        cantidad: Number(p.cantidad ?? 1),
        precio_unitario: Number(p.precio_unitario || 0),
        descuento: Number(p.valor_descuento || 0),
        subtotal: Number(p.subtotal || 0),
        utilizado: Boolean(p.utilizado),
        estado_inventario: p.estado_inventario || (p.utilizado ? "Consumido" : "Reservado"),
        origen_cotizacion: Boolean(p.origen_cotizacion),
        excluida_alcance: Boolean(p.excluida_alcance),
        cantidad_cotizada: p.cantidad_cotizada != null ? Number(p.cantidad_cotizada) : null,
        cantidad_ajustada: p.cantidad_ajustada != null ? Number(p.cantidad_ajustada) : null,
      }))
    };

    // Compute progress metrics
    const catalogStatusRes = await query<{ estado_orden_servicio_id: number; codigo: string }>(`
      SELECT estado_orden_servicio_id, UPPER(codigo) AS codigo
      FROM admin.estado_orden_servicio
      WHERE (activo IS DISTINCT FROM false)
    `);

    const statusMap = new Map<string, number>();
    for (const r of catalogStatusRes || []) {
      statusMap.set(r.codigo, r.estado_orden_servicio_id);
    }

    const idCompletado = statusMap.get("COMPLETADO") || 3;
    const idCancelado = statusMap.get("CANCELADO") || 4;

    const applicableServices = (servRes || []).filter(
      (s: any) => s.estado_servicio_id !== idCancelado && !Boolean(s.excluida_alcance)
    );
    const totalApplicable = applicableServices.length;
    const completedServices = applicableServices.filter(
      (s: any) => s.estado_servicio_id === idCompletado
    ).length;

    const progresoPorcentaje = totalApplicable > 0
      ? Math.round((completedServices / totalApplicable) * 100)
      : 0;

    const totalSegundosTrabajados = allManoObra.reduce((sum: number, m: any) => {
      const mins = Number(m.minutos_trabajados || 0);
      return sum + Math.max(0, Math.floor(mins * 60));
    }, 0);

    const totalHorasRegistradas = Math.round((totalSegundosTrabajados / 3600.0) * 10) / 10;

    const getInitials = (name: string) => {
      if (!name) return "MC";
      const parts = name.trim().split(/\s+/);
      if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
      return parts[0].substring(0, 2).toUpperCase();
    };

    const commercialOverview = await getWorkOrderCommercialOverview(
      null,
      ordenId,
      Number(orderEmpresaId),
      session.usuario_id
    );

    const resPayload = NextResponse.json({
      success: true,
      data: {
        ...order,
        es_orden_cotizada: Boolean(order.origen_cotizacion_id),
        origen_cotizacion_id: order.origen_cotizacion_id ?? null,
        cotizacion_codigo: order.cotizacion_codigo ?? null,
        commercial_overview: commercialOverview,
        total_tiempo_transcurrido: totalPersistido,
        total_tiempo_transcurrido_vivo: totalVivo,
        tiempo_total_calculado_en: new Date(calculadoEn).toISOString(),
        tiempo_total_confiable: tiempoTotalConfiable,
        servicios_con_sesiones_duplicadas: duplicados,
        tiempo_total: {
          segundos_persistidos: totalPersistido,
          segundos_en_vivo: totalVivo,
          calculado_en: new Date(calculadoEn).toISOString(),
          tiempo_total_confiable: tiempoTotalConfiable,
          servicios_con_sesiones_duplicadas: duplicados
        },
        bicicleta_id: Number(order.bicicleta_id || 0),
        bicicleta: order.bicicleta_id ? {
          bicicleta_id: Number(order.bicicleta_id),
          marca: order.bicicleta_marca || "",
          modelo: order.bicicleta_modelo || "",
          ano: order.bicicleta_ano || null,
          serie: order.bicicleta_serie || ""
        } : null,
        mecanico_id: order.mecanico_id || null,
        mecanico_nombre: order.mecanico_nombre || null,
        mecanico: order.mecanico_id ? {
          id: order.mecanico_id,
          nombre_completo: order.mecanico_nombre,
          iniciales: getInitials(order.mecanico_nombre),
          cargo_nombre: order.mecanico_cargo || order.mecanico_tipo || "Técnico de Taller"
        } : null,
        subtotal_servicios: summary.subtotal_servicios,
        subtotal_mano_obra: summary.subtotal_mano_obra,
        subtotal_productos: summary.subtotal_productos,
        total_descuentos: (summary.descuento_servicios || 0) + (summary.descuento_productos || 0) + (summary.otros_descuentos || 0),
        subtotal_bruto: summary.subtotal_bruto,
        subtotal_neto: summary.subtotal_neto,
        impuesto: summary.impuesto,
        total_orden: summary.total_orden,
        progreso: {
          porcentaje: progresoPorcentaje,
          servicios_totales: totalApplicable,
          servicios_completados: completedServices,
          segundos_trabajados: totalSegundosTrabajados,
          horas_registradas: totalHorasRegistradas
        },
        servicios: serviciosEnriquecidos,
        productos: (allProductos || []).map((p: any) => ({
          orden_producto_id: p.orden_producto_id,
          id: p.orden_producto_id,
          orden_trabajo_id: p.orden_trabajo_id,
          orden_servicio_id: p.orden_servicio_id,
          producto_id: p.producto_id,
          almacen_id: p.almacen_id,
          almacen_codigo: p.almacen_codigo,
          almacen_nombre: p.almacen_nombre,
          utilizado: Boolean(p.utilizado),
          estado_inventario: p.estado_inventario || (p.utilizado ? "Consumido" : "Reservado"),
          codigo: p.codigo || p.codigo_producto || `PRD-${String(p.producto_id).padStart(3, "0")}`,
          codigo_producto: p.codigo_producto || p.codigo,
          nombre: p.producto_nombre || p.nombre || "Producto / Repuesto",
          producto_nombre: p.producto_nombre || p.nombre || "Producto / Repuesto",
          cantidad: Number(p.cantidad ?? 1),
          precio_unitario: Number(p.precio_unitario || 0),
          porcentaje_descuento: Number(p.porcentaje_descuento || 0),
          valor_descuento: Number(p.valor_descuento || 0),
          subtotal: Number(p.subtotal || 0),
          observacion: p.observacion || null,
          cotizacion_detalle_id: p.cotizacion_detalle_id != null ? Number(p.cotizacion_detalle_id) : null,
          origen_cotizacion: Boolean(p.origen_cotizacion),
          cantidad_cotizada: p.cantidad_cotizada != null ? Number(p.cantidad_cotizada) : null,
          precio_unitario_cotizado: p.precio_unitario_cotizado != null ? Number(p.precio_unitario_cotizado) : null,
          descuento_manual_cotizado: Number(p.descuento_manual_cotizado || 0),
          descuento_nivel_cotizado: Number(p.descuento_nivel_cotizado || 0),
          excluida_alcance: Boolean(p.excluida_alcance),
          cantidad_ajustada: p.cantidad_ajustada != null ? Number(p.cantidad_ajustada) : null,
          descuento_manual_ajustado: p.descuento_manual_ajustado != null ? Number(p.descuento_manual_ajustado) : null,
          descuento_nivel_ajustado: p.descuento_nivel_ajustado != null ? Number(p.descuento_nivel_ajustado) : null,
          motivo_ajuste_cotizacion: p.motivo_ajuste_cotizacion || null,
          fecha_ajuste: p.fecha_ajuste || null
        })),
        historial: histRes || [],
        resumen_financiero,
        permisos: {
          ...perms,
          puede_ajustar_comercial: commercialOverview.puede_ajustar_comercial,
          rbac_ajustar_comercial: commercialOverview.rbac_ajustar_comercial,
          infra_ajustes_ready: commercialOverview.infra_ready,
        },
        puede_eliminar: perms.puede_eliminar
      }
    });
    resPayload.headers.set("x-perm-ver", perms.puede_ver ? "true" : "false");
    resPayload.headers.set("x-perm-crear", perms.puede_crear ? "true" : "false");
    resPayload.headers.set("x-perm-editar", perms.puede_editar ? "true" : "false");
    resPayload.headers.set("x-perm-eliminar", perms.puede_eliminar ? "true" : "false");
    resPayload.headers.set("x-perm-exportar", perms.puede_exportar ? "true" : "false");
    resPayload.headers.set("x-perm-asignar", perms.puede_asignar ? "true" : "false");
    resPayload.headers.set("x-perm-cerrar", perms.puede_cerrar ? "true" : "false");
    resPayload.headers.set("x-perm-reabrir", perms.puede_reabrir ? "true" : "false");
    resPayload.headers.set("x-perm-mover", perms.puede_mover ? "true" : "false");
    return resPayload;
  } catch (error: any) {
    console.error("GET /api/taller/ordenes/[id] exception:", error);
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Ocurrió un error al procesar la solicitud." },
      { status: 500 }
    );
  }
}

/**
 * Consume automáticamente todos los repuestos pendientes (utilizado = false) de la orden de trabajo.
 * Descuenta simultáneamente cantidad_actual y cantidad_reservada en existencias_producto,
 * registra el movimiento físico SAL_ORDEN (tipo 2) en admin.movimientos_inventario con código oficial CRT,
 * marca orden_productos.utilizado = true y audita cada consumo.
 */
async function autoConsumirRepuestosPendientes(
  client: PoolClient,
  ordenId: number,
  currentOrder: Record<string, unknown>,
  session: { usuario_id: number; empresa_id: number }
): Promise<number> {
  const opExclCheck = await client.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'admin' AND table_name = 'orden_productos' AND column_name = 'excluida_alcance'
     LIMIT 1`
  );
  const hasExclCol = opExclCheck.rows.length > 0;

  const pendingProductsRes = await client.query(`
    SELECT
      op.orden_producto_id,
      op.orden_trabajo_id,
      op.orden_servicio_id,
      op.producto_id,
      op.almacen_id,
      op.cantidad,
      op.precio_unitario,
      op.subtotal,
      op.utilizado,
      p.nombre AS producto_nombre,
      p.codigo_producto
    FROM admin.orden_productos op
    JOIN admin.productos p ON op.producto_id = p.producto_id
    WHERE op.orden_trabajo_id = $1 AND op.utilizado = false
      ${hasExclCol ? "AND COALESCE(op.excluida_alcance, false) = false" : ""}
    ORDER BY op.producto_id ASC, op.almacen_id ASC, op.orden_producto_id ASC
    FOR UPDATE OF op
  `, [ordenId]);

  const items = pendingProductsRes.rows;
  if (items.length === 0) return 0;

  for (const item of items) {
    const cantidadLinea = parseFloat(item.cantidad || "0");
    if (isNaN(cantidadLinea) || cantidadLinea <= 0) {
      throw new Error(`La cantidad del repuesto '${item.producto_nombre}' es inválida o menor o igual a cero.`);
    }

    if (!item.almacen_id) {
      throw new Error(`El repuesto '${item.producto_nombre}' no tiene asignado un almacén de procedencia.`);
    }

    // Bloquear existencia FOR UPDATE
    const exRes = await client.query(`
      SELECT
        existencia_producto_id,
        cantidad_actual,
        cantidad_reservada,
        costo_promedio,
        (cantidad_actual - cantidad_reservada) AS disponible
      FROM admin.existencias_producto
      WHERE empresa_id = $1 AND producto_id = $2 AND almacen_id = $3
      FOR UPDATE
    `, [session.empresa_id, item.producto_id, item.almacen_id]);

    if (exRes.rows.length === 0) {
      throw new Error(`No existe registro de inventario para el repuesto '${item.producto_nombre}' en el almacén asignado.`);
    }

    const ex = exRes.rows[0];
    const stockActual = parseFloat(ex.cantidad_actual || "0");
    const stockReservado = parseFloat(ex.cantidad_reservada || "0");
    const costoPromedio = parseFloat(ex.costo_promedio || "0");

    if (stockReservado < cantidadLinea || stockReservado > stockActual || stockReservado < 0) {
      throw new Error(`Inconsistencia en stock reservado para '${item.producto_nombre}': Se intentan consumir ${cantidadLinea} unidades pero la reserva registrada es ${stockReservado} (Stock actual: ${stockActual}).`);
    }

    if (stockActual < cantidadLinea) {
      throw new Error(`Inconsistencia de stock físico para '${item.producto_nombre}': La existencia cuenta con ${stockActual} unidades físicas, insuficiente para consumir ${cantidadLinea}.`);
    }

    // Secuencia oficial de movimiento (CRT)
    const codigoMovimiento = await generarCodigoMovimiento(
      client,
      session.empresa_id,
      INVENTORY_SYSTEM_CODES.CONSUMO_TALLER
    );

    const nuevoStockActual = Number((stockActual - cantidadLinea).toFixed(4));
    const nuevoStockReservado = Number((stockReservado - cantidadLinea).toFixed(4));

    await client.query(`
      UPDATE admin.existencias_producto
      SET
        cantidad_actual = $1,
        cantidad_reservada = $2,
        fecha_ultimo_movimiento = NOW(),
        fecha_actualizacion = NOW(),
        usuario_actualizacion = $3
      WHERE existencia_producto_id = $4
    `, [nuevoStockActual, nuevoStockReservado, session.usuario_id, ex.existencia_producto_id]);

    const costoUnitarioMov = costoPromedio > 0 ? costoPromedio : 0;
    const costoTotalMov = Number((cantidadLinea * costoUnitarioMov).toFixed(2));
    const observacionMov = `Consumo automático al marcar lista para entrega: ${item.producto_nombre} (${item.codigo_producto || `PRD-${item.producto_id}`}) en OT #${currentOrder.codigo_orden || ordenId} [Línea #${item.orden_producto_id}]`;

    const insMovRes = await client.query(`
      INSERT INTO admin.movimientos_inventario (
        empresa_id,
        producto_id,
        almacen_id,
        tipo_movimiento_id,
        cantidad,
        costo_unitario,
        costo_total,
        stock_anterior,
        stock_nuevo,
        orden_trabajo_id,
        orden_servicio_id,
        orden_producto_id,
        referencia,
        observacion,
        codigo_movimiento,
        fecha_movimiento,
        usuario_movimiento,
        fecha_registro,
        usuario_registro
      ) VALUES (
        $1, $2, $3, 2, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW(), $15, NOW(), $15
      ) RETURNING movimiento_inventario_id
    `, [
      session.empresa_id,
      item.producto_id,
      item.almacen_id,
      cantidadLinea,
      costoUnitarioMov,
      costoTotalMov,
      stockActual,
      nuevoStockActual,
      ordenId,
      item.orden_servicio_id || null,
      item.orden_producto_id,
      currentOrder.codigo_orden || `OT-${ordenId}`,
      observacionMov,
      codigoMovimiento,
      session.usuario_id
    ]);

    const movimientoId = insMovRes.rows[0]?.movimiento_inventario_id;

    await client.query(`
      UPDATE admin.orden_productos
      SET
        utilizado = true,
        fecha_actualizacion = NOW(),
        usuario_actualizacion = $1
      WHERE orden_producto_id = $2
    `, [session.usuario_id, item.orden_producto_id]);

    await recordUserAudit({
      userId: session.usuario_id,
      accion: "CONSUMIR_REPUESTO_ORDEN",
      valorAnterior: {
        orden_producto_id: item.orden_producto_id,
        utilizado: false,
        cantidad: cantidadLinea,
        stock_actual_anterior: stockActual,
        stock_reservado_anterior: stockReservado
      },
      valorNuevo: {
        orden_producto_id: item.orden_producto_id,
        utilizado: true,
        cantidad: cantidadLinea,
        stock_actual_nuevo: nuevoStockActual,
        stock_reservado_nuevo: nuevoStockReservado,
        codigo_movimiento: codigoMovimiento,
        movimiento_inventario_id: movimientoId
      },
      motivo: `Consumo automático al marcar OT #${currentOrder.codigo_orden || ordenId} como lista para entrega`,
      resultado: "COMPLETADO",
      client,
      throwOnError: true
    });
  }

  return items.length;
}

// PUT /api/taller/ordenes/[id]
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  if (!id || typeof id !== "string" || !/^\d+$/.test(id.trim())) {
    return NextResponse.json(
      { error: "INVALID_ID", message: "Identificador de orden inválido." },
      { status: 400 }
    );
  }
  const ordenId = Number(id.trim());

  const session = await getWorkshopSession();
  if (!session || !session.usuario_id) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "Sesión inválida o expirada." },
      { status: 401 }
    );
  }

  const perms = await getScreenPermissions("TALLER_ORDENES", session.usuario_id);

  const pool = getPool();
  const client = await pool.connect();

  try {
    const body = await req.json();
    const {
      accion,
      estado_orden_id,
      prioridad_id,
      prioridad_orden_id,
      observacion_interna,
      observacion_cambio_estado,
      diagnostico_inicial,
      fecha_entrega_estimada,
    } = body;

    const targetPrioridadId = prioridad_id !== undefined ? prioridad_id : prioridad_orden_id;

    await client.query("BEGIN");

    // Lock Order Row & join clientes for canonical empresa_id safely
    const orderRes = await client.query(`
      SELECT 
        ot.orden_trabajo_id, 
        ot.codigo_orden,
        ot.recepcion_id,
        ot.cliente_id,
        ot.bicicleta_id,
        ot.estado_orden_id, 
        ot.prioridad_orden_id, 
        ot.fecha_entrega_estimada, 
        ot.diagnostico_inicial, 
        ot.observacion_interna,
        ot.usuario_registro,
        ot.mecanico_id,
        ot.facturado,
        ot.fecha_facturacion,
        ot.usuario_facturacion_id,
        COALESCE(ot.total_orden, ot.subtotal_general, 0) AS total_orden,
        c.empresa_id AS empresa_id
      FROM admin.ordenes_trabajo ot
      JOIN admin.clientes c ON ot.cliente_id = c.cliente_id
      WHERE ot.orden_trabajo_id = $1 AND ot.activo = true
      FOR UPDATE OF ot
    `, [ordenId]);

    if (orderRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: "NOT_FOUND", title: "Orden no encontrada", message: "Orden de trabajo no encontrada." },
        { status: 404 }
      );
    }

    const currentOrder = orderRes.rows[0];
    const currentStateId = currentOrder.estado_orden_id;

    if (
      session.empresa_id == null ||
      currentOrder.empresa_id == null ||
      Number(session.empresa_id) !== Number(currentOrder.empresa_id)
    ) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        {
          error: "NOT_FOUND",
          title: "Orden no encontrada",
          message: "Orden de trabajo no encontrada."
        },
        { status: 404 }
      );
    }

    // Resolve Status Catalog from admin.estado_orden_trabajo
    const catalogRes = await client.query(`
      SELECT estado_orden_id, UPPER(codigo) AS codigo, nombre
      FROM admin.estado_orden_trabajo
      WHERE (activo IS DISTINCT FROM false)
    `);

    const codeToIdMap = new Map<string, number>();
    const idToCodeMap = new Map<number, { id: number; codigo: string; nombre: string }>();

    for (const row of catalogRes.rows || []) {
      codeToIdMap.set(row.codigo, row.estado_orden_id);
      idToCodeMap.set(row.estado_orden_id, { id: row.estado_orden_id, codigo: row.codigo, nombre: row.nombre });
    }

    const estadoRecibidaId = codeToIdMap.get("RECIBIDA") || 1;
    const estadoHoldId = codeToIdMap.get("HOLD") || 2;
    const estadoAprobacionId = codeToIdMap.get("APROBACION") || 3;
    const estadoReparacionId = codeToIdMap.get("REPARACION") || 5;
    const estadoListaEntregaId = codeToIdMap.get("LISTA_ENTREGA") || 7;
    const estadoEntregadaId = codeToIdMap.get("ENTREGADA") || 8;

    if (currentStateId === estadoEntregadaId) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        {
          error: "READ_ONLY_ORDER",
          title: "Orden entregada",
          message: "La orden se encuentra en estado ENTREGADA. Está en modo de solo lectura permanente."
        },
        { status: 409 }
      );
    }

    let requestedStateId: number | undefined = undefined;
    if (accion === "MARCAR_LISTA_ENTREGA") {
      requestedStateId = estadoListaEntregaId;
    } else if (accion === "INICIAR_REPARACION" || accion === "REABRIR_REPARACION" || accion === "REANUDAR_REPARACION") {
      requestedStateId = estadoReparacionId;
    } else if (accion === "PONER_EN_HOLD" || accion === "HOLD") {
      requestedStateId = estadoHoldId;
    } else if (accion === "ENTREGAR" || accion === "ENTREGAR_A_CLIENTE") {
      requestedStateId = estadoEntregadaId;
    } else if (estado_orden_id !== undefined && estado_orden_id !== null && estado_orden_id !== "") {
      requestedStateId = parseInt(String(estado_orden_id), 10);
    }

    const isStateChangeRequested = requestedStateId !== undefined && requestedStateId !== currentStateId;

    if (!isStateChangeRequested) {
      const isAssigningMechanic = body.mecanico_id !== undefined && (
        currentOrder.mecanico_id === null
          ? (body.mecanico_id !== null && body.mecanico_id !== "" && body.mecanico_id !== 0)
          : String(body.mecanico_id) !== String(currentOrder.mecanico_id)
      );

      const isEditingOtherFields = (
        body.prioridad_id !== undefined ||
        body.diagnostico_inicial !== undefined ||
        body.descripcion_cliente !== undefined ||
        body.fecha_estimada_entrega !== undefined ||
        body.kilometraje !== undefined ||
        body.observaciones !== undefined ||
        body.notas !== undefined
      );

      if (isEditingOtherFields && !perms.puede_editar) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            error: "FORBIDDEN",
            title: "No tienes permiso para editar esta orden",
            message: "No tienes permiso para cambiar la configuración de esta orden. Se requiere el privilegio EDITAR."
          },
          { status: 403 }
        );
      }

      if (isAssigningMechanic && !perms.puede_asignar) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            error: "FORBIDDEN",
            title: "Sin permiso de asignación",
            message: "No tienes permiso para asignar o cambiar el mecánico de esta orden. Se requiere el privilegio ASIGNAR."
          },
          { status: 403 }
        );
      }

      if (!isAssigningMechanic && !isEditingOtherFields && !perms.puede_editar && !perms.puede_asignar) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            error: "FORBIDDEN",
            title: "No tienes permiso para modificar esta orden",
            message: "No tienes permiso para modificar esta orden de trabajo."
          },
          { status: 403 }
        );
      }

      let validatedMecanicoId = currentOrder.mecanico_id;
      if (body.mecanico_id !== undefined) {
        if (body.mecanico_id === null || body.mecanico_id === "" || body.mecanico_id === 0) {
          validatedMecanicoId = null;
        } else {
          const mId = parseInt(body.mecanico_id, 10);
          if (!isNaN(mId) && mId > 0) {
            const mecCheck = await client.query(
              `SELECT usuario_id FROM admin.usuario WHERE usuario_id = $1 AND empresa_id = $2 AND (estado = 'ACTIVO' OR estado IS NULL) LIMIT 1`,
              [mId, session.empresa_id]
            );
            if (!mecCheck.rows.length) {
              await client.query("ROLLBACK");
              return NextResponse.json({
                error: "INVALID_MECHANIC",
                message: "El mecánico asignado no pertenece a su empresa o no está activo."
              }, { status: 400 });
            }
            validatedMecanicoId = mId;
          }
        }
      }

      // Handle Reception Change and sync Cliente & Bicicleta
      let validatedRecepcionId = currentOrder.recepcion_id;
      let validatedClienteId = currentOrder.cliente_id;
      let validatedBicicletaId = currentOrder.bicicleta_id;

      if (body.recepcion_id !== undefined && body.recepcion_id !== null && Number(body.recepcion_id) !== Number(currentOrder.recepcion_id)) {
        const targetRecId = parseInt(String(body.recepcion_id), 10);
        const recRes = await client.query(`
          SELECT r.recepcion_id, r.cliente_id, r.bicicleta_id, r.convertido_orden_id, c.empresa_id
          FROM admin.recepciones r
          JOIN admin.clientes c ON r.cliente_id = c.cliente_id
          WHERE r.recepcion_id = $1 AND (r.activo = true OR r.activo IS NULL) AND r.fecha_eliminacion IS NULL
          FOR UPDATE OF r
        `, [targetRecId]);

        if (recRes.rows.length === 0 || Number(recRes.rows[0].empresa_id) !== Number(session.empresa_id)) {
          await client.query("ROLLBACK");
          return NextResponse.json({
            error: "RECEPTION_NOT_FOUND",
            message: "La recepción seleccionada no existe o no pertenece a su empresa."
          }, { status: 404 });
        }

        const targetRec = recRes.rows[0];
        if (targetRec.convertido_orden_id && Number(targetRec.convertido_orden_id) !== ordenId) {
          await client.query("ROLLBACK");
          return NextResponse.json({
            error: "RECEPTION_ALREADY_LINKED",
            message: "Esta recepción ya está asociada a otra orden de trabajo."
          }, { status: 409 });
        }

        // Unlink previous reception if it was linked to this OT
        if (currentOrder.recepcion_id) {
          await client.query(`
            UPDATE admin.recepciones
            SET convertido_orden_id = NULL, fecha_modificacion = NOW(), usuario_modificacion = $1
            WHERE recepcion_id = $2 AND convertido_orden_id = $3
          `, [session.usuario_id, currentOrder.recepcion_id, ordenId]);
        }

        // Link new reception
        await client.query(`
          UPDATE admin.recepciones
          SET convertido_orden_id = $1, fecha_modificacion = NOW(), usuario_modificacion = $2
          WHERE recepcion_id = $3
        `, [ordenId, session.usuario_id, targetRec.recepcion_id]);

        validatedRecepcionId = targetRec.recepcion_id;
        validatedClienteId = targetRec.cliente_id;
        validatedBicicletaId = targetRec.bicicleta_id;
      }

      // Handle Manual Cliente modification if provided
      if (body.cliente_id !== undefined && body.cliente_id !== null) {
        const targetCliId = parseInt(String(body.cliente_id), 10);
        if (targetCliId && targetCliId !== validatedClienteId) {
          const cliCheck = await client.query(`
            SELECT cliente_id, empresa_id
            FROM admin.clientes
            WHERE cliente_id = $1 AND (activo = true OR activo IS NULL) AND fecha_eliminacion IS NULL
          `, [targetCliId]);

          if (cliCheck.rows.length === 0 || Number(cliCheck.rows[0].empresa_id) !== Number(session.empresa_id)) {
            await client.query("ROLLBACK");
            return NextResponse.json({
              error: "CLIENT_NOT_FOUND",
              message: "El cliente seleccionado no existe o no pertenece a su empresa."
            }, { status: 404 });
          }
          validatedClienteId = targetCliId;
        }
      }

      // Handle Manual Bicicleta modification if provided
      if (body.bicicleta_id !== undefined && body.bicicleta_id !== null) {
        const targetBikeId = parseInt(String(body.bicicleta_id), 10);
        if (targetBikeId) {
          const bikeCheck = await client.query(`
            SELECT bicicleta_id, cliente_id
            FROM admin.bicicletas
            WHERE bicicleta_id = $1 AND (activo = true OR activo IS NULL) AND fecha_eliminacion IS NULL
          `, [targetBikeId]);

          if (bikeCheck.rows.length === 0) {
            await client.query("ROLLBACK");
            return NextResponse.json({
              error: "BIKE_NOT_FOUND",
              message: "La bicicleta seleccionada no existe o está inactiva."
            }, { status: 404 });
          }

          if (Number(bikeCheck.rows[0].cliente_id) !== Number(validatedClienteId)) {
            await client.query("ROLLBACK");
            return NextResponse.json({
              error: "BIKE_NOT_BELONGING_TO_CLIENT",
              message: "La bicicleta seleccionada no pertenece al cliente seleccionado."
            }, { status: 400 });
          }

          validatedBicicletaId = targetBikeId;
        }
      }

      // Bloquear cambio de cliente/recepción de otro cliente si la OT proviene de una cotización aprobada
      const otOriginColCheck = await client.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'admin' AND table_name = 'ordenes_trabajo' AND column_name = 'origen_cotizacion_id'
         LIMIT 1`
      );
      if (otOriginColCheck.rows.length > 0) {
        const otOrigRes = await client.query(
          `SELECT origen_cotizacion_id FROM admin.ordenes_trabajo WHERE orden_trabajo_id = $1`,
          [ordenId]
        );
        if (
          otOrigRes.rows[0]?.origen_cotizacion_id != null &&
          Number(validatedClienteId) !== Number(currentOrder.cliente_id)
        ) {
          await client.query("ROLLBACK");
          return NextResponse.json({
            success: false,
            error: "QUOTED_ORDER_CLIENT_IMMUTABLE",
            message: "No se puede cambiar el cliente o asociar una recepción de otro cliente en una orden de trabajo originada desde una cotización aprobada."
          }, { status: 409 });
        }
      }

      // Handle Services Sync
      if (Array.isArray(body.servicios)) {
        const osQuoteColCheck = await client.query(
          `SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'admin' AND table_name = 'orden_servicios' AND column_name = 'origen_cotizacion'
           LIMIT 1`
        );
        const hasOsOrigenCol = osQuoteColCheck.rows.length > 0;

        const existingServRes = await client.query(`
          SELECT orden_servicio_id, tipo_servicio_id, codigo_servicio, secuencia
                 ${hasOsOrigenCol ? ", COALESCE(origen_cotizacion, false) AS origen_cotizacion" : ""}
          FROM admin.orden_servicios
          WHERE orden_trabajo_id = $1 AND (activo IS DISTINCT FROM false)
        `, [ordenId]);

        const existingServMap = new Map<number, any>();
        existingServRes.rows.forEach(r => existingServMap.set(Number(r.orden_servicio_id), r));
        const incomingServIds = new Set<number>();

        for (const s of body.servicios) {
          const sId = s.orden_servicio_id ? Number(s.orden_servicio_id) : null;
          if (sId && existingServMap.has(sId)) {
            incomingServIds.add(sId);
            if (s.observacion_tecnica !== undefined) {
              await client.query(`
                UPDATE admin.orden_servicios
                SET observacion_tecnica = $1, fecha_actualizacion = NOW(), usuario_actualizacion = $2
                WHERE orden_servicio_id = $3 AND orden_trabajo_id = $4
              `, [s.observacion_tecnica, session.usuario_id, sId, ordenId]);
            }
          } else {
            const tipoServId = Number(s.tipo_servicio_id || s.servicio_id);
            if (!tipoServId) continue;

            const tsCheck = await client.query(`
              SELECT tipo_servicio_id, nombre, precio_base
              FROM admin.tipo_servicio
              WHERE tipo_servicio_id = $1 AND activo = true
            `, [tipoServId]);

            if (!tsCheck.rows.length) {
              await client.query("ROLLBACK");
              return NextResponse.json({
                error: "INVALID_SERVICE_TYPE",
                message: `El tipo de servicio #${tipoServId} no existe o no está activo.`
              }, { status: 400 });
            }

            const ts = tsCheck.rows[0];
            const precioUnit = s.precio_unitario !== undefined && !isNaN(Number(s.precio_unitario))
              ? Number(s.precio_unitario)
              : Number(ts.precio_base || 0);

            const seqRes = await client.query(`
              SELECT COALESCE(MAX(secuencia), 0) + 1 AS next_seq
              FROM admin.orden_servicios
              WHERE orden_trabajo_id = $1
            `, [ordenId]);
            const nextSeq = parseInt(seqRes.rows[0].next_seq, 10);
            const codServ = `SRV-${String(nextSeq).padStart(2, "0")}`;

            const insRes = await client.query(`
              INSERT INTO admin.orden_servicios (
                orden_trabajo_id, codigo_servicio, tipo_servicio_id, estado_orden_servicio_id,
                estado_aprobacion_id, secuencia, usuario_id, cantidad, precio_unitario,
                porcentaje_descuento, valor_descuento, subtotal, observacion_tecnica,
                activo, fecha_registro, usuario_registro
              ) VALUES (
                $1, $2, $3, 1, 1, $4, $5, 1, $6, 0, 0, $6, $7, true, NOW(), $5
              ) RETURNING orden_servicio_id
            `, [
              ordenId, codServ, tipoServId, nextSeq, session.usuario_id,
              precioUnit, s.observacion_tecnica || s.motivo || null
            ]);

            incomingServIds.add(Number(insRes.rows[0].orden_servicio_id));
          }
        }

        // Soft delete removed services
        for (const [existingId, existingServ] of existingServMap.entries()) {
          if (!incomingServIds.has(existingId)) {
            if (hasOsOrigenCol && existingServ?.origen_cotizacion === true) {
              await client.query("ROLLBACK");
              return NextResponse.json({
                success: false,
                error: "QUOTED_LINE_IMMUTABLE",
                message: "No se puede eliminar un servicio proveniente de una cotización aprobada."
              }, { status: 409 });
            }
            await client.query(`
              UPDATE admin.orden_servicios
              SET activo = false, fecha_actualizacion = NOW(), usuario_actualizacion = $1
              WHERE orden_servicio_id = $2 AND orden_trabajo_id = $3
            `, [session.usuario_id, existingId, ordenId]);
          }
        }
      }

      // Handle Products Sync with full Inventory Reservation guarantees
      if (Array.isArray(body.productos)) {
        await syncProductsForWorkOrderUpdate({
          client,
          ordenTrabajoId: ordenId,
          empresaId: session.empresa_id,
          usuarioId: session.usuario_id,
          incomingProducts: body.productos
        });
      }

      const updateRes = await client.query(`
        UPDATE admin.ordenes_trabajo
        SET 
          prioridad_orden_id = COALESCE($1, prioridad_orden_id),
          observacion_interna = COALESCE($2, observacion_interna),
          diagnostico_inicial = COALESCE($3, diagnostico_inicial),
          fecha_entrega_estimada = COALESCE($4, fecha_entrega_estimada),
          mecanico_id = $5,
          recepcion_id = COALESCE($6, recepcion_id),
          cliente_id = COALESCE($7, cliente_id),
          bicicleta_id = COALESCE($8, bicicleta_id),
          fecha_actualizacion = NOW(),
          usuario_actualizacion = $9
        WHERE orden_trabajo_id = $10
        RETURNING *
      `, [
        targetPrioridadId ? parseInt(targetPrioridadId, 10) : null,
        observacion_interna !== undefined ? observacion_interna : null,
        diagnostico_inicial !== undefined ? diagnostico_inicial : null,
        cleanFecha(fecha_entrega_estimada),
        validatedMecanicoId,
        validatedRecepcionId,
        validatedClienteId,
        validatedBicicletaId,
        session.usuario_id,
        ordenId
      ]);

      // Recalculate totals and synchronize invoice
      await recalculateWorkOrderTotals(client, ordenId, session.usuario_id);
      await syncWorkOrderInvoice(client, ordenId, session.usuario_id);

      const afterOrder = updateRes.rows[0];
      const diff = computeDiff(currentOrder, afterOrder);

      if (diff.hasChanges) {
        if (currentOrder.mecanico_id !== validatedMecanicoId) {
          await recordUserAudit({
            userId: session.usuario_id,
            accion: "ASIGNAR_MECANICO_ORDEN",
            valorAnterior: { mecanico_id: currentOrder.mecanico_id },
            valorNuevo: { mecanico_id: validatedMecanicoId },
            motivo: "Reasignación de mecánico de orden",
            resultado: "COMPLETADO",
            client,
            throwOnError: true
          });

          await recordUserActivity({
            userId: session.usuario_id,
            modulo: "TALLER_ORDENES",
            evento: "WORK_ORDER_MECHANIC_ASSIGNED",
            descripcion: `Mecánico #${validatedMecanicoId || 'Ninguno'} asignado a la orden #${ordenId}`,
            resultado: "Exitoso",
            req
          });
        }

        if (currentOrder.recepcion_id !== validatedRecepcionId) {
          await recordUserAudit({
            userId: session.usuario_id,
            accion: "CAMBIAR_RECEPCION_ORDEN",
            valorAnterior: { recepcion_id: currentOrder.recepcion_id },
            valorNuevo: { recepcion_id: validatedRecepcionId },
            motivo: "Cambio de recepción asociada a orden de trabajo",
            resultado: "COMPLETADO",
            client,
            throwOnError: true
          });
        }

        if (currentOrder.cliente_id !== validatedClienteId) {
          await recordUserAudit({
            userId: session.usuario_id,
            accion: "CAMBIAR_CLIENTE_ORDEN",
            valorAnterior: { cliente_id: currentOrder.cliente_id },
            valorNuevo: { cliente_id: validatedClienteId },
            motivo: "Cambio de cliente asociado a orden de trabajo",
            resultado: "COMPLETADO",
            client,
            throwOnError: true
          });
        }

        if (currentOrder.bicicleta_id !== validatedBicicletaId) {
          await recordUserAudit({
            userId: session.usuario_id,
            accion: "CAMBIAR_BICICLETA_ORDEN",
            valorAnterior: { bicicleta_id: currentOrder.bicicleta_id },
            valorNuevo: { bicicleta_id: validatedBicicletaId },
            motivo: "Cambio de bicicleta asociada a orden de trabajo",
            resultado: "COMPLETADO",
            client,
            throwOnError: true
          });
        }

        await recordUserAudit({
          userId: session.usuario_id,
          accion: "ACTUALIZAR_ORDEN_TRABAJO",
          valorAnterior: diff.valorAnterior,
          valorNuevo: diff.valorNuevo,
          motivo: "Actualización de datos generales de la orden",
          resultado: "COMPLETADO",
          client,
          throwOnError: true
        });
      }

      await client.query("COMMIT");

      await recordUserActivity({
        userId: session.usuario_id,
        modulo: "TALLER_ORDENES",
        evento: "WORK_ORDER_UPDATED",
        descripcion: `Orden #${ordenId} (${currentOrder.codigo_orden}) actualizada exitosamente`,
        resultado: "Exitoso",
        req
      });

      return NextResponse.json({
        success: true,
        message: "Orden de trabajo actualizada correctamente."
      }, { status: 200 });
    }

    const targetStateId = requestedStateId!;

    // State Machine allowed transitions
    const ALLOWED_TRANSITIONS: Record<number, number[]> = {
      [estadoRecibidaId]: [estadoReparacionId],
      [estadoHoldId]: [estadoReparacionId],
      [estadoAprobacionId]: [estadoReparacionId],
      [estadoReparacionId]: [estadoHoldId, estadoListaEntregaId],
      [estadoListaEntregaId]: [estadoReparacionId, estadoEntregadaId],
      [estadoEntregadaId]: []
    };

    const isTransitionToHold = (targetStateId === estadoHoldId && currentStateId === estadoReparacionId);
    const isTransitionFromHold = (targetStateId === estadoReparacionId && currentStateId === estadoHoldId);

    let motivoHold = "";
    if (isTransitionToHold) {
      const rawMotivo = body.motivo_hold || body.motivo || body.comentario || body.observacion_cambio_estado || body.motivo_cambio;
      motivoHold = typeof rawMotivo === "string" ? rawMotivo.trim() : "";

      if (!motivoHold || motivoHold.length < 5) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            success: false,
            error: "HOLD_REASON_REQUIRED",
            title: "Motivo de hold requerido",
            message: "El motivo para poner la orden en HOLD es obligatorio y debe contener al menos 5 caracteres."
          },
          { status: 400 }
        );
      }

      if (motivoHold.length > 500) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            success: false,
            error: "HOLD_REASON_TOO_LONG",
            title: "Motivo de hold demasiado largo",
            message: "El motivo de hold no puede exceder los 500 caracteres."
          },
          { status: 400 }
        );
      }
    }

    // Permission Checks (RBAC precedes state machine validation)
    if (targetStateId === estadoReparacionId) {
      const isReopening = (
        accion === "REABRIR_REPARACION" ||
        (currentStateId === estadoListaEntregaId && targetStateId === estadoReparacionId) ||
        (currentStateId === estadoEntregadaId)
      );

      if (isReopening) {
        if (!perms.puede_reabrir) {
          await client.query("ROLLBACK");
          return NextResponse.json(
            { error: "FORBIDDEN", message: "No tienes permiso para reabrir la reparación de esta orden. Se requiere el privilegio REABRIR." },
            { status: 403 }
          );
        }
      } else {
        if (!perms.puede_mover) {
          await client.query("ROLLBACK");
          return NextResponse.json(
            { error: "FORBIDDEN", message: "No tienes permiso para mover esta orden a reparación. Se requiere el privilegio MOVER." },
            { status: 403 }
          );
        }
      }
    } else if (targetStateId === estadoListaEntregaId) {
      if (!perms.puede_mover) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "FORBIDDEN", message: "No tienes permiso para mover esta orden a lista para entrega. Se requiere el privilegio MOVER." },
          { status: 403 }
        );
      }
    } else if (targetStateId === estadoEntregadaId) {
      const despachoPerms = await getScreenPermissions("FACTURACION_DESPACHO", session.usuario_id);
      if (!perms.puede_cerrar && !despachoPerms.puede_cerrar) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "FORBIDDEN", message: "No tienes permiso para cerrar o entregar esta orden de trabajo. Se requiere el privilegio CERRAR." },
          { status: 403 }
        );
      }
    } else {
      if (!perms.puede_mover) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "FORBIDDEN", message: "No tienes permiso para cambiar el estado de esta orden. Se requiere el privilegio MOVER." },
          { status: 403 }
        );
      }
    }

    if (!ALLOWED_TRANSITIONS[currentStateId]?.includes(targetStateId)) {
      await client.query("ROLLBACK");
      await recordUserActivity({
        userId: session.usuario_id,
        modulo: "TALLER_ORDENES",
        evento: "WORK_ORDER_STATE_CHANGE_DENIED",
        descripcion: `Transición no permitida para orden #${ordenId} de estado #${currentStateId} a #${targetStateId}`,
        resultado: "Denegado",
        req
      });
      return NextResponse.json(
        {
          error: "TRANSITION_NOT_ALLOWED",
          title: "No se puede cambiar el estado",
          message: "El cambio de estado solicitado no está permitido."
        },
        { status: 409 }
      );
    }

    if (targetStateId === estadoListaEntregaId) {
      // Check if order has at least one active non-excluded billable item
      const exclSchemaCheck = await client.query(`
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = 'admin'
          AND (
            (table_name IN ('orden_servicios', 'orden_productos') AND column_name = 'excluida_alcance')
            OR (table_name = 'ordenes_trabajo' AND column_name = 'origen_cotizacion_id')
          )
      `);
      const exclSchemaSet = new Set(exclSchemaCheck.rows.map((r: any) => `${r.table_name}.${r.column_name}`));
      const hasSrvExclCol = exclSchemaSet.has("orden_servicios.excluida_alcance");
      const hasProdExclCol = exclSchemaSet.has("orden_productos.excluida_alcance");
      const hasOtOrigCol = exclSchemaSet.has("ordenes_trabajo.origen_cotizacion_id");

      const itemsCountRes = await client.query(`
        SELECT 
          (SELECT COUNT(*)::int FROM admin.orden_servicios WHERE orden_trabajo_id = $1 AND (activo IS DISTINCT FROM false) ${hasSrvExclCol ? "AND COALESCE(excluida_alcance, false) = false" : ""}) AS total_servicios,
          (SELECT COUNT(*)::int FROM admin.orden_productos WHERE orden_trabajo_id = $1 ${hasProdExclCol ? "AND COALESCE(excluida_alcance, false) = false" : ""}) AS total_productos,
          ${hasSrvExclCol ? "(SELECT EXISTS (SELECT 1 FROM admin.orden_servicios WHERE orden_trabajo_id = $1 AND COALESCE(excluida_alcance, false) = true))" : "false"} AS has_srv_excl,
          ${hasProdExclCol ? "(SELECT EXISTS (SELECT 1 FROM admin.orden_productos WHERE orden_trabajo_id = $1 AND COALESCE(excluida_alcance, false) = true))" : "false"} AS has_prod_excl,
          ${hasOtOrigCol ? "(SELECT origen_cotizacion_id IS NOT NULL FROM admin.ordenes_trabajo WHERE orden_trabajo_id = $1)" : "false"} AS is_quoted_ot
      `, [ordenId]);

      const cntRow = itemsCountRes.rows[0] || {};
      const totalItems = Number(cntRow.total_servicios || 0) + Number(cntRow.total_productos || 0);
      const isZeroBillableAfterAdjustment = Boolean(cntRow.has_srv_excl || cntRow.has_prod_excl || cntRow.is_quoted_ot);
      if (totalItems === 0) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          isZeroBillableAfterAdjustment
            ? {
                success: false,
                error: "OT_SIN_CONCEPTOS_FACTURABLES",
                title: "Orden sin conceptos facturables",
                message: "Todos los conceptos cotizados fueron excluidos del alcance y no quedan servicios ni repuestos adicionales para facturar. Registre al menos un concepto adicional o gestione el cierre comercial."
              }
            : {
                success: false,
                error: "ORDER_WITHOUT_ITEMS",
                message: "La orden debe tener al menos un servicio o repuesto antes de marcarse como lista para entrega."
              },
          { status: 409 }
        );
      }

      // Check incomplete services and active timers
      const combinedIncomplete = await queryIncompleteServicesAndTimers(client, ordenId);

      if (combinedIncomplete.length > 0) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            success: false,
            error: "ORDER_HAS_INCOMPLETE_SERVICES",
            message: "No puedes marcar la orden como lista para entrega mientras existan servicios pendientes, en proceso o pausados.",
            data: {
              servicios_incompletos: combinedIncomplete
            }
          },
          { status: 409 }
        );
      }

      // Auto-consumir repuestos reservados pendientes al marcar Lista para Entrega
      try {
        await autoConsumirRepuestosPendientes(client, ordenId, currentOrder, session);
      } catch (consumeErr: unknown) {
        await client.query("ROLLBACK");
        const msg = consumeErr instanceof Error ? consumeErr.message : "No se pudieron consumir automáticamente los repuestos de la orden.";
        return NextResponse.json(
          {
            success: false,
            error: "ERROR_CONSUMO_AUTOMATICO",
            title: "Error al consumir repuestos",
            message: msg
          },
          { status: 409 }
        );
      }
    }

    // Query assigned mechanic/user details for history & response
    const effectiveMecanicoId = currentOrder.mecanico_id || session.usuario_id;
    const mecRes = await client.query(`
      SELECT
        COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ui.nombre, ui.apellido)), ''), ui.correo_electronico, ('Usuario #' || u.usuario_id::text)) AS nombre_completo,
        c.nombre AS cargo_nombre
      FROM admin.usuario u
      LEFT JOIN admin.usuario_identidad ui ON u.usuario_id = ui.usuario_id
      LEFT JOIN admin.cargo c ON c.cargo_id = ui.cargo_id
      WHERE u.usuario_id = $1
    `, [session.usuario_id]);

    const sessionUserName = mecRes.rows[0]?.nombre_completo || `Usuario #${session.usuario_id}`;
    const mecanicoNombre = sessionUserName;
    const mecanicoCargo = mecRes.rows[0]?.cargo_nombre || "Técnico de Taller";

    let historyComment = "";
    const isReopening = (targetStateId === estadoReparacionId && currentStateId === estadoListaEntregaId);
    let reopenedServiceCode: string | null = null;
    let activeInvoiceRecord: any = null;

    if (targetStateId === estadoEntregadaId) {
      // ATOMIC DELIVERY & INVOICING (FIX-FAC-TALLER-1)
      // 1. Validations:
      if (currentStateId !== estadoListaEntregaId) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            success: false,
            error: "ORDER_NOT_READY_FOR_DELIVERY",
            title: "Orden aún no disponible para entrega",
            message: "La orden debe estar lista para entrega antes de entregarla al cliente."
          },
          { status: 409 }
        );
      }

      // Check incomplete services and active timers
      const combinedIncompleteDelivery = await queryIncompleteServicesAndTimers(client, ordenId);

      if (combinedIncompleteDelivery.length > 0) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            success: false,
            error: "ORDER_HAS_INCOMPLETE_SERVICES",
            title: "Orden con servicios pendientes",
            message: "La orden tiene servicios sin completar y no puede entregarse al cliente.",
            data: { servicios_incompletos: combinedIncompleteDelivery }
          },
          { status: 409 }
        );
      }

      // Auto-consumir cualquier repuesto pendiente antes de entregar y facturar
      try {
        await autoConsumirRepuestosPendientes(client, ordenId, currentOrder, session);
      } catch (consumeErr: unknown) {
        await client.query("ROLLBACK");
        const msg = consumeErr instanceof Error ? consumeErr.message : "No se pudieron consumir automáticamente los repuestos de la orden antes de la entrega.";
        return NextResponse.json(
          {
            success: false,
            error: "ERROR_CONSUMO_AUTOMATICO",
            title: "Error al consumir repuestos",
            message: msg
          },
          { status: 409 }
        );
      }

      // 2. Obtener o crear factura activa atómicamente con el motor central de billingService (Sección 8-13)
      let invoiceResult: { factura: any; created: boolean };
      try {
        const obs = body.observacion_entrega || observacion_cambio_estado || observacion_interna || undefined;
        invoiceResult = await getOrCreateInvoiceForWorkOrder({
          orden_trabajo_id: ordenId,
          empresa_id: session.empresa_id || Number(currentOrder.empresa_id || 1),
          usuario_id: session.usuario_id,
          observacion: typeof obs === "string" && obs.trim() ? obs.trim() : undefined
        }, client);
      } catch (invErr: any) {
        await client.query("ROLLBACK");
        console.error("Error al obtener/crear factura en entrega de orden:", invErr);
        const invErrCode = invErr?.code === "OT_SIN_CONCEPTOS_FACTURABLES" ? "OT_SIN_CONCEPTOS_FACTURABLES" : "INVOICE_CREATION_FAILED";
        return NextResponse.json(
          {
            success: false,
            error: invErrCode,
            title: invErrCode === "OT_SIN_CONCEPTOS_FACTURABLES" ? "Orden sin conceptos facturables" : "Error de facturación",
            message: invErr?.message || "No se pudo generar o validar la factura para la orden de trabajo."
          },
          { status: 409 }
        );
      }

      activeInvoiceRecord = invoiceResult.factura;
      const facTotal = Number(activeInvoiceRecord.total || activeInvoiceRecord.total_factura || 0);
      const facPagado = Number(activeInvoiceRecord.monto_pagado || 0);
      const facBalance = Number(
        activeInvoiceRecord.balance_pendiente != null && !isNaN(Number(activeInvoiceRecord.balance_pendiente))
          ? activeInvoiceRecord.balance_pendiente
          : Math.max(0, facTotal - facPagado)
      );
      const condicionVenta = String(activeInvoiceRecord.condicion_venta || "CONTADO").toUpperCase();

      // Validación financiera: Si la factura es CONTADO y tiene saldo pendiente, NO completar entrega
      if (condicionVenta !== "CREDITO" && facTotal > 0 && facBalance > 0.009) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            success: false,
            error: "PAYMENT_REQUIRED",
            title: "Pago Requerido",
            message: `La factura aún tiene un saldo pendiente de RD$ ${facBalance.toFixed(2)}. Complete el pago para entregar la orden.`,
            factura: {
              factura_id: activeInvoiceRecord.factura_id,
              codigo_factura: activeInvoiceRecord.codigo_factura || activeInvoiceRecord.numero_factura || `FAC-${activeInvoiceRecord.factura_id}`,
              numero_factura: activeInvoiceRecord.numero_factura,
              total: facTotal,
              total_factura: facTotal,
              monto_pagado: facPagado,
              balance_pendiente: facBalance,
              estado: activeInvoiceRecord.estado,
              condicion_venta: condicionVenta
            }
          },
          { status: 409 }
        );
      }

      // 3. Transición de estado a ENTREGADA y sincronización legacy facturado (Sección 1, 9, 12, 14)
      const updateDelivRes = await client.query(`
        UPDATE admin.ordenes_trabajo
        SET
          estado_orden_id = $1::integer,
          fecha_entrega_real = COALESCE(fecha_entrega_real, NOW()),
          facturado = true,
          fecha_facturacion = COALESCE(fecha_facturacion, NOW()),
          usuario_facturacion_id = COALESCE(usuario_facturacion_id, $2::integer),
          fecha_actualizacion = NOW(),
          usuario_actualizacion = $2::integer,
          observacion_entrega = COALESCE($3, observacion_entrega)
        WHERE orden_trabajo_id = $4::integer
          AND estado_orden_id = $5::integer
        RETURNING
          orden_trabajo_id,
          codigo_orden,
          estado_orden_id,
          fecha_entrega_real,
          facturado,
          fecha_facturacion,
          usuario_facturacion_id,
          total_orden
      `, [
        estadoEntregadaId,
        session.usuario_id,
        body.observacion_entrega !== undefined ? body.observacion_entrega : (observacion_cambio_estado !== undefined ? observacion_cambio_estado : (observacion_interna !== undefined ? observacion_interna : null)),
        ordenId,
        estadoListaEntregaId
      ]);

      if (updateDelivRes.rowCount !== 1) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            success: false,
            error: "ORDER_STATE_CONFLICT",
            title: "Orden ya procesada",
            message: "La orden no pudo entregarse porque su estado cambió simultáneamente."
          },
          { status: 409 }
        );
      }

      const invoiceCode = activeInvoiceRecord.numero_factura || activeInvoiceRecord.codigo_factura || `FAC-#${activeInvoiceRecord.factura_id}`;
      const actionDesc = invoiceResult.created ? "facturada automáticamente" : "asociada a factura existente";
      historyComment = `Orden entregada al cliente y ${actionDesc} (${invoiceCode}) por ${sessionUserName}.`;

    } else if (targetStateId === estadoReparacionId && currentStateId === estadoListaEntregaId) {
      // REOPENING FROM LISTA_ENTREGA TO REPARACION (REABRIR REPARACION)
      if (currentOrder.facturado || currentOrder.fecha_facturacion || currentOrder.usuario_facturacion_id) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            success: false,
            error: "ORDER_ALREADY_INVOICED",
            title: "Orden ya facturada",
            message: "No se puede reabrir una orden que ya fue facturada y entregada."
          },
          { status: 409 }
        );
      }

      const motivoReapertura = (body.motivo_reapertura || body.observacion || observacion_cambio_estado || observacion_interna || "").trim();

      await client.query(`
        UPDATE admin.ordenes_trabajo
        SET
          estado_orden_id = $1::integer,
          fecha_finalizacion = NULL,
          prioridad_orden_id = COALESCE($2::integer, prioridad_orden_id),
          observacion_interna = COALESCE($3, observacion_interna),
          fecha_actualizacion = NOW(),
          usuario_actualizacion = $4::integer
        WHERE orden_trabajo_id = $5::integer
          AND estado_orden_id = $6::integer
          AND (facturado = false OR facturado IS NULL)
      `, [
        estadoReparacionId,
        targetPrioridadId ? parseInt(targetPrioridadId, 10) : null,
        motivoReapertura ? motivoReapertura : (observacion_interna !== undefined ? observacion_interna : null),
        session.usuario_id,
        ordenId,
        estadoListaEntregaId
      ]);

      // If an optional service was selected to be reopened
      const targetServiceId = body.orden_servicio_id || body.servicio_id_reabrir;
      reopenedServiceCode = null;

      if (targetServiceId !== undefined && targetServiceId !== null && targetServiceId !== "" && !isNaN(Number(targetServiceId))) {
        const srvId = parseInt(String(targetServiceId), 10);
        if (srvId > 0) {
          const srvCheck = await client.query(`
            SELECT os.orden_servicio_id, os.codigo_servicio, os.estado_orden_servicio_id, UPPER(eos.codigo) AS estado_codigo
            FROM admin.orden_servicios os
            LEFT JOIN admin.estado_orden_servicio eos ON os.estado_orden_servicio_id = eos.estado_orden_servicio_id
            WHERE os.orden_servicio_id = $1
              AND os.orden_trabajo_id = $2
              AND (os.activo IS DISTINCT FROM false)
            FOR UPDATE OF os
          `, [srvId, ordenId]);

          if (srvCheck.rows.length === 0) {
            await client.query("ROLLBACK");
            return NextResponse.json(
              {
                success: false,
                error: "SERVICE_NOT_FOUND",
                message: "El servicio seleccionado no pertenece a esta orden o no está activo."
              },
              { status: 404 }
            );
          }

          const srvRow = srvCheck.rows[0];
          if (srvRow.estado_codigo !== "COMPLETADO" && srvRow.estado_codigo !== "FINALIZADO" && Number(srvRow.estado_orden_servicio_id) !== 3) {
            await client.query("ROLLBACK");
            return NextResponse.json(
              {
                success: false,
                error: "SERVICE_NOT_CLOSED",
                message: "El servicio seleccionado no se encuentra en un estado completado/cerrado que permita reapertura."
              },
              { status: 409 }
            );
          }

          await client.query(`
            UPDATE admin.orden_servicios
            SET
              estado_orden_servicio_id = 1,
              fecha_finalizacion = NULL,
              fecha_actualizacion = NOW(),
              usuario_actualizacion = $1::integer
            WHERE orden_servicio_id = $2::integer
          `, [session.usuario_id, srvId]);

          reopenedServiceCode = srvRow.codigo_servicio || `#${srvId}`;
        }
      }

      if (reopenedServiceCode) {
        historyComment = `Orden reabierta para reparación por ${sessionUserName}. También se reabrió el servicio ${reopenedServiceCode}. Motivo: ${motivoReapertura || "Ajustes técnicos"}.`;
      } else {
        historyComment = `Orden reabierta para reparación por ${sessionUserName}. Motivo: ${motivoReapertura || "Ajustes técnicos"}.`;
      }

    } else {
      // Normal state update (e.g. RECIBIDA -> REPARACION or REPARACION -> LISTA_ENTREGA)
      await client.query(`
        UPDATE admin.ordenes_trabajo
        SET
          estado_orden_id = $1::integer,
          mecanico_id = CASE
            WHEN mecanico_id IS NULL THEN $2::integer
            ELSE mecanico_id
          END,
          prioridad_orden_id = COALESCE($3::integer, prioridad_orden_id),
          observacion_interna = COALESCE($4, observacion_interna),
          fecha_inicio_trabajo = COALESCE(fecha_inicio_trabajo, CASE WHEN $1::integer = $5::integer THEN NOW() ELSE NULL END),
          fecha_finalizacion = CASE WHEN $1::integer = $6::integer THEN NOW() WHEN $1::integer = $5::integer THEN NULL ELSE fecha_finalizacion END,
          fecha_actualizacion = NOW(),
          usuario_actualizacion = $2::integer
        WHERE orden_trabajo_id = $7::integer
      `, [
        targetStateId,
        session.usuario_id,
        targetPrioridadId ? parseInt(targetPrioridadId, 10) : null,
        observacion_interna !== undefined ? observacion_interna : null,
        estadoReparacionId,
        estadoListaEntregaId,
        ordenId
      ]);

      if (isTransitionToHold) {
        // 1. Close/pause all open timer sessions for services belonging to this order
        const openSessionsRes = await client.query(`
          WITH latest_sessions AS (
            SELECT mo.orden_servicio_mano_obra_id, mo.orden_servicio_id, mo.fecha_inicio, mo.costo_hora
            FROM admin.orden_servicio_mano_obra mo
            JOIN admin.orden_servicios os ON mo.orden_servicio_id = os.orden_servicio_id
            WHERE os.orden_trabajo_id = $1
              AND (mo.detalle_mano_obra IS NULL OR BTRIM(mo.detalle_mano_obra) = '')
              AND (mo.observacion IS NULL OR BTRIM(mo.observacion) = '')
              AND mo.fecha_inicio IS NOT NULL
              AND mo.fecha_finalizacion IS NULL
              AND (mo.activo IS DISTINCT FROM false)
              AND (os.activo IS DISTINCT FROM false)
            FOR UPDATE OF mo
          )
          UPDATE admin.orden_servicio_mano_obra mo
          SET
            fecha_finalizacion = NOW(),
            minutos_trabajados = ROUND(EXTRACT(EPOCH FROM (NOW() - ls.fecha_inicio))/60.0),
            minutos_facturables = ROUND(EXTRACT(EPOCH FROM (NOW() - ls.fecha_inicio))/60.0),
            costo_total = ROUND((EXTRACT(EPOCH FROM (NOW() - ls.fecha_inicio))/3600.0) * ls.costo_hora, 2),
            usuario_actualizacion = $2
          FROM latest_sessions ls
          WHERE mo.orden_servicio_mano_obra_id = ls.orden_servicio_mano_obra_id
          RETURNING mo.orden_servicio_id, ROUND(EXTRACT(EPOCH FROM (NOW() - ls.fecha_inicio))) AS session_seconds;
        `, [ordenId, session.usuario_id]);

        // 2. Accumulate session seconds on each service that had an active session
        for (const row of openSessionsRes.rows || []) {
          const sessSecs = Math.max(0, parseInt(row.session_seconds || 0, 10));
          const srvId = parseInt(row.orden_servicio_id, 10);
          if (srvId > 0 && sessSecs >= 0) {
            await client.query(`
              UPDATE admin.orden_servicios
              SET tiempo_transcurrido = COALESCE(tiempo_transcurrido, 0) + $1
              WHERE orden_servicio_id = $2
            `, [sessSecs, srvId]);
          }
        }

        // 3. Update any active services in state 2 (EN_PROCESO) to state 5 (SUSPENDIDO / PAUSADO)
        await client.query(`
          UPDATE admin.orden_servicios
          SET
            estado_orden_servicio_id = 5,
            fecha_actualizacion = NOW(),
            usuario_actualizacion = $1
          WHERE orden_trabajo_id = $2
            AND estado_orden_servicio_id = 2
            AND (activo IS DISTINCT FROM false)
        `, [session.usuario_id, ordenId]);

        historyComment = motivoHold;
      } else if (isTransitionFromHold) {
        historyComment = typeof body.motivo === "string" && body.motivo.trim()
          ? body.motivo.trim()
          : (typeof body.comentario === "string" && body.comentario.trim() ? body.comentario.trim() : "Reparación reanudada");
      } else if (targetStateId === estadoReparacionId && currentStateId === estadoRecibidaId) {
        historyComment = `Reparación iniciada por ${sessionUserName}`;
      } else {
        historyComment = body.motivo_reapertura || observacion_cambio_estado || (targetStateId === estadoReparacionId ? `Reparación reanudada por ${sessionUserName}` : "Cambio de estado de la orden");
      }
    }

    // Insert Single History Record using PostgreSQL sequence
    await client.query(`
      INSERT INTO admin.orden_historial_estado (
        orden_trabajo_id, estado_anterior_id, estado_nuevo_id,
        usuario_cambio, comentario, fecha_cambio, activo, fecha_registro
      ) VALUES (
        $1, $2, $3, $4, $5, NOW(), true, NOW()
      ) RETURNING orden_historial_estado_id
    `, [
      ordenId,
      currentStateId,
      targetStateId,
      session.usuario_id,
      historyComment
    ]);

    const estadoAnteriorObj = idToCodeMap.get(currentStateId) || { id: currentStateId, codigo: "DESCONOCIDO", nombre: "Desconocido" };
    const estadoNuevoObj = idToCodeMap.get(targetStateId) || { id: targetStateId, codigo: "DESCONOCIDO", nombre: "Desconocido" };

    if (isReopening) {
      await recordUserAudit({
        userId: session.usuario_id,
        accion: "REAPERTURA_ORDEN",
        valorAnterior: { estado_orden_id: currentStateId, estado_codigo: estadoAnteriorObj.codigo },
        valorNuevo: { estado_orden_id: targetStateId, estado_codigo: estadoNuevoObj.codigo, servicio_reabierto: reopenedServiceCode || null },
        motivo: historyComment,
        resultado: "COMPLETADO",
        client,
        throwOnError: true
      });
    } else if (isTransitionToHold) {
      await recordUserAudit({
        userId: session.usuario_id,
        accion: "ORDEN_EN_HOLD",
        valorAnterior: { estado_orden_id: currentStateId, estado_codigo: estadoAnteriorObj.codigo },
        valorNuevo: { estado_orden_id: targetStateId, estado_codigo: estadoNuevoObj.codigo },
        motivo: historyComment,
        resultado: "COMPLETADO",
        client,
        throwOnError: true
      });
    } else if (isTransitionFromHold) {
      await recordUserAudit({
        userId: session.usuario_id,
        accion: "ORDEN_REANUDAR_HOLD",
        valorAnterior: { estado_orden_id: currentStateId, estado_codigo: estadoAnteriorObj.codigo },
        valorNuevo: { estado_orden_id: targetStateId, estado_codigo: estadoNuevoObj.codigo },
        motivo: historyComment,
        resultado: "COMPLETADO",
        client,
        throwOnError: true
      });
    } else {
      await recordUserAudit({
        userId: session.usuario_id,
        accion: "CAMBIO_ESTADO_ORDEN",
        valorAnterior: { estado_orden_id: currentStateId, estado_codigo: estadoAnteriorObj.codigo },
        valorNuevo: { estado_orden_id: targetStateId, estado_codigo: estadoNuevoObj.codigo },
        motivo: historyComment,
        resultado: "COMPLETADO",
        client,
        throwOnError: true
      });
    }

    await client.query("COMMIT");

    // CIERRE Automático cuando la OT pasa a estado COMPLETADA (LISTA_ENTREGA) - Fuera de transacción BD
    if (targetStateId === estadoListaEntregaId && currentStateId !== estadoListaEntregaId) {
      try {
        const origin = req.nextUrl?.origin || req.headers.get("origin") || undefined;
        await sendCompletionNotification({
          ordenTrabajoId: ordenId,
          usuarioId: session.usuario_id,
          empresaId: session.empresa_id,
          baseUrl: origin,
        });
      } catch (err) {
        console.error("[taller/ordenes/[id]] Error al enviar notificación de cierre SMS:", err);
      }
    }

    if (isReopening) {
      await recordUserActivity({
        userId: session.usuario_id,
        modulo: "TALLER_ORDENES",
        evento: "WORK_ORDER_REOPENED",
        descripcion: `Orden #${ordenId} reabierta a estado ${estadoNuevoObj.nombre}. Motivo: ${historyComment}`,
        resultado: "Exitoso",
        req
      });
    } else if (isTransitionToHold) {
      await recordUserActivity({
        userId: session.usuario_id,
        modulo: "TALLER_ORDENES",
        evento: "WORK_ORDER_HOLD",
        descripcion: `Orden #${ordenId} puesta en HOLD por ${sessionUserName}. Motivo: ${historyComment}`,
        resultado: "Exitoso",
        req
      });
    } else if (isTransitionFromHold) {
      await recordUserActivity({
        userId: session.usuario_id,
        modulo: "TALLER_ORDENES",
        evento: "WORK_ORDER_HOLD_RESUMED",
        descripcion: `Orden #${ordenId} reanudada de HOLD a Reparación por ${sessionUserName}.`,
        resultado: "Exitoso",
        req
      });
    } else {
      await recordUserActivity({
        userId: session.usuario_id,
        modulo: "TALLER_ORDENES",
        evento: "WORK_ORDER_STATE_CHANGED",
        descripcion: `Estado de orden #${ordenId} cambiado de ${estadoAnteriorObj.nombre} a ${estadoNuevoObj.nombre}`,
        resultado: "Exitoso",
        req
      });
    }

    let successMessage = "Estado de la orden actualizado correctamente.";
    if (isTransitionToHold) {
      successMessage = "La orden fue puesta en HOLD correctamente.";
    } else if (isTransitionFromHold) {
      successMessage = "Reparación reanudada correctamente.";
    } else if (targetStateId === estadoReparacionId && currentStateId === estadoRecibidaId) {
      successMessage = "La reparación fue iniciada correctamente.";
    } else if (targetStateId === estadoListaEntregaId) {
      successMessage = "La orden fue marcada como lista para entrega.";
    } else if (targetStateId === estadoEntregadaId) {
      successMessage = "Orden entregada correctamente.";
    }

    return NextResponse.json({
      success: true,
      message: successMessage,
      data: {
        orden_id: ordenId,
        orden_trabajo_id: ordenId,
        estado_anterior: {
          id: currentStateId,
          codigo: estadoAnteriorObj.codigo,
          nombre: estadoAnteriorObj.nombre
        },
        estado_actual: {
          id: targetStateId,
          codigo: estadoNuevoObj.codigo,
          nombre: estadoNuevoObj.nombre
        },
        mecanico: {
          usuario_id: effectiveMecanicoId,
          nombre: mecanicoNombre,
          cargo: mecanicoCargo
        },
        factura: activeInvoiceRecord ? {
          factura_id: activeInvoiceRecord.factura_id,
          codigo_factura: activeInvoiceRecord.numero_factura || activeInvoiceRecord.codigo_factura,
          numero_factura: activeInvoiceRecord.numero_factura || activeInvoiceRecord.codigo_factura
        } : null
      }
    }, { status: 200 });

  } catch (err: any) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("PUT /api/taller/ordenes/[id] exception:", err);

    const isDbQuoteImmutability =
      err?.code === "P0001" &&
      typeof err?.message === "string" &&
      err.message.includes("INMUTABILIDAD 054");
    const status = isDbQuoteImmutability ? 409 : (err.status || 500);
    const errorKey = isDbQuoteImmutability ? "QUOTED_LINE_IMMUTABLE" : (err.code || "SERVER_ERROR");
    const message = err.message || "Error al procesar la actualización de la orden.";

    return NextResponse.json(
      {
        success: false,
        error: errorKey,
        message,
        stockActual: err.stockActual,
        cantidadReservada: err.cantidadReservada,
        cantidadDisponible: err.cantidadDisponible,
        cantidadSolicitada: err.cantidadSolicitada
      },
      { status }
    );
  } finally {
    client.release();
  }
}

// DELETE /api/taller/ordenes/[id]
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    if (!id || typeof id !== "string" || !/^\d+$/.test(id.trim())) {
      return NextResponse.json(
        { error: "INVALID_ID", message: "Identificador de orden inválido." },
        { status: 400 }
      );
    }
    const ordenId = Number(id.trim());
    if (!Number.isSafeInteger(ordenId) || ordenId <= 0) {
      return NextResponse.json(
        { error: "INVALID_ID", message: "Identificador de orden inválido." },
        { status: 400 }
      );
    }

    const session = await getWorkshopSession();
    if (!session || !session.usuario_id) {
      return NextResponse.json(
        { error: "UNAUTHORIZED", message: "Sesión inválida o expirada." },
        { status: 401 }
      );
    }

    const perms = await getScreenPermissions("TALLER_ORDENES", session.usuario_id);
    if (!perms.puede_eliminar && !perms.puede_inactivar) {
      return NextResponse.json(
        { error: "FORBIDDEN", message: "No tienes permiso para eliminar órdenes de trabajo." },
        { status: 403 }
      );
    }

    let body: any = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const motivo = (body.motivo_eliminacion || body.motivo || "").trim();
    if (!motivo || motivo.length < 5) {
      return NextResponse.json(
        {
          error: "INVALID_REASON",
          message: "El motivo de eliminación es obligatorio y debe contener al menos 5 caracteres."
        },
        { status: 400 }
      );
    }

    if (motivo.length > 1000) {
      return NextResponse.json(
        {
          error: "REASON_TOO_LONG",
          message: "El motivo de eliminación no puede exceder 1000 caracteres."
        },
        { status: 400 }
      );
    }

    const actor = {
      usuario_id: session.usuario_id,
      nombre: session.nombre_usuario || `Usuario #${session.usuario_id}`,
      correo: session.email,
      empresa_id: session.empresa_id
    };

    const result = await deleteWorkOrderWithSnapshot(ordenId, actor, motivo, req);

    if (!result.success) {
      return NextResponse.json(
        {
          success: false,
          error: result.error || "SERVER_ERROR",
          message: result.message || "Error al eliminar la orden de trabajo."
        },
        { status: result.status || 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: result.message || "Orden de trabajo eliminada correctamente.",
      data: {
        historial_uuid: result.historial_uuid,
        codigo_orden: result.codigo_orden,
        codigo_recepcion: result.codigo_recepcion
      }
    }, { status: 200 });

  } catch (err: any) {
    console.error("DELETE /api/taller/ordenes/[id] exception:", err);
    return NextResponse.json(
      {
        success: false,
        error: "SERVER_ERROR",
        message: "Error interno al procesar la solicitud de eliminación."
      },
      { status: 500 }
    );
  }
}
