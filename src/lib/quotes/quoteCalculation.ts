import { QuoteError } from "./quoteErrors";
import {
  CalculatedQuoteLineDto,
  CalculatedQuoteTotalsDto,
  QuoteCalculateResultDto,
  TipoLineaCotizacion,
} from "./quoteTypes";

/**
 * Motor determinista de aritmética decimal exacta compatible bit a bit con PostgreSQL NUMERIC(14,2) / ROUND(x, 2).
 *
 * Evita deriva binaria IEEE-754 de Number.toFixed() (e.g. 1.005 * 100 = 100.49999999999999 -> "1.00")
 * operando con enteros BigInt escalados a centésimas (escala 10^2) y redondeo Half-Away-From-Zero,
 * equivalente a PostgreSQL ROUND(numeric_val, 2) para todo importe no negativo.
 */

const SCALE_2 = BigInt(100);
const ZERO_B = BigInt(0);
const ONE_B = BigInt(1);
const TWO_B = BigInt(2);
const TEN_THOUSAND_B = BigInt(10000);
const MAX_NUMERIC_12_2_SCALED = BigInt("999999999999"); // 9,999,999,999.99 (NUMERIC(12,2))
const MAX_NUMERIC_14_2_SCALED = BigInt("99999999999999"); // 999,999,999,999.99 (NUMERIC(14,2))
const MAX_PERCENT_SCALED = BigInt(10000); // 100.00%

export interface QuoteCalculationLineSpec {
  orden_visual: number;
  tipo_linea: TipoLineaCotizacion;
  producto_id: number | null;
  tipo_servicio_id: number | null;
  almacen_id: number | null;
  codigo: string;
  descripcion: string;
  cantidad: number | string;
  precio_unitario: number | string;
  descuento_manual?: number | string;
}

export interface QuoteCalculationLevelSpec {
  nivel_cliente_id: number | null;
  nivel_cliente_nombre: string | null;
  porciento_descuento_servicio: number | string;
  porciento_descuento_producto: number | string;
}

export interface QuoteCalculationInputSpec {
  lineas: QuoteCalculationLineSpec[];
  nivel: QuoteCalculationLevelSpec;
  porciento_impuesto?: number | string;
}

/**
 * Convierte un número o cadena decimal finita en entero escalado exacto a 2 decimales (escala 100),
 * rechazando NaN, Infinity, negativos, exponentes arbitrarios y precisión superior a 2 decimales.
 */
export function parseStrictDecimal2Scaled(
  raw: number | string,
  fieldLabel: string,
  options: { allowZero?: boolean; maxScaled?: bigint } = {}
): bigint {
  const { allowZero = true, maxScaled = MAX_NUMERIC_14_2_SCALED } = options;

  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || Number.isNaN(raw)) {
      throw new QuoteError(
        "INVALID_AMOUNT",
        `El campo ${fieldLabel} debe ser un número finito válido.`,
        422
      );
    }
  } else if (typeof raw !== "string") {
    throw new QuoteError(
      "INVALID_AMOUNT",
      `El campo ${fieldLabel} tiene un tipo de dato inválido.`,
      422
    );
  }

  const normalized = String(raw).trim();
  if (!normalized) {
    throw new QuoteError(
      "INVALID_AMOUNT",
      `El campo ${fieldLabel} no puede estar vacío.`,
      422
    );
  }

  if (normalized.startsWith("-")) {
    throw new QuoteError(
      "INVALID_AMOUNT",
      `El campo ${fieldLabel} no puede ser negativo.`,
      422
    );
  }

  const match = normalized.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) {
    throw new QuoteError(
      "INVALID_AMOUNT",
      `El campo ${fieldLabel} debe tener formato decimal válido (hasta 2 decimales).`,
      422
    );
  }

  const intPart = match[1];
  const fracPart = match[2] || "";
  if (fracPart.length > 2) {
    // Verificar si los dígitos más allá del segundo son solo ceros (ej. "12.500")
    const extraDigits = fracPart.slice(2);
    if (!/^0+$/.test(extraDigits)) {
      throw new QuoteError(
        "INVALID_AMOUNT",
        `El campo ${fieldLabel} admite como máximo 2 decimales exactos.`,
        422
      );
    }
  }

  const paddedFrac = fracPart.slice(0, 2).padEnd(2, "0");
  const scaled = BigInt(intPart) * SCALE_2 + BigInt(paddedFrac);

  if (!allowZero && scaled <= ZERO_B) {
    throw new QuoteError(
      "INVALID_AMOUNT",
      `El campo ${fieldLabel} debe ser mayor a 0.`,
      422
    );
  }

  if (scaled > maxScaled) {
    throw new QuoteError(
      "INVALID_AMOUNT",
      `El campo ${fieldLabel} excede el límite numérico permitido.`,
      422
    );
  }

  return scaled;
}

