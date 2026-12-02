/**
 * Unit tests for src/core/interpreter.ts
 *
 * Covers Requirements 7.1–7.3:
 *   7.1 Execute the AST and collect DISPLAY output.
 *   7.2 Step limit: stop after 100 000 steps with the prescribed error message.
 *   7.3 COBOL numeric semantics: truncateToPic on numeric stores.
 */

import { describe, it, expect } from "vitest";
import { tokenise } from "../src/core/lexer.ts";
import { parse } from "../src/core/parser.ts";
import { interpret } from "../src/core/interpreter.ts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function run(src: string) {
  const tokens = tokenise(src, { format: "free" });
  const program = parse(tokens);
  return interpret(program);
}

function cobol(body: string): string {
  return `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
PROCEDURE DIVISION.
MAIN-PARA.
${body}
`.trim();
}

function cobolWithData(data: string, body: string): string {
  return `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
DATA DIVISION.
WORKING-STORAGE SECTION.
${data}
PROCEDURE DIVISION.
MAIN-PARA.
${body}
`.trim();
}

// ---------------------------------------------------------------------------
// 1. DISPLAY
// ---------------------------------------------------------------------------

describe("DISPLAY", () => {
  it("outputs a string literal", () => {
    const { output } = run(cobol("DISPLAY 'HELLO WORLD'.\nSTOP RUN."));
    expect(output).toEqual(["HELLO WORLD"]);
  });

  it("outputs a number literal", () => {
    const { output } = run(cobol("DISPLAY 42.\nSTOP RUN."));
    expect(output).toEqual(["42"]);
  });

  it("outputs multiple items on one line", () => {
    const { output } = run(cobol("DISPLAY 'A' 'B' 'C'.\nSTOP RUN."));
    expect(output).toEqual(["ABC"]);
  });

  it("outputs multiple DISPLAY statements as separate lines", () => {
    const { output } = run(cobol("DISPLAY 'LINE1'.\nDISPLAY 'LINE2'.\nSTOP RUN."));
    expect(output).toEqual(["LINE1", "LINE2"]);
  });

  it("outputs a data item value", () => {
    const { output } = run(
      cobolWithData(
        "01 WS-MSG PIC X(5) VALUE 'HELLO'.",
        "DISPLAY WS-MSG.\nSTOP RUN."
      )
    );
    expect(output).toEqual(["HELLO"]);
  });
});

// ---------------------------------------------------------------------------
// 2. STOP RUN / GOBACK / paragraph fall-through
// ---------------------------------------------------------------------------

describe("STOP RUN and GOBACK", () => {
  it("STOP RUN halts execution", () => {
    const { output } = run(cobol("DISPLAY 'BEFORE'.\nSTOP RUN.\nDISPLAY 'AFTER'."));
    expect(output).toEqual(["BEFORE"]);
  });

  it("GOBACK halts execution", () => {
    const { output } = run(cobol("DISPLAY 'HI'.\nGOBACK.\nDISPLAY 'SKIPPED'."));
    expect(output).toEqual(["HI"]);
  });

  it("falls through to next paragraph when no STOP RUN", () => {
    const src = `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
PROCEDURE DIVISION.
FIRST-PARA.
    DISPLAY 'FIRST'.
SECOND-PARA.
    DISPLAY 'SECOND'.
    STOP RUN.
`.trim();
    const { output } = run(src);
    expect(output).toEqual(["FIRST", "SECOND"]);
  });

  it("does not fall through past STOP RUN in first paragraph", () => {
    const src = `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
PROCEDURE DIVISION.
FIRST-PARA.
    DISPLAY 'FIRST'.
    STOP RUN.
SECOND-PARA.
    DISPLAY 'SECOND'.
`.trim();
    const { output } = run(src);
    expect(output).toEqual(["FIRST"]);
  });
});

// ---------------------------------------------------------------------------
// 3. MOVE
// ---------------------------------------------------------------------------

