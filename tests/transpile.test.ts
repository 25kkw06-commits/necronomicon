/**
 * Unit tests for src/core/transpile.ts (Requirement 6).
 *
 * Verifies generated JavaScript structure without ever calling eval/Function.
 */

import { describe, it, expect } from "vitest";
import { tokenise } from "../src/core/lexer.ts";
import { parse } from "../src/core/parser.ts";
import { transpile, toJsName } from "../src/core/transpile.ts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function compile(src: string): string {
  const prog = parse(tokenise(src, { format: "free" }));
  return transpile(prog);
}

function cobol(data: string, proc: string): string {
  return `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST-PROG.
${data ? `DATA DIVISION.\nWORKING-STORAGE SECTION.\n${data}\n` : ""}PROCEDURE DIVISION.
${proc}
`.trim();
}

// ---------------------------------------------------------------------------
// 1. Identifier conversion
// ---------------------------------------------------------------------------

describe("toJsName", () => {
  it("replaces hyphens with underscores", () => {
    expect(toJsName("WS-TOTAL")).toBe("WS_TOTAL");
    expect(toJsName("CALC-NET-PAY")).toBe("CALC_NET_PAY");
  });

  it("prefixes identifiers starting with a digit", () => {
    expect(toJsName("100-MAIN")).toBe("_100_MAIN");
  });

  it("leaves plain names unchanged", () => {
    expect(toJsName("MAIN")).toBe("MAIN");
  });
});

// ---------------------------------------------------------------------------
// 2. Top-level structure: pic() helper, storage, entry point
// ---------------------------------------------------------------------------

describe("Top-level transpiler output", () => {
  it("puts storage and paragraphs first and the runtime helpers last", () => {
    const js = compile(
      cobol("01 WS-TOTAL PIC 9(5)V99 VALUE 0.", "MAIN-PARA.\n  STOP RUN.")
    );
    const picPos = js.indexOf("function pic(value, format)");
    const storagePos = js.indexOf("const storage =");
    const paraPos = js.indexOf("function MAIN_PARA()");
    expect(picPos).toBeGreaterThan(-1);
    expect(paraPos).toBeGreaterThan(storagePos);
    expect(picPos).toBeGreaterThan(paraPos);
  });

  it("includes program id comment and a fall-through runner", () => {
    const js = compile(cobol("", "MAIN-PARA.\n  STOP RUN."));
    expect(js).toContain("TEST-PROG");
    expect(js).toContain("function MAIN_PARA()");
    expect(js).toContain("for (const paragraph of [MAIN_PARA]) paragraph();");
    expect(js).toContain("if (signal !== STOP_RUN) throw signal;");
  });

  it("emits empty storage when DATA DIVISION is absent", () => {
    const js = compile(cobol("", "MAIN-PARA.\n  STOP RUN."));
    expect(js).toContain("const storage = {};");
  });
});

// ---------------------------------------------------------------------------
// 3. Storage object initialisation
// ---------------------------------------------------------------------------

describe("Storage object", () => {
  it("initialises numeric and alphanumeric data items with '-' -> '_'", () => {
    const js = compile(
      cobol(
        [
          "01 WS-TOTAL PIC 9(5)V99 VALUE 0.",
          "01 WS-BONUS PIC 9(3) VALUE 25.",
          "01 WS-NAME PIC X(5).",
          "01 WS-LABEL PIC X(4) VALUE 'TEST'.",
        ].join("\n"),
        "MAIN-PARA.\n  STOP RUN."
      )
    );
    expect(js).toContain("WS_TOTAL: 0,");
    expect(js).toContain("WS_BONUS: 25,");
    expect(js).toContain('WS_NAME: "     ",');
    expect(js).toContain('WS_LABEL: "TEST",');
  });

  it("flattens group items and expands OCCURS items into arrays", () => {
    const js = compile(
      cobol(
        [
          "01 WS-REC.",
          "   05 WS-QTY PIC 9(3) OCCURS 3 TIMES VALUE 0.",
          "   05 WS-TAG PIC X(2) VALUE 'OK'.",
        ].join("\n"),
        "MAIN-PARA.\n  STOP RUN."
      )
    );
    expect(js).toContain("WS_QTY: [0, 0, 0],");
    expect(js).toContain('WS_TAG: "OK",');
  });

  it("expands group-level OCCURS into arrays for child fields", () => {
    const js = compile(
      cobol(
        [
          "01 WS-TABLE.",
          "   05 WS-ROW OCCURS 2 TIMES.",
          "      10 WS-CODE PIC 9(2) VALUE 0.",
        ].join("\n"),
        "MAIN-PARA.\n  STOP RUN."
      )
    );
    expect(js).toContain("WS_CODE: [0, 0],");
  });
});

// ---------------------------------------------------------------------------
// 4. Statements & PIC truncation wrapping
// ---------------------------------------------------------------------------

