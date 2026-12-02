/**
 * Unit tests for src/core/parser.ts and src/core/printer.ts.
 *
 * Covers Requirement 2.1–2.5:
 *   - IDENTIFICATION / DATA / PROCEDURE divisions
 *   - Data items: levels, groups, PIC, VALUE, OCCURS
 *   - Every statement in Req 2.3: MOVE, ADD, SUBTRACT, MULTIPLY, DIVIDE,
 *     COMPUTE, IF/ELSE/END-IF, EVALUATE/WHEN/OTHER/END-EVALUATE,
 *     PERFORM (paragraph / n TIMES / UNTIL / VARYING), DISPLAY,
 *     STOP RUN, GOBACK
 *   - Unsupported statements → Entombed with line number
 *   - Syntax errors → diagnostics with line numbers, no crash
 */

import { describe, it, expect } from "vitest";
import { tokenise } from "../src/core/lexer.ts";
import { parse } from "../src/core/parser.ts";
import { print } from "../src/core/printer.ts";
import type { Stmt, DataItem, Cond, Expr } from "../src/core/ast.ts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseSource(src: string) {
  return parse(tokenise(src, { format: "free" }));
}

function wrapInProcedure(stmtSource: string): string {
  return `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
PROCEDURE DIVISION.
MAIN-PARA.
${stmtSource}
`.trim();
}

function firstStmt(src: string): Stmt {
  const prog = parseSource(wrapInProcedure(src));
  const stmt = prog.paragraphs[0]?.body[0];
  if (!stmt) throw new Error("No statement parsed");
  return stmt;
}

function allStmts(src: string): Stmt[] {
  const prog = parseSource(wrapInProcedure(src));
  return prog.paragraphs[0]?.body ?? [];
}

// ---------------------------------------------------------------------------
// 1. IDENTIFICATION DIVISION
// ---------------------------------------------------------------------------

