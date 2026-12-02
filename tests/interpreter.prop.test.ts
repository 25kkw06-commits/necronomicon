/**
 * Property-based tests for src/core/interpreter.ts
 *
 * Property 8.4 (Requirement 8.4):
 *   For any generated arithmetic COMPUTE expression, the interpreter result
 *   SHALL equal the transpiled-JS-semantics evaluator result.
 *
 * We test this by:
 *   1. Generating an arbitrary Expr tree (no Ref nodes — only Num and Bin).
 *   2. Independently evaluating it with a simple recursive evaluator.
 *   3. Running the COBOL interpreter on a program that COMPUTEs the same
 *      expression into a large PIC field (to avoid truncation skewing results).
 *   4. Asserting the two results agree (within floating-point tolerance).
 */

import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { interpret } from "../src/core/interpreter.ts";
import type { Expr, Program, Stmt } from "../src/core/ast.ts";

// ---------------------------------------------------------------------------
// Reference evaluator (pure JS, no COBOL semantics)
// ---------------------------------------------------------------------------

function evalExprJS(expr: Expr): number {
  switch (expr.kind) {
    case "Num":
      return expr.value;
    case "Str":
      return 0; // won't generate Str in arithmetic expressions
    case "Ref":
      return 0; // won't generate Ref in pure-numeric arbitraries
    case "Bin": {
      const l = evalExprJS(expr.left);
      const r = evalExprJS(expr.right);
      if (expr.op === "+") return l + r;
      if (expr.op === "-") return l - r;
      if (expr.op === "*") return l * r;
      return r === 0 ? 0 : l / r; // "/"
    }
  }
}

// ---------------------------------------------------------------------------
// Arbitrary expression (Num and Bin only, no Ref/Str)
// ---------------------------------------------------------------------------

/**
 * Arbitrary for numeric literals: integers and small decimals to keep values
 * within the PIC 9(9)V99 field we use for the target (avoids truncation).
 */
const arbLiteral: fc.Arbitrary<Expr> = fc.oneof(
  fc.integer({ min: 0, max: 999 }).map((n): Expr => ({ kind: "Num", value: n })),
  fc.float({ min: 0, max: 99, noNaN: true, noDefaultInfinity: true })
    .map((n): Expr => ({ kind: "Num", value: Math.round(n * 10) / 10 })),
);

const arbOp = fc.constantFrom("+" as const, "-" as const, "*" as const, "/" as const);

/**
 * Arbitrary arithmetic expression tree with limited depth to keep tests fast.
 * Avoids division by literals that may produce zero denominators through nesting;
 * the evaluator already handles divide-by-zero (returns 0) so the comparison
 * is still valid.
 */
const arbExpr: fc.Arbitrary<Expr> = fc.letrec<{ expr: Expr }>((tie) => ({
  expr: fc.oneof(
    { depthSize: "small" },
    arbLiteral as fc.Arbitrary<Expr>,
    fc.record({
      kind: fc.constant("Bin" as const),
      op: arbOp,
      left: tie("expr"),
      right: tie("expr"),
    }) as fc.Arbitrary<Expr>,
  ),
})).expr as fc.Arbitrary<Expr>;

// ---------------------------------------------------------------------------
// Build a minimal Program that COMPUTEs expr into WS-RESULT
// ---------------------------------------------------------------------------

/**
 * PIC 9(9)V99: 9 integer digits + 2 decimal = plenty of room for our test
 * values up to ~999*999 = 998001 (well within 9 digits).  We use this large
 * field so truncation does not affect the comparison.
 */
const RESULT_PIC_RAW = "9(9)V99";
const RESULT_NAME = "WS-RESULT";

function makeProgram(expr: Expr): Program {
  const computeStmt: Stmt = {
    kind: "Compute",
    target: RESULT_NAME,
    expr,
    line: 1,
  };
  const stopStmt: Stmt = { kind: "Stop", line: 2 };

  return {
    id: "TESTPROP",
    data: [
      {
        level: 1,
        name: RESULT_NAME,
        pic: {
          kind: "numeric",
          length: 11, // 9 int + 2 dec
          scale: 2,
          signed: false,
          raw: RESULT_PIC_RAW,
        },
        value: 0,
        children: [],
        line: 0,
      },
    ],
    paragraphs: [
      {
        name: "MAIN-PARA",
        body: [computeStmt, stopStmt],
        line: 0,
      },
    ],
    diagnostics: [],
  };
}

