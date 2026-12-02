/**
 * Property-based tests for the parser and printer (Requirement 8.3).
 *
 * Core property: for any program generated from the supported subset,
 *   parse(print(parse(src))) deep-equals parse(src)
 * when line numbers are ignored.
 *
 * We generate programs using fast-check by composing arbitrary AST nodes from
 * the supported grammar, printing them to COBOL text, and verifying the
 * round-trip holds.
 */

import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { tokenise } from "../src/core/lexer.ts";
import { parse } from "../src/core/parser.ts";
import { print } from "../src/core/printer.ts";
import type {
  Cond,
  DataItem,
  Expr,
  Paragraph,
  Pic,
  Program,
  Stmt,
  VaryingClause,
  WhenClause,
} from "../src/core/ast.ts";

// ---------------------------------------------------------------------------
// Helpers: strip line numbers so we can compare ASTs structurally
// ---------------------------------------------------------------------------

function stripLines<T>(node: T): T {
  if (node === null || node === undefined) return node;
  if (Array.isArray(node)) {
    return (node as unknown[]).map(stripLines) as unknown as T;
  }
  if (typeof node === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === "line") continue;
      result[k] = stripLines(v);
    }
    return result as T;
  }
  return node;
}

function roundTrip(src: string): Program {
  const tokens = tokenise(src, { format: "free" });
  const prog1 = parse(tokens);
  const printed = print(prog1);
  const tokens2 = tokenise(printed, { format: "free" });
  return parse(tokens2);
}

// ---------------------------------------------------------------------------
// Arbitrary generators
// ---------------------------------------------------------------------------

/** Safe identifier names — COBOL-valid WORDs that aren't reserved keywords. */
const arbName: fc.Arbitrary<string> = fc.constantFrom(
  "WS-A", "WS-B", "WS-C", "WS-X", "WS-Y", "WS-Z",
  "WS-TOTAL", "WS-COUNT", "WS-IDX", "WS-VAL",
  "WS-RESULT", "WS-TEMP", "WS-OUT", "WS-IN",
);

/** Small integer or decimal literals. */
const arbNumLiteral: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 999 }),
  fc.float({ min: 0, max: 99, noNaN: true, noDefaultInfinity: true }).map((n) =>
    Math.round(n * 100) / 100
  ),
);

// ---------------------------------------------------------------------------
// Arbitrary Expr (no Bin to keep printing deterministic and avoid deep nesting)
// ---------------------------------------------------------------------------

const arbSimpleExpr: fc.Arbitrary<Expr> = fc.oneof(
  arbNumLiteral.map((v): Expr => ({ kind: "Num", value: v })),
  arbName.map((name): Expr => ({ kind: "Ref", name })),
);

/** Expr that may include a Bin node (depth-limited via fc.letrec). */
const arbExpr: fc.Arbitrary<Expr> = fc.letrec<{ expr: Expr }>((tie) => ({
  expr: fc.oneof(
    { depthSize: "small" },
    arbSimpleExpr as fc.Arbitrary<Expr>,
    fc.record({
      kind: fc.constant("Bin" as const),
      op: fc.constantFrom("+" as const, "-" as const, "*" as const, "/" as const),
      left: tie("expr"),
      right: tie("expr"),
    }) as fc.Arbitrary<Expr>,
  ),
})).expr as fc.Arbitrary<Expr>;

// ---------------------------------------------------------------------------
// Arbitrary Cond
// ---------------------------------------------------------------------------

const arbRelOp = fc.constantFrom(
  "=" as const, "<>" as const, "<" as const,
  ">" as const, "<=" as const, ">=" as const,
);

