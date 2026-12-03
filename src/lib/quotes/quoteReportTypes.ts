import type { EstadoCotizacionCodigo } from "./quoteTypes";

export type TipoCotizacionFiltro =
  | "TODOS"
  | "PRODUCTOS"
  | "SERVICIOS"
  | "PRODUCTOS_Y_SERVICIOS";

export type TipoCotizacionCalculado =
  | "PRODUCTOS"
  | "SERVICIOS"
  | "PRODUCTOS_Y_SERVICIOS"
  | "SIN_LINEAS";

export type DestinoConversionFiltro =
  | "TODOS"
  | "FACTURA_DIRECTA"
  | "ORDEN_TRABAJO"
  | "SIN_CONVERTIR";

export type AgrupacionEvolucion = "DAY" | "WEEK" | "MONTH";

export type QuoteReportSortField =
  | "fecha_creacion"
  | "fecha_emision"
  | "fecha_vencimiento"
  | "total"
  | "codigo_cotizacion"
  | "cliente_nombre";

export type QuoteReportSortOrder = "ASC" | "DESC";

export type QuoteReportExportFormat = "excel" | "pdf";

export type QuoteReportOperation = "VIEW_REPORT" | "EXPORT_REPORT";

export interface QuoteReportUiCapabilities {
  canView: boolean;
  canExport: boolean;
  canViewDetail: boolean;
  isSuperAdmin: boolean;
}

export interface QuoteReportActorContext {
  usuario_id: number;
  empresa_id: number;
  rol_principal_id: number;
  nombre_usuario: string;
  email: string;
  is_super_admin: boolean;
  can_view_detail: boolean;
  can_export: boolean;
  capabilities: QuoteReportUiCapabilities;
}

export interface QuoteReportFiltersValidated {
  empresa_id: number;
  fecha_desde: string; // YYYY-MM-DD (America/Santo_Domingo)
  fecha_hasta: string; // YYYY-MM-DD (America/Santo_Domingo)
  estado: "" | EstadoCotizacionCodigo;
  cliente_id?: number;
  tipo_cotizacion: TipoCotizacionFiltro;
  usuario_id?: number;
  destino_conversion: DestinoConversionFiltro;
  codigo_cotizacion: string;
  page: number;
  limit: number;
  sortBy: QuoteReportSortField;
  sortOrder: QuoteReportSortOrder;
}

export interface QuoteReportFilterOptionsDto {
  default_period: {
    fecha_desde: string;
    fecha_hasta: string;
    timezone: "America/Santo_Domingo";
  };
  empresas: Array<{
    empresa_id: number;
    nombre_comercial: string;
    rnc: string | null;
  }>;
  estados: Array<{
    estado_cotizacion_id: number;
    codigo: EstadoCotizacionCodigo;
    nombre: string;
    color_badge: string;
    orden_visual: number;
  }>;
  clientes: Array<{
    cliente_id: number;
    nombre_completo: string;
    identificacion: string | null;
  }>;
  usuarios: Array<{
    usuario_id: number;
    nombre_completo: string;
  }>;
  tipos_cotizacion: Array<{ value: TipoCotizacionFiltro; label: string }>;
  destinos_conversion: Array<{ value: DestinoConversionFiltro; label: string }>;
  capabilities: QuoteReportUiCapabilities;
}

export interface QuoteReportMainKpisDto {
  total_cotizaciones: number;
  monto_cotizado: number;
  cotizaciones_aprobadas_sin_convertir: number;
  cotizaciones_convertidas: number;
  monto_convertido: number;
  tasa_conversion_porcentaje: number;
  tasa_conversion_numerador: number;
  tasa_conversion_denominador: number;
  tasa_conversion_tiene_elegibles: boolean;
  tasa_conversion_alcance: "POBLACION_FILTRADA" | "POBLACION_BASE_SIN_FILTRO_ESTADO_DESTINO";
  tasa_conversion_nota: string;
}