describe("MOVE", () => {
  it("moves a literal to a variable", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(3) VALUE 0.", "MOVE 42 TO WS-A.\nSTOP RUN.")
    );
    expect(storage.get("WS-A")).toBe(42);
  });

  it("moves a string literal to an alphanumeric field", () => {
    const { storage } = run(
      cobolWithData("01 WS-N PIC X(4) VALUE SPACES.", "MOVE 'TEST' TO WS-N.\nSTOP RUN.")
    );
    expect(storage.get("WS-N")).toBe("TEST");
  });

  it("moves a variable to another variable", () => {
    const { storage } = run(
      cobolWithData(
        "01 WS-A PIC 9(3) VALUE 7.\n01 WS-B PIC 9(3) VALUE 0.",
        "MOVE WS-A TO WS-B.\nSTOP RUN."
      )
    );
    expect(storage.get("WS-B")).toBe(7);
  });

  it("applies PIC truncation on MOVE to numeric field", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(2) VALUE 0.", "MOVE 1234 TO WS-A.\nSTOP RUN.")
    );
    // PIC 9(2): only 2 integer digits, so 1234 → 34
    expect(storage.get("WS-A")).toBe(34);
  });
});

// ---------------------------------------------------------------------------
// 4. ADD / SUBTRACT / MULTIPLY / DIVIDE
// ---------------------------------------------------------------------------

describe("Arithmetic statements", () => {
  it("ADD adds to target", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(5) VALUE 10.", "ADD 5 TO WS-A.\nSTOP RUN.")
    );
    expect(storage.get("WS-A")).toBe(15);
  });

  it("SUBTRACT subtracts from target", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(5) VALUE 10.", "SUBTRACT 3 FROM WS-A.\nSTOP RUN.")
    );
    expect(storage.get("WS-A")).toBe(7);
  });

  it("MULTIPLY multiplies", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(5) VALUE 0.", "MULTIPLY 3 BY 4 GIVING WS-A.\nSTOP RUN.")
    );
    expect(storage.get("WS-A")).toBe(12);
  });

  it("DIVIDE divides", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(5) VALUE 0.", "DIVIDE 10 INTO 50 GIVING WS-A.\nSTOP RUN.")
    );
    expect(storage.get("WS-A")).toBe(5);
  });

  it("ADD with GIVING stores in giving target", () => {
    const { storage } = run(
      cobolWithData(
        "01 WS-A PIC 9(5) VALUE 3.\n01 WS-B PIC 9(5) VALUE 0.",
        "ADD 2 TO WS-A GIVING WS-B.\nSTOP RUN."
      )
    );
    expect(storage.get("WS-B")).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// 5. COMPUTE
// ---------------------------------------------------------------------------

describe("COMPUTE", () => {
  it("evaluates a simple expression", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(5) VALUE 0.", "COMPUTE WS-A = 3 + 4.\nSTOP RUN.")
    );
    expect(storage.get("WS-A")).toBe(7);
  });

  it("evaluates a compound expression", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(5) VALUE 0.", "COMPUTE WS-A = 2 * (3 + 4).\nSTOP RUN.")
    );
    expect(storage.get("WS-A")).toBe(14);
  });

  it("applies PIC truncation", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(2) VALUE 0.", "COMPUTE WS-A = 100 + 50.\nSTOP RUN.")
    );
    // 150, PIC 9(2) → keep last 2 digits → 50
    expect(storage.get("WS-A")).toBe(50);
  });

  it("evaluates subtraction", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(5) VALUE 0.", "COMPUTE WS-A = 10 - 3.\nSTOP RUN.")
    );
    expect(storage.get("WS-A")).toBe(7);
  });

  it("evaluates division", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(5)V99 VALUE 0.", "COMPUTE WS-A = 10 / 4.\nSTOP RUN.")
    );
    // 10/4 = 2.5, truncated to 5 int + 2 dec = 2.50
    expect(storage.get("WS-A")).toBe(2.5);
  });
});

// ---------------------------------------------------------------------------
// 6. IF / ELSE
// ---------------------------------------------------------------------------

