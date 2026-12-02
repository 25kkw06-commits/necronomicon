/**
 * Unit tests for built-in COBOL sample programs (Task 7 / Requirement 1.4).
 *
 * Verifies every sample:
 *  - parses with zero error (and zero warning) diagnostics in fixed and free formats
 *  - executes to STOP RUN without error via src/core/interpreter.ts
 *  - demonstrates its intended COBOL feature (PIC truncation, PERFORM VARYING,
 *    EVALUATE + OCCURS, and unreachable dead paragraph detection in fizzbuzz)
 */

import { describe, it, expect } from "vitest";
import { SAMPLES } from "../src/samples/index.ts";
import { tokenise } from "../src/core/lexer.ts";
import { parse } from "../src/core/parser.ts";
import { interpret } from "../src/core/interpreter.ts";
import { buildCallGraph } from "../src/core/callgraph.ts";
import { transpile } from "../src/core/transpile.ts";

describe("Built-in sample catalog", () => {
  it("exports 4 samples with id, title, description, and source", () => {
    expect(SAMPLES).toHaveLength(4);
    const ids = SAMPLES.map((s) => s.id);
    expect(ids).toEqual(["payroll", "interest", "inventory", "fizzbuzz"]);
    for (const sample of SAMPLES) {
      expect(sample.title.length).toBeGreaterThan(0);
      expect(sample.description.length).toBeGreaterThan(0);
      expect(sample.source.length).toBeGreaterThan(0);
    }
  });
});

describe("All samples parse cleanly and run to STOP RUN", () => {
  for (const sample of SAMPLES) {
    it(`${sample.id}: parses with zero diagnostics (fixed and free) and runs cleanly`, () => {
      const progFixed = parse(tokenise(sample.source, { format: "fixed" }));
      const progFree = parse(tokenise(sample.source, { format: "free" }));

      const fixedErrors = progFixed.diagnostics.filter((d) => d.level === "error");
      const freeErrors = progFree.diagnostics.filter((d) => d.level === "error");

      expect(fixedErrors).toEqual([]);
      expect(freeErrors).toEqual([]);
      expect(progFixed.diagnostics).toEqual([]);
      expect(progFree.diagnostics).toEqual([]);

      // Must contain a STOP RUN statement
      const hasStop = progFixed.paragraphs.some((p) =>
        p.body.some((s) => s.kind === "Stop")
      );
      expect(hasStop).toBe(true);

      // Must run to STOP RUN without error
      const result = interpret(progFixed);
      expect(result.error).toBeUndefined();
      expect(result.output.length).toBeGreaterThan(0);

      // Transpiler also succeeds cleanly
      const js = transpile(progFixed);
      expect(js).toContain("function pic(value, format)");
      expect(js).toContain("const storage =");
    });
  }
});

describe("Sample-specific semantics", () => {
  it("payroll demonstrates both decimal and high-order PIC truncation", () => {
    const sample = SAMPLES.find((s) => s.id === "payroll")!;
    const prog = parse(tokenise(sample.source));
    const { storage, output, error } = interpret(prog);

    expect(error).toBeUndefined();
    // 41.5 * 40.25 = 1670.375 -> truncated (not rounded) to 1670.37 in PIC 9(5)V99
    expect(storage.get("WS-GROSS")).toBe(1670.37);
    // 1250 moved into PIC 9(3) -> high-order truncation keeps rightmost 3 digits: 250
    expect(storage.get("WS-BONUS-CAP")).toBe(250);
    // 1670.37 + 250 - 200 = 1720.37
    expect(storage.get("WS-NET")).toBe(1720.37);
    expect(output.some((line) => line.includes("1670.37"))).toBe(true);
    expect(output.some((line) => line.includes("250"))).toBe(true);
  });

  it("interest compounds over 5 years using PERFORM VARYING", () => {
    const sample = SAMPLES.find((s) => s.id === "interest")!;
    const prog = parse(tokenise(sample.source));
    const { storage, output, error } = interpret(prog);

    expect(error).toBeUndefined();
    expect(storage.get("WS-BALANCE")).toBe(1276.27);
    expect(storage.get("WS-TOTAL-GAIN")).toBe(276.27);
    expect(output.filter((line) => line.startsWith("YEAR "))).toHaveLength(5);
  });

  it("inventory evaluates OCCURS table items and classifies stock", () => {
    const sample = SAMPLES.find((s) => s.id === "inventory")!;
    const prog = parse(tokenise(sample.source));
    const { storage, output, error } = interpret(prog);

    expect(error).toBeUndefined();
    expect(storage.get("WS-TOTAL-VAL")).toBe(482.5);
    expect(storage.get("WS-LOW-COUNT")).toBe(2);
    expect(output.some((line) => line.includes("TAPE-2400"))).toBe(true);
    expect(output.some((line) => line.includes("RIBN-1403"))).toBe(true);
    expect(output.some((line) => line.includes("CARD-5081"))).toBe(true);
    expect(output.some((line) => line.includes("DISK-2314"))).toBe(true);
  });

  it("fizzbuzz produces 1..15 output and has an unreachable dead paragraph", () => {
    const sample = SAMPLES.find((s) => s.id === "fizzbuzz")!;
    const prog = parse(tokenise(sample.source));
    const { output, error } = interpret(prog);

    expect(error).toBeUndefined();
    expect(output).toEqual([
      "1",
      "2",
      "FIZZ",
      "4",
      "BUZZ",
      "FIZZ",
      "7",
      "8",
      "FIZZ",
      "BUZZ",
      "11",
      "FIZZ",
      "13",
      "14",
      "FIZZBUZZ",
    ]);

    const graph = buildCallGraph(prog);
    expect(graph.unreachable.has("LEGACY-AUDIT")).toBe(true);
    expect(graph.unreachable.size).toBe(1);
    expect(graph.unreachable.has("MAIN-PARA")).toBe(false);
    expect(graph.unreachable.has("CHECK-NUMBER")).toBe(false);
  });
});