export interface QuoteReportComplementaryKpisDto {
  emitidas_ciclo: number;
  pendientes_aprobacion: number;
  aprobadas_vigentes: number;
  aprobadas_vigencia_vencida: number;
  rechazadas: number;
  vencidas: number;
  anuladas: number;
  borradores: number;
  conversiones_factura_directa: number;
  conversiones_orden_trabajo: number;
}

export interface QuoteReportStatusDistributionItem {
  estado_cotizacion_id: number;
  codigo: EstadoCotizacionCodigo;
  nombre: string;
  color_badge: string;
  cantidad: number;
  porcentaje: number;
  monto_total: number;
}

export interface QuoteReportEvolutionPoint {
  bucket_key: string; // YYYY-MM-DD (day start, week Monday start, or month 1st)
  etiqueta: string;
  rango_etiqueta: string;
  emitidas_evento: number;
  convertidas_evento: number;
}

export interface QuoteReportConversionDestinationItem {
  tipo_destino: "FACTURA_DIRECTA" | "ORDEN_TRABAJO";
  etiqueta: string;
  cantidad: number;
  porcentaje: number;
  monto_cotizado_original: number;
}

export interface QuoteReportSummaryResponseDto {
  empresa: {
    empresa_id: number;
    nombre_comercial: string;
    rnc: string | null;
  };
  periodo: {
    fecha_desde: string;
    fecha_hasta: string;
    dias_rango: number;
    agrupacion_evolucion: AgrupacionEvolucion;
    timezone: "America/Santo_Domingo";
  };
  semantica_temporal: {
    criterio_poblacion: string;
    criterio_eventos: string;
    nota_estado_actual: string;
  };
  indicadores_principales: QuoteReportMainKpisDto;
  indicadores_complementarios: QuoteReportComplementaryKpisDto;
  distribucion_estados: QuoteReportStatusDistributionItem[];
  evolucion_comercial: {
    agrupacion: AgrupacionEvolucion;
    criterio_agrupacion_texto: string;
    total_emitidas_evento: number;
    total_convertidas_evento: number;
    serie: QuoteReportEvolutionPoint[];
  };
  conversiones_por_destino: {
    total_conversiones: number;
    items: QuoteReportConversionDestinationItem[];
  };
  capabilities: QuoteReportUiCapabilities;
}

export interface QuoteReportDetailRowDto {
  cotizacion_id: number;
  codigo_cotizacion: string | null;
  fecha_creacion: string;
  fecha_emision: string | null;
  fecha_vencimiento: string | null;
  cliente_id: number;
  cliente_nombre: string;
  tipo_cotizacion: TipoCotizacionCalculado;
  tipo_cotizacion_label: string;
  estado_codigo: EstadoCotizacionCodigo;
  estado_nombre: string;
  estado_color: string;
  vigencia_expirada: boolean;
  subtotal: number;
  descuento: number;
  itbis: number;
  total: number;
  usuario_id: number;
  usuario_nombre: string;
  destino_conversion: "FACTURA_DIRECTA" | "ORDEN_TRABAJO" | "SIN_CONVERTIR";
  destino_conversion_label: string;
  documento_generado_codigo: string | null;
  documento_generado_estado: string | null;
  fecha_conversion: string | null;
}

export interface QuoteReportTotalsDto {
  cantidad: number;
  subtotal: number;
  descuento: number;
  itbis: number;
  total: number;
}

export interface QuoteReportDetailResponseDto {
  items: QuoteReportDetailRowDto[];
  totales: QuoteReportTotalsDto;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  capabilities: QuoteReportUiCapabilities;
}

export interface QuoteReportAppliedFilterLabel {
  label: string;
  value: string;
}

export interface QuoteReportExportPayload {
  summary: QuoteReportSummaryResponseDto;
  filtersApplied: QuoteReportAppliedFilterLabel[];
  rows: QuoteReportDetailRowDto[];
  totals: QuoteReportTotalsDto;
  generatedAtIso: string;
}