const arbCond: fc.Arbitrary<Cond> = fc.letrec<{ cond: Cond }>((tie) => ({
  cond: fc.oneof(
    { depthSize: "small" },
    fc.record({
      kind: fc.constant("Cmp" as const),
      op: arbRelOp,
      left: arbSimpleExpr,
      right: arbSimpleExpr,
    }) as fc.Arbitrary<Cond>,
    fc.record({
      kind: fc.constant("And" as const),
      left: tie("cond"),
      right: tie("cond"),
    }) as fc.Arbitrary<Cond>,
    fc.record({
      kind: fc.constant("Or" as const),
      left: tie("cond"),
      right: tie("cond"),
    }) as fc.Arbitrary<Cond>,
    fc.record({
      kind: fc.constant("Not" as const),
      inner: tie("cond"),
    }) as fc.Arbitrary<Cond>,
  ),
})).cond as fc.Arbitrary<Cond>;

// ---------------------------------------------------------------------------
// Arbitrary Stmt (depth-limited)
// ---------------------------------------------------------------------------

const arbVarying: fc.Arbitrary<VaryingClause> = fc.record({
  name: arbName,
  from: arbSimpleExpr,
  by: arbSimpleExpr,
});

const ALL_PARA_NAMES = ["MAIN-PARA", "CALC-PARA", "LOOP-PARA", "INIT-PARA", "PRINT-PARA"] as const;

/** Paragraph name arbitrary — PERFORM targets must be paragraph names, not data names. */
const arbParaName: fc.Arbitrary<string> = fc.constantFrom(...ALL_PARA_NAMES);

function arbStmtAtDepth(depth: number): fc.Arbitrary<Stmt> {
  const base: fc.Arbitrary<Stmt>[] = [
    // Move
    fc.record({
      kind: fc.constant("Move" as const),
      from: arbSimpleExpr,
      to: fc.array(arbName, { minLength: 1, maxLength: 3 }),
      line: fc.constant(0),
    }),
    // Arith ADD
    fc.record({
      kind: fc.constant("Arith" as const),
      op: fc.constant("ADD" as const),
      operands: fc.array(arbSimpleExpr, { minLength: 1, maxLength: 2 }),
      target: arbName,
      giving: fc.option(arbName, { nil: undefined }),
      line: fc.constant(0),
    }),
    // Arith SUBTRACT
    fc.record({
      kind: fc.constant("Arith" as const),
      op: fc.constant("SUBTRACT" as const),
      operands: fc.array(arbSimpleExpr, { minLength: 1, maxLength: 2 }),
      target: arbName,
      giving: fc.option(arbName, { nil: undefined }),
      line: fc.constant(0),
    }),
    // Arith MULTIPLY — when GIVING is present target must equal giving (the
    // result register is the GIVING name, not the second operand).
    fc.tuple(
      fc.tuple(arbSimpleExpr, arbSimpleExpr),
      arbName,
      fc.option(arbName, { nil: undefined }),
    ).map(([[a, b], name, giving]): Stmt => ({
      kind: "Arith",
      op: "MULTIPLY",
      operands: [a, b],
      // When giving is present, target must equal giving so the round-trip
      // parse(print(stmt)) produces the same AST.
      target: giving ?? name,
      giving,
      line: 0,
    })),
    // Arith DIVIDE — same invariant: target equals giving when GIVING present.
    fc.tuple(
      fc.tuple(arbSimpleExpr, arbSimpleExpr),
      arbName,
      fc.option(arbName, { nil: undefined }),
    ).map(([[a, b], name, giving]): Stmt => ({
      kind: "Arith",
      op: "DIVIDE",
      operands: [a, b],
      target: giving ?? name,
      giving,
      line: 0,
    })),
    // Compute
    fc.record({
      kind: fc.constant("Compute" as const),
      target: arbName,
      expr: arbExpr,
      line: fc.constant(0),
    }),
    // Display
    fc.record({
      kind: fc.constant("Display" as const),
      items: fc.array(arbSimpleExpr, { minLength: 1, maxLength: 3 }),
      line: fc.constant(0),
    }),
    // Stop
    fc.record({ kind: fc.constant("Stop" as const), line: fc.constant(0) }),
    // GoBack
    fc.record({ kind: fc.constant("GoBack" as const), line: fc.constant(0) }),
    // Perform (simple named)
    fc.record({
      kind: fc.constant("Perform" as const),
      target: arbParaName,
      times: fc.constant(undefined),
      until: fc.constant(undefined),
      varying: fc.constant(undefined),
      body: fc.constant(undefined),
      line: fc.constant(0),
    }),
    // Perform n TIMES
    fc.record({
      kind: fc.constant("Perform" as const),
      target: arbParaName,
      times: arbSimpleExpr,
      until: fc.constant(undefined),
      varying: fc.constant(undefined),
      body: fc.constant(undefined),
      line: fc.constant(0),
    }),
  ];

  if (depth <= 0) {
    return fc.oneof(...base) as fc.Arbitrary<Stmt>;
  }

  const nested = arbStmtAtDepth(depth - 1);

  const composite: fc.Arbitrary<Stmt>[] = [
    // IF
    fc.record({
      kind: fc.constant("If" as const),
      cond: arbCond,
      then: fc.array(nested, { minLength: 0, maxLength: 2 }),
      else: fc.array(nested, { minLength: 0, maxLength: 1 }),
      line: fc.constant(0),
    }),
    // EVALUATE
    fc.record({
      kind: fc.constant("Evaluate" as const),
      subject: arbSimpleExpr as fc.Arbitrary<Expr | "TRUE">,
      whens: fc.array(
        fc.record<WhenClause>({
          match: arbSimpleExpr as fc.Arbitrary<Expr | Cond | "OTHER">,
          body: fc.array(nested, { minLength: 0, maxLength: 2 }),
        }),
        { minLength: 1, maxLength: 3 }
      ),
      line: fc.constant(0),
    }),
    // PERFORM UNTIL (inline)
    fc.record({
      kind: fc.constant("Perform" as const),
      target: fc.constant(undefined),
      times: fc.constant(undefined),
      until: arbCond,
      varying: fc.constant(undefined),
      body: fc.array(nested, { minLength: 1, maxLength: 2 }),
      line: fc.constant(0),
    }),
    // PERFORM VARYING (inline)
    fc.record({
      kind: fc.constant("Perform" as const),
      target: fc.constant(undefined),
      times: fc.constant(undefined),
      until: arbCond,
      varying: arbVarying,
      body: fc.array(nested, { minLength: 1, maxLength: 2 }),
      line: fc.constant(0),
    }),
  ];

  return fc.oneof(...base, ...composite) as fc.Arbitrary<Stmt>;
}

