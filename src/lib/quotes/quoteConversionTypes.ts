import type { EstadoCotizacionCodigo } from "./quoteTypes";

export type TipoDestinoConversion = "FACTURA" | "ORDEN_TRABAJO";

export type QuoteConversionOperation =
  | "VIEW_CONVERSION"
  | "CONVERT_TO_INVOICE"
  | "CONVERT_TO_WORK_ORDER";

export interface WarehouseDetailOverrideInput {
  cotizacion_detalle_id: number;
  almacen_id: number;
}

export interface ConvertInvoicePaymentInput {
  tipo_pago_id: number;
  monto_recibido?: number | null;
  referencia?: string | null;
  observacion?: string | null;
}

export interface ConvertirFacturaInputDto {
  tipo_factura_id: number;
  condicion_venta: "CONTADO" | "CREDITO";
  fecha_vencimiento?: string | null;
  observacion?: string | null;
  almacenes_por_detalle?: WarehouseDetailOverrideInput[];
  pago_inicial?: ConvertInvoicePaymentInput | null;
}

export interface ConvertirOrdenTrabajoInputDto {
  bicicleta_id?: number | null;
  prioridad_id?: number | null;
  mecanico_id?: number | null;
  fecha_prometida?: string | null;
  observaciones_recepcion?: string | null;
  observacion_interna_ot?: string | null;
  almacenes_por_detalle?: WarehouseDetailOverrideInput[];
}

export interface LinkedWorkOrderInvoiceDto {
  factura_id: number;
  codigo_factura: string;
  estado: string;
  total: number;
}

export interface QuoteConversionRecordDto {
  cotizacion_conversion_id: number;
  cotizacion_id: number;
  tipo_destino: TipoDestinoConversion;
  factura_id: number | null;
  codigo_factura: string | null;
  factura_estado: string | null;
  factura_total: number | null;
  condicion_venta: string | null;
  orden_trabajo_id: number | null;
  codigo_orden: string | null;
  orden_estado_codigo: string | null;
  orden_estado_nombre: string | null;
  orden_total: number | null;
  recepcion_id: number | null;
  codigo_recepcion: string | null;
  ot_factura_vinculada: LinkedWorkOrderInvoiceDto | null;
  idempotency_key: string | null;
  fecha_conversion: string;
  usuario_conversion: number;
  usuario_conversion_nombre: string | null;
}

export interface QuoteConversionResultDto {
  ok: true;
  replay: boolean;
  conversion: QuoteConversionRecordDto;
  cotizacion_estado: EstadoCotizacionCodigo;
  destino: {
    tipo: TipoDestinoConversion;
    factura_id?: number;
    codigo_factura?: string;
    estado_factura?: string;
    condicion_venta?: "CONTADO" | "CREDITO";
    total?: number;
    balance_pendiente?: number;
    monto_pagado?: number;
    orden_trabajo_id?: number;
    codigo_orden?: string;
    recepcion_id?: number | null;
    codigo_recepcion?: string | null;
    estado_orden?: string;
  };
}

export interface QuoteConversionStatusResponseDto {
  cotizacion_id: number;
  codigo_cotizacion: string | null;
  estado_codigo: EstadoCotizacionCodigo;
  convertida: boolean;
  conversion: QuoteConversionRecordDto | null;
  elegibilidad: {
    para_factura: {
      elegible: boolean;
      motivos: string[];
    };
    para_orden_trabajo: {
      elegible: boolean;
      motivos: string[];
      requiere_bicicleta: boolean;
    };
  };
}

export interface QuoteConversionCapabilitiesDto {
  conversionInfraReady: boolean;
  canConvertToInvoice: boolean;
  canConvertToWorkOrder: boolean;
  canViewTargetBilling: boolean;
  canViewTargetWorkshop: boolean;
}
