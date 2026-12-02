import { describe, expect, it } from "vitest";
import { tokenise } from "../src/core/lexer";
import { parse } from "../src/core/parser";
import { explainProgram } from "../src/core/explain";
import { buildCallGraph } from "../src/core/callgraph";
import { SAMPLES } from "../src/samples/index";

const sample = (id: string) => parse(tokenise(SAMPLES.find((s) => s.id === id)!.source));

describe("explain", () => {
  it("counts nested data items and names the entry paragraph", () => {
    const e = explainProgram(sample("inventory"));
    expect(e.summary).toMatch(/11 data items/);
    expect(e.summary).toMatch(/It starts at MAIN-PARA\./);
  });

  it("explains what happens inside every EVALUATE branch", () => {
    const e = explainProgram(sample("fizzbuzz"));
    const check = e.paragraphs.find((p) => p.name === "CHECK-NUMBER")!;
    const evaluate = check.steps.find((s) => s.branches)!;
    expect(evaluate.branches!.length).toBe(4);
    expect(evaluate.branches!.every((b) => b.steps.length > 0)).toBe(true);
    expect(evaluate.branches![3]!.label).toBe("in any other case");
  });

  it("reads DIVIDE BY in the right direction", () => {
    const p = parse(tokenise(`       IDENTIFICATION DIVISION.
       PROGRAM-ID. P.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01 WS-A PIC 9(3) VALUE 0.
       PROCEDURE DIVISION.
       MAIN-PARA.
           DIVIDE 120 BY 12 GIVING WS-A.
           STOP RUN.`));
    expect(explainProgram(p).paragraphs[0]!.statements[0]).toBe("Divide 120 by 12, storing the result in WS-A.");
  });
});

describe("callgraph terminators", () => {
  it("a STOP RUN in the middle of a paragraph stops fall-through", () => {
    const p = parse(tokenise(`       IDENTIFICATION DIVISION.
       PROGRAM-ID. P.
       PROCEDURE DIVISION.
       MAIN-PARA.
           STOP RUN.
           DISPLAY 'AFTER'.
       ORPHAN-PARA.
           DISPLAY 'NEVER'.`));
    expect([...buildCallGraph(p).unreachable]).toEqual(["ORPHAN-PARA"]);
  });

  it("an IF that stops on both branches stops fall-through", () => {
    const p = parse(tokenise(`       IDENTIFICATION DIVISION.
       PROGRAM-ID. P.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01 WS-A PIC 9 VALUE 1.
       PROCEDURE DIVISION.
       MAIN-PARA.
           IF WS-A = 1 STOP RUN ELSE STOP RUN END-IF.
       ORPHAN-PARA.
           DISPLAY 'NEVER'.`));
    expect(buildCallGraph(p).unreachable.has("ORPHAN-PARA")).toBe(true);
  });
});

describe("callgraph PERFORM return semantics", () => {
  const src = `       IDENTIFICATION DIVISION.
       PROGRAM-ID. P.
       PROCEDURE DIVISION.
       MAIN-PARA.
           PERFORM WORK-PARA.
           STOP RUN.
       WORK-PARA.
           DISPLAY 'WORK'.
       DEAD-PARA.
           DISPLAY 'UNREACHABLE'.`;
  it("a PERFORMed paragraph returns instead of falling into the next one", () => {
    const g = buildCallGraph(parse(tokenise(src)));
    expect([...g.unreachable]).toEqual(["DEAD-PARA"]);
    expect([...g.edges.get("WORK-PARA")!]).toEqual([]);
  });
  it("payroll draws no fall-through between its PERFORMed paragraphs", () => {
    const g = buildCallGraph(sample("payroll"));
    expect([...g.edges.get("CALC-GROSS")!]).toEqual([]);
    expect(g.unreachable.size).toBe(0);
  });
  it("paragraphs entered by falling through keep falling", () => {
    const g = buildCallGraph(parse(tokenise(`       IDENTIFICATION DIVISION.
       PROGRAM-ID. P.
       PROCEDURE DIVISION.
       A-PARA.
           DISPLAY 'A'.
       B-PARA.
           DISPLAY 'B'.
       C-PARA.
           STOP RUN.`)));
    expect(g.unreachable.size).toBe(0);
    expect([...g.edges.get("B-PARA")!]).toEqual(["C-PARA"]);
  });
});
