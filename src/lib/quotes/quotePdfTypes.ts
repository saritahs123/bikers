/**
 * Contratos estrictos para la generación de documentos PDF y envío de correo
 * del módulo Cotizaciones (Fase 06).
 */

import { EstadoCotizacionCodigo, TipoLineaCotizacion } from "./quoteTypes";

export type PdfDisposition = "inline" | "attachment";

export interface QuoteDocumentCapabilities {
  canViewPdf: boolean;
  canPrintPdf: boolean;
  canDownloadPdf: boolean;
  /** Bloqueado fail-closed hasta aprobar y aplicar migración 052 (permiso explícito + cotizacion_envio_email) */
  canSendEmail: boolean;
  /** Bloqueado fail-closed salvo autorización explícita futura de cambio de destinatario */
  canOverrideEmailRecipient: boolean;
  /** Indica si la funcionalidad de envío de correo está lista operativamente con persistencia distribuida */
  emailSendingOperational: boolean;
  emailBlockingReason: string | null;
}

export interface QuotePdfCompanyData {
  empresa_id: number;
  nombre_comercial: string;
  razon_social: string | null;
  rnc: string | null;
  direccion: string | null;
  telefono: string | null;
  correo: string | null;
  pagina_web: string | null;
  logotipo_data_uri: string | null;
}

export interface QuotePdfClientData {
  cliente_id: number;
  nombre_completo: string;
  identificacion: string | null;
  telefono: string | null;
  correo: string | null;
  direccion: string | null;
  nivel_cliente_nombre: string | null;
  /** Indica si la fuente principal proviene del snapshot histórico emitido */
  from_historical_snapshot: boolean;
}

export interface QuotePdfBicycleData {
  bicicleta_id: number;
  marca: string | null;
  modelo: string | null;
  ano: string | number | null;
  color: string | null;
  numero_serie: string | null;
  codigo_qr: string | null;
  /**
   * Nota de integridad (Sección 7.4): la tabla admin.cotizaciones de migración 050
   * almacena bicicleta_id sin snapshot_bicicleta JSONB; se expone el registro referenciado.
   */
  from_current_reference: true;
}

export interface QuotePdfLineData {
  numero_linea: number;
  orden_visual: number;
  codigo: string;
  tipo_linea: TipoLineaCotizacion;
  descripcion: string;
  cantidad: number;
  precio_unitario: number;
  importe_bruto: number;
  descuento_total: number;
  subtotal_neto: number;
}

export interface QuotePdfTotalsData {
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
  porciento_descuento_servicio: number;
  porciento_descuento_producto: number;
}

export interface QuotePdfDocumentData {
  cotizacion_id: number;
  empresa_id: number;
  codigo_cotizacion: string | null;
  estado_cotizacion_id: number;
  estado_codigo: EstadoCotizacionCodigo;
  estado_nombre: string;
  fecha_emision: string | null;
  fecha_vencimiento: string | null;
  dias_vigencia: number;
  vigencia_expirada: boolean;
  responsable_nombre: string | null;
  fecha_creacion: string;
  observaciones_cliente: string | null;
  terminos_condiciones: string | null;
  empresa: QuotePdfCompanyData;
  cliente: QuotePdfClientData;
  bicicleta: QuotePdfBicycleData | null;
  lineas: QuotePdfLineData[];
  totales: QuotePdfTotalsData;
}

export type QuoteEmailAttemptStatus =
  | "SOLICITADA"
  | "EN_PROCESO"
  | "ACEPTADA_PROVEEDOR"
  | "FALLIDA"
  | "RESULTADO_INCIERTO"
  | "SIMULADA";

export interface QuoteEmailSendInputDto {
  destinatario?: string | null;
  asunto?: string | null;
  mensaje?: string | null;
}

export interface QuoteEmailSendResultDto {
  ok: boolean;
  simulated: boolean;
  estado_envio: QuoteEmailAttemptStatus;
  correlation_id: string;
  provider_message_id: string | null;
  destinatario_enmascarado: string;
  archivo_adjunto: string;
  mime_type: "application/pdf";
  tamano_bytes: number;
  mensaje_usuario: string;
  timestamp: string;
}
