/**
 * Plain-English explainer for COBOL AST nodes.
 *
 * Every public function is pure and returns either a single sentence (for
 * statements) or a structured summary (for paragraphs / programs).
 *
 * No LLM. All text is generated deterministically from the AST.
 */

import type { Cond, DataItem, Expr, Paragraph, Program, Stmt, WhenClause } from "./ast.ts";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface ParagraphExplanation {
  name: string;
  summary: string;
  statements: string[];
}

export interface ProgramExplanation {
  id: string;
  summary: string;
  dataItems: string[];
  paragraphs: ParagraphExplanation[];
}

// ---------------------------------------------------------------------------
// Expr → human-readable fragment
// ---------------------------------------------------------------------------

function exprText(expr: Expr): string {
  switch (expr.kind) {
    case "Num":
      return String(expr.value);
    case "Str":
      return `"${expr.value}"`;
    case "Ref":
      if (expr.index !== undefined) {
        return `${expr.name}(${exprText(expr.index)})`;
      }
      return expr.name;
    case "Bin": {
      const opWord: Record<string, string> = { "+": "plus", "-": "minus", "*": "times", "/": "divided by" };
      return `(${exprText(expr.left)} ${opWord[expr.op] ?? expr.op} ${exprText(expr.right)})`;
    }
  }
}

// ---------------------------------------------------------------------------
// Cond → human-readable fragment
// ---------------------------------------------------------------------------

function condText(cond: Cond): string {
  switch (cond.kind) {
    case "Cmp": {
      const opWord: Record<string, string> = {
        "=": "equals", "<>": "does not equal",
        "<": "is less than", ">": "is greater than",
        "<=": "is less than or equal to", ">=": "is greater than or equal to",
      };
      return `${exprText(cond.left)} ${opWord[cond.op] ?? cond.op} ${exprText(cond.right)}`;
    }
    case "And":
      return `(${condText(cond.left)} and ${condText(cond.right)})`;
    case "Or":
      return `(${condText(cond.left)} or ${condText(cond.right)})`;
    case "Not":
      return `not (${condText(cond.inner)})`;
  }
}

// ---------------------------------------------------------------------------
// WhenClause match → fragment
// ---------------------------------------------------------------------------

function matchText(match: Expr | Cond | "OTHER"): string {
  if (typeof match === "string") return "otherwise";
  // Distinguish Cond from Expr by checking for Cond-specific kinds
  if (match.kind === "Cmp" || match.kind === "And" || match.kind === "Or" || match.kind === "Not") {
    return condText(match as Cond);
  }
  return `the value ${exprText(match as Expr)}`;
}

// ---------------------------------------------------------------------------
// Stmt → one plain-English sentence
// ---------------------------------------------------------------------------

export function explainStmt(stmt: Stmt): string {
  switch (stmt.kind) {
    case "Move":
      return `Set ${stmt.to.join(", ")} to ${exprText(stmt.from)}.`;

    case "Arith": {
      const ops = stmt.operands.map(exprText).join(", ");
      const dest = stmt.giving ?? stmt.target;
      switch (stmt.op) {
        case "ADD":
          return `Add ${ops} to ${stmt.target}${stmt.giving ? `, storing the result in ${dest}` : ""}.`;
        case "SUBTRACT":
          return `Subtract ${ops} from ${stmt.target}${stmt.giving ? `, storing the result in ${dest}` : ""}.`;
        case "MULTIPLY":
          return `Multiply ${exprText(stmt.operands[0]!)} by ${exprText(stmt.operands[1] ?? stmt.operands[0]!)}${stmt.giving ? `, storing the result in ${dest}` : `, storing the result in ${stmt.target}`}.`;
        case "DIVIDE":
          return `Divide ${exprText(stmt.operands[0]!)} into ${exprText(stmt.operands[1] ?? stmt.operands[0]!)}${stmt.giving ? `, storing the result in ${dest}` : `, storing the result in ${stmt.target}`}.`;
      }
      break;
    }

    case "Compute":
      return `Compute ${stmt.target} = ${exprText(stmt.expr)}.`;

    case "Display": {
      const items = stmt.items.map(exprText).join(", ");
      return `Display ${items}.`;
    }

    case "If": {
      const thenCount = stmt.then.length;
      const elseCount = stmt.else.length;
      const thenPart = thenCount === 1
        ? explainStmt(stmt.then[0]!)
        : `execute ${thenCount} statement${thenCount !== 1 ? "s" : ""}`;
      if (elseCount === 0) {
        return `If ${condText(stmt.cond)}, then ${thenPart}`;
      }
      const elsePart = elseCount === 1
        ? explainStmt(stmt.else[0]!)
        : `execute ${elseCount} statement${elseCount !== 1 ? "s" : ""}`;
      return `If ${condText(stmt.cond)}, then ${thenPart} otherwise ${elsePart}`;
    }

    case "Evaluate": {
      const subject = stmt.subject === "TRUE" ? "true" : exprText(stmt.subject);
      const count = stmt.whens.length;
      return `Evaluate ${subject} against ${count} case${count !== 1 ? "s" : ""}: ${stmt.whens.map((w: WhenClause) => `when ${matchText(w.match)}`).join("; ")}.`;
    }

    case "Perform": {
      if (stmt.target && !stmt.times && !stmt.until && !stmt.varying) {
        return `Call paragraph ${stmt.target}.`;
      }
      if (stmt.target && stmt.times) {
        return `Call paragraph ${stmt.target} ${exprText(stmt.times)} times.`;
      }
      if (stmt.varying) {
        const v = stmt.varying;
        return `Loop with ${v.name} from ${exprText(v.from)}, incrementing by ${exprText(v.by)}, until ${condText(stmt.until!)}.`;
      }
      if (stmt.until) {
        return `Repeat the inline block until ${condText(stmt.until)}.`;
      }
      if (stmt.body && stmt.body.length > 0) {
        return `Execute an inline block of ${stmt.body.length} statement${stmt.body.length !== 1 ? "s" : ""}.`;
      }
      return `Perform (no-op).`;
    }

    case "Stop":
      return `Stop the program.`;

    case "GoBack":
      return `Return control to the calling program.`;

    case "Entombed":
      return `(Unsupported statement — still entombed: "${stmt.text}").`;
  }
}

