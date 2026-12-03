import { QuoteError } from "./quoteErrors";
import { roundBigIntHalfAwayFromZero, scaled2ToSafeNumber } from "./quoteMonetary";
import {
  fetchQuoteReportDetail,
  fetchQuoteReportFilterOptions,
  fetchQuoteReportSummaryAggregates,
  withRepeatableReadTransaction,
} from "./quoteReportRepository";
import type {
  AgrupacionEvolucion,
  QuoteReportActorContext,
  QuoteReportAppliedFilterLabel,
  QuoteReportDetailResponseDto,
  QuoteReportExportPayload,
  QuoteReportFilterOptionsDto,
  QuoteReportFiltersValidated,
  QuoteReportSummaryResponseDto,
} from "./quoteReportTypes";
import {
  getDefaultSantoDomingoMonthRange,
  QUOTE_REPORT_MAX_EXPORT_ROWS,
  QUOTE_REPORT_TIMEZONE,
} from "./quoteReportValidation";

function computeExactPercentageScale2(numerator: number, denominator: number): number {
  if (denominator <= 0 || numerator <= 0) return 0;
  const scaled = roundBigIntHalfAwayFromZero(
    BigInt(numerator) * BigInt(10000),
    BigInt(denominator)
  );
  const clamped = scaled > BigInt(10000) ? BigInt(10000) : scaled;
  return scaled2ToSafeNumber(clamped, "porcentaje");
}

function formatBucketLabels(
  bucketKey: string,
  grouping: AgrupacionEvolucion
): { etiqueta: string; rango_etiqueta: string } {
  const [y, m, d] = bucketKey.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const monthNamesShort = [
    "Ene",
    "Feb",
    "Mar",
    "Abr",
    "May",
    "Jun",
    "Jul",
    "Ago",
    "Sep",
    "Oct",
    "Nov",
    "Dic",
  ];

  if (grouping === "DAY") {
    return {
      etiqueta: `${pad(d)}/${pad(m)}`,
      rango_etiqueta: `${pad(d)}/${pad(m)}/${y}`,
    };
  }
  if (grouping === "WEEK") {
    const startUtc = new Date(Date.UTC(y, m - 1, d));
    const endUtc = new Date(Date.UTC(y, m - 1, d + 6));
    const endStr = `${pad(endUtc.getUTCDate())}/${pad(endUtc.getUTCMonth() + 1)}/${endUtc.getUTCFullYear()}`;
    return {
      etiqueta: `Sem ${pad(d)}/${pad(m)}`,
      rango_etiqueta: `${pad(startUtc.getUTCDate())}/${pad(startUtc.getUTCMonth() + 1)} al ${endStr}`,
    };
  }
  const mLabel = monthNamesShort[(m || 1) - 1] || String(m);
  return {
    etiqueta: `${mLabel} ${y}`,
    rango_etiqueta: `${mLabel} ${y}`,
  };
}

function formatDateIsoToDDMMYYYY(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return y && m && d ? `${d}/${m}/${y}` : isoDate;
}

export async function obtenerOpcionesReporteCotizaciones(
  actor: QuoteReportActorContext
): Promise<QuoteReportFilterOptionsDto> {
  const data = await withRepeatableReadTransaction((client) =>
    fetchQuoteReportFilterOptions(client, actor.empresa_id, actor.is_super_admin)
  );

  const defaultRange = getDefaultSantoDomingoMonthRange();
  return {
    default_period: {
      fecha_desde: defaultRange.fecha_desde,
      fecha_hasta: defaultRange.fecha_hasta,
      timezone: QUOTE_REPORT_TIMEZONE,
    },
    ...data,
    tipos_cotizacion: [
      { value: "TODOS", label: "Todos los tipos" },
      { value: "PRODUCTOS", label: "Productos" },
      { value: "SERVICIOS", label: "Servicios" },
      { value: "PRODUCTOS_Y_SERVICIOS", label: "Productos y servicios" },
    ],
    destinos_conversion: [
      { value: "TODOS", label: "Todos" },
      { value: "FACTURA_DIRECTA", label: "Factura directa" },
      { value: "ORDEN_TRABAJO", label: "Orden de trabajo" },
      { value: "SIN_CONVERTIR", label: "Sin convertir" },
    ],
    capabilities: actor.capabilities,
  };
}

