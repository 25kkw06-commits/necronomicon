/**
 * AST Printer — converts a Program AST back to COBOL source text.
 *
 * The output is free-format COBOL (no column restrictions) and is designed to
 * round-trip through the parser: parse(print(parse(src))) should deep-equal
 * parse(src) when line numbers are ignored (Requirement 8.3).
 *
 * The printer is intentionally conservative: it emits one statement per line
 * and uses only the keywords the parser understands.
 */

import type {
  Cond,
  DataItem,
  Expr,
  Paragraph,
  Pic,
  Program,
  Stmt,
  WhenClause,
} from "./ast.ts";

// ---------------------------------------------------------------------------
// Indentation helpers
// ---------------------------------------------------------------------------

const INDENT = "    ";

function indent(level: number): string {
  return INDENT.repeat(level);
}

// ---------------------------------------------------------------------------
// Pic
// ---------------------------------------------------------------------------

function printPic(pic: Pic): string {
  return pic.raw;
}

// ---------------------------------------------------------------------------
// Data items
// ---------------------------------------------------------------------------

function printDataItem(item: DataItem, level: number): string {
  const lines: string[] = [];
  const ind = indent(level);
  let line = `${ind}${String(item.level).padStart(2, "0")} ${item.name}`;

  if (item.pic) {
    line += ` PIC ${printPic(item.pic)}`;
  }
  if (item.occurs !== undefined) {
    line += ` OCCURS ${item.occurs} TIMES`;
  }
  if (item.value !== undefined) {
    if (typeof item.value === "string") {
      // Escape embedded single quotes
      const escaped = item.value.replace(/'/g, "''");
      line += ` VALUE '${escaped}'`;
    } else {
      line += ` VALUE ${item.value}`;
    }
  }
  line += ".";
  lines.push(line);

  for (const child of item.children) {
    lines.push(printDataItem(child, level + 1));
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------

function printExpr(expr: Expr, parens = false): string {
  switch (expr.kind) {
    case "Num": {
      const s = String(expr.value);
      return s;
    }
    case "Str":
      return `'${expr.value.replace(/'/g, "''")}'`;
    case "Ref":
      if (expr.index !== undefined) {
        return `${expr.name}(${printExpr(expr.index)})`;
      }
      return expr.name;
    case "Bin": {
      const left = printExpr(expr.left, true);
      const right = printExpr(expr.right, true);
      const inner = `${left} ${expr.op} ${right}`;
      return parens ? `(${inner})` : inner;
    }
  }
}

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

/**
 * Precedence levels (higher = binds tighter):
 *   Or  = 1
 *   And = 2
 *   Not = 3
 *   Cmp = 4
 *
 * Rules for parenthesisation:
 * - Cmp never needs parens.
 * - Not: add parens around the inner cond whenever it is NOT a bare Cmp.
 *   This makes NOT AND, NOT OR, and NOT NOT all emit `NOT (...)` so the
 *   parser's LPAREN branch in parseNotCond handles them correctly.
 * - And: add parens around a child only when it has LOWER precedence than And
 *   (i.e. child is Or). Not children do NOT need parens because NOT already
 *   binds tighter — "NOT A AND B" parses as "(NOT A) AND B", which is correct.
 * - Or: wrap the left child only when it has strictly lower precedence (nothing
 *   does); wrap the right child when it has equal precedence (also Or) so that
 *   re-parsing preserves left-associativity rather than right-collapsing.
 * - The outer `parens` flag wraps the whole expression when the caller needs it
 *   enclosed.
 */
function condPrec(cond: Cond): number {
  switch (cond.kind) {
    case "Cmp": return 4;
    case "Not": return 3;
    case "And": return 2;
    case "Or":  return 1;
  }
}

function printCond(cond: Cond, parens = false): string {
  switch (cond.kind) {
    case "Cmp":
      return `${printExpr(cond.left)} ${cond.op} ${printExpr(cond.right)}`;

    case "And": {
      // Wrap left child if lower precedence (Or); wrap right child if lower or equal (Or / And)
      // so right-nested And trees preserve structure on round-trip.
      const wrapLeft  = (c: Cond) => condPrec(c) < condPrec(cond) ? `(${printCond(c)})` : printCond(c);
      const wrapRight = (c: Cond) => condPrec(c) <= condPrec(cond) ? `(${printCond(c)})` : printCond(c);
      const inner = `${wrapLeft(cond.left)} AND ${wrapRight(cond.right)}`;
      return parens ? `(${inner})` : inner;
    }

    case "Or": {
      // Wrap the right child when it is also Or (same prec) to prevent
      // right-nested re-parses collapsing associativity.
      // Also wrap left when strictly lower prec (nothing qualifies, but kept for
      // symmetry).
      const wrapLeft  = (c: Cond) => condPrec(c) < condPrec(cond) ? `(${printCond(c)})` : printCond(c);
      const wrapRight = (c: Cond) => condPrec(c) <= condPrec(cond) && c.kind === "Or" ? `(${printCond(c)})` : printCond(c);
      const inner = `${wrapLeft(cond.left)} OR ${wrapRight(cond.right)}`;
      return parens ? `(${inner})` : inner;
    }

    case "Not": {
      // Always parenthesise the inner condition unless it is a bare Cmp.
      // This correctly handles NOT NOT, NOT And, NOT Or by emitting NOT (...),
      // which the parser's LPAREN branch in parseNotCond handles cleanly.
      const needsParens = cond.inner.kind !== "Cmp";
      const innerStr = needsParens
        ? `(${printCond(cond.inner)})`
        : printCond(cond.inner);
      return `NOT ${innerStr}`;
    }
  }
}

// ---------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------

function printStmt(stmt: Stmt, indLevel: number): string {
  const ind = indent(indLevel);

  switch (stmt.kind) {
    case "Move": {
      const to = stmt.to.join(" ");
      return `${ind}MOVE ${printExpr(stmt.from)} TO ${to}.`;
    }

    case "Arith": {
      const ops = stmt.operands.map((e) => printExpr(e)).join(" ");
      switch (stmt.op) {
        case "ADD":
          if (stmt.giving) {
            return `${ind}ADD ${ops} TO ${stmt.target} GIVING ${stmt.giving}.`;
          }
          return `${ind}ADD ${ops} TO ${stmt.target}.`;
        case "SUBTRACT":
          if (stmt.giving) {
            return `${ind}SUBTRACT ${ops} FROM ${stmt.target} GIVING ${stmt.giving}.`;
          }
          return `${ind}SUBTRACT ${ops} FROM ${stmt.target}.`;
        case "MULTIPLY": {
          const [lhs, rhs] = stmt.operands;
          if (stmt.giving && lhs && rhs) {
            return `${ind}MULTIPLY ${printExpr(lhs)} BY ${printExpr(rhs)} GIVING ${stmt.giving}.`;
          }
          if (lhs && rhs) {
            return `${ind}MULTIPLY ${printExpr(lhs)} BY ${printExpr(rhs)}.`;
          }
          return `${ind}MULTIPLY ${ops} GIVING ${stmt.giving ?? stmt.target}.`;
        }
        case "DIVIDE": {
          // operands = [divisor, dividend]; INTO form preserves that order losslessly.
          const [divisor, dividend] = stmt.operands;
          if (divisor && dividend) {
            if (stmt.giving) {
              return `${ind}DIVIDE ${printExpr(divisor)} INTO ${printExpr(dividend)} GIVING ${stmt.giving}.`;
            }
            return `${ind}DIVIDE ${printExpr(divisor)} INTO ${printExpr(dividend)}.`;
          }
          if (stmt.giving) {
            return `${ind}DIVIDE ${ops} INTO ${stmt.target} GIVING ${stmt.giving}.`;
          }
          return `${ind}DIVIDE ${ops} INTO ${stmt.target}.`;
        }
      }
    }

    // eslint-disable-next-line no-fallthrough
    case "Compute":
      return `${ind}COMPUTE ${stmt.target} = ${printExpr(stmt.expr)}.`;

    case "If": {
      const lines: string[] = [];
      lines.push(`${ind}IF ${printCond(stmt.cond)}`);
      for (const s of stmt.then) {
        lines.push(printStmt(s, indLevel + 1));
      }
      if (stmt.else.length > 0) {
        lines.push(`${ind}ELSE`);
        for (const s of stmt.else) {
          lines.push(printStmt(s, indLevel + 1));
        }
      }
      lines.push(`${ind}END-IF.`);
      return lines.join("\n");
    }

    case "Evaluate": {
      const lines: string[] = [];
      const subject =
        stmt.subject === "TRUE" ? "TRUE" : printExpr(stmt.subject);
      lines.push(`${ind}EVALUATE ${subject}`);
      for (const when of stmt.whens) {
        lines.push(printWhen(when, indLevel + 1, stmt.subject === "TRUE"));
      }
      lines.push(`${ind}END-EVALUATE.`);
      return lines.join("\n");
    }

    case "Perform": {
      const lines: string[] = [];
      const targetPart = stmt.target ? ` ${stmt.target}` : "";

      if (stmt.varying) {
        const v = stmt.varying;
        const header = `${ind}PERFORM${targetPart} VARYING ${v.name} FROM ${printExpr(v.from)} BY ${printExpr(v.by)} UNTIL ${printCond(stmt.until ?? { kind: "Cmp", op: "=", left: { kind: "Num", value: 0 }, right: { kind: "Num", value: 0 } })}`;
        if (stmt.body !== undefined) {
          lines.push(header);
          for (const s of stmt.body) {
            lines.push(printStmt(s, indLevel + 1));
          }
          lines.push(`${ind}END-PERFORM.`);
        } else {
          lines.push(`${header}.`);
        }
      } else if (stmt.until) {
        const header = `${ind}PERFORM${targetPart} UNTIL ${printCond(stmt.until)}`;
        if (stmt.body !== undefined) {
          lines.push(header);
          for (const s of stmt.body) {
            lines.push(printStmt(s, indLevel + 1));
          }
          lines.push(`${ind}END-PERFORM.`);
        } else {
          lines.push(`${header}.`);
        }
      } else if (stmt.times) {
        const header = `${ind}PERFORM${targetPart} ${printExpr(stmt.times)} TIMES`;
        if (stmt.body !== undefined) {
          lines.push(header);
          for (const s of stmt.body) {
            lines.push(printStmt(s, indLevel + 1));
          }
          lines.push(`${ind}END-PERFORM.`);
        } else {
          lines.push(`${header}.`);
        }
      } else if (stmt.body !== undefined) {
        lines.push(`${ind}PERFORM`);
        for (const s of stmt.body) {
          lines.push(printStmt(s, indLevel + 1));
        }
        lines.push(`${ind}END-PERFORM.`);
      } else {
        lines.push(`${ind}PERFORM${targetPart}.`);
      }

      return lines.join("\n");
    }

    case "Display":
      return `${ind}DISPLAY ${stmt.items.map((e) => printExpr(e)).join(" ")}.`;

    case "Stop":
      return `${ind}STOP RUN.`;

    case "GoBack":
      return `${ind}GOBACK.`;

    case "Entombed":
      // Emit as a comment so the printer output is valid COBOL
      // and re-parsing won't try to parse it as a statement.
      // Use free-format comment (*>).
      return `${ind}*> ENTOMBED: ${stmt.text}`;
  }
}

function printWhen(when: WhenClause, indLevel: number, subjectIsTrue: boolean): string {
  const ind = indent(indLevel);
  const lines: string[] = [];

  let matchStr: string;
  if (when.match === "OTHER") {
    matchStr = "OTHER";
  } else if (subjectIsTrue) {
    // For EVALUATE TRUE, match is a Cond
    matchStr = printCond(when.match as Cond);
  } else {
    matchStr = printExpr(when.match as Expr);
  }

  lines.push(`${ind}WHEN ${matchStr}`);
  for (const s of when.body) {
    lines.push(printStmt(s, indLevel + 1));
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Paragraphs
// ---------------------------------------------------------------------------

function printParagraph(para: Paragraph): string {
  const lines: string[] = [];
  lines.push(`${para.name}.`);
  for (const stmt of para.body) {
    lines.push(printStmt(stmt, 1));
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

/**
 * Print a Program AST as free-format COBOL source text.
 *
 * The output is designed to round-trip: parse(print(p)) should produce a
 * Program that deep-equals p when line numbers are ignored.
 */
export function print(program: Program): string {
  const lines: string[] = [];

  // IDENTIFICATION DIVISION
  lines.push("IDENTIFICATION DIVISION.");
  lines.push(`PROGRAM-ID. ${program.id}.`);
  lines.push("");

  // DATA DIVISION
  if (program.data.length > 0) {
    lines.push("DATA DIVISION.");
    lines.push("WORKING-STORAGE SECTION.");
    for (const item of program.data) {
      lines.push(printDataItem(item, 0));
    }
    lines.push("");
  }

  // PROCEDURE DIVISION
  lines.push("PROCEDURE DIVISION.");
  for (const para of program.paragraphs) {
    lines.push(printParagraph(para));
    lines.push("");
  }

  return lines.join("\n");
}
