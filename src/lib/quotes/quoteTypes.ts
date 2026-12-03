/**
 * Contratos TypeScript estrictos (DTOs e interfaces de dominio) del Módulo Cotizaciones.
 * Basados exclusivamente en las columnas reales de migrations/050_modulo_cotizaciones.sql.
 */

export type EstadoCotizacionCodigo =
  | "BORRADOR"
  | "EMITIDA"
  | "APROBADA"
  | "RECHAZADA"
  | "VENCIDA"
  | "CONVERTIDA"
  | "ANULADA";

export type TipoLineaCotizacion = "PRODUCTO" | "SERVICIO";
export type OrigenActorHistorial = "USUARIO" | "SISTEMA";

export type QuoteOperation =
  | "LIST"
  | "VIEW_DETAIL"
  | "VIEW_HISTORY"
  | "VIEW_CATALOGS"
  | "CALCULATE"
  | "CREATE_DRAFT"
  | "EDIT_DRAFT"
  | "EMIT"
  | "APPROVE"
  | "REJECT"
  | "CANCEL"
  | "DUPLICATE"
  | "VIEW_COSTS"
  | "APPLY_MANUAL_DISCOUNT";

export interface QuoteUiCapabilities {
  canCreate: boolean;
  canEdit: boolean;
  canEmit: boolean;
  canApprove: boolean;
  canReject: boolean;
  canCancel: boolean;
  canDuplicate: boolean;
  canViewDetail: boolean;
  canViewHistory: boolean;
  canViewReports: boolean;
  canViewCosts: false;
  canApplyManualDiscount: false;
}

export interface QuoteActorContext {
  usuario_id: number;
  empresa_id: number;
  rol_principal_id: number;
  nombre_usuario: string;
  email: string;
  is_super_admin: boolean;
  can_view_costs: boolean;
  can_apply_manual_discount: boolean;
  capabilities?: QuoteUiCapabilities;
}

export interface EstadoCotizacionDto {
  estado_cotizacion_id: number;
  codigo: EstadoCotizacionCodigo;
  nombre: string;
  descripcion: string | null;
  color_badge: string;
  orden_visual: number;
}

export interface SnapshotClienteDto {
  cliente_id: number;
  nombre_completo: string;
  identificacion: string | null;
  telefono_principal: string | null;
  correo: string | null;
  nivel_cliente_id: number | null;
  nivel_cliente_nombre: string | null;
  porciento_descuento_servicio: number;
  porciento_descuento_producto: number;
}

export interface SnapshotEmpresaDto {
  empresa_id: number;
  nombre_comercial: string;
  rnc: string | null;
  direccion: string | null;
  telefono: string | null;
  email: string | null;
}

export interface QuoteLineInputDto {
  tipo_linea: TipoLineaCotizacion;
  producto_id?: number | null;
  tipo_servicio_id?: number | null;
  almacen_id?: number | null;
  cantidad: number | string;
  /** Precio unitario opcional únicamente verificable contra catálogo autorizado */
  precio_unitario?: number | string;
  /** Descuento manual de línea (restringido mientras no exista autorización RBAC dedicada) */
  descuento_manual?: number | string;
  orden_visual?: number;
}

export interface QuoteCalculateInputDto {
  empresa_id?: number;
  cliente_id?: number | null;
  porciento_impuesto?: number | string;
  lineas: QuoteLineInputDto[];
}

export interface QuoteCreateInputDto {
  empresa_id?: number;
  cliente_id: number;
  bicicleta_id?: number | null;
  dias_vigencia?: number;
  porciento_impuesto?: number | string;
  terminos_condiciones?: string | null;
  observaciones_cliente?: string | null;
  nota_interna?: string | null;
  lineas?: QuoteLineInputDto[];
}

export interface QuoteUpdateInputDto {
  cliente_id?: number;
  bicicleta_id?: number | null;
  dias_vigencia?: number;
  porciento_impuesto?: number | string;
  terminos_condiciones?: string | null;
  observaciones_cliente?: string | null;
  nota_interna?: string | null;
  lineas?: QuoteLineInputDto[];
}

export interface QuoteReasonActionInputDto {
  motivo: string;
  observaciones?: string | null;
}

export interface QuoteApproveInputDto {
  observaciones?: string | null;
}

export interface QuoteEmitInputDto {
  dias_vigencia?: number;
  observaciones?: string | null;
}

export interface QuoteListFilters {
  empresa_id: number;
  search?: string;
  codigo_cotizacion?: string;
  cliente_id?: number;
  estado?: EstadoCotizacionCodigo;
  fecha_creacion_desde?: string;
  fecha_creacion_hasta?: string;
  fecha_emision_desde?: string;
  fecha_emision_hasta?: string;
  fecha_vencimiento_desde?: string;
  fecha_vencimiento_hasta?: string;
  usuario_creacion?: number;
  page: number;
  limit: number;
  sortBy: "cotizacion_id" | "fecha_creacion" | "fecha_emision" | "fecha_vencimiento" | "total" | "codigo_cotizacion";
  sortOrder: "ASC" | "DESC";
}