function buildSummaryResponseFromRaw(
  raw: Awaited<ReturnType<typeof fetchQuoteReportSummaryAggregates>>,
  filters: QuoteReportFiltersValidated,
  actor: QuoteReportActorContext
): QuoteReportSummaryResponseDto {
  const {
    empresa,
    baseConversionRateData,
    filteredAggregates: agg,
    statusDistribution,
    evolution,
  } = raw;

  const hasStateOrDestFilter =
    Boolean(filters.estado) || filters.destino_conversion !== "TODOS";

  // Evitar tasas engañosas cuando el usuario filtra por estado o destino específico:
  // usar siempre la población base del período/cliente/tipo/responsable/código.
  const rateNum = baseConversionRateData.base_convertidas_emitidas;
  const rateDen = baseConversionRateData.base_emitidas_no_anuladas;
  const ratePct = computeExactPercentageScale2(rateNum, rateDen);
  const rateHasEligible = rateDen > 0;

  const rateNota = !rateHasEligible
    ? "No existen cotizaciones emitidas elegibles (no anuladas ni en borrador) en la población base del período."
    : hasStateOrDestFilter
    ? `Calculada sobre la población base sin filtro de estado ni destino: ${rateNum} convertidas / ${rateDen} emitidas no anuladas.`
    : `Calculada sobre la población del período: ${rateNum} convertidas / ${rateDen} emitidas no anuladas.`;

  const statusWithPct = statusDistribution.map((st) => ({
    ...st,
    porcentaje: computeExactPercentageScale2(st.cantidad, agg.total_cotizaciones),
  }));

  const evoSeries = evolution.series.map((pt) => {
    const labels = formatBucketLabels(pt.bucket_key, evolution.grouping);
    return {
      bucket_key: pt.bucket_key,
      etiqueta: labels.etiqueta,
      rango_etiqueta: labels.rango_etiqueta,
      emitidas_evento: pt.emitidas_evento,
      convertidas_evento: pt.convertidas_evento,
    };
  });

  const totalEmitidasEvento = evoSeries.reduce((acc, p) => acc + p.emitidas_evento, 0);
  const totalConvertidasEvento = evoSeries.reduce((acc, p) => acc + p.convertidas_evento, 0);

  const totalConvDest = agg.conversiones_factura_directa + agg.conversiones_orden_trabajo;

  return {
    empresa,
    periodo: {
      fecha_desde: filters.fecha_desde,
      fecha_hasta: filters.fecha_hasta,
      dias_rango: evolution.daysSpan,
      agrupacion_evolucion: evolution.grouping,
      timezone: QUOTE_REPORT_TIMEZONE,
    },
    semantica_temporal: {
      criterio_poblacion:
        "Indicadores principales, distribución y detalle analizan la población de cotizaciones registradas (fecha_creacion) dentro del período seleccionado.",
      criterio_eventos:
        "El gráfico de evolución comercial contabiliza eventos reales ocurridos dentro del período (fecha_emision y fecha_conversion) con independencia de cuándo fue creada la cotización.",
      nota_estado_actual:
        "Los estados y vigencias mostrados corresponden al estado vigente al momento de la consulta y no al corte histórico del cierre del período.",
    },
    indicadores_principales: {
      total_cotizaciones: agg.total_cotizaciones,
      monto_cotizado: agg.monto_cotizado,
      cotizaciones_aprobadas_sin_convertir: agg.aprobadas_sin_convertir,
      cotizaciones_convertidas: agg.cotizaciones_convertidas,
      monto_convertido: agg.monto_convertido,
      tasa_conversion_porcentaje: ratePct,
      tasa_conversion_numerador: rateNum,
      tasa_conversion_denominador: rateDen,
      tasa_conversion_tiene_elegibles: rateHasEligible,
      tasa_conversion_alcance: hasStateOrDestFilter
        ? "POBLACION_BASE_SIN_FILTRO_ESTADO_DESTINO"
        : "POBLACION_FILTRADA",
      tasa_conversion_nota: rateNota,
    },
    indicadores_complementarios: {
      emitidas_ciclo: agg.emitidas_ciclo,
      pendientes_aprobacion: agg.pendientes_aprobacion,
      aprobadas_vigentes: agg.aprobadas_vigentes,
      aprobadas_vigencia_vencida: agg.aprobadas_vigencia_vencida,
      rechazadas: agg.rechazadas,
      vencidas: agg.vencidas,
      anuladas: agg.anuladas,
      borradores: agg.borradores,
      conversiones_factura_directa: agg.conversiones_factura_directa,
      conversiones_orden_trabajo: agg.conversiones_orden_trabajo,
    },
    distribucion_estados: statusWithPct,
    evolucion_comercial: {
      agrupacion: evolution.grouping,
      criterio_agrupacion_texto: evolution.label,
      total_emitidas_evento: totalEmitidasEvento,
      total_convertidas_evento: totalConvertidasEvento,
      serie: evoSeries,
    },
    conversiones_por_destino: {
      total_conversiones: totalConvDest,
      items: [
        {
          tipo_destino: "FACTURA_DIRECTA",
          etiqueta: "Factura directa",
          cantidad: agg.conversiones_factura_directa,
          porcentaje: computeExactPercentageScale2(
            agg.conversiones_factura_directa,
            totalConvDest
          ),
          monto_cotizado_original: agg.monto_convertido_factura_directa,
        },
        {
          tipo_destino: "ORDEN_TRABAJO",
          etiqueta: "Orden de trabajo",
          cantidad: agg.conversiones_orden_trabajo,
          porcentaje: computeExactPercentageScale2(
            agg.conversiones_orden_trabajo,
            totalConvDest
          ),
          monto_cotizado_original: agg.monto_convertido_orden_trabajo,
        },
      ],
    },
    capabilities: actor.capabilities,
  };
}