/**
 * Redondea un numerador no negativo dividido por un divisor positivo con regla Half-Away-From-Zero,
 * idéntica a PostgreSQL ROUND(numeric, 2) sobre valores >= 0.
 */
export function roundBigIntHalfUp(numerator: bigint, divisor: bigint): bigint {
  if (numerator < ZERO_B || divisor <= ZERO_B) {
    throw new QuoteError("INVALID_AMOUNT", "Operación decimal fuera de dominio.", 422);
  }
  const quotient = numerator / divisor;
  const remainder = numerator % divisor;
  if (remainder * TWO_B >= divisor) {
    return quotient + ONE_B;
  }
  return quotient;
}

export function scaled2ToNumber(scaled: bigint): number {
  if (scaled > MAX_NUMERIC_14_2_SCALED || scaled < ZERO_B) {
    throw new QuoteError("INVALID_AMOUNT", "Importe fuera de rango NUMERIC(14,2).", 422);
  }
  const intPart = scaled / SCALE_2;
  const fracPart = String(scaled % SCALE_2).padStart(2, "0");
  return Number(`${intPart.toString()}.${fracPart}`);
}

/**
 * Calcula determinísticamente líneas y totales siguiendo el orden oficial de billingService.ts
 * y garantizando coincidencia exacta con las restricciones CHECK de 050_modulo_cotizaciones.sql.
 */