const arbStmt: fc.Arbitrary<Stmt> = arbStmtAtDepth(2);

// ---------------------------------------------------------------------------
// Arbitrary DataItem
// ---------------------------------------------------------------------------

const arbPicRaw: fc.Arbitrary<string> = fc.constantFrom(
  "9", "9(3)", "9(5)", "9(3)V99", "S9(5)V99",
  "X", "X(10)", "X(20)", "X(5)",
);

const arbPic: fc.Arbitrary<Pic> = arbPicRaw.map((raw): Pic => {
  const upper = raw.toUpperCase();
  const signed = upper.startsWith("S");
  const body = signed ? upper.slice(1) : upper;
  const hasV = body.includes("V");
  const isAlpha = body.startsWith("X") || body.startsWith("A");
  // Count digits for simple cases
  let length = 0;
  let scale = 0;
  if (isAlpha) {
    const m = body.match(/\((\d+)\)/);
    length = m ? parseInt(m[1]!, 10) : 1;
    return { kind: "alphanumeric", length, scale: 0, signed: false, raw };
  }
  // numeric
  const parts = hasV ? body.split("V") : [body];
  const intPart = parts[0] ?? "";
  const decPart = parts[1] ?? "";
  const intM = intPart.match(/\((\d+)\)/);
  const decM = decPart.match(/\((\d+)\)/);
  const intLen = intM ? parseInt(intM[1]!, 10) : (intPart.replace(/[^9]/g, "").length || 1);
  const decLen = decM ? parseInt(decM[1]!, 10) : decPart.replace(/[^9]/g, "").length;
  length = intLen + decLen;
  scale = decLen;
  return { kind: "numeric", length, scale, signed, raw };
});