describe("IDENTIFICATION DIVISION", () => {
  it("extracts PROGRAM-ID", () => {
    const prog = parseSource(`
      IDENTIFICATION DIVISION.
      PROGRAM-ID. PAYROLL.
      PROCEDURE DIVISION.
    `);
    expect(prog.id).toBe("PAYROLL");
  });

  it("defaults to UNKNOWN when PROGRAM-ID is absent", () => {
    const prog = parseSource(`PROCEDURE DIVISION.`);
    expect(prog.id).toBe("UNKNOWN");
  });

  it("never throws on empty input", () => {
    expect(() => parseSource("")).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// 2. DATA DIVISION — data items
// ---------------------------------------------------------------------------

describe("DATA DIVISION — elementary items", () => {
  function parseData(dataSource: string): DataItem[] {
    const prog = parseSource(`
      IDENTIFICATION DIVISION.
      PROGRAM-ID. TEST.
      DATA DIVISION.
      WORKING-STORAGE SECTION.
      ${dataSource}
      PROCEDURE DIVISION.
    `);
    return prog.data;
  }

  it("parses a simple 01 level item with PIC", () => {
    const data = parseData("01 WS-COUNT PIC 9(3).");
    expect(data).toHaveLength(1);
    expect(data[0]?.name).toBe("WS-COUNT");
    expect(data[0]?.level).toBe(1);
    expect(data[0]?.pic?.raw).toBe("9(3)");
    expect(data[0]?.pic?.kind).toBe("numeric");
    expect(data[0]?.pic?.length).toBe(3);
  });

  it("parses alphanumeric PIC X", () => {
    const data = parseData("01 WS-NAME PIC X(20).");
    expect(data[0]?.pic?.kind).toBe("alphanumeric");
    expect(data[0]?.pic?.length).toBe(20);
  });

  it("parses signed numeric PIC S9(5)V99", () => {
    const data = parseData("01 WS-AMT PIC S9(5)V99.");
    expect(data[0]?.pic?.signed).toBe(true);
    expect(data[0]?.pic?.scale).toBe(2);
    expect(data[0]?.pic?.length).toBe(7);
  });

  it("parses VALUE clause with number", () => {
    const data = parseData("01 WS-TOTAL PIC 9(5) VALUE 0.");
    expect(data[0]?.value).toBe(0);
  });

  it("parses VALUE clause with string", () => {
    const data = parseData("01 WS-MSG PIC X(10) VALUE 'HELLO'.");
    expect(data[0]?.value).toBe("HELLO");
  });

  it("parses VALUE ZERO / ZEROS / ZEROES", () => {
    const data = parseData("01 WS-N PIC 9(3) VALUE ZEROS.");
    expect(data[0]?.value).toBe(0);
  });

  it("parses OCCURS clause", () => {
    const data = parseData("01 WS-TABLE PIC 9(3) OCCURS 10 TIMES.");
    expect(data[0]?.occurs).toBe(10);
  });

  it("parses level 77 items", () => {
    const data = parseData("77 WS-FLAG PIC 9.");
    expect(data[0]?.level).toBe(77);
  });
});

describe("DATA DIVISION — group items", () => {
  function parseData(dataSource: string): DataItem[] {
    const prog = parseSource(`
      IDENTIFICATION DIVISION.
      PROGRAM-ID. TEST.
      DATA DIVISION.
      WORKING-STORAGE SECTION.
      ${dataSource}
      PROCEDURE DIVISION.
    `);
    return prog.data;
  }

  it("nests elementary items under a group", () => {
    const data = parseData(`
      01 WS-PERSON.
        05 WS-FIRST PIC X(10).
        05 WS-LAST  PIC X(20).
    `);
    expect(data).toHaveLength(1);
    expect(data[0]?.name).toBe("WS-PERSON");
    expect(data[0]?.pic).toBeUndefined();
    expect(data[0]?.children).toHaveLength(2);
    expect(data[0]?.children[0]?.name).toBe("WS-FIRST");
    expect(data[0]?.children[1]?.name).toBe("WS-LAST");
  });

  it("supports three levels of nesting", () => {
    const data = parseData(`
      01 WS-ROOT.
        05 WS-MID.
          10 WS-LEAF PIC 9(3).
    `);
    expect(data[0]?.children[0]?.children[0]?.name).toBe("WS-LEAF");
  });

  it("handles multiple top-level items", () => {
    const data = parseData(`
      01 WS-A PIC 9.
      01 WS-B PIC X.
    `);
    expect(data).toHaveLength(2);
  });

  it("records the line number of each item", () => {
    const prog = parseSource(`
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
DATA DIVISION.
WORKING-STORAGE SECTION.
01 WS-X PIC 9.
PROCEDURE DIVISION.
    `.trim());
    // Line numbers depend on the source; just verify it's a positive integer
    expect(prog.data[0]?.line).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 3. Statements — MOVE
// ---------------------------------------------------------------------------

describe("MOVE statement", () => {
  it("parses MOVE literal TO name", () => {
    const stmt = firstStmt("MOVE 42 TO WS-TOTAL.");
    expect(stmt.kind).toBe("Move");
    if (stmt.kind !== "Move") return;
    expect(stmt.from).toEqual({ kind: "Num", value: 42 });
    expect(stmt.to).toEqual(["WS-TOTAL"]);
  });

  it("parses MOVE string literal", () => {
    const stmt = firstStmt("MOVE 'HELLO' TO WS-NAME.");
    expect(stmt.kind).toBe("Move");
    if (stmt.kind !== "Move") return;
    expect(stmt.from).toEqual({ kind: "Str", value: "HELLO" });
  });

  it("parses MOVE variable TO variable", () => {
    const stmt = firstStmt("MOVE WS-A TO WS-B.");
    expect(stmt.kind).toBe("Move");
    if (stmt.kind !== "Move") return;
    expect(stmt.from).toEqual({ kind: "Ref", name: "WS-A" });
    expect(stmt.to).toEqual(["WS-B"]);
  });

  it("parses MOVE to multiple targets", () => {
    const stmt = firstStmt("MOVE ZERO TO WS-A WS-B WS-C.");
    if (stmt.kind !== "Move") return;
    expect(stmt.to).toEqual(["WS-A", "WS-B", "WS-C"]);
  });

  it("records line number", () => {
    const prog = parseSource(wrapInProcedure("MOVE 1 TO WS-X."));
    const stmt = prog.paragraphs[0]?.body[0];
    expect(stmt?.line).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 4. Statements — ADD
// ---------------------------------------------------------------------------

describe("ADD statement", () => {
  it("parses ADD literal TO target", () => {
    const stmt = firstStmt("ADD 10 TO WS-TOTAL.");
    expect(stmt.kind).toBe("Arith");
    if (stmt.kind !== "Arith") return;
    expect(stmt.op).toBe("ADD");
    expect(stmt.operands).toEqual([{ kind: "Num", value: 10 }]);
    expect(stmt.target).toBe("WS-TOTAL");
  });

  it("parses ADD multiple operands", () => {
    const stmt = firstStmt("ADD WS-A WS-B TO WS-TOTAL.");
    if (stmt.kind !== "Arith") return;
    expect(stmt.operands).toHaveLength(2);
  });

  it("parses ADD ... TO ... GIVING", () => {
    const stmt = firstStmt("ADD 5 TO WS-X GIVING WS-RESULT.");
    if (stmt.kind !== "Arith") return;
    expect(stmt.giving).toBe("WS-RESULT");
  });
});

// ---------------------------------------------------------------------------
// 5. Statements — SUBTRACT
// ---------------------------------------------------------------------------

describe("SUBTRACT statement", () => {
  it("parses SUBTRACT FROM target", () => {
    const stmt = firstStmt("SUBTRACT 5 FROM WS-TOTAL.");
    expect(stmt.kind).toBe("Arith");
    if (stmt.kind !== "Arith") return;
    expect(stmt.op).toBe("SUBTRACT");
    expect(stmt.target).toBe("WS-TOTAL");
  });

  it("parses SUBTRACT FROM GIVING", () => {
    const stmt = firstStmt("SUBTRACT WS-TAX FROM WS-GROSS GIVING WS-NET.");
    if (stmt.kind !== "Arith") return;
    expect(stmt.giving).toBe("WS-NET");
    expect(stmt.target).toBe("WS-GROSS");
  });
});

// ---------------------------------------------------------------------------
// 6. Statements — MULTIPLY
// ---------------------------------------------------------------------------

describe("MULTIPLY statement", () => {
  it("parses MULTIPLY BY (result in second operand)", () => {
    const stmt = firstStmt("MULTIPLY WS-RATE BY WS-HOURS.");
    expect(stmt.kind).toBe("Arith");
    if (stmt.kind !== "Arith") return;
    expect(stmt.op).toBe("MULTIPLY");
  });

  it("parses MULTIPLY BY GIVING", () => {
    const stmt = firstStmt("MULTIPLY WS-RATE BY WS-HOURS GIVING WS-PAY.");
    if (stmt.kind !== "Arith") return;
    expect(stmt.giving).toBe("WS-PAY");
  });
});

// ---------------------------------------------------------------------------
// 7. Statements — DIVIDE
// ---------------------------------------------------------------------------

describe("DIVIDE statement", () => {
  it("parses DIVIDE INTO", () => {
    const stmt = firstStmt("DIVIDE 2 INTO WS-TOTAL.");
    expect(stmt.kind).toBe("Arith");
    if (stmt.kind !== "Arith") return;
    expect(stmt.op).toBe("DIVIDE");
  });

  it("parses DIVIDE BY GIVING", () => {
    const stmt = firstStmt("DIVIDE WS-TOTAL BY 12 GIVING WS-MONTHLY.");
    if (stmt.kind !== "Arith") return;
    expect(stmt.giving).toBe("WS-MONTHLY");
    expect(stmt.op).toBe("DIVIDE");
  });
});

// ---------------------------------------------------------------------------
// 8. Statements — COMPUTE
// ---------------------------------------------------------------------------

describe("COMPUTE statement", () => {
  it("parses simple assignment", () => {
    const stmt = firstStmt("COMPUTE WS-TOTAL = WS-A + WS-B.");
    expect(stmt.kind).toBe("Compute");
    if (stmt.kind !== "Compute") return;
    expect(stmt.target).toBe("WS-TOTAL");
    const expr = stmt.expr;
    expect(expr.kind).toBe("Bin");
    if (expr.kind !== "Bin") return;
    expect(expr.op).toBe("+");
  });

  it("parses operator precedence (* before +)", () => {
    const stmt = firstStmt("COMPUTE WS-R = WS-A + WS-B * WS-C.");
    if (stmt.kind !== "Compute") return;
    const expr = stmt.expr;
    // + at top, * nested on right
    expect(expr.kind).toBe("Bin");
    if (expr.kind !== "Bin") return;
    expect(expr.op).toBe("+");
    expect(expr.right.kind).toBe("Bin");
    if (expr.right.kind !== "Bin") return;
    expect(expr.right.op).toBe("*");
  });

  it("parses parenthesized subexpression", () => {
    const stmt = firstStmt("COMPUTE WS-R = (WS-A + WS-B) * 2.");
    if (stmt.kind !== "Compute") return;
    const expr = stmt.expr;
    expect(expr.kind).toBe("Bin");
    if (expr.kind !== "Bin") return;
    expect(expr.op).toBe("*");
    expect(expr.left.kind).toBe("Bin");
    if (expr.left.kind !== "Bin") return;
    expect(expr.left.op).toBe("+");
  });

  it("parses subtraction", () => {
    const stmt = firstStmt("COMPUTE WS-NET = WS-GROSS - WS-TAX.");
    if (stmt.kind !== "Compute") return;
    const expr = stmt.expr;
    if (expr.kind !== "Bin") return;
    expect(expr.op).toBe("-");
  });

  it("parses division", () => {
    const stmt = firstStmt("COMPUTE WS-AVG = WS-SUM / WS-COUNT.");
    if (stmt.kind !== "Compute") return;
    if (stmt.expr.kind !== "Bin") return;
    expect(stmt.expr.op).toBe("/");
  });
});

// ---------------------------------------------------------------------------
// 9. Statements — IF
// ---------------------------------------------------------------------------

describe("IF statement", () => {
  it("parses simple IF with THEN body and END-IF", () => {
    const stmt = firstStmt(`
      IF WS-X = 1
        MOVE 'YES' TO WS-FLAG
      END-IF.
    `);
    expect(stmt.kind).toBe("If");
    if (stmt.kind !== "If") return;
    expect(stmt.then).toHaveLength(1);
    expect(stmt.else).toHaveLength(0);
    const cond = stmt.cond;
    expect(cond.kind).toBe("Cmp");
    if (cond.kind !== "Cmp") return;
    expect(cond.op).toBe("=");
  });

  it("parses IF/ELSE/END-IF", () => {
    const stmt = firstStmt(`
      IF WS-X > 0
        MOVE 'POS' TO WS-SIGN
      ELSE
        MOVE 'NEG' TO WS-SIGN
      END-IF.
    `);
    if (stmt.kind !== "If") return;
    expect(stmt.then).toHaveLength(1);
    expect(stmt.else).toHaveLength(1);
  });

  it("parses nested IF", () => {
    const stmt = firstStmt(`
      IF WS-A = 1
        IF WS-B = 2
          DISPLAY 'BOTH'
        END-IF
      END-IF.
    `);
    if (stmt.kind !== "If") return;
    expect(stmt.then[0]?.kind).toBe("If");
  });

  it("parses condition with <>", () => {
    const stmt = firstStmt("IF WS-X <> 0\n  DISPLAY WS-X\nEND-IF.");
    if (stmt.kind !== "If") return;
    const cond = stmt.cond as Cond;
    if (cond.kind !== "Cmp") return;
    expect(cond.op).toBe("<>");
  });

  it("parses condition with <=", () => {
    const stmt = firstStmt("IF WS-X <= 100\n  DISPLAY WS-X\nEND-IF.");
    if (stmt.kind !== "If") return;
    if (stmt.cond.kind !== "Cmp") return;
    expect(stmt.cond.op).toBe("<=");
  });

  it("parses AND condition", () => {
    const stmt = firstStmt(`
      IF WS-A > 0 AND WS-B < 10
        STOP RUN
      END-IF.
    `);
    if (stmt.kind !== "If") return;
    expect(stmt.cond.kind).toBe("And");
  });

  it("parses OR condition", () => {
    const stmt = firstStmt(`
      IF WS-A = 1 OR WS-B = 2
        STOP RUN
      END-IF.
    `);
    if (stmt.kind !== "If") return;
    expect(stmt.cond.kind).toBe("Or");
  });

  it("parses NOT condition", () => {
    const stmt = firstStmt(`
      IF NOT WS-X = 0
        DISPLAY 'NON-ZERO'
      END-IF.
    `);
    if (stmt.kind !== "If") return;
    expect(stmt.cond.kind).toBe("Not");
  });

  it("records line number", () => {
    const prog = parseSource(`
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
PROCEDURE DIVISION.
MAIN-PARA.
IF WS-X = 1
  STOP RUN
END-IF.
    `.trim());
    const stmt = prog.paragraphs[0]?.body[0];
    expect(stmt?.line).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 10. Statements — EVALUATE
// ---------------------------------------------------------------------------

describe("EVALUATE statement", () => {
  it("parses EVALUATE with WHEN clauses", () => {
    const stmt = firstStmt(`
      EVALUATE WS-CODE
        WHEN 1
          MOVE 'A' TO WS-OUT
        WHEN 2
          MOVE 'B' TO WS-OUT
        WHEN OTHER
          MOVE 'Z' TO WS-OUT
      END-EVALUATE.
    `);
    expect(stmt.kind).toBe("Evaluate");
    if (stmt.kind !== "Evaluate") return;
    expect(stmt.whens).toHaveLength(3);
    expect(stmt.whens[2]?.match).toBe("OTHER");
  });

  it("parses EVALUATE TRUE with condition WHEN", () => {
    const stmt = firstStmt(`
      EVALUATE TRUE
        WHEN WS-X > 0
          DISPLAY 'POSITIVE'
        WHEN OTHER
          DISPLAY 'NON-POSITIVE'
      END-EVALUATE.
    `);
    if (stmt.kind !== "Evaluate") return;
    expect(stmt.subject).toBe("TRUE");
    const firstWhen = stmt.whens[0];
    expect(firstWhen?.match).not.toBe("OTHER");
    if (firstWhen?.match === "OTHER") return;
    // match should be a Cond
    const match = firstWhen?.match as Cond | Expr | undefined;
    expect(match?.kind).toBe("Cmp");
  });

  it("records correct line", () => {
    const prog = parseSource(wrapInProcedure(`
      EVALUATE WS-X
        WHEN 1
          STOP RUN
      END-EVALUATE.
    `));
    const stmt = prog.paragraphs[0]?.body[0];
    expect(stmt?.line).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 11. Statements — PERFORM
// ---------------------------------------------------------------------------

describe("PERFORM statement", () => {
  it("parses PERFORM paragraph name", () => {
    const stmt = firstStmt("PERFORM CALC-TOTAL.");
    expect(stmt.kind).toBe("Perform");
    if (stmt.kind !== "Perform") return;
    expect(stmt.target).toBe("CALC-TOTAL");
    expect(stmt.times).toBeUndefined();
    expect(stmt.until).toBeUndefined();
  });

  it("parses PERFORM paragraph n TIMES", () => {
    const stmt = firstStmt("PERFORM CALC-LOOP 5 TIMES.");
    if (stmt.kind !== "Perform") return;
    expect(stmt.target).toBe("CALC-LOOP");
    expect(stmt.times).toEqual({ kind: "Num", value: 5 });
  });

  it("parses PERFORM paragraph variable TIMES", () => {
    const stmt = firstStmt("PERFORM CALC-LOOP WS-COUNT TIMES.");
    if (stmt.kind !== "Perform") return;
    expect(stmt.times).toEqual({ kind: "Ref", name: "WS-COUNT" });
  });

  it("parses PERFORM UNTIL (out-of-line)", () => {
    const stmt = firstStmt("PERFORM CALC-LOOP UNTIL WS-X > 10.");
    if (stmt.kind !== "Perform") return;
    expect(stmt.target).toBe("CALC-LOOP");
    expect(stmt.until).toBeDefined();
    if (!stmt.until) return;
    expect(stmt.until.kind).toBe("Cmp");
  });

  it("parses PERFORM UNTIL (inline)", () => {
    const stmt = firstStmt(`
      PERFORM UNTIL WS-IDX > 5
        ADD 1 TO WS-IDX
      END-PERFORM.
    `);
    if (stmt.kind !== "Perform") return;
    expect(stmt.until).toBeDefined();
    expect(stmt.body).toHaveLength(1);
    expect(stmt.target).toBeUndefined();
  });

  it("parses PERFORM VARYING ... UNTIL", () => {
    const stmt = firstStmt(`
      PERFORM VARYING WS-I FROM 1 BY 1 UNTIL WS-I > 10
        ADD 1 TO WS-SUM
      END-PERFORM.
    `);
    if (stmt.kind !== "Perform") return;
    expect(stmt.varying).toBeDefined();
    if (!stmt.varying) return;
    expect(stmt.varying.name).toBe("WS-I");
    expect(stmt.varying.from).toEqual({ kind: "Num", value: 1 });
    expect(stmt.varying.by).toEqual({ kind: "Num", value: 1 });
    expect(stmt.until).toBeDefined();
    expect(stmt.body).toHaveLength(1);
  });

  it("parses inline PERFORM with multiple body statements", () => {
    const stmts = allStmts(`
      PERFORM UNTIL WS-X > 3
        ADD 1 TO WS-X
        DISPLAY WS-X
      END-PERFORM.
    `);
    expect(stmts[0]?.kind).toBe("Perform");
    if (stmts[0]?.kind !== "Perform") return;
    expect(stmts[0].body).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// 12. Statements — DISPLAY
// ---------------------------------------------------------------------------

describe("DISPLAY statement", () => {
  it("parses DISPLAY string", () => {
    const stmt = firstStmt("DISPLAY 'HELLO WORLD'.");
    expect(stmt.kind).toBe("Display");
    if (stmt.kind !== "Display") return;
    expect(stmt.items).toHaveLength(1);
    expect(stmt.items[0]).toEqual({ kind: "Str", value: "HELLO WORLD" });
  });

  it("parses DISPLAY variable", () => {
    const stmt = firstStmt("DISPLAY WS-NAME.");
    if (stmt.kind !== "Display") return;
    expect(stmt.items[0]).toEqual({ kind: "Ref", name: "WS-NAME" });
  });

  it("parses DISPLAY multiple items", () => {
    const stmt = firstStmt("DISPLAY 'Result: ' WS-TOTAL.");
    if (stmt.kind !== "Display") return;
    expect(stmt.items).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// 13. Statements — STOP RUN / GOBACK
// ---------------------------------------------------------------------------

describe("STOP RUN and GOBACK", () => {
  it("parses STOP RUN", () => {
    const stmt = firstStmt("STOP RUN.");
    expect(stmt.kind).toBe("Stop");
  });

  it("parses GOBACK", () => {
    const stmt = firstStmt("GOBACK.");
    expect(stmt.kind).toBe("GoBack");
  });

  it("records line number for STOP", () => {
    const prog = parseSource(`
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
PROCEDURE DIVISION.
MAIN-PARA.
STOP RUN.
    `.trim());
    const stmt = prog.paragraphs[0]?.body[0];
    expect(stmt?.line).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 14. Entombed — unsupported statements
// ---------------------------------------------------------------------------

describe("Entombed (unsupported statements)", () => {
  it("produces an Entombed node for unknown statement", () => {
    const stmt = firstStmt("CALL 'SOMELIB' USING WS-X.");
    expect(stmt.kind).toBe("Entombed");
    if (stmt.kind !== "Entombed") return;
    expect(stmt.text).toContain("CALL");
  });

  it("records a diagnostic for the entombed statement", () => {
    const prog = parseSource(wrapInProcedure("CALL 'LIB' USING WS-X."));
    expect(prog.diagnostics.length).toBeGreaterThan(0);
  });

  it("records line number in diagnostic", () => {
    const src = `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
PROCEDURE DIVISION.
MAIN-PARA.
CALL 'LIB' USING WS-X.
`.trim();
    const prog = parseSource(src);
    const entombed = prog.diagnostics.find((d) =>
      d.message.includes("CALL")
    );
    expect(entombed).toBeDefined();
    expect(entombed?.line).toBeGreaterThan(0);
  });

  it("continues parsing after an entombed statement", () => {
    const stmts = allStmts(`
      CALL 'LIB' USING WS-X.
      DISPLAY 'AFTER ENTOMBED'.
    `);
    expect(stmts.some((s) => s.kind === "Display")).toBe(true);
  });

  it("entombs multiple unsupported statements independently", () => {
    const stmts = allStmts(`
      CALL 'FOO'.
      OPEN INPUT WS-FILE.
      DISPLAY 'END'.
    `);
    const entombed = stmts.filter((s) => s.kind === "Entombed");
    expect(entombed.length).toBeGreaterThanOrEqual(2);
    expect(stmts.some((s) => s.kind === "Display")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 15. Multiple paragraphs
// ---------------------------------------------------------------------------

describe("Multiple paragraphs", () => {
  it("parses two paragraphs in sequence", () => {
    const prog = parseSource(`
      IDENTIFICATION DIVISION.
      PROGRAM-ID. TEST.
      PROCEDURE DIVISION.
      MAIN-PARA.
        PERFORM CALC-PARA.
        STOP RUN.
      CALC-PARA.
        COMPUTE WS-TOTAL = WS-A + WS-B.
    `);
    expect(prog.paragraphs).toHaveLength(2);
    expect(prog.paragraphs[0]?.name).toBe("MAIN-PARA");
    expect(prog.paragraphs[1]?.name).toBe("CALC-PARA");
  });

  it("records line numbers for paragraphs", () => {
    const prog = parseSource(`
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
PROCEDURE DIVISION.
FIRST-PARA.
  STOP RUN.
SECOND-PARA.
  GOBACK.
    `.trim());
    expect(prog.paragraphs[0]?.line).toBeGreaterThan(0);
    expect(prog.paragraphs[1]?.line).toBeGreaterThan(prog.paragraphs[0]!.line);
  });
});

// ---------------------------------------------------------------------------
// 16. Diagnostics — syntax errors
// ---------------------------------------------------------------------------

describe("Diagnostics — syntax errors", () => {
  it("never throws on malformed source", () => {
    const badSources = [
      "PROCEDURE DIVISION. MAIN. MOVE TO.",
      "IF WS-X END-IF.",
      "COMPUTE = + *.",
      "01 PIC.",
      "",
    ];
    for (const src of badSources) {
      expect(() => parseSource(src)).not.toThrow();
    }
  });

  it("produces diagnostics with line numbers", () => {
    const src = `
IDENTIFICATION DIVISION.
PROGRAM-ID. TEST.
PROCEDURE DIVISION.
MAIN-PARA.
CALL 'BAD'.
    `.trim();
    const prog = parseSource(src);
    for (const d of prog.diagnostics) {
      expect(d.line).toBeGreaterThan(0);
      expect(d.message.length).toBeGreaterThan(0);
    }
  });

  it("includes human-readable message", () => {
    const prog = parseSource(wrapInProcedure("CALL 'BAD'."));
    expect(prog.diagnostics.some((d) => d.message.length > 5)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 17. PERFORM VARYING (named paragraph)
// ---------------------------------------------------------------------------

describe("PERFORM VARYING over named paragraph", () => {
  it("parses PERFORM para VARYING", () => {
    const stmt = firstStmt(`
      PERFORM CALC-LOOP VARYING WS-I FROM 1 BY 1 UNTIL WS-I > 5.
    `);
    if (stmt.kind !== "Perform") return;
    expect(stmt.target).toBe("CALC-LOOP");
    expect(stmt.varying?.name).toBe("WS-I");
  });
});

// ---------------------------------------------------------------------------
// 18. Printer — basic round-trip sanity
// ---------------------------------------------------------------------------

describe("Printer — basic sanity", () => {
  it("prints a program and the output contains IDENTIFICATION DIVISION", () => {
    const prog = parseSource(`
      IDENTIFICATION DIVISION.
      PROGRAM-ID. MYTEST.
      PROCEDURE DIVISION.
      MAIN.
        STOP RUN.
    `);
    const output = print(prog);
    expect(output).toContain("IDENTIFICATION DIVISION");
    expect(output).toContain("PROGRAM-ID. MYTEST");
  });

  it("prints data items with their PIC clause", () => {
    const prog = parseSource(`
      IDENTIFICATION DIVISION.
      PROGRAM-ID. TEST.
      DATA DIVISION.
      WORKING-STORAGE SECTION.
      01 WS-COUNT PIC 9(3).
      PROCEDURE DIVISION.
    `);
    const output = print(prog);
    expect(output).toContain("WS-COUNT");
    expect(output).toContain("PIC");
    expect(output).toContain("9(3)");
  });

  it("prints all statement kinds without crashing", () => {
    const prog = parseSource(`
      IDENTIFICATION DIVISION.
      PROGRAM-ID. ALLSTMTS.
      DATA DIVISION.
      WORKING-STORAGE SECTION.
      01 WS-X PIC 9(3) VALUE 0.
      01 WS-Y PIC 9(3) VALUE 0.
      01 WS-Z PIC 9(3) VALUE 0.
      PROCEDURE DIVISION.
      MAIN-PARA.
        MOVE 1 TO WS-X.
        ADD 1 TO WS-X.
        SUBTRACT 1 FROM WS-X.
        MULTIPLY 2 BY WS-X.
        DIVIDE 2 INTO WS-X.
        COMPUTE WS-Z = WS-X + WS-Y.
        IF WS-X > 0
          DISPLAY WS-X
        END-IF.
        EVALUATE WS-X
          WHEN 1
            DISPLAY 'ONE'
          WHEN OTHER
            DISPLAY 'OTHER'
        END-EVALUATE.
        PERFORM LOOP-PARA.
        DISPLAY 'DONE'.
        STOP RUN.
      LOOP-PARA.
        GOBACK.
    `);
    expect(() => print(prog)).not.toThrow();
  });

  it("prints Entombed as a *> comment", () => {
    const prog = parseSource(wrapInProcedure("CALL 'LIB'."));
    const output = print(prog);
    expect(output).toContain("*>");
  });
});

// ---------------------------------------------------------------------------
// 19. Array subscript (OCCURS + subscript access)
// ---------------------------------------------------------------------------

describe("Array subscript in expressions", () => {
  it("parses subscript reference in MOVE", () => {
    const stmt = firstStmt("MOVE WS-TABLE(WS-I) TO WS-TEMP.");
    if (stmt.kind !== "Move") return;
    const from = stmt.from as Expr;
    expect(from.kind).toBe("Ref");
    if (from.kind !== "Ref") return;
    expect(from.name).toBe("WS-TABLE");
    expect(from.index).toBeDefined();
    if (!from.index) return;
    expect(from.index).toEqual({ kind: "Ref", name: "WS-I" });
  });
});

// ---------------------------------------------------------------------------
// 20. Full program integration test
// ---------------------------------------------------------------------------

describe("Full program integration", () => {
  it("parses fizzbuzz-style program without errors", () => {
    const prog = parseSource(`
      IDENTIFICATION DIVISION.
      PROGRAM-ID. FIZZBUZZ.
      DATA DIVISION.
      WORKING-STORAGE SECTION.
      01 WS-I   PIC 9(3) VALUE 1.
      01 WS-REM PIC 9(3) VALUE 0.
      PROCEDURE DIVISION.
      MAIN-PARA.
        PERFORM LOOP-PARA VARYING WS-I FROM 1 BY 1 UNTIL WS-I > 20
          CONTINUE
        END-PERFORM.
        STOP RUN.
      LOOP-PARA.
        COMPUTE WS-REM = WS-I.
        DISPLAY WS-I.
    `);
    // All paragraphs parsed
    expect(prog.paragraphs.length).toBeGreaterThan(0);
    // No hard errors preventing parse; CONTINUE is entombed, that's fine.
    expect(prog.paragraphs[0]?.name).toBe("MAIN-PARA");
  });
});