export async function obtenerResumenReporteCotizaciones(
  actor: QuoteReportActorContext,
  filters: QuoteReportFiltersValidated
): Promise<QuoteReportSummaryResponseDto> {
  const raw = await withRepeatableReadTransaction((client) =>
    fetchQuoteReportSummaryAggregates(client, filters)
  );
  return buildSummaryResponseFromRaw(raw, filters, actor);
}

export async function obtenerDetalleReporteCotizaciones(
  actor: QuoteReportActorContext,
  filters: QuoteReportFiltersValidated
): Promise<QuoteReportDetailResponseDto> {
  const detail = await withRepeatableReadTransaction((client) =>
    fetchQuoteReportDetail(client, filters, { type: "paginated" })
  );

  return {
    items: detail.items,
    totales: detail.totales,
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total: detail.totalRecords,
      totalPages: Math.max(1, Math.ceil(detail.totalRecords / filters.limit)),
    },
    capabilities: actor.capabilities,
  };
}

export async function generarPayloadExportacionReporte(
  actor: QuoteReportActorContext,
  filters: QuoteReportFiltersValidated
): Promise<QuoteReportExportPayload> {
  const result = await withRepeatableReadTransaction(async (client) => {
    const rawSummary = await fetchQuoteReportSummaryAggregates(client, filters);
    const detail = await fetchQuoteReportDetail(client, filters, {
      type: "export",
      maxRows: QUOTE_REPORT_MAX_EXPORT_ROWS,
    });
    const options = await fetchQuoteReportFilterOptions(client, actor.empresa_id, actor.is_super_admin);
    return { rawSummary, detail, options };
  });

  if (result.detail.totalRecords > QUOTE_REPORT_MAX_EXPORT_ROWS) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      `El conjunto filtrado contiene ${result.detail.totalRecords} cotizaciones, superando el límite seguro de exportación (${QUOTE_REPORT_MAX_EXPORT_ROWS}). Acote el rango de fechas o los filtros para exportar sin truncar información.`,
      422
    );
  }

  const summary = buildSummaryResponseFromRaw(result.rawSummary, filters, actor);

  const filtersApplied: QuoteReportAppliedFilterLabel[] = [
    {
      label: "Período (registro)",
      value: `${formatDateIsoToDDMMYYYY(filters.fecha_desde)} al ${formatDateIsoToDDMMYYYY(filters.fecha_hasta)} (${QUOTE_REPORT_TIMEZONE})`,
    },
    { label: "Empresa", value: summary.empresa.nombre_comercial },
    { label: "Estado", value: filters.estado || "Todos" },
  ];

  if (filters.cliente_id) {
    const cli = result.options.clientes.find((c) => c.cliente_id === filters.cliente_id);
    filtersApplied.push({
      label: "Cliente",
      value: cli ? cli.nombre_completo : `Cliente #${filters.cliente_id}`,
    });
  } else {
    filtersApplied.push({ label: "Cliente", value: "Todos" });
  }

  const tipoLabelMap = {
    TODOS: "Todos",
    PRODUCTOS: "Productos",
    SERVICIOS: "Servicios",
    PRODUCTOS_Y_SERVICIOS: "Productos y servicios",
  } as const;
  filtersApplied.push({
    label: "Tipo cotización",
    value: tipoLabelMap[filters.tipo_cotizacion],
  });

  if (filters.usuario_id) {
    const usr = result.options.usuarios.find((u) => u.usuario_id === filters.usuario_id);
    filtersApplied.push({
      label: "Responsable",
      value: usr ? usr.nombre_completo : `Usuario #${filters.usuario_id}`,
    });
  } else {
    filtersApplied.push({ label: "Responsable", value: "Todos" });
  }

  const destLabelMap = {
    TODOS: "Todos",
    FACTURA_DIRECTA: "Factura directa",
    ORDEN_TRABAJO: "Orden de trabajo",
    SIN_CONVERTIR: "Sin convertir",
  } as const;
  filtersApplied.push({
    label: "Destino conversión",
    value: destLabelMap[filters.destino_conversion],
  });

  if (filters.codigo_cotizacion) {
    filtersApplied.push({ label: "Código", value: filters.codigo_cotizacion });
  }

  return {
    summary,
    filtersApplied,
    rows: result.detail.items,
    totals: result.detail.totales,
    generatedAtIso: new Date().toISOString(),
  };
}