const arbDataItem: fc.Arbitrary<DataItem> = fc.record({
  level: fc.constant(1),
  name: arbName,
  pic: arbPic,
  value: fc.oneof(
    fc.constant(undefined),
    fc.integer({ min: 0, max: 99 }).map((n) => n as number | string),
  ),
  occurs: fc.oneof(
    fc.constant(undefined),
    fc.integer({ min: 1, max: 10 }).map((n) => n),
  ),
  children: fc.constant([]),
  line: fc.constant(0),
});

// ---------------------------------------------------------------------------
// Arbitrary Paragraph
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Arbitrary Program
// ---------------------------------------------------------------------------

const arbProgramId: fc.Arbitrary<string> = fc.constantFrom(
  "TESTPROG", "MYPROG", "SAMPLE", "FIZZBUZZ", "PAYROLL",
);

/**
 * Generate a program with unique paragraph names to guarantee round-trip
 * fidelity.  Two paragraphs with the same name in the same program would
 * make the printed COBOL ambiguous during re-parse.
 */
const arbProgram: fc.Arbitrary<Program> = fc.record({
  id: arbProgramId,
  data: fc.array(arbDataItem, { minLength: 0, maxLength: 5 }),
  // Pick 1–3 unique names, then build one paragraph per name.
  paragraphs: fc.shuffledSubarray([...ALL_PARA_NAMES] as string[], { minLength: 1, maxLength: 3 }).chain(
    (names) =>
      fc.array(
        fc.array(arbStmt, { minLength: 0, maxLength: 4 }),
        { minLength: names.length, maxLength: names.length }
      ).map((bodies): Paragraph[] =>
        (names as string[]).map((name, i): Paragraph => ({
          name,
          body: bodies[i] ?? [],
          line: 0,
        }))
      )
  ),
  diagnostics: fc.constant([]),
});

// ---------------------------------------------------------------------------
// Property tests
// ---------------------------------------------------------------------------

describe("Round-trip property: parse(print(parse(src))) ≡ parse(src)", () => {
  it("holds for arbitrary generated programs", () => {
    fc.assert(
      fc.property(arbProgram, (prog) => {
        const src = print(prog);
        const prog1 = parse(tokenise(src, { format: "free" }));
        const src2 = print(prog1);
        const prog2 = parse(tokenise(src2, { format: "free" }));

        const stripped1 = stripLines(prog1);
        const stripped2 = stripLines(prog2);

        // Diagnostics may differ (line numbers); compare only id, data, paragraphs
        expect(stripped1.id).toEqual(stripped2.id);
        expect(stripped1.data).toEqual(stripped2.data);
        expect(stripped1.paragraphs).toEqual(stripped2.paragraphs);
      }),
      { numRuns: 200, seed: 42 }
    );
  });
});

describe("Lexer never throws on printed programs", () => {
  it("holds for arbitrary programs", () => {
    fc.assert(
      fc.property(arbProgram, (prog) => {
        const src = print(prog);
        expect(() => tokenise(src, { format: "free" })).not.toThrow();
      }),
      { numRuns: 200, seed: 1 }
    );
  });
});

describe("Parser never throws on printed programs", () => {
  it("holds for arbitrary programs", () => {
    fc.assert(
      fc.property(arbProgram, (prog) => {
        const src = print(prog);
        expect(() => parse(tokenise(src, { format: "free" }))).not.toThrow();
      }),
      { numRuns: 200, seed: 2 }
    );
  });
});

