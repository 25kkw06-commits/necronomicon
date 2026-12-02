/**
 * PIC clause parsing and numeric truncation.
 *
 * Supported PIC forms (case-insensitive):
 *   9(5)        — unsigned numeric, 5 integer digits, 0 decimals
 *   9(3)V99     — unsigned numeric, 3 integer + 2 decimal digits
 *   999V9       — same as above, explicit-digit form
 *   S9(3)V99    — signed numeric, 3 integer + 2 decimal digits
 *   X(10)       — alphanumeric, 10 characters
 *   A(3)        — alphabetic, 3 characters
 */

export type PicType = "numeric" | "alphanumeric" | "alphabetic";

export interface PicInfo {
  /** Underlying character class: numeric (9), alphanumeric (X), alphabetic (A). */
  type: PicType;
  /**
   * Total number of storage positions: integer digits + decimal digits for
   * numeric; character count for alphanumeric/alphabetic.
   */
  length: number;
  /** Number of decimal digit positions (0 for non-numeric or integer-only). */
  scale: number;
  /** True only for numeric fields that begin with S. */
  signed: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Expand a PIC symbol string like "9(3)99V9(2)" into a flat character array,
 * e.g. ['9','9','9','9','9','V','9','9'].
 */
function expandSymbols(raw: string): string[] {
  const result: string[] = [];
  // Each token is either CHAR(n) or bare CHAR.
  const TOKEN = /([9XAVSvxas])(?:\((\d+)\))?/gi;
  let match: RegExpExecArray | null;
  while ((match = TOKEN.exec(raw)) !== null) {
    const ch = match[1]!.toUpperCase();
    const count = match[2] !== undefined ? parseInt(match[2], 10) : 1;
    for (let i = 0; i < count; i++) result.push(ch);
  }
  return result;
}

// ---------------------------------------------------------------------------
// parsePic
// ---------------------------------------------------------------------------

/**
 * Parse a COBOL PIC (PICTURE) clause string and return structured metadata.
 *
 * @param pic  The PIC string, e.g. "9(5)", "S9(3)V99", "X(10)", "A(3)".
 * @returns    A {@link PicInfo} object.
 * @throws     If the string is not a recognised PIC clause.
 */
export function parsePic(pic: string): PicInfo {
  const trimmed = pic.trim().toUpperCase();

  // Signed prefix
  const signed = trimmed.startsWith("S");
  const body = signed ? trimmed.slice(1) : trimmed;

  // A PIC clause must start with 9, X, or A (after optional S).
  if (!/^[9XA]/i.test(body)) {
    throw new Error(`Unrecognised PIC clause: "${pic}"`);
  }

  const symbols = expandSymbols(body);

  if (symbols.length === 0) {
    throw new Error(`Empty PIC clause: "${pic}"`);
  }

  // Determine type from the first non-V character.
  const firstData = symbols.find((s) => s !== "V");
  if (!firstData) {
    throw new Error(`PIC clause has no data characters: "${pic}"`);
  }

  let type: PicType;
  if (firstData === "9") {
    type = "numeric";
  } else if (firstData === "X") {
    type = "alphanumeric";
  } else if (firstData === "A") {
    type = "alphabetic";
  } else {
    throw new Error(`Unrecognised PIC character "${firstData}" in: "${pic}"`);
  }

  if (type !== "numeric") {
    // X and A fields must not contain 9 or V.
    const bad = symbols.find((s) => s === "9" || s === "V");
    if (bad) {
      throw new Error(
        `Mixed PIC characters in alphanumeric/alphabetic clause: "${pic}"`
      );
    }
    if (signed) {
      throw new Error(`Alphanumeric/alphabetic PIC cannot be signed: "${pic}"`);
    }
    return {
      type,
      length: symbols.length,
      scale: 0,
      signed: false,
    };
  }

  // Numeric: count integer digits (9s before V) and decimal digits (9s after V).
  let seenV = false;
  let intDigits = 0;
  let decDigits = 0;
  for (const s of symbols) {
    if (s === "V") {
      if (seenV) throw new Error(`Multiple V in PIC clause: "${pic}"`);
      seenV = true;
    } else if (s === "9") {
      if (seenV) {
        decDigits++;
      } else {
        intDigits++;
      }
    } else {
      throw new Error(
        `Non-numeric character "${s}" in numeric PIC clause: "${pic}"`
      );
    }
  }

  return {
    type: "numeric",
    length: intDigits + decDigits,
    scale: decDigits,
    signed,
  };
}

// ---------------------------------------------------------------------------
// truncateToPic
// ---------------------------------------------------------------------------

/**
 * Split a non-negative finite number into its exact integer and decimal digit
 * strings, using the number's string representation to avoid float drift.
 *
 * JavaScript's default number-to-string conversion uses the shortest
 * representation that round-trips, so "87.21000000000001".split('.') gives us
 * ["87", "21000000000001"] — the exact digits the IEEE-754 value encodes.
 * We then chop those strings to the requested widths instead of doing
 * floating-point subtraction or multiplication.
 *
 * Returns [intDigits, decDigits] as plain digit strings (no sign, no dot).
 */
function splitDecimalExact(absValue: number): [string, string] {
  // String() gives the shortest representation that round-trips (no noise
  // digits). For scientific notation we shift the decimal point manually
  // using the exponent, which preserves the exact mantissa digits without
  // ever calling toFixed() (which pads with binary noise beyond the
  // significant digits).
  const s = String(absValue);

  // Handle scientific notation (e.g. "1e-7", "1.5e+20", "1.0000000000000001e-7").
  const eIdx = s.indexOf("e");
  if (eIdx !== -1) {
    const exp = parseInt(s.slice(eIdx + 1), 10);
    const mantissa = s.slice(0, eIdx); // e.g. "1.5" or "1"

    // Split mantissa into integer and fractional digit strings.
    const dotIdx = mantissa.indexOf(".");
    const mantissaInt = dotIdx === -1 ? mantissa : mantissa.slice(0, dotIdx);
    const mantissaFrac = dotIdx === -1 ? "" : mantissa.slice(dotIdx + 1);

    // All significant digits as a single string (no dot).
    const digits = mantissaInt + mantissaFrac;
    // The virtual decimal point position within `digits` (from the left),
    // counting from the right end of mantissaInt.
    const dotPos = mantissaInt.length + exp;

    if (dotPos <= 0) {
      // Value is 0.000...digits (all digits are after the decimal point).
      const dec = "0".repeat(-dotPos) + digits;
      return ["0", dec];
    }
    if (dotPos >= digits.length) {
      // Value is digits followed by zeros (no fractional part).
      const intPart = digits + "0".repeat(dotPos - digits.length);
      return [intPart, ""];
    }
    // Split at dotPos.
    return [digits.slice(0, dotPos), digits.slice(dotPos)];
  }

  const dot = s.indexOf(".");
  if (dot === -1) return [s, ""];
  return [s.slice(0, dot), s.slice(dot + 1)];
}

/**
 * Truncate (never round) a number to fit a numeric PIC field.
 *
 * Rules (Requirement 7.3):
 * - Unsigned field (signed === false): take the absolute value first.
 * - Decimal part: keep only the first `scale` decimal digit characters (chop).
 * - Integer part: keep only the last `intDigits` integer digit characters
 *   (high-order overflow wraps/truncates from the left, like COBOL).
 *
 * Uses exact string-based arithmetic to avoid IEEE-754 drift:
 * instead of `Math.floor(decPart * 10^scale)` (which can give n-1 for a value
 * that is exactly n due to floating-point representation), we work directly on
 * the digit strings produced by JavaScript's shortest-representation toString.
 *
 * @param x    The number to store.
 * @param pic  A {@link PicInfo} describing the target field (must be numeric).
 * @returns    The truncated number as a JavaScript `number`.
 * @throws     If `pic.type` is not `"numeric"`.
 */
export function truncateToPic(x: number, pic: PicInfo): number {
  if (pic.type !== "numeric") {
    throw new Error(
      `truncateToPic requires a numeric PIC, got "${pic.type}"`
    );
  }

  // Drop sign for unsigned fields; remember sign for signed fields.
  const negative = pic.signed && x < 0;
  const absValue = Math.abs(x);

  const intDigits = pic.length - pic.scale;
  const scale = pic.scale;

  // Split into exact digit strings using the string representation.
  const [intStr, decStr] = splitDecimalExact(absValue);

  // Truncate decimal part: take at most `scale` characters from the left.
  const truncatedDecStr = decStr.slice(0, scale).padEnd(scale, "0");

  // Truncate integer part: keep only the last `intDigits` characters.
  const truncatedIntStr =
    intStr.length <= intDigits
      ? intStr
      : intStr.slice(intStr.length - intDigits);

  // Reconstruct as a number by building the decimal string and parsing it.
  // Parsing a decimal string gives the nearest IEEE-754 double, which is
  // idempotent: calling truncateToPic twice on the same field yields the
  // same double both times. Using arithmetic (intPart + decInt / 10^scale)
  // risks re-introducing float drift (e.g. 2 + 563/1000 = 2.5629999999999997).
  let result: number;
  if (scale === 0) {
    result = truncatedIntStr === "" ? 0 : parseInt(truncatedIntStr, 10);
  } else {
    const intNorm = truncatedIntStr === "" ? "0" : truncatedIntStr;
    result = Number(`${intNorm}.${truncatedDecStr}`);
  }

  return negative ? -result : result;
}