describe("IF / ELSE", () => {
  it("executes THEN branch when condition is true", () => {
    const { output } = run(cobol("IF 1 = 1\n    DISPLAY 'YES'\nEND-IF.\nSTOP RUN."));
    expect(output).toEqual(["YES"]);
  });

  it("executes ELSE branch when condition is false", () => {
    const { output } = run(cobol("IF 1 = 2\n    DISPLAY 'YES'\nELSE\n    DISPLAY 'NO'\nEND-IF.\nSTOP RUN."));
    expect(output).toEqual(["NO"]);
  });

  it("evaluates comparison with variable", () => {
    const { output } = run(
      cobolWithData(
        "01 WS-A PIC 9(3) VALUE 5.",
        "IF WS-A > 3\n    DISPLAY 'BIG'\nEND-IF.\nSTOP RUN."
      )
    );
    expect(output).toEqual(["BIG"]);
  });

  it("evaluates AND condition", () => {
    const { output } = run(cobol("IF 1 = 1 AND 2 = 2\n    DISPLAY 'BOTH'\nEND-IF.\nSTOP RUN."));
    expect(output).toEqual(["BOTH"]);
  });

  it("evaluates OR condition", () => {
    const { output } = run(cobol("IF 1 = 2 OR 2 = 2\n    DISPLAY 'EITHER'\nEND-IF.\nSTOP RUN."));
    expect(output).toEqual(["EITHER"]);
  });

  it("evaluates NOT condition", () => {
    const { output } = run(cobol("IF NOT 1 = 2\n    DISPLAY 'NOT EQUAL'\nEND-IF.\nSTOP RUN."));
    expect(output).toEqual(["NOT EQUAL"]);
  });
});

// ---------------------------------------------------------------------------
// 7. EVALUATE
// ---------------------------------------------------------------------------

describe("EVALUATE", () => {
  it("matches a WHEN value", () => {
    const { output } = run(
      cobolWithData(
        "01 WS-A PIC 9(2) VALUE 2.",
        "EVALUATE WS-A\n  WHEN 1\n    DISPLAY 'ONE'\n  WHEN 2\n    DISPLAY 'TWO'\n  WHEN OTHER\n    DISPLAY 'OTHER'\nEND-EVALUATE.\nSTOP RUN."
      )
    );
    expect(output).toEqual(["TWO"]);
  });

  it("falls through to OTHER when no match", () => {
    const { output } = run(
      cobolWithData(
        "01 WS-A PIC 9(2) VALUE 9.",
        "EVALUATE WS-A\n  WHEN 1\n    DISPLAY 'ONE'\n  WHEN OTHER\n    DISPLAY 'OTHER'\nEND-EVALUATE.\nSTOP RUN."
      )
    );
    expect(output).toEqual(["OTHER"]);
  });

  it("supports EVALUATE TRUE WHEN cond", () => {
    const { output } = run(
      cobolWithData(
        "01 WS-A PIC 9(3) VALUE 5.",
        "EVALUATE TRUE\n  WHEN WS-A < 3\n    DISPLAY 'SMALL'\n  WHEN WS-A >= 3\n    DISPLAY 'BIG'\nEND-EVALUATE.\nSTOP RUN."
      )
    );
    expect(output).toEqual(["BIG"]);
  });
});

// ---------------------------------------------------------------------------
// 8. PERFORM — simple paragraph call
// ---------------------------------------------------------------------------

describe("PERFORM simple paragraph call", () => {
  it("calls a named paragraph", () => {
    const src = `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
PROCEDURE DIVISION.
MAIN-PARA.
    PERFORM SUB-PARA.
    STOP RUN.
SUB-PARA.
    DISPLAY 'FROM SUB'.
`.trim();
    const { output } = run(src);
    expect(output).toEqual(["FROM SUB"]);
  });

  it("calls a paragraph multiple times", () => {
    const src = `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
PROCEDURE DIVISION.
MAIN-PARA.
    PERFORM COUNTER-PARA 3 TIMES.
    STOP RUN.
COUNTER-PARA.
    DISPLAY 'TICK'.
`.trim();
    const { output } = run(src);
    expect(output).toEqual(["TICK", "TICK", "TICK"]);
  });
});

// ---------------------------------------------------------------------------
// 9. PERFORM n TIMES
// ---------------------------------------------------------------------------