describe("Round-trip specific statement kinds", () => {
  const stmtCases: Array<{ label: string; stmt: Stmt }> = [
    {
      label: "MOVE literal",
      stmt: { kind: "Move", from: { kind: "Num", value: 42 }, to: ["WS-X"], line: 0 },
    },
    {
      // The parser normalises ADD ... GIVING to COMPUTE, so that is its canonical AST.
      label: "ADD with GIVING (normalised to COMPUTE)",
      stmt: {
        kind: "Compute", target: "WS-Y",
        expr: { kind: "Bin", op: "+", left: { kind: "Num", value: 5 }, right: { kind: "Ref", name: "WS-X" } },
        line: 0,
      },
    },
    {
      label: "SUBTRACT",
      stmt: { kind: "Arith", op: "SUBTRACT", operands: [{ kind: "Num", value: 3 }], target: "WS-X", line: 0 },
    },
    {
      label: "MULTIPLY with GIVING",
      stmt: {
        kind: "Arith", op: "MULTIPLY",
        operands: [{ kind: "Num", value: 2 }, { kind: "Ref", name: "WS-X" }],
        target: "WS-Y", giving: "WS-Y", line: 0,
      },
    },
    {
      label: "DIVIDE BY GIVING",
      stmt: {
        kind: "Arith", op: "DIVIDE",
        operands: [{ kind: "Ref", name: "WS-X" }, { kind: "Num", value: 2 }],
        target: "WS-Y", giving: "WS-Y", line: 0,
      },
    },
    {
      label: "COMPUTE binop",
      stmt: {
        kind: "Compute", target: "WS-Z",
        expr: { kind: "Bin", op: "+", left: { kind: "Ref", name: "WS-A" }, right: { kind: "Ref", name: "WS-B" } },
        line: 0,
      },
    },
    {
      label: "DISPLAY string",
      stmt: { kind: "Display", items: [{ kind: "Str", value: "HELLO" }], line: 0 },
    },
    {
      label: "STOP RUN",
      stmt: { kind: "Stop", line: 0 },
    },
    {
      label: "GOBACK",
      stmt: { kind: "GoBack", line: 0 },
    },
    {
      label: "PERFORM named para",
      stmt: { kind: "Perform", target: "CALC-PARA", line: 0 },
    },
    {
      label: "PERFORM n TIMES",
      stmt: { kind: "Perform", target: "CALC-PARA", times: { kind: "Num", value: 5 }, line: 0 },
    },
  ];

  for (const { label, stmt } of stmtCases) {
    it(`round-trips: ${label}`, () => {
      const prog: Program = {
        id: "TEST",
        data: [],
        paragraphs: [{ name: "MAIN-PARA", body: [stmt], line: 0 }],
        diagnostics: [],
      };
      const src = print(prog);
      const prog2 = roundTrip(src);
      const s1 = stripLines(prog.paragraphs[0]?.body[0]);
      const s2 = stripLines(prog2.paragraphs[0]?.body[0]);
      expect(s2).toEqual(s1);
    });
  }
});

describe("Round-trip data items", () => {
  it("round-trips a numeric data item with VALUE", () => {
    const prog: Program = {
      id: "TEST",
      data: [{
        level: 1, name: "WS-X",
        pic: { kind: "numeric", length: 3, scale: 0, signed: false, raw: "9(3)" },
        value: 42, occurs: undefined, children: [], line: 0,
      }],
      paragraphs: [{ name: "MAIN-PARA", body: [{ kind: "Stop", line: 0 }], line: 0 }],
      diagnostics: [],
    };
    const prog2 = roundTrip(print(prog));
    const item = prog2.data[0];
    expect(item?.name).toBe("WS-X");
    expect(item?.pic?.raw).toBe("9(3)");
    expect(item?.value).toBe(42);
  });

  it("round-trips an alphanumeric data item", () => {
    const prog: Program = {
      id: "TEST",
      data: [{
        level: 1, name: "WS-NAME",
        pic: { kind: "alphanumeric", length: 10, scale: 0, signed: false, raw: "X(10)" },
        value: undefined, occurs: undefined, children: [], line: 0,
      }],
      paragraphs: [{ name: "MAIN-PARA", body: [{ kind: "Stop", line: 0 }], line: 0 }],
      diagnostics: [],
    };
    const prog2 = roundTrip(print(prog));
    expect(prog2.data[0]?.pic?.kind).toBe("alphanumeric");
  });

  it("round-trips OCCURS clause", () => {
    const prog: Program = {
      id: "TEST",
      data: [{
        level: 1, name: "WS-TABLE",
        pic: { kind: "numeric", length: 3, scale: 0, signed: false, raw: "9(3)" },
        value: undefined, occurs: 5, children: [], line: 0,
      }],
      paragraphs: [{ name: "MAIN-PARA", body: [{ kind: "Stop", line: 0 }], line: 0 }],
      diagnostics: [],
    };
    const prog2 = roundTrip(print(prog));
    expect(prog2.data[0]?.occurs).toBe(5);
  });
});