// ---------------------------------------------------------------------------
// Paragraph → ParagraphExplanation
// ---------------------------------------------------------------------------

export function explainParagraph(para: Paragraph): ParagraphExplanation {
  const statements = para.body.map(explainStmt);

  const displayCount = para.body.filter((s) => s.kind === "Display").length;
  const performTargets = para.body
    .filter((s): s is Extract<Stmt, { kind: "Perform" }> => s.kind === "Perform" && !!s.target)
    .map((s) => s.target!);
  const hasStop = para.body.some((s) => s.kind === "Stop" || s.kind === "GoBack");

  const parts: string[] = [];
  if (displayCount > 0) parts.push(`displays ${displayCount} value${displayCount !== 1 ? "s" : ""}`);
  if (performTargets.length > 0) parts.push(`calls ${[...new Set(performTargets)].join(", ")}`);
  if (hasStop) parts.push("terminates the program");
  if (para.body.length === 0) parts.push("contains no statements");

  const summary =
    parts.length > 0
      ? `Paragraph ${para.name}: ${parts.join("; ")}.`
      : `Paragraph ${para.name} with ${para.body.length} statement${para.body.length !== 1 ? "s" : ""}.`;

  return { name: para.name, summary, statements };
}

// ---------------------------------------------------------------------------
// DataItem → one sentence
// ---------------------------------------------------------------------------

export function explainDataItem(item: DataItem): string {
  if (item.children.length > 0) {
    return `${item.name} is a group item with ${item.children.length} child field${item.children.length !== 1 ? "s" : ""}.`;
  }
  if (!item.pic) {
    return `${item.name} is a group item (level ${item.level}).`;
  }
  const pic = item.pic;
  const typeDesc = pic.kind === "numeric"
    ? `${pic.signed ? "signed " : ""}numeric (${pic.length} digits${pic.scale > 0 ? `, ${pic.scale} decimal` : ""})`
    : `alphanumeric (${pic.length} character${pic.length !== 1 ? "s" : ""})`;
  const valuePart = item.value !== undefined ? `, initialised to ${JSON.stringify(item.value)}` : "";
  const occursPart = item.occurs !== undefined && item.occurs > 1 ? `, repeated ${item.occurs} times` : "";
  return `${item.name} is a ${typeDesc} field${valuePart}${occursPart}.`;
}

// ---------------------------------------------------------------------------
// Program → ProgramExplanation
// ---------------------------------------------------------------------------

export function explainProgram(program: Program): ProgramExplanation {
  const paraCount = program.paragraphs.length;
  const dataCount = program.data.length;
  const entombedCount = program.diagnostics.filter((d) => d.level === "warning").length;

  const summaryParts: string[] = [
    `Program ${program.id} has ${paraCount} paragraph${paraCount !== 1 ? "s" : ""} and ${dataCount} data item${dataCount !== 1 ? "s" : ""}.`,
  ];
  if (entombedCount > 0) {
    summaryParts.push(`${entombedCount} statement${entombedCount !== 1 ? "s are" : " is"} still entombed (unsupported syntax).`);
  }

  return {
    id: program.id,
    summary: summaryParts.join(" "),
    dataItems: program.data.map(explainDataItem),
    paragraphs: program.paragraphs.map(explainParagraph),
  };
}
