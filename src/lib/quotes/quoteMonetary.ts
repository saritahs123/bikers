import { QuoteError } from "./quoteErrors";

/**
 * Motor decimal exacto basado en BigInt para conversiones de Cotizaciones (Fase 07.2).
 * Evita aritmética IEEE-754 (Number.toFixed / parseFloat) preservando diferencia RD$ 0.00
 * respecto a PostgreSQL NUMERIC(p, s).
 */

const TWO_B = BigInt(2);
export const MAX_NUMERIC_10_2_SCALED = BigInt("9999999999"); // 99,999,999.99 (NUMERIC(10,2))
export const MAX_NUMERIC_12_2_SCALED = BigInt("999999999999"); // 9,999,999,999.99 (NUMERIC(12,2))
export const MAX_NUMERIC_14_2_SCALED = BigInt("99999999999999"); // 999,999,999,999.99 (NUMERIC(14,2))

export function pow10BigInt(exp: number): bigint {
  let acc = BigInt(1);
  for (let i = 0; i < exp; i++) acc *= BigInt(10);
  return acc;
}

/**
 * Parsea un string numérico o número finito preservando su escala exacta sin truncamiento silencioso.
 */
export function parseExactDecimalWithScale(
  raw: string | number,
  fieldLabel: string
): { scaled: bigint; scale: number } {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || Number.isNaN(raw)) {
      throw new QuoteError("PRECISION_INCOMPATIBLE", `Valor no finito en ${fieldLabel}.`, 422);
    }
  } else if (typeof raw !== "string") {
    throw new QuoteError("PRECISION_INCOMPATIBLE", `Tipo inválido en ${fieldLabel}.`, 422);
  }

  const normalized = String(raw).trim();
  if (!normalized || normalized.startsWith("-")) {
    throw new QuoteError("PRECISION_INCOMPATIBLE", `Valor negativo o vacío en ${fieldLabel}.`, 422);
  }

  const match = normalized.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) {
    throw new QuoteError(
      "PRECISION_INCOMPATIBLE",
      `Formato decimal no compatible en ${fieldLabel} (${normalized}).`,
      422
    );
  }

  const intPart = match[1];
  const fracPart = (match[2] || "").replace(/0+$/, "");
  const scale = fracPart.length;
  const scaled = BigInt(intPart + fracPart);
  return { scaled, scale };
}

/**
 * Convierte un decimal exacto a escala 2 (centésimas) rechazando pérdida de precisión
 * si existen dígitos distintos de cero más allá del segundo decimal.
 */
export function parseDecimalToScale2Exact(
  raw: string | number,
  fieldLabel: string,
  maxScaled: bigint = MAX_NUMERIC_14_2_SCALED
): bigint {
  const { scaled, scale } = parseExactDecimalWithScale(raw, fieldLabel);
  if (scale > 2) {
    throw new QuoteError(
      "PRECISION_INCOMPATIBLE",
      `El campo ${fieldLabel} (${String(raw)}) posee más de 2 decimales y no puede truncarse.`,
      422
    );
  }
  const value2 = scale === 2 ? scaled : scaled * pow10BigInt(2 - scale);
  if (value2 > maxScaled) {
    throw new QuoteError(
      "PRECISION_INCOMPATIBLE",
      `El importe de ${fieldLabel} (${String(raw)}) excede la capacidad numérica del módulo destino.`,
      422
    );
  }
  return value2;
}

export function roundBigIntHalfAwayFromZero(numerator: bigint, divisor: bigint): bigint {
  if (numerator < BigInt(0) || divisor <= BigInt(0)) {
    throw new QuoteError("PRECISION_INCOMPATIBLE", "Dominio inválido en redondeo decimal exacto.", 422);
  }
  const quotient = numerator / divisor;
  const remainder = numerator % divisor;
  if (remainder * TWO_B >= divisor) {
    return quotient + BigInt(1);
  }
  return quotient;
}

export function formatScaled2(scaled2: bigint): string {
  const intPart = scaled2 / BigInt(100);
  const fracPart = String(scaled2 % BigInt(100)).padStart(2, "0");
  return `${intPart.toString()}.${fracPart}`;
}

export function scaled2ToSafeNumber(scaled2: bigint, fieldLabel: string): number {
  const str = formatScaled2(scaled2);
  const num = Number(str);
  if (!Number.isFinite(num) || scaled2 > MAX_NUMERIC_12_2_SCALED) {
    throw new QuoteError(
      "PRECISION_INCOMPATIBLE",
      `El campo ${fieldLabel} (${str}) supera el límite seguro de representación.`,
      422
    );
  }
  return num;
}

/**
 * Valida igualdad exacta (RD$ 0.00 de tolerancia) entre dos importes PostgreSQL/TS.
 */
export function assertExactMonetaryMatch(
  leftRaw: string | number,
  rightRaw: string | number,
  contextLabel: string
): void {
  const l = parseDecimalToScale2Exact(leftRaw, `${contextLabel} (origen)`);
  const r = parseDecimalToScale2Exact(rightRaw, `${contextLabel} (calculado)`);
  if (l !== r) {
    throw new QuoteError(
      "PRECISION_INCOMPATIBLE",
      `Inconsistencia monetaria exacta en ${contextLabel}: esperado ${formatScaled2(l)}, obtenido ${formatScaled2(r)}.`,
      422
    );
  }
}