describe("Round-trip control-flow statements", () => {
  it("round-trips IF/ELSE/END-IF", () => {
    const prog: Program = {
      id: "TEST",
      data: [],
      paragraphs: [{
        name: "MAIN-PARA",
        body: [{
          kind: "If",
          cond: { kind: "Cmp", op: ">", left: { kind: "Ref", name: "WS-X" }, right: { kind: "Num", value: 0 } },
          then: [{ kind: "Display", items: [{ kind: "Str", value: "POS" }], line: 0 }],
          else: [{ kind: "Display", items: [{ kind: "Str", value: "NEG" }], line: 0 }],
          line: 0,
        }],
        line: 0,
      }],
      diagnostics: [],
    };
    const prog2 = roundTrip(print(prog));
    const stmt = prog2.paragraphs[0]?.body[0];
    expect(stmt?.kind).toBe("If");
    if (stmt?.kind !== "If") return;
    expect(stmt.then).toHaveLength(1);
    expect(stmt.else).toHaveLength(1);
    expect(stripLines(stmt)).toEqual(stripLines(prog.paragraphs[0]!.body[0]!));
  });

  it("round-trips EVALUATE with WHEN OTHER", () => {
    const prog: Program = {
      id: "TEST",
      data: [],
      paragraphs: [{
        name: "MAIN-PARA",
        body: [{
          kind: "Evaluate",
          subject: { kind: "Ref", name: "WS-CODE" },
          whens: [
            { match: { kind: "Num", value: 1 }, body: [{ kind: "Display", items: [{ kind: "Str", value: "ONE" }], line: 0 }] },
            { match: "OTHER", body: [{ kind: "Stop", line: 0 }] },
          ],
          line: 0,
        }],
        line: 0,
      }],
      diagnostics: [],
    };
    const prog2 = roundTrip(print(prog));
    const stmt = prog2.paragraphs[0]?.body[0];
    expect(stmt?.kind).toBe("Evaluate");
    if (stmt?.kind !== "Evaluate") return;
    expect(stmt.whens[1]?.match).toBe("OTHER");
  });

  it("round-trips PERFORM VARYING", () => {
    const prog: Program = {
      id: "TEST",
      data: [],
      paragraphs: [{
        name: "MAIN-PARA",
        body: [{
          kind: "Perform",
          target: undefined,
          times: undefined,
          until: { kind: "Cmp", op: ">", left: { kind: "Ref", name: "WS-I" }, right: { kind: "Num", value: 10 } },
          varying: { name: "WS-I", from: { kind: "Num", value: 1 }, by: { kind: "Num", value: 1 } },
          body: [{ kind: "Display", items: [{ kind: "Ref", name: "WS-I" }], line: 0 }],
          line: 0,
        }],
        line: 0,
      }],
      diagnostics: [],
    };
    const prog2 = roundTrip(print(prog));
    const stmt = prog2.paragraphs[0]?.body[0];
    expect(stmt?.kind).toBe("Perform");
    if (stmt?.kind !== "Perform") return;
    expect(stmt.varying?.name).toBe("WS-I");
    expect(stmt.varying?.from).toEqual({ kind: "Num", value: 1 });
  });

  it("round-trips EVALUATE with numeric subject followed by nested inline PERFORM UNTIL with NOT/AND/OR", () => {
    const prog: Program = {
      id: "TESTPROG",
      data: [],
      paragraphs: [
        { name: "LOOP-PARA", body: [], line: 0 },
        {
          name: "MAIN-PARA",
          body: [
            {
              kind: "Evaluate",
              subject: { kind: "Num", value: 0 },
              whens: [{ match: { kind: "Num", value: 0 }, body: [] }],
              line: 0,
            },
            {
              kind: "Perform",
              until: {
                kind: "Or",
                left: {
                  kind: "And",
                  left: { kind: "Cmp", op: "=", left: { kind: "Num", value: 0 }, right: { kind: "Ref", name: "WS-A" } },
                  right: {
                    kind: "Not",
                    inner: {
                      kind: "Or",
                      left: {
                        kind: "Or",
                        left: { kind: "Cmp", op: "=", left: { kind: "Ref", name: "WS-A" }, right: { kind: "Ref", name: "WS-A" } },
                        right: { kind: "Cmp", op: "=", left: { kind: "Num", value: 0 }, right: { kind: "Ref", name: "WS-A" } },
                      },
                      right: { kind: "Cmp", op: "=", left: { kind: "Ref", name: "WS-A" }, right: { kind: "Ref", name: "WS-A" } },
                    },
                  },
                },
                right: {
                  kind: "Not",
                  inner: { kind: "Cmp", op: "=", left: { kind: "Num", value: 0 }, right: { kind: "Ref", name: "WS-A" } },
                },
              },
              body: [
                {
                  kind: "Perform",
                  until: {
                    kind: "Not",
                    inner: {
                      kind: "Not",
                      inner: {
                        kind: "And",
                        left: { kind: "Cmp", op: "=", left: { kind: "Num", value: 0 }, right: { kind: "Ref", name: "WS-A" } },
                        right: {
                          kind: "Not",
                          inner: {
                            kind: "Or",
                            left: { kind: "Cmp", op: "=", left: { kind: "Num", value: 0 }, right: { kind: "Ref", name: "WS-A" } },
                            right: { kind: "Cmp", op: "=", left: { kind: "Ref", name: "WS-A" }, right: { kind: "Num", value: 0 } },
                          },
                        },
                      },
                    },
                  },
                  body: [{ kind: "Perform", target: "MAIN-PARA", line: 0 }],
                  line: 0,
                },
              ],
              line: 0,
            },
          ],
          line: 0,
        },
      ],
      diagnostics: [],
    };
    const src = print(prog);
    const prog1 = parse(tokenise(src, { format: "free" }));
    const prog2 = parse(tokenise(print(prog1), { format: "free" }));
    expect(prog1.diagnostics).toEqual([]);
    expect(stripLines(prog1.paragraphs)).toEqual(stripLines(prog.paragraphs));
    expect(stripLines(prog2.paragraphs)).toEqual(stripLines(prog1.paragraphs));
  });

  it("round-trips IF/END-IF followed by another statement", () => {
    const prog: Program = {
      id: "TEST",
      data: [],
      paragraphs: [
        {
          name: "MAIN-PARA",
          body: [
            {
              kind: "If",
              cond: { kind: "Cmp", op: "=", left: { kind: "Num", value: 1 }, right: { kind: "Num", value: 1 } },
              then: [{ kind: "Display", items: [{ kind: "Str", value: "OK" }], line: 0 }],
              else: [],
              line: 0,
            },
            { kind: "Display", items: [{ kind: "Str", value: "NEXT" }], line: 0 },
            { kind: "Stop", line: 0 },
          ],
          line: 0,
        },
      ],
      diagnostics: [],
    };
    const prog1 = parse(tokenise(print(prog), { format: "free" }));
    const prog2 = parse(tokenise(print(prog1), { format: "free" }));
    expect(prog1.diagnostics).toEqual([]);
    expect(stripLines(prog1.paragraphs)).toEqual(stripLines(prog.paragraphs));
    expect(stripLines(prog2.paragraphs)).toEqual(stripLines(prog1.paragraphs));
  });
});