describe("PERFORM n TIMES", () => {
  it("inline PERFORM n TIMES", () => {
    const { output } = run(cobol(
      "PERFORM 3 TIMES\n    DISPLAY 'X'\nEND-PERFORM.\nSTOP RUN."
    ));
    expect(output).toEqual(["X", "X", "X"]);
  });

  it("zero TIMES does not execute", () => {
    const { output } = run(cobol(
      "PERFORM 0 TIMES\n    DISPLAY 'X'\nEND-PERFORM.\nSTOP RUN."
    ));
    expect(output).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 10. PERFORM UNTIL
// ---------------------------------------------------------------------------

describe("PERFORM UNTIL", () => {
  it("loops until condition is true (inline)", () => {
    const { output, storage } = run(
      cobolWithData(
        "01 WS-I PIC 9(3) VALUE 0.",
        "PERFORM UNTIL WS-I >= 3\n    ADD 1 TO WS-I\nEND-PERFORM.\nDISPLAY WS-I.\nSTOP RUN."
      )
    );
    expect(storage.get("WS-I")).toBe(3);
    expect(output).toEqual(["3"]);
  });

  it("does not execute when condition is true from start", () => {
    const { output } = run(
      cobolWithData(
        "01 WS-I PIC 9(3) VALUE 5.",
        "PERFORM UNTIL WS-I >= 3\n    DISPLAY 'LOOP'\nEND-PERFORM.\nSTOP RUN."
      )
    );
    expect(output).toEqual([]);
  });

  it("out-of-line PERFORM UNTIL", () => {
    const src = `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
DATA DIVISION.
WORKING-STORAGE SECTION.
01 WS-N PIC 9(3) VALUE 0.
PROCEDURE DIVISION.
MAIN-PARA.
    PERFORM COUNT-PARA UNTIL WS-N >= 3.
    DISPLAY WS-N.
    STOP RUN.
COUNT-PARA.
    ADD 1 TO WS-N.
`.trim();
    const { output } = run(src);
    expect(output).toEqual(["3"]);
  });
});

// ---------------------------------------------------------------------------
// 11. PERFORM VARYING
// ---------------------------------------------------------------------------

describe("PERFORM VARYING", () => {
  it("inline PERFORM VARYING accumulates", () => {
    const { output, storage } = run(
      cobolWithData(
        "01 WS-I PIC 9(3) VALUE 0.\n01 WS-SUM PIC 9(5) VALUE 0.",
        "PERFORM VARYING WS-I FROM 1 BY 1 UNTIL WS-I > 3\n    ADD WS-I TO WS-SUM\nEND-PERFORM.\nDISPLAY WS-SUM.\nSTOP RUN."
      )
    );
    expect(storage.get("WS-SUM")).toBe(6); // 1+2+3
    expect(output).toEqual(["6"]);
  });

  it("out-of-line PERFORM VARYING", () => {
    const src = `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
DATA DIVISION.
WORKING-STORAGE SECTION.
01 WS-I PIC 9(3) VALUE 0.
01 WS-SUM PIC 9(5) VALUE 0.
PROCEDURE DIVISION.
MAIN-PARA.
    PERFORM ACCUM-PARA VARYING WS-I FROM 1 BY 1 UNTIL WS-I > 4.
    DISPLAY WS-SUM.
    STOP RUN.
ACCUM-PARA.
    ADD WS-I TO WS-SUM.
`.trim();
    const { output } = run(src);
    expect(output).toEqual(["10"]); // 1+2+3+4=10
  });
});

// ---------------------------------------------------------------------------
// 12. Numeric PIC semantics (Requirement 7.3)
// ---------------------------------------------------------------------------

describe("PIC numeric semantics", () => {
  it("truncates integer overflow (high-order)", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(3) VALUE 0.", "MOVE 12345 TO WS-A.\nSTOP RUN.")
    );
    // PIC 9(3) keeps last 3 digits → 345
    expect(storage.get("WS-A")).toBe(345);
  });

  it("truncates decimal digits", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(3)V9 VALUE 0.", "COMPUTE WS-A = 1.567.\nSTOP RUN.")
    );
    // PIC 9(3)V9: 1 decimal digit → 1.5 (truncate, not round)
    expect(storage.get("WS-A")).toBe(1.5);
  });

  it("drops sign for unsigned field", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(3) VALUE 0.", "COMPUTE WS-A = 0 - 7.\nSTOP RUN.")
    );
    // Unsigned field: -7 → 7
    expect(storage.get("WS-A")).toBe(7);
  });

  it("preserves sign for signed field", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC S9(3) VALUE 0.", "COMPUTE WS-A = 0 - 7.\nSTOP RUN.")
    );
    expect(storage.get("WS-A")).toBe(-7);
  });

  it("VALUE clause initialises field", () => {
    const { storage } = run(
      cobolWithData("01 WS-A PIC 9(5) VALUE 42.", "STOP RUN.")
    );
    expect(storage.get("WS-A")).toBe(42);
  });

  it("SPACES initialise alphanumeric field", () => {
    const { storage } = run(
      cobolWithData("01 WS-N PIC X(4) VALUE SPACES.", "STOP RUN.")
    );
    expect(storage.get("WS-N")).toBe("    "); // PIC X(4) holds exactly 4 characters
  });
});

