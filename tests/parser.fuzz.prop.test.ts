// The parser runs on every keystroke, so no input may make it throw or spin.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { tokenise } from "../src/core/lexer";
import { parse } from "../src/core/parser";

const cobolish = fc.array(
  fc.constantFrom(
    "MOVE", "ADD", "TO", "GIVING", "DISPLAY", "IF", "ELSE", "END-IF", "PERFORM", "UNTIL", "VARYING",
    "EVALUATE", "WHEN", "OTHER", "END-EVALUATE", "COMPUTE", "=", "(", ")", ",", ";", "+", "-", "*", "/",
    ".", "'TEXT'", "42", "3.14", "WS-A", "WS-B(2)", "STOP", "RUN", "IS", "NOT", "EQUAL", "CONTINUE",
    "PROCEDURE", "DIVISION", "MAIN-PARA",
  ),
  { maxLength: 60 },
).map((words) => "       PROCEDURE DIVISION.\n       MAIN-PARA.\n           " + words.join(" "));

describe("parser robustness", () => {
  it("never throws on arbitrary text, in either format", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (s) => {
        expect(() => parse(tokenise(s))).not.toThrow();
        expect(() => parse(tokenise(s, { format: "free" }))).not.toThrow();
      }),
      { numRuns: 500 },
    );
  });

  it("finishes quickly on random COBOL-like token soup", () => {
    fc.assert(
      fc.property(cobolish, (src) => {
        const t0 = performance.now();
        expect(() => parse(tokenise(src, { format: "free" }))).not.toThrow();
        expect(performance.now() - t0).toBeLessThan(200);
      }),
      { numRuns: 500 },
    );
  });
});