export function calculateQuoteAmounts(
  spec: QuoteCalculationInputSpec
): QuoteCalculateResultDto {
  if (!Array.isArray(spec.lineas) || spec.lineas.length === 0) {
    throw new QuoteError(
      "VALIDATION_ERROR",
      "Debe incluir al menos una línea para calcular la cotización.",
      422
    );
  }

  const pctServScaled = parseStrictDecimal2Scaled(
    spec.nivel.porciento_descuento_servicio ?? 0,
    "porciento_descuento_servicio",
    { allowZero: true, maxScaled: MAX_PERCENT_SCALED }
  );
  const pctProdScaled = parseStrictDecimal2Scaled(
    spec.nivel.porciento_descuento_producto ?? 0,
    "porciento_descuento_producto",
    { allowZero: true, maxScaled: MAX_PERCENT_SCALED }
  );
  const pctImpScaled = parseStrictDecimal2Scaled(
    spec.porciento_impuesto !== undefined ? spec.porciento_impuesto : 18,
    "porciento_impuesto",
    { allowZero: true, maxScaled: MAX_PERCENT_SCALED }
  );

  let subtotalBrutoScaled = ZERO_B;
  let descuentoManualTotalScaled = ZERO_B;
  let descuentoServicioTotalScaled = ZERO_B;
  let descuentoProductoTotalScaled = ZERO_B;

  const calculatedLines: CalculatedQuoteLineDto[] = spec.lineas.map((linea, index) => {
    const qtyScaled = parseStrictDecimal2Scaled(
      linea.cantidad,
      `lineas[${index}].cantidad`,
      { allowZero: false, maxScaled: MAX_NUMERIC_12_2_SCALED }
    );
    const priceScaled = parseStrictDecimal2Scaled(
      linea.precio_unitario,
      `lineas[${index}].precio_unitario`,
      { allowZero: true, maxScaled: MAX_NUMERIC_14_2_SCALED }
    );
    const descManualScaled = parseStrictDecimal2Scaled(
      linea.descuento_manual ?? 0,
      `lineas[${index}].descuento_manual`,
      { allowZero: true, maxScaled: MAX_NUMERIC_14_2_SCALED }
    );

    // 1. Importe bruto de línea: ROUND(cantidad * precio_unitario, 2)
    const importeBrutoScaled = roundBigIntHalfUp(qtyScaled * priceScaled, SCALE_2);
    if (importeBrutoScaled > MAX_NUMERIC_14_2_SCALED) {
      throw new QuoteError(
        "INVALID_AMOUNT",
        `El importe bruto de la línea #${index + 1} excede el máximo permitido.`,
        422
      );
    }

    // 2. Descuento manual autorizado no puede superar el importe bruto
    if (descManualScaled > importeBrutoScaled) {
      throw new QuoteError(
        "INVALID_AMOUNT",
        `El descuento manual de la línea #${index + 1} supera su importe bruto.`,
        422
      );
    }

    // 3. Base restante tras descuento manual y descuento automático por nivel según tipo_linea
    const baseLineaScaled = importeBrutoScaled - descManualScaled;
    const pctNivelAplicable =
      linea.tipo_linea === "SERVICIO" ? pctServScaled : pctProdScaled;

    let descNivelScaled = ZERO_B;
    if (pctNivelAplicable > ZERO_B && baseLineaScaled > ZERO_B) {
      // ROUND(base_linea * (pct / 100.0), 2) => divide (baseScaled * pctScaled2) by 10000
      descNivelScaled = roundBigIntHalfUp(baseLineaScaled * pctNivelAplicable, TEN_THOUSAND_B);
      if (descNivelScaled > baseLineaScaled) {
        descNivelScaled = baseLineaScaled;
      }
    }

    // 4. Consolidar descuentos de la línea
    const descTotalLineaScaled = descManualScaled + descNivelScaled;
    const subtotalNetoLineaScaled = importeBrutoScaled - descTotalLineaScaled;

    subtotalBrutoScaled += importeBrutoScaled;
    descuentoManualTotalScaled += descManualScaled;
    if (linea.tipo_linea === "SERVICIO") {
      descuentoServicioTotalScaled += descNivelScaled;
    } else {
      descuentoProductoTotalScaled += descNivelScaled;
    }

    if (subtotalBrutoScaled > MAX_NUMERIC_14_2_SCALED) {
      throw new QuoteError(
        "INVALID_AMOUNT",
        "El subtotal bruto acumulado de la cotización excede el máximo NUMERIC(14,2).",
        422
      );
    }

    return {
      orden_visual: Number.isInteger(linea.orden_visual) ? linea.orden_visual : index + 1,
      tipo_linea: linea.tipo_linea,
      producto_id: linea.producto_id,
      tipo_servicio_id: linea.tipo_servicio_id,
      almacen_id: linea.almacen_id,
      codigo: linea.codigo,
      descripcion: linea.descripcion,
      cantidad: scaled2ToNumber(qtyScaled),
      precio_unitario: scaled2ToNumber(priceScaled),
      importe_bruto: scaled2ToNumber(importeBrutoScaled),
      descuento_manual: scaled2ToNumber(descManualScaled),
      descuento_nivel: scaled2ToNumber(descNivelScaled),
      descuento_total: scaled2ToNumber(descTotalLineaScaled),
      subtotal_neto: scaled2ToNumber(subtotalNetoLineaScaled),
    };
  });

  // 5. Consolidar descuentos de cabecera y base imponible
  const descuentoNivelTotalScaled =
    descuentoServicioTotalScaled + descuentoProductoTotalScaled;
  const descuentoTotalScaled = descuentoManualTotalScaled + descuentoNivelTotalScaled;
  const baseImponibleScaled = subtotalBrutoScaled - descuentoTotalScaled;

  if (baseImponibleScaled < ZERO_B || descuentoTotalScaled > subtotalBrutoScaled) {
    throw new QuoteError(
      "INVALID_AMOUNT",
      "Los descuentos consolidados no pueden superar el subtotal bruto.",
      422
    );
  }

  // 6. Calcular ITBIS: ROUND(base_imponible * (porciento_impuesto / 100.0), 2)
  const impuestoTotalScaled =
    pctImpScaled > ZERO_B && baseImponibleScaled > ZERO_B
      ? roundBigIntHalfUp(baseImponibleScaled * pctImpScaled, TEN_THOUSAND_B)
      : ZERO_B;

  // 7. Total final: ROUND(base_imponible + impuesto_total, 2)
  const totalScaled = baseImponibleScaled + impuestoTotalScaled;
  if (totalScaled > MAX_NUMERIC_14_2_SCALED) {
    throw new QuoteError(
      "INVALID_AMOUNT",
      "El total final de la cotización excede el límite NUMERIC(14,2).",
      422
    );
  }

  const totales: CalculatedQuoteTotalsDto = {
    subtotal_bruto: scaled2ToNumber(subtotalBrutoScaled),
    descuento_manual: scaled2ToNumber(descuentoManualTotalScaled),
    descuento_nivel: scaled2ToNumber(descuentoNivelTotalScaled),
    descuento_servicio: scaled2ToNumber(descuentoServicioTotalScaled),
    descuento_producto: scaled2ToNumber(descuentoProductoTotalScaled),
    descuento_total: scaled2ToNumber(descuentoTotalScaled),
    base_imponible: scaled2ToNumber(baseImponibleScaled),
    porciento_impuesto: scaled2ToNumber(pctImpScaled),
    impuesto_total: scaled2ToNumber(impuestoTotalScaled),
    total: scaled2ToNumber(totalScaled),
    nivel_cliente_id: spec.nivel.nivel_cliente_id,
    nivel_cliente_nombre: spec.nivel.nivel_cliente_nombre,
    porciento_descuento_servicio: scaled2ToNumber(pctServScaled),
    porciento_descuento_producto: scaled2ToNumber(pctProdScaled),
  };

  return {
    totales,
    lineas: calculatedLines,
  };
}
