import { describe, it, expect } from "vitest";
import { parsePic, truncateToPic, type PicInfo } from "../src/core/pic.ts";

// ---------------------------------------------------------------------------
// parsePic — type, length, scale, signed
// ---------------------------------------------------------------------------

describe("parsePic — numeric", () => {
  it("parses 9(5) → 5 integer digits, no scale, unsigned", () => {
    const p = parsePic("9(5)");
    expect(p.type).toBe("numeric");
    expect(p.length).toBe(5);
    expect(p.scale).toBe(0);
    expect(p.signed).toBe(false);
  });

  it("parses explicit 99999 → length 5", () => {
    const p = parsePic("99999");
    expect(p.type).toBe("numeric");
    expect(p.length).toBe(5);
    expect(p.scale).toBe(0);
  });

  it("parses S9(3)V99 → signed, 3+2=5 length, scale 2", () => {
    const p = parsePic("S9(3)V99");
    expect(p.type).toBe("numeric");
    expect(p.length).toBe(5);
    expect(p.scale).toBe(2);
    expect(p.signed).toBe(true);
  });

  it("parses 999V9 → length 4, scale 1, unsigned", () => {
    const p = parsePic("999V9");
    expect(p.type).toBe("numeric");
    expect(p.length).toBe(4);
    expect(p.scale).toBe(1);
    expect(p.signed).toBe(false);
  });

  it("parses 9(3)V9(2) → length 5, scale 2", () => {
    const p = parsePic("9(3)V9(2)");
    expect(p.length).toBe(5);
    expect(p.scale).toBe(2);
  });

  it("parses lowercase s9(3)v99", () => {
    const p = parsePic("s9(3)v99");
    expect(p.type).toBe("numeric");
    expect(p.signed).toBe(true);
    expect(p.length).toBe(5);
    expect(p.scale).toBe(2);
  });

  it("parses 9 (single digit)", () => {
    const p = parsePic("9");
    expect(p.length).toBe(1);
    expect(p.scale).toBe(0);
  });

  it("parses S9 → signed, length 1", () => {
    const p = parsePic("S9");
    expect(p.signed).toBe(true);
    expect(p.length).toBe(1);
  });
});

describe("parsePic — alphanumeric", () => {
  it("parses X(10) → alphanumeric, length 10, scale 0, unsigned", () => {
    const p = parsePic("X(10)");
    expect(p.type).toBe("alphanumeric");
    expect(p.length).toBe(10);
    expect(p.scale).toBe(0);
    expect(p.signed).toBe(false);
  });

  it("parses XX → length 2", () => {
    const p = parsePic("XX");
    expect(p.type).toBe("alphanumeric");
    expect(p.length).toBe(2);
  });

  it("parses X(1) → length 1", () => {
    expect(parsePic("X(1)").length).toBe(1);
  });
});

describe("parsePic — alphabetic", () => {
  it("parses A(3) → alphabetic, length 3, scale 0, unsigned", () => {
    const p = parsePic("A(3)");
    expect(p.type).toBe("alphabetic");
    expect(p.length).toBe(3);
    expect(p.scale).toBe(0);
    expect(p.signed).toBe(false);
  });

  it("parses AAA → length 3", () => {
    const p = parsePic("AAA");
    expect(p.type).toBe("alphabetic");
    expect(p.length).toBe(3);
  });
});

describe("parsePic — errors", () => {
  it("throws on empty string", () => {
    expect(() => parsePic("")).toThrow();
  });

  it("throws on unrecognised characters", () => {
    expect(() => parsePic("Z(3)")).toThrow();
  });

  it("throws on signed alphanumeric SX(3)", () => {
    expect(() => parsePic("SX(3)")).toThrow();
  });
});

// ---------------------------------------------------------------------------
// truncateToPic
// ---------------------------------------------------------------------------

describe("truncateToPic — unsigned integer field", () => {
  const pic: PicInfo = parsePic("9(3)"); // 3 digits, no decimals, unsigned

  it("stores 42 as 42", () => {
    expect(truncateToPic(42, pic)).toBe(42);
  });

  it("truncates 1234 to 234 (overflow wraps left digits)", () => {
    expect(truncateToPic(1234, pic)).toBe(234);
  });

  it("stores negative as absolute value (unsigned)", () => {
    expect(truncateToPic(-42, pic)).toBe(42);
  });

  it("stores 0 as 0", () => {
    expect(truncateToPic(0, pic)).toBe(0);
  });

  it("stores 999 as 999 (max fits exactly)", () => {
    expect(truncateToPic(999, pic)).toBe(999);
  });
});

describe("truncateToPic — unsigned decimal field 9(3)V99", () => {
  const pic: PicInfo = parsePic("9(3)V99"); // 3 int + 2 dec, unsigned

  it("stores 12.345 → truncated to 12.34 (chop, not round)", () => {
    expect(truncateToPic(12.345, pic)).toBeCloseTo(12.34, 10);
  });

  it("stores 12.349 → truncated to 12.34 (chop, not round up)", () => {
    expect(truncateToPic(12.349, pic)).toBeCloseTo(12.34, 10);
  });

  it("stores 1234.5 → 234.5 (integer part overflow)", () => {
    expect(truncateToPic(1234.5, pic)).toBeCloseTo(234.5, 10);
  });

  it("stores negative → absolute value", () => {
    expect(truncateToPic(-12.34, pic)).toBeCloseTo(12.34, 10);
  });
});

describe("truncateToPic — signed decimal field S9(3)V99", () => {
  const pic: PicInfo = parsePic("S9(3)V99"); // 3 int + 2 dec, signed

  it("stores -12.345 → -12.34 (truncate toward zero)", () => {
    expect(truncateToPic(-12.345, pic)).toBeCloseTo(-12.34, 10);
  });

  it("stores 12.345 → 12.34", () => {
    expect(truncateToPic(12.345, pic)).toBeCloseTo(12.34, 10);
  });

  it("preserves sign for positive numbers", () => {
    expect(truncateToPic(5.0, pic)).toBeCloseTo(5.0, 10);
  });
});

describe("truncateToPic — idempotence", () => {
  it("storing the result of truncateToPic again yields the same value (9(3))", () => {
    const pic = parsePic("9(3)");
    const once = truncateToPic(1234, pic);
    const twice = truncateToPic(once, pic);
    expect(twice).toBe(once);
  });

  it("storing the result of truncateToPic again yields the same value (S9(3)V99)", () => {
    const pic = parsePic("S9(3)V99");
    const once = truncateToPic(1234.567, pic);
    const twice = truncateToPic(once, pic);
    expect(twice).toBeCloseTo(once, 10);
  });

  it("idempotent for negative signed field", () => {
    const pic = parsePic("S9(5)V9(3)");
    const once = truncateToPic(-99999.9999, pic);
    const twice = truncateToPic(once, pic);
    expect(twice).toBeCloseTo(once, 10);
  });
});

describe("truncateToPic — errors", () => {
  it("throws when PIC is not numeric", () => {
    const pic = parsePic("X(10)");
    expect(() => truncateToPic(42, pic)).toThrow();
  });
});