// ---------------------------------------------------------------------------
// 13. Step limit (Requirement 7.2)
// ---------------------------------------------------------------------------

describe("Step limit", () => {
  it("returns an error message when the step limit is exceeded", () => {
    // Infinite loop: PERFORM UNTIL 1 = 2
    const { error } = run(
      cobolWithData(
        "01 WS-A PIC 9(3) VALUE 0.",
        "PERFORM UNTIL 1 = 2\n    ADD 1 TO WS-A\nEND-PERFORM.\nSTOP RUN."
      )
    );
    expect(error).toBe("the spirit is trapped in an infinite loop");
  });

  it("includes output produced before the step limit is hit", () => {
    const { output, error } = run(
      cobolWithData(
        "01 WS-A PIC 9(3) VALUE 0.",
        "DISPLAY 'START'.\nPERFORM UNTIL 1 = 2\n    ADD 1 TO WS-A\nEND-PERFORM.\nSTOP RUN."
      )
    );
    expect(output[0]).toBe("START");
    expect(error).toBe("the spirit is trapped in an infinite loop");
  });
});

// ---------------------------------------------------------------------------
// 14. OCCURS array subscripts
// ---------------------------------------------------------------------------

describe("OCCURS array", () => {
  it("initialises array elements to 0", () => {
    const { storage } = run(
      cobolWithData("01 WS-ARR PIC 9(3) OCCURS 3 TIMES VALUE 0.", "STOP RUN.")
    );
    expect(storage.get("WS-ARR(1)")).toBe(0);
    expect(storage.get("WS-ARR(2)")).toBe(0);
    expect(storage.get("WS-ARR(3)")).toBe(0);
  });

  it("stores and retrieves array elements by subscript", () => {
    const { storage } = run(
      cobolWithData(
        "01 WS-ARR PIC 9(3) OCCURS 3 TIMES VALUE 0.",
        "MOVE 7 TO WS-ARR(2).\nSTOP RUN."
      )
    );
    expect(storage.get("WS-ARR(2)")).toBe(7);
  });
});

// ---------------------------------------------------------------------------
// 15. Entombed statements are ignored
// ---------------------------------------------------------------------------

describe("Entombed statements", () => {
  it("skips an entombed statement and continues", () => {
    const { output } = run(
      cobol("DISPLAY 'BEFORE'.\nCALL 'LIB'.\nDISPLAY 'AFTER'.\nSTOP RUN.")
    );
    expect(output).toEqual(["BEFORE", "AFTER"]);
  });
});

// ---------------------------------------------------------------------------
// 16. Empty program
// ---------------------------------------------------------------------------

describe("Edge cases", () => {
  it("empty program returns empty output", () => {
    const src = `
IDENTIFICATION DIVISION.
PROGRAM-ID. EMPTY.
PROCEDURE DIVISION.
`.trim();
    const { output, error } = run(src);
    expect(output).toEqual([]);
    expect(error).toBeUndefined();
  });

  it("program with no STOP RUN runs to completion", () => {
    const { output, error } = run(cobol("DISPLAY 'DONE'."));
    expect(output).toEqual(["DONE"]);
    expect(error).toBeUndefined();
  });
});
