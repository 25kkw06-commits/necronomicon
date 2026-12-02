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

/** One explained statement; IF / EVALUATE / inline loops carry their nested steps as branches. */
export interface Step {
  text: string;
  line: number;
  branches?: { label: string; steps: Step[] }[];
}

export interface ParagraphExplanation {
  name: string;
  summary: string;
  /** Flat one-sentence-per-statement list (top level only). */
  statements: string[];
  /** Full tree, including what happens inside every branch and loop. */
  steps: Step[];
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

/** Expression text without the outermost parentheses, for reading at sentence level. */
function phrase(expr: Expr): string {
  const t = exprText(expr);
  return expr.kind === "Bin" ? t.slice(1, -1) : t;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const noPeriod = (s: string) => s.replace(/.$/, "");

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
          // operands = [divisor, dividend]
          return `Divide ${exprText(stmt.operands[1] ?? { kind: "Ref", name: stmt.target })} by ${exprText(stmt.operands[0]!)}, storing the result in ${dest}.`;
      }
      break;
    }

    case "Compute":
      return `Set ${stmt.target} to ${phrase(stmt.expr)}.`;

    case "Display": {
      const items = stmt.items.map(exprText).join(", ");
      return `Display ${items}.`;
    }

    case "If": {
      const thenCount = stmt.then.length;
      const elseCount = stmt.else.length;
      const thenPart = thenCount === 1
        ? lowerFirst(noPeriod(explainStmt(stmt.then[0]!)))
        : `run ${thenCount} steps`;
      if (elseCount === 0) {
        return `If ${condText(stmt.cond)}, ${thenPart}.`;
      }
      const elsePart = elseCount === 1
        ? lowerFirst(noPeriod(explainStmt(stmt.else[0]!)))
        : `run ${elseCount} steps`;
      return `If ${condText(stmt.cond)}, ${thenPart}; otherwise ${elsePart}.`;
    }

    case "Evaluate": {
      const subject = stmt.subject === "TRUE" ? "true" : exprText(stmt.subject);
      const count = stmt.whens.length;
      return `Evaluate ${subject} against ${count} case${count !== 1 ? "s" : ""}: ${stmt.whens.map((w: WhenClause) => `when ${matchText(w.match)}`).join("; ")}.`;
    }

    case "Perform": {
      if (stmt.target && !stmt.times && !stmt.until && !stmt.varying) {
        return `Run paragraph ${stmt.target}.`;
      }
      if (stmt.target && stmt.times) {
        return `Run paragraph ${stmt.target} ${phrase(stmt.times)} times.`;
      }
      if (stmt.varying) {
        const v = stmt.varying;
        const what = stmt.target ? `Run paragraph ${stmt.target} repeatedly` : "Repeat the steps below";
        return `${what}, with ${v.name} starting at ${phrase(v.from)} and going up by ${phrase(v.by)}, until ${condText(stmt.until!)}.`;
      }
      if (stmt.until) {
        return stmt.target ? `Run paragraph ${stmt.target} repeatedly until ${condText(stmt.until)}.` : `Repeat the steps below until ${condText(stmt.until)}.`;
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
  const steps = explainSteps(para.body);

  const displayCount = para.body.filter((s) => s.kind === "Display").length;
  const performTargets = para.body
    .filter((s): s is Extract<Stmt, { kind: "Perform" }> => s.kind === "Perform" && !!s.target)
    .map((s) => s.target!);
  const hasStop = para.body.some((s) => s.kind === "Stop" || s.kind === "GoBack");

  // A one-line gist only when it adds something the numbered steps do not show at a glance.
  const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
  const parts: string[] = [];
  const calls = [...new Set(performTargets)];
  if (calls.length > 1) parts.push(`runs ${list(calls)} in turn`);
  if (displayCount > 1) parts.push(`prints ${displayCount} lines`);
  if (hasStop && parts.length > 0) parts.push("then ends the program");
  if (para.body.length === 0) parts.push("is empty, so control passes straight through");
  const summary = parts.length > 0 ? `This paragraph ${parts.join(", ")}.` : "";

  return { name: para.name, summary, statements, steps };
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
  const countItems = (items: DataItem[]): number =>
    items.reduce((n, i) => n + 1 + countItems(i.children), 0);
  const dataCount = countItems(program.data);
  const entombedCount = program.diagnostics.filter((d) => d.level === "warning").length;

  const summaryParts: string[] = [
    `Program ${program.id} has ${paraCount} paragraph${paraCount !== 1 ? "s" : ""} and ${dataCount} data item${dataCount !== 1 ? "s" : ""}.`,
    ...(paraCount > 0 ? [`It starts at ${program.paragraphs[0]!.name}.`] : []),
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

// ---------------------------------------------------------------------------
// Statements -> step tree (what happens inside every branch and loop)
// ---------------------------------------------------------------------------

export function explainSteps(stmts: Stmt[]): Step[] {
  return stmts.map(explainStep);
}

function explainStep(stmt: Stmt): Step {
  const line = stmt.line;
  switch (stmt.kind) {
    case "If": {
      const branches = [{ label: "then", steps: explainSteps(stmt.then) }];
      if (stmt.else.length > 0) branches.push({ label: "otherwise", steps: explainSteps(stmt.else) });
      return { text: `If ${condText(stmt.cond)}:`, line, branches };
    }
    case "Evaluate": {
      const byValue = stmt.subject !== "TRUE";
      const branches = stmt.whens.map((w) => ({
        label:
          w.match === "OTHER"
            ? "in any other case"
            : byValue && !isCond(w.match)
              ? `when it is ${exprText(w.match)}`
              : `when ${matchText(w.match)}`,
        steps: explainSteps(w.body),
      }));
      const text = byValue ? `Check ${exprText(stmt.subject as Expr)}:` : "Take the first case that is true:";
      return { text, line, branches };
    }
    case "Perform": {
      if (!stmt.body?.length) return { text: explainStmt(stmt), line };
      const head = stmt.varying
        ? `Repeat with ${stmt.varying.name} from ${phrase(stmt.varying.from)}, adding ${phrase(stmt.varying.by)} each time, until ${condText(stmt.until!)}:`
        : stmt.until
          ? `Repeat until ${condText(stmt.until)}:`
          : stmt.times
            ? `Repeat ${phrase(stmt.times)} times:`
            : "Run these steps:";
      return { text: head, line, branches: [{ label: "", steps: explainSteps(stmt.body) }] };
    }
    default:
      return { text: explainStmt(stmt), line };
  }
}

function isCond(m: Expr | Cond): m is Cond {
  return m.kind === "Cmp" || m.kind === "And" || m.kind === "Or" || m.kind === "Not";
}