export interface CalculatedQuoteLineDto {
  orden_visual: number;
  tipo_linea: TipoLineaCotizacion;
  producto_id: number | null;
  tipo_servicio_id: number | null;
  almacen_id: number | null;
  codigo: string;
  descripcion: string;
  cantidad: number;
  precio_unitario: number;
  importe_bruto: number;
  descuento_manual: number;
  descuento_nivel: number;
  descuento_total: number;
  subtotal_neto: number;
}

export interface CalculatedQuoteTotalsDto {
  subtotal_bruto: number;
  descuento_manual: number;
  descuento_nivel: number;
  descuento_servicio: number;
  descuento_producto: number;
  descuento_total: number;
  base_imponible: number;
  porciento_impuesto: number;
  impuesto_total: number;
  total: number;
  nivel_cliente_id: number | null;
  nivel_cliente_nombre: string | null;
  porciento_descuento_servicio: number;
  porciento_descuento_producto: number;
}

export interface QuoteCalculateResultDto {
  totales: CalculatedQuoteTotalsDto;
  lineas: CalculatedQuoteLineDto[];
}

export interface QuoteDetailLinePublicDto extends CalculatedQuoteLineDto {
  cotizacion_detalle_id: number;
  cotizacion_id: number;
}

export interface QuoteSummaryDto {
  cotizacion_id: number;
  empresa_id: number;
  codigo_cotizacion: string | null;
  cliente_id: number;
  cliente_nombre: string;
  cliente_identificacion: string | null;
  bicicleta_id: number | null;
  bicicleta_descripcion: string | null;
  estado_cotizacion_id: number;
  estado_codigo: EstadoCotizacionCodigo;
  estado_nombre: string;
  estado_color: string;
  fecha_emision: string | null;
  fecha_vencimiento: string | null;
  dias_vigencia: number;
  vigencia_expirada: boolean;
  elegible_para_conversion: boolean;
  subtotal_bruto: number;
  descuento_manual: number;
  descuento_nivel: number;
  descuento_total: number;
  base_imponible: number;
  porciento_impuesto: number;
  impuesto_total: number;
  total: number;
  nivel_cliente_id: number | null;
  porciento_descuento_servicio: number;
  porciento_descuento_producto: number;
  usuario_creacion: number;
  usuario_creacion_nombre: string;
  fecha_creacion: string;
  fecha_modificacion: string | null;
  total_lineas: number;
}

export interface QuoteDetailDto extends QuoteSummaryDto {
  snapshot_cliente: SnapshotClienteDto | null;
  snapshot_empresa: SnapshotEmpresaDto | null;
  terminos_condiciones: string | null;
  observaciones_cliente: string | null;
  nota_interna: string | null;
  activo: boolean;
  usuario_modificacion: number | null;
  lineas: QuoteDetailLinePublicDto[];
  conversion?: import("./quoteConversionTypes").QuoteConversionRecordDto | null;
}

export interface QuoteHistorialItemDto {
  cotizacion_historial_id: number;
  empresa_id: number;
  cotizacion_id: number;
  estado_anterior_id: number | null;
  estado_anterior_codigo: EstadoCotizacionCodigo | null;
  estado_anterior_nombre: string | null;
  estado_nuevo_id: number;
  estado_nuevo_codigo: EstadoCotizacionCodigo;
  estado_nuevo_nombre: string;
  tipo_evento: string;
  origen_actor: OrigenActorHistorial;
  usuario_id: number | null;
  usuario_nombre: string | null;
  fecha_evento: string;
  motivo: string | null;
  observaciones: string | null;
  metadatos: Record<string, unknown> | null;
}

export interface QuoteListResponseDto {
  items: QuoteSummaryDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface QuoteCatalogsResponseDto {
  empresa: SnapshotEmpresaDto;
  clientes: Array<{
    cliente_id: number;
    nombre_completo: string;
    identificacion: string | null;
    telefono_principal: string | null;
    correo: string | null;
    nivel_cliente_id: number | null;
    nivel_cliente_nombre: string | null;
    descuento_servicio: number;
    descuento_producto: number;
  }>;
  bicicletas: Array<{
    bicicleta_id: number;
    cliente_id: number;
    marca: string | null;
    modelo: string | null;
    tipo_bicicleta: string | null;
    ano: number | null;
    color: string | null;
    numero_serie_cuadro: string | null;
  }>;
  productos: Array<{
    producto_id: number;
    codigo_producto: string;
    nombre: string;
    descripcion: string | null;
    precio_venta: number;
    unidad_codigo: string | null;
    unidad_nombre: string | null;
    permite_decimales: boolean;
    stock_referencial: Array<{
      almacen_id: number;
      almacen_nombre: string;
      cantidad_disponible: number;
    }>;
  }>;
  servicios: Array<{
    tipo_servicio_id: number;
    codigo: string;
    nombre: string;
    descripcion: string | null;
    precio_base: number;
  }>;
  almacenes: Array<{
    almacen_id: number;
    codigo: string;
    nombre: string;
  }>;
  niveles_cliente: Array<{
    nivel_cliente_id: number;
    nombre: string;
    descuento_servicio: number;
    descuento_producto: number;
    activo: boolean;
  }>;
  usuarios: Array<{
    usuario_id: number;
    nombre_completo: string;
  }>;
  estados: EstadoCotizacionDto[];
}

export interface ExpirationProcessResultDto {
  processedCount: number;
  expiredQuoteIds: number[];
}