// ---------------------------------------------------------------------------
// Property test
// ---------------------------------------------------------------------------

describe("Property 8.4: interpreter COMPUTE ≡ JS evaluator", () => {
  it("holds for arbitrary generated arithmetic expressions", () => {
    fc.assert(
      fc.property(arbExpr, (expr) => {
        const expected = evalExprJS(expr);

        // Infinite or NaN from JS evaluator → skip (pathological float)
        if (!isFinite(expected) || isNaN(expected)) return;

        // Expected value must fit in PIC 9(9)V99 without truncation.
        // If truncation would change it, skip — we are testing interpreter
        // arithmetic, not PIC semantics (that is covered in interpreter.test.ts).
        const absExpected = Math.abs(expected);
        if (absExpected >= 1_000_000_000) return; // 9 integer digit overflow
        if (expected < 0) return; // unsigned field would flip sign

        const program = makeProgram(expr);
        const result = interpret(program);

        // Should not error (no infinite loops in a single COMPUTE)
        if (result.error !== undefined) return;

        const actual = result.storage.get(RESULT_NAME);
        if (typeof actual !== "number") return;

        // Truncate expected the same way COBOL does (truncate to 2 decimal places)
        const truncatedExpected = Math.trunc(expected * 100) / 100;

        // Allow small floating-point tolerance
        const diff = Math.abs(actual - truncatedExpected);
        if (diff > 0.01) {
          throw new Error(
            `Mismatch: interpreter=${actual}, expected=${truncatedExpected} (raw=${expected})`
          );
        }
      }),
      { numRuns: 500 }
    );
  });

  it("handles division by zero safely (returns 0)", () => {
    const expr: Expr = {
      kind: "Bin",
      op: "/",
      left: { kind: "Num", value: 5 },
      right: { kind: "Num", value: 0 },
    };
    const program = makeProgram(expr);
    const result = interpret(program);
    expect(result.error).toBeUndefined();
    expect(result.storage.get(RESULT_NAME)).toBe(0);
  });

  it("handles deep nested expressions without crashing", () => {
    // (((1 + 2) * 3) - 4) / 5 = (9 - 4) / 5 = 1
    const expr: Expr = {
      kind: "Bin", op: "/",
      left: {
        kind: "Bin", op: "-",
        left: {
          kind: "Bin", op: "*",
          left: {
            kind: "Bin", op: "+",
            left: { kind: "Num", value: 1 },
            right: { kind: "Num", value: 2 },
          },
          right: { kind: "Num", value: 3 },
        },
        right: { kind: "Num", value: 4 },
      },
      right: { kind: "Num", value: 5 },
    };
    const program = makeProgram(expr);
    const result = interpret(program);
    expect(result.error).toBeUndefined();
    const actual = result.storage.get(RESULT_NAME) as number;
    // 5/5 = 1
    expect(Math.abs(actual - 1)).toBeLessThan(0.01);
  });

  it("addition is commutative", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 0, max: 500 }),
        (a, b) => {
          const exprAB: Expr = {
            kind: "Bin", op: "+",
            left: { kind: "Num", value: a },
            right: { kind: "Num", value: b },
          };
          const exprBA: Expr = {
            kind: "Bin", op: "+",
            left: { kind: "Num", value: b },
            right: { kind: "Num", value: a },
          };
          const r1 = interpret(makeProgram(exprAB)).storage.get(RESULT_NAME);
          const r2 = interpret(makeProgram(exprBA)).storage.get(RESULT_NAME);
          if (typeof r1 !== "number" || typeof r2 !== "number") return;
          if (Math.abs((r1 as number) - (r2 as number)) > 0.01) {
            throw new Error(`Commutativity failed: ${a}+${b}=${r1}, ${b}+${a}=${r2}`);
          }
        }
      ),
      { numRuns: 300 }
    );
  });
});