describe("Statements", () => {
  it("wraps numeric PIC assignments in pic() and text assignments in text()", () => {
    const js = compile(
      cobol(
        [
          "01 WS-TOTAL PIC 9(5)V99 VALUE 0.",
          "01 WS-BONUS PIC 9(3) VALUE 10.",
          "01 WS-NAME PIC X(5) VALUE 'ALICE'.",
        ].join("\n"),
        [
          "MAIN-PARA.",
          "  ADD WS-BONUS TO WS-TOTAL.",
          "  MOVE 'BOB' TO WS-NAME.",
          "  STOP RUN.",
        ].join("\n")
      )
    );
    expect(js).toContain(
      'storage.WS_TOTAL = pic(storage.WS_TOTAL + storage.WS_BONUS, "9(5)V99");'
    );
    expect(js).toContain('storage.WS_NAME = text("BOB", 5);');
  });

  it("transpiles MOVE to multiple targets and constant subscripts", () => {
    const js = compile(
      cobol(
        [
          "01 WS-A PIC 9(3) VALUE 0.",
          "01 WS-B PIC 9(3) VALUE 0.",
          "01 WS-ARR PIC 9(3) OCCURS 3 TIMES VALUE 0.",
        ].join("\n"),
        [
          "MAIN-PARA.",
          "  MOVE 42 TO WS-A WS-B.",
          "  MOVE 7 TO WS-ARR(2).",
          "  STOP RUN.",
        ].join("\n")
      )
    );
    expect(js).toContain('storage.WS_A = pic(42, "9(3)");');
    expect(js).toContain('storage.WS_B = pic(42, "9(3)");');
    expect(js).toContain('storage.WS_ARR[1] = pic(7, "9(3)");');
  });

  it("transpiles SUBTRACT, MULTIPLY, DIVIDE, and COMPUTE", () => {
    const js = compile(
      cobol(
        [
          "01 WS-A PIC 9(4) VALUE 10.",
          "01 WS-B PIC 9(4) VALUE 2.",
          "01 WS-R PIC 9(5)V99 VALUE 0.",
        ].join("\n"),
        [
          "MAIN-PARA.",
          "  SUBTRACT WS-B FROM WS-A GIVING WS-R.",
          "  MULTIPLY WS-A BY WS-B GIVING WS-R.",
          "  DIVIDE WS-B INTO WS-A GIVING WS-R.",
          "  COMPUTE WS-R = (WS-A + WS-B) * 3.",
          "  STOP RUN.",
        ].join("\n")
      )
    );
    expect(js).toContain('storage.WS_R = pic(storage.WS_A - storage.WS_B, "9(5)V99");');
    expect(js).toContain('storage.WS_R = pic(storage.WS_A * storage.WS_B, "9(5)V99");');
    expect(js).toContain("storage.WS_B) === 0 ? 0 : (storage.WS_A) / (storage.WS_B)");
    expect(js).toContain('storage.WS_R = pic((storage.WS_A + storage.WS_B) * 3, "9(5)V99");');
  });

  it("transpiles IF / ELSE with compound conditions", () => {
    const js = compile(
      cobol(
        "01 WS-X PIC 9(3) VALUE 5.",
        [
          "MAIN-PARA.",
          "  IF WS-X > 0 AND NOT WS-X = 10",
          "    DISPLAY 'IN-RANGE'.",
          "  ELSE",
          "    DISPLAY 'OUT'.",
          "  END-IF.",
          "  STOP RUN.",
        ].join("\n")
      )
    );
    expect(js).toContain("if (storage.WS_X > 0 && !(same(storage.WS_X, 10))) {");
    expect(js).toContain('console.log("IN-RANGE");');
    expect(js).toContain("} else {");
    expect(js).toContain('console.log("OUT");');
  });

  it("transpiles both EVALUATE forms as if/else-if chains using COBOL comparison", () => {
    const js = compile(
      cobol(
        "01 WS-CODE PIC 9(2) VALUE 1.",
        [
          "MAIN-PARA.",
          "  EVALUATE WS-CODE",
          "    WHEN 1",
          "      DISPLAY 'ONE'.",
          "    WHEN OTHER",
          "      DISPLAY 'OTHER'.",
          "  END-EVALUATE.",
          "  EVALUATE TRUE",
          "    WHEN WS-CODE = 1",
          "      DISPLAY 'IS-ONE'.",
          "    WHEN OTHER",
          "      DISPLAY 'NOT-ONE'.",
          "  END-EVALUATE.",
          "  STOP RUN.",
        ].join("\n")
      )
    );
    expect(js).toContain("if (same(storage.WS_CODE, 1)) {");
    expect(js).toContain("if (same(storage.WS_CODE, 1)) {");
    expect(js).toContain("} else {");
  });

  it("transpiles PERFORM variants (call, TIMES, UNTIL, VARYING)", () => {
    const js = compile(
      cobol(
        "01 WS-I PIC 9(2) VALUE 0.",
        [
          "MAIN-PARA.",
          "  PERFORM WORK-PARA.",
          "  PERFORM WORK-PARA 3 TIMES.",
          "  PERFORM UNTIL WS-I >= 5",
          "    ADD 1 TO WS-I.",
          "  END-PERFORM.",
          "  PERFORM VARYING WS-I FROM 1 BY 1 UNTIL WS-I > 4",
          "    DISPLAY 'I=' WS-I.",
          "  END-PERFORM.",
          "  STOP RUN.",
          "WORK-PARA.",
          "  GOBACK.",
        ].join("\n")
      )
    );
    expect(js).toContain("function MAIN_PARA()");
    expect(js).toContain("function WORK_PARA()");
    expect(js).toContain("WORK_PARA();");
    expect(js).toContain("for (let _i = 0; _i < 3; _i++)");
    expect(js).toContain("while (!(storage.WS_I >= 5))");
    expect(js).toContain('storage.WS_I = pic(1, "9(2)");');
    expect(js).toContain("while (!(storage.WS_I > 4))");
    expect(js).toContain('storage.WS_I = pic(storage.WS_I + 1, "9(2)");');
    expect(js).toContain('console.log(["I=", storage.WS_I].join(""));');
    expect(js).toContain("throw STOP_RUN;");
    expect(js).toContain("throw STOP_RUN; // GOBACK");
  });

  it("preserves entombed statements as comments", () => {
    const js = compile(
      cobol("", "MAIN-PARA.\n  CALL 'LEGACY'.\n  STOP RUN.")
    );
    expect(js).toContain("// ENTOMBED (unsupported): CALL LEGACY");
  });
});
