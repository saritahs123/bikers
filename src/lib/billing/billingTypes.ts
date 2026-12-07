/**
-- ============================================================================
-- MODULE: Facturación (FAC-1 — Modelo de Datos y Motor Base)
-- FILE: src/lib/billing/billingTypes.ts
-- ARCHITECTURE: Multitenant, Auditoría, Integración Taller & Inventario
-- ============================================================================
*/

export const CODIGO_SISTEMA_FACTURA = 14;

export type TipoFacturaCodigo = "VENTA_DIRECTA" | "ORDEN_TRABAJO";

export type CondicionVenta = "CONTADO" | "CREDITO";

export type TipoPagoCodigo = "EFECTIVO" | "TARJETA" | "TRANSFERENCIA";

export type EstadoFactura = "BORRADOR" | "PENDIENTE" | "EMITIDA" | "PARCIAL" | "PAGADA" | "ANULADA";

export type TipoLineaFactura = "PRODUCTO" | "SERVICIO" | "REPUESTO";

export interface LineaFacturaInput {
  tipo_linea: TipoLineaFactura;
  almacen_id?: number | null;
  producto_id?: number | null;
  tipo_servicio_id?: number | null;
  orden_servicio_id?: number | null;
  orden_producto_id?: number | null;
  movimiento_inventario_id?: number | null;
  codigo?: string | null;
  descripcion: string;
  cantidad: number;
  precio_unitario: number;
  descuento?: number;
  costo_unitario?: number | null;
}

export interface PagoInicialInput {
  tipo_pago_id: number;
  monto: number;
  monto_recibido?: number | null;
  monto_devuelta?: number | null;
  referencia?: string | null;
  observacion?: string | null;
  fecha_pago?: string | Date;
}

export interface CrearFacturaInput {
  empresa_id: number;
  tipo_factura_id: number;
  condicion_venta?: CondicionVenta;
  fecha_vencimiento?: string | Date | null;
  cliente_id?: number | null;
  orden_trabajo_id?: number | null;
  fecha_factura?: string | Date;
  observacion?: string | null;
  usuario_id: number;
  porciento_impuesto?: number;
  impuesto?: number;
  lineas: LineaFacturaInput[];
  pagos_iniciales?: PagoInicialInput[];
}

export interface ActualizarTerminosFacturaInput {
  empresa_id: number;
  factura_id: number;
  usuario_id: number;
  condicion_venta: CondicionVenta;
  fecha_vencimiento?: string | Date | null;
}

export interface RegistrarPagoInput {
  empresa_id: number;
  factura_id: number;
  tipo_pago_id: number;
  monto: number;
  monto_recibido?: number | null;
  monto_devuelta?: number | null;
  referencia?: string | null;
  observacion?: string | null;
  fecha_pago?: string | Date;
  usuario_id: number;
}

export interface AnularFacturaInput {
  empresa_id: number;
  factura_id: number;
  motivo_anulacion?: string;
  motivo_anulacion_factura_id?: number | null;
  observacion?: string | null;
  destino_producto?: "DISPONIBLE" | "DAÑADO" | "DEFECTUOSO" | "CUARENTENA" | string | null;
  usuario_autorizacion_id?: number | null;
  usuario_id: number;
}

export interface GetOrCreateInvoiceForWorkOrderInput {
  orden_trabajo_id: number;
  empresa_id: number;
  usuario_id: number;
  observacion?: string | null;
}

