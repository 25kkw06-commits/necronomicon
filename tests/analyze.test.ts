import { describe, expect, it } from "vitest";
import { detectFormat } from "../src/ui/analyze";

describe("detectFormat", () => {
  it("treats a 6-column sequence area as fixed format", () => {
    expect(detectFormat("000100 IDENTIFICATION DIVISION.\n000200*COMMENT\n       PROGRAM-ID. X.")).toBe("fixed");
  });
  it("never treats lightly indented code as fixed (would cut 7 chars)", () => {
    expect(detectFormat("  IDENTIFICATION DIVISION.\n  PROGRAM-ID. X.\n    DISPLAY 'HI'.")).toBe("free");
    expect(detectFormat("IDENTIFICATION DIVISION.\nPROGRAM-ID. X.")).toBe("free");
  });
  it("uses free format when *> comments or long lines appear", () => {
    expect(detectFormat("       DISPLAY 'X'. *> note")).toBe("free");
    expect(detectFormat("       " + "X".repeat(90))).toBe("free");
  });
});
