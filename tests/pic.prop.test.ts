/**
 * Property-based tests for PIC clause parsing and numeric semantics.
 *
 * Covers Requirement 8.1 and 8.2:
 *   8.1 — For any valid PIC string generated from the grammar,
 *         parsePic returns a length equal to the number of digit/character positions.
 *   8.2 — For any number x and numeric PIC p,
 *         storing x then reading it equals truncateToPic(x, p),
 *         and storing it twice is idempotent.
 */

import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { parsePic, truncateToPic, type PicInfo } from "../src/core/pic.ts";

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/** Generate a count-based PIC atom like "9(3)" for a given character. */
function atomArb(ch: string): fc.Arbitrary<{ pic: string; count: number }> {
  return fc.integer({ min: 1, max: 20 }).map((n) => ({
    pic: `${ch}(${n})`,
    count: n,
  }));
}

/** Generate an explicit-digit PIC atom like "999" for a given character. */
function explicitAtomArb(
  ch: string
): fc.Arbitrary<{ pic: string; count: number }> {
  return fc.integer({ min: 1, max: 10 }).map((n) => ({
    pic: ch.repeat(n),
    count: n,
  }));
}

/** Unsigned numeric PIC: one or more 9-atoms, optional V followed by one or more 9-atoms. */
const unsignedNumericPicArb: fc.Arbitrary<{ pic: string; intLen: number; decLen: number }> =
  fc
    .tuple(
      fc.oneof(atomArb("9"), explicitAtomArb("9")),
      fc.option(fc.oneof(atomArb("9"), explicitAtomArb("9")), { nil: null })
    )
    .map(([intPart, decPart]) => {
      if (decPart === null) {
        return { pic: intPart.pic, intLen: intPart.count, decLen: 0 };
      }
      return {
        pic: `${intPart.pic}V${decPart.pic}`,
        intLen: intPart.count,
        decLen: decPart.count,
      };
    });

/** Signed numeric PIC: S prefix + unsigned numeric. */
const signedNumericPicArb: fc.Arbitrary<{ pic: string; intLen: number; decLen: number }> =
  unsignedNumericPicArb.map((u) => ({
    pic: `S${u.pic}`,
    intLen: u.intLen,
    decLen: u.decLen,
  }));

/** Any numeric PIC (signed or unsigned). */
const numericPicArb: fc.Arbitrary<{ pic: string; intLen: number; decLen: number; signed: boolean }> =
  fc.oneof(
    unsignedNumericPicArb.map((u) => ({ ...u, signed: false })),
    signedNumericPicArb.map((s) => ({ ...s, signed: true }))
  );

/** Alphanumeric PIC: X(n) or explicit XXX. */
const alphanumericPicArb: fc.Arbitrary<{ pic: string; len: number }> = fc.oneof(
  atomArb("X").map((a) => ({ pic: a.pic, len: a.count })),
  explicitAtomArb("X").map((a) => ({ pic: a.pic, len: a.count }))
);

/** Alphabetic PIC: A(n) or explicit AAA. */
const alphabeticPicArb: fc.Arbitrary<{ pic: string; len: number }> = fc.oneof(
  atomArb("A").map((a) => ({ pic: a.pic, len: a.count })),
  explicitAtomArb("A").map((a) => ({ pic: a.pic, len: a.count }))
);

/** A finite, non-NaN, non-Infinity number safe for arithmetic. */
const finiteNumberArb = fc.double({
  noNaN: true,
  noDefaultInfinity: true,
  min: -1e12,
  max: 1e12,
});

// ---------------------------------------------------------------------------
// Requirement 8.1 — length matches digit/character count
// ---------------------------------------------------------------------------