export interface FacturaRow {
  factura_id: number;
  empresa_id: number;
  codigo_factura: string;
  numero_factura?: string;
  tipo_factura_id: number;
  condicion_venta?: CondicionVenta;
  tipo_factura_codigo?: string;
  tipo_factura_nombre?: string;
  cliente_id: number | null;
  cliente_nombre?: string;
  nivel_cliente_id?: number | null;
  nivel_cliente_nombre?: string | null;
  porciento_descuento_nivel?: number | null;
  descuento_nivel?: number;
  porciento_descuento_servicio?: number | null;
  porciento_descuento_producto?: number | null;
  descuento_servicio?: number;
  descuento_producto?: number;
  orden_trabajo_id: number | null;
  codigo_orden?: string;
  fecha_factura: Date | string;
  fecha_vencimiento?: Date | string | null;
  subtotal: number;
  descuento: number;
  descuento_total?: number;
  impuesto: number;
  impuesto_total?: number;
  porciento_impuesto?: number | null;
  origen_cotizacion_id?: number | null;
  importes_congelados?: boolean;
  total: number;
  total_factura?: number;
  monto_pagado: number;
  balance_pendiente: number;
  estado: EstadoFactura;
  observacion: string | null;
  usuario_creacion_id: number;
  fecha_creacion: Date | string;
  usuario_modificacion_id: number | null;
  fecha_modificacion: Date | string | null;
}

export interface DetalleFacturaRow {
  detalle_factura_id: number;
  factura_id: number;
  almacen_id?: number | null;
  tipo_linea: TipoLineaFactura;
  producto_id: number | null;
  tipo_servicio_id: number | null;
  orden_servicio_id: number | null;
  orden_producto_id: number | null;
  cotizacion_detalle_id?: number | null;
  origen_cotizacion?: boolean;
  descuento_manual?: number;
  descuento_nivel?: number;
  movimiento_inventario_id?: number | null;
  codigo: string | null;
  descripcion: string;
  cantidad: number;
  precio_unitario: number;
  descuento: number;
  subtotal: number;
  costo_unitario: number | null;
  usuario_creacion_id: number;
  fecha_creacion: Date | string;
}

export interface QuoteLineForInvoice {
  cotizacion_detalle_id: number;
  tipo_linea: "SERVICIO" | "PRODUCTO";
  producto_id: number | null;
  tipo_servicio_id: number | null;
  almacen_id: number | null;
  codigo: string | null;
  descripcion: string;
  cantidad: string | number;
  precio_unitario: string | number;
  descuento_manual_monto: string | number;
  descuento_nivel_monto: string | number;
  descuento_total_monto: string | number;
  subtotal_neto: string | number;
  costo_unitario_snapshot: string | number | null;
}

export interface QuoteHeaderForInvoice {
  cotizacion_id: number;
  empresa_id: number;
  codigo_cotizacion: string;
  cliente_id: number;
  nivel_cliente_id: number | null;
  nivel_cliente_nombre?: string | null;
  porciento_descuento_servicio: string | number;
  porciento_descuento_producto: string | number;
  impuesto_porcentaje: string | number;
  subtotal_bruto: string | number;
  descuento_manual_monto: string | number;
  descuento_nivel_monto: string | number;
  descuento_total: string | number;
  impuesto_total: string | number;
  total: string | number;
}

export interface CrearFacturaDesdeCotizacionInput {
  empresa_id: number;
  usuario_id: number;
  tipo_factura_id: number;
  condicion_venta: CondicionVenta;
  fecha_factura?: string | Date;
  fecha_vencimiento?: string | Date | null;
  observacion?: string | null;
  pagos_iniciales?: PagoInicialInput[];
  cotizacion_header: QuoteHeaderForInvoice;
  cotizacion_lineas: QuoteLineForInvoice[];
}

export interface PagoRow {
  pago_id: number;
  empresa_id: number;
  factura_id: number;
  tipo_pago_id: number;
  tipo_pago_codigo?: string;
  tipo_pago_nombre?: string;
  monto: number;
  monto_recibido?: number | null;
  monto_devuelta?: number | null;
  referencia: string | null;
  observacion: string | null;
  fecha_pago: Date | string;
  estado: string;
  usuario_id: number;
  fecha_creacion: Date | string;
}

export interface FacturaCompletaResult {
  factura: FacturaRow;
  detalles: DetalleFacturaRow[];
  pagos: PagoRow[];
}
