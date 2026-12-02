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

describe("fixed-format details", () => {
  const src = [
    "000100 IDENTIFICATION DIVISION.",
    "000200 PROGRAM-ID. F.",
    "000300",
    "000400 PROCEDURE DIVISION.",
    "000500 MAIN-PARA.",
    "000600D    DISPLAY 'DEBUG TRACE'.",
    "000700     DISPLAY 'A*>B'.",
    "000800     STOP RUN.",
  ].join("\n");
  it("keeps fixed format despite *> in a string and a bare sequence line", () => {
    expect(detectFormat(src)).toBe("fixed");
  });
  it("skips column-7 D debugging lines and keeps *> inside strings", async () => {
    const { tokenise } = await import("../src/core/lexer");
    const { parse } = await import("../src/core/parser");
    const { interpret } = await import("../src/core/interpreter");
    expect(interpret(parse(tokenise(src))).output).toEqual(["A*>B"]);
  });
});