describe("Property 8.1 — parsePic length equals digit/character count", () => {
  it("numeric PIC: length === intLen + decLen", () => {
    fc.assert(
      fc.property(numericPicArb, ({ pic, intLen, decLen }) => {
        const info = parsePic(pic);
        expect(info.length).toBe(intLen + decLen);
        expect(info.scale).toBe(decLen);
        expect(info.type).toBe("numeric");
      }),
      { numRuns: 500 }
    );
  });

  it("alphanumeric PIC: length === character count", () => {
    fc.assert(
      fc.property(alphanumericPicArb, ({ pic, len }) => {
        const info = parsePic(pic);
        expect(info.length).toBe(len);
        expect(info.type).toBe("alphanumeric");
      }),
      { numRuns: 300 }
    );
  });

  it("alphabetic PIC: length === character count", () => {
    fc.assert(
      fc.property(alphabeticPicArb, ({ pic, len }) => {
        const info = parsePic(pic);
        expect(info.length).toBe(len);
        expect(info.type).toBe("alphabetic");
      }),
      { numRuns: 300 }
    );
  });

  it("signed numeric PIC: signed === true", () => {
    fc.assert(
      fc.property(signedNumericPicArb, ({ pic }) => {
        const info = parsePic(pic);
        expect(info.signed).toBe(true);
      }),
      { numRuns: 300 }
    );
  });

  it("unsigned numeric PIC: signed === false", () => {
    fc.assert(
      fc.property(unsignedNumericPicArb, ({ pic }) => {
        const info = parsePic(pic);
        expect(info.signed).toBe(false);
      }),
      { numRuns: 300 }
    );
  });
});

// ---------------------------------------------------------------------------
// Requirement 8.2 — storing twice is idempotent
// ---------------------------------------------------------------------------

describe("Property 8.2 — truncateToPic idempotence", () => {
  it("truncateToPic(truncateToPic(x, p), p) === truncateToPic(x, p) for unsigned numeric", () => {
    fc.assert(
      fc.property(finiteNumberArb, unsignedNumericPicArb, (x, { pic }) => {
        const info = parsePic(pic);
        const once = truncateToPic(x, info);
        const twice = truncateToPic(once, info);
        // Use a relative tolerance for floating-point: the values should be
        // equal up to 1 ULP in the decimal representation.
        expect(Math.abs(twice - once)).toBeLessThanOrEqual(
          Math.pow(10, -info.scale) * 1e-9
        );
      }),
      { numRuns: 1000 }
    );
  });

  it("truncateToPic(truncateToPic(x, p), p) === truncateToPic(x, p) for signed numeric", () => {
    fc.assert(
      fc.property(finiteNumberArb, signedNumericPicArb, (x, { pic }) => {
        const info = parsePic(pic);
        const once = truncateToPic(x, info);
        const twice = truncateToPic(once, info);
        expect(Math.abs(twice - once)).toBeLessThanOrEqual(
          Math.pow(10, -info.scale) * 1e-9
        );
      }),
      { numRuns: 1000 }
    );
  });
});

// ---------------------------------------------------------------------------
// Bonus: truncateToPic result is always within bounds
// ---------------------------------------------------------------------------

describe("Property — truncateToPic result stays within field bounds", () => {
  it("integer part never exceeds 10^intDigits - 1 for unsigned field", () => {
    fc.assert(
      fc.property(finiteNumberArb, unsignedNumericPicArb, (x, { pic }) => {
        const info: PicInfo = parsePic(pic);
        const result = truncateToPic(x, info);
        const intDigits = info.length - info.scale;
        const maxInt = Math.pow(10, intDigits);
        expect(result).toBeGreaterThanOrEqual(0);
        expect(Math.floor(result)).toBeLessThan(maxInt);
      }),
      { numRuns: 500 }
    );
  });

  it("result is non-negative for unsigned fields", () => {
    fc.assert(
      fc.property(finiteNumberArb, unsignedNumericPicArb, (x, { pic }) => {
        const info = parsePic(pic);
        const result = truncateToPic(x, info);
        expect(result).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 500 }
    );
  });
});
