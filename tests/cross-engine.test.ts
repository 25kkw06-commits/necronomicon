// Requirement 8.4 for real: the generated JavaScript must behave exactly like the interpreter.
// Tests (not the app) execute the generated code, with console captured.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { tokenise } from "../src/core/lexer";
import { parse } from "../src/core/parser";
import { interpret } from "../src/core/interpreter";
import { transpile } from "../src/core/transpile";
import { SAMPLES } from "../src/samples/index";
import type { Program } from "../src/core/ast";

function runJs(program: Program): string[] {
  const lines: string[] = [];
  const fakeConsole = { log: (...args: unknown[]) => lines.push(args.map(String).join(" ")) };
  new Function("console", transpile(program))(fakeConsole);
  return lines;
}

describe("transpiled JS matches the interpreter", () => {
  for (const s of SAMPLES) {
    it(`sample ${s.id}`, () => {
      const p = parse(tokenise(s.source));
      expect(runJs(p)).toEqual(interpret(p).output);
    });
  }

  it("STOP RUN inside a called paragraph halts the whole program", () => {
    const p = parse(tokenise(`       IDENTIFICATION DIVISION.
       PROGRAM-ID. P.
       PROCEDURE DIVISION.
       MAIN-PARA.
           PERFORM QUIT-PARA.
           DISPLAY 'NOT REACHED'.
       QUIT-PARA.
           DISPLAY 'BYE'.
           STOP RUN.`));
    expect(interpret(p).output).toEqual(["BYE"]);
    expect(runJs(p)).toEqual(["BYE"]);
  });

  it("paragraphs without STOP RUN fall through to the next one", () => {
    const p = parse(tokenise(`       IDENTIFICATION DIVISION.
       PROGRAM-ID. P.
       PROCEDURE DIVISION.
       FIRST-PARA.
           DISPLAY 'ONE'.
       SECOND-PARA.
           DISPLAY 'TWO'.
           STOP RUN.`));
    expect(interpret(p).output).toEqual(["ONE", "TWO"]);
    expect(runJs(p)).toEqual(["ONE", "TWO"]);
  });

  const lit = fc.oneof(
    fc.integer({ min: 1, max: 9999 }).map(String),
    fc.integer({ min: 1, max: 99999 }).map((n) => (n / 100).toFixed(2)),
  );
  const expr: fc.Arbitrary<string> = fc.letrec<{ e: string }>((tie) => ({
    e: fc.oneof(
      { depthSize: "small" },
      lit,
      fc.tuple(tie("e"), fc.constantFrom("+", "-", "*", "/"), tie("e")).map(([a, op, b]) => `(${a} ${op} ${b})`),
    ),
  })).e;
  const pic = fc.constantFrom("9(3)", "9(5)V99", "S9(4)V9", "S9(7)V9(4)", "99V999");

  it("any COMPUTE stored into any numeric PIC prints the same in both engines", () => {
    fc.assert(
      fc.property(expr, pic, (e, p) => {
        const program = parse(tokenise(`       IDENTIFICATION DIVISION.
       PROGRAM-ID. P.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01 WS-R PIC ${p} VALUE 0.
       PROCEDURE DIVISION.
       MAIN-PARA.
           COMPUTE WS-R = ${e}.
           DISPLAY WS-R.
           STOP RUN.`, { format: "free" }));
        expect(program.diagnostics.filter((d) => d.level === "error")).toEqual([]);
        expect(runJs(program)).toEqual(interpret(program).output);
      }),
      { numRuns: 300 },
    );
  });
});
