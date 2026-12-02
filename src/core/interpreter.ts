/**
 * COBOL AST Interpreter
 *
 * Tree-walks the AST produced by the parser and executes it, returning
 * DISPLAY output lines and the final storage state.
 *
 * Supported semantics:
 * - WORKING-STORAGE data items initialised to their VALUE clauses (or 0 / spaces).
 * - Paragraph fall-through: execution starts at the first paragraph and
 *   continues to the next unless a STOP RUN, GOBACK, or in-paragraph transfer.
 * - PERFORM variants: simple call, n TIMES, UNTIL, VARYING.
 * - Step limit 100 000; exceeding it returns an error.
 * - Numeric stores apply truncateToPic (Requirement 7.3).
 * - DISPLAY concatenates items and pushes a line.
 *
 * Returns:
 *   { output: string[], storage: Map<string, number|string>, error?: string }
 */

import type {
  Cond,
  DataItem,
  Expr,
  Program,
  Stmt,
  VaryingClause,
} from "./ast.ts";
import { parsePic, truncateToPic } from "./pic.ts";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface InterpreterResult {
  output: string[];
  storage: Map<string, number | string>;
  error?: string;
}

// ---------------------------------------------------------------------------
// Control-flow signals (thrown as objects, not Errors)
// ---------------------------------------------------------------------------

const STOP_RUN = Symbol("STOP_RUN");
const GOBACK   = Symbol("GOBACK");

// ---------------------------------------------------------------------------
// Interpreter class
// ---------------------------------------------------------------------------

const MAX_STEPS = 100_000;
const STEP_ERROR = "the spirit is trapped in an infinite loop";

class Interpreter {
  private readonly storage: Map<string, number | string> = new Map();
  private readonly output: string[] = [];
  private steps = 0;

  /**
   * Map from data-item name → raw PIC string, for numeric truncation on store.
   * We only store entries for items that have a numeric PIC.
   */
  private readonly picMap: Map<string, string> = new Map();

  /**
   * Ordered list of paragraph names for fall-through execution.
   */
  private readonly paraOrder: string[];

  /**
   * Map from paragraph name → its body statements.
   */
  private readonly paraMap: Map<string, Stmt[]>;

  constructor(
    private readonly program: Program,
    private readonly numericMode: "cobol" | "ieee754" = "cobol",
  ) {
    this.paraOrder = program.paragraphs.map((p) => p.name);
    this.paraMap = new Map(program.paragraphs.map((p) => [p.name, p.body]));
    this.initStorage();
  }

  // -------------------------------------------------------------------------
  // Storage initialisation
  // -------------------------------------------------------------------------

  private initStorage(): void {
    this.initDataItems(this.program.data);
  }

  private initDataItems(items: DataItem[], indexPath?: number): void {
    for (const item of items) {
      if (item.children.length > 0) {
        // Group item — initialise children
        if (item.occurs && item.occurs > 1) {
          for (let i = 1; i <= item.occurs; i++) {
            this.initDataItems(item.children, i);
          }
        } else {
          this.initDataItems(item.children);
        }
        continue;
      }

      const pic = item.pic;

      if (item.occurs && item.occurs > 1) {
        // Array item — create entries for each subscript
        for (let i = 1; i <= item.occurs; i++) {
          const key = `${item.name}(${i})`;
          if (pic) {
            this.picMap.set(key, pic.raw);
            if (pic.kind === "numeric") {
              const v = typeof item.value === "number" ? item.value : 0;
              this.storage.set(key, this.numericMode === "ieee754" ? v : this.truncate(v, pic.raw));
            } else {
              const v = String(typeof item.value === "string" ? item.value : "").slice(0, pic.length).padEnd(pic.length, " ");
              this.storage.set(key, v);
            }
          } else {
            this.storage.set(key, item.value ?? 0);
          }
        }
      } else {
        const key = indexPath !== undefined ? `${item.name}(${indexPath})` : item.name;
        if (pic) {
          this.picMap.set(key, pic.raw);
          if (pic.kind === "numeric") {
            const v = typeof item.value === "number" ? item.value : 0;
            this.storage.set(key, this.numericMode === "ieee754" ? v : this.truncate(v, pic.raw));
          } else {
            const v = String(typeof item.value === "string" ? item.value : "").slice(0, pic.length).padEnd(pic.length, " ");
            this.storage.set(key, v);
          }
        } else {
          this.storage.set(key, item.value ?? 0);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Run
  // -------------------------------------------------------------------------

  run(): InterpreterResult {
    try {
      this.runFallThrough(0);
    } catch (sig) {
      if (sig !== STOP_RUN && sig !== GOBACK) {
        // Unexpected throw — treat as error
        const msg = sig instanceof Error ? sig.message : String(sig);
        return { output: this.output, storage: this.storage, error: msg };
      }
      // Normal stop
    }

    return { output: this.output, storage: this.storage };
  }

  /**
   * Run paragraphs starting at index `startIdx`, continuing to subsequent
   * paragraphs (fall-through) until a STOP RUN / GOBACK signal is thrown,
   * or we run out of paragraphs.
   */
  private runFallThrough(startIdx: number): void {
    for (let i = startIdx; i < this.paraOrder.length; i++) {
      const name = this.paraOrder[i]!;
      const body = this.paraMap.get(name) ?? [];
      this.execStmts(body);
    }
  }

  // -------------------------------------------------------------------------
  // Statement execution
  // -------------------------------------------------------------------------

  private tick(): void {
    if (++this.steps > MAX_STEPS) {
      throw new Error(STEP_ERROR);
    }
  }

  private execStmts(stmts: Stmt[]): void {
    for (const stmt of stmts) {
      this.execStmt(stmt);
    }
  }

  private execStmt(stmt: Stmt): void {
    this.tick();

    switch (stmt.kind) {
      case "Move":
        this.execMove(stmt);
        break;
      case "Arith":
        this.execArith(stmt);
        break;
      case "Compute":
        this.execCompute(stmt);
        break;
      case "If":
        this.execIf(stmt);
        break;
      case "Evaluate":
        this.execEvaluate(stmt);
        break;
      case "Perform":
        this.execPerform(stmt);
        break;
      case "Display":
        this.execDisplay(stmt);
        break;
      case "Stop":
        throw STOP_RUN;
      case "GoBack":
        throw GOBACK;
      case "Entombed":
        // No-op — entombed statements are silently skipped
        break;
      default:
        // Exhaustive check — should never reach here
        break;
    }
  }

  // -------------------------------------------------------------------------
  // MOVE
  // -------------------------------------------------------------------------

  private execMove(stmt: Extract<Stmt, { kind: "Move" }>): void {
    const val = this.evalExpr(stmt.from);
    for (const name of stmt.to) {
      this.store(name, val);
    }
  }

  // -------------------------------------------------------------------------
  // Arithmetic
  // -------------------------------------------------------------------------

  private execArith(stmt: Extract<Stmt, { kind: "Arith" }>): void {
    const nums = stmt.operands.map((e) => this.evalNum(e));
    const targetVal = this.loadNum(stmt.target);
    let result: number;

    switch (stmt.op) {
      case "ADD": {
        const sum = nums.reduce((a, b) => a + b, 0);
        result = targetVal + sum;
        break;
      }
      case "SUBTRACT": {
        const sub = nums.reduce((a, b) => a + b, 0);
        result = targetVal - sub;
        break;
      }
      case "MULTIPLY": {
        // MULTIPLY lhs BY rhs [GIVING result] — operands are [lhs, rhs]
        result = nums.length >= 2 ? (nums[0]! * nums[1]!) : (targetVal * (nums[0] ?? 1));
        break;
      }
      case "DIVIDE": {
        // DIVIDE dividend INTO divisor [GIVING result] — operands are [dividend, divisor]
        const divisor = nums[0] ?? 1;
        if (divisor === 0) {
          result = 0; // COBOL-style: division by zero yields 0
        } else {
          result = nums.length >= 2
            ? nums[1]! / nums[0]!   // dividend INTO divisor
            : targetVal / divisor;
        }
        break;
      }
    }

    const dest = stmt.giving ?? stmt.target;
    this.store(dest, result);
  }

  // -------------------------------------------------------------------------
  // COMPUTE
  // -------------------------------------------------------------------------

  private execCompute(stmt: Extract<Stmt, { kind: "Compute" }>): void {
    const val = this.evalNum(stmt.expr);
    this.store(stmt.target, val);
  }

  // -------------------------------------------------------------------------
  // IF
  // -------------------------------------------------------------------------

  private execIf(stmt: Extract<Stmt, { kind: "If" }>): void {
    if (this.evalCond(stmt.cond)) {
      this.execStmts(stmt.then);
    } else {
      this.execStmts(stmt.else);
    }
  }

  // -------------------------------------------------------------------------
  // EVALUATE
  // -------------------------------------------------------------------------

  private execEvaluate(stmt: Extract<Stmt, { kind: "Evaluate" }>): void {
    const subjectVal = stmt.subject === "TRUE" ? true : this.evalExpr(stmt.subject);

    for (const when of stmt.whens) {
      if (isOther(when.match)) {
        this.execStmts(when.body);
        return;
      }

      let matched: boolean;
      if (stmt.subject === "TRUE") {
        // EVALUATE TRUE WHEN cond — match is always a Cond
        matched = this.evalCond(when.match as Cond);
      } else {
        // EVALUATE expr WHEN value — match is always an Expr
        // Narrow by checking for Cond-only kinds; anything else is Expr.
        const m = when.match;
        const isCond =
          !isOther(m) &&
          (m.kind === "Cmp" || m.kind === "And" || m.kind === "Or" || m.kind === "Not");
        if (isCond) {
          // Shouldn't happen when subject is not TRUE, but handle defensively
          matched = this.evalCond(m as Cond);
        } else {
          const matchVal = this.evalExpr(m as Expr);
          matched =
            typeof subjectVal === "number" && typeof matchVal === "number"
              ? subjectVal === matchVal
              : strCmp(String(subjectVal), String(matchVal), "=");
        }
      }

      if (matched) {
        this.execStmts(when.body);
        return;
      }
    }
  }

  // -------------------------------------------------------------------------
  // PERFORM
  // -------------------------------------------------------------------------

  private execPerform(stmt: Extract<Stmt, { kind: "Perform" }>): void {
    if (stmt.varying) {
      this.execPerformVarying(stmt);
    } else if (stmt.until) {
      this.execPerformUntil(stmt);
    } else if (stmt.times) {
      this.execPerformTimes(stmt);
    } else if (stmt.body && stmt.body.length > 0) {
      // Inline PERFORM (no target, no variant — just a block)
      this.execStmts(stmt.body);
    } else if (stmt.target) {
      // Simple paragraph call
      this.callParagraph(stmt.target);
    }
    // PERFORM with no target, no body, no variant = no-op
  }

  private callParagraph(name: string): void {
    const body = this.paraMap.get(name);
    if (body === undefined) {
      // Unknown paragraph — no-op (parser would have caught this)
      return;
    }
    this.execStmts(body);
  }

  private execPerformTimes(stmt: Extract<Stmt, { kind: "Perform" }>): void {
    const count = Math.max(0, Math.trunc(this.evalNum(stmt.times!)));
    for (let i = 0; i < count; i++) {
      this.tick();
      if (stmt.body && stmt.body.length > 0) {
        this.execStmts(stmt.body);
      } else if (stmt.target) {
        this.callParagraph(stmt.target);
      }
    }
  }

  private execPerformUntil(stmt: Extract<Stmt, { kind: "Perform" }>): void {
    while (!this.evalCond(stmt.until!)) {
      this.tick();
      if (stmt.body && stmt.body.length > 0) {
        this.execStmts(stmt.body);
      } else if (stmt.target) {
        this.callParagraph(stmt.target);
      }
    }
  }

  private execPerformVarying(stmt: Extract<Stmt, { kind: "Perform" }>): void {
    const v = stmt.varying as VaryingClause;
    this.store(v.name, this.evalNum(v.from));

    while (!this.evalCond(stmt.until!)) {
      this.tick();
      if (stmt.body && stmt.body.length > 0) {
        this.execStmts(stmt.body);
      } else if (stmt.target) {
        this.callParagraph(stmt.target);
      }
      const current = this.loadNum(v.name);
      const by = this.evalNum(v.by);
      this.store(v.name, current + by);
    }
  }

  // -------------------------------------------------------------------------
  // DISPLAY
  // -------------------------------------------------------------------------

  private execDisplay(stmt: Extract<Stmt, { kind: "Display" }>): void {
    const parts = stmt.items.map((e) => {
      const v = this.evalExpr(e);
      return String(v);
    });
    this.output.push(parts.join(""));
  }

  // -------------------------------------------------------------------------
  // Expression evaluation
  // -------------------------------------------------------------------------

  evalExpr(expr: Expr): number | string {
    switch (expr.kind) {
      case "Num":
        return expr.value;
      case "Str":
        return expr.value;
      case "Ref": {
        const key = expr.index !== undefined
          ? `${expr.name}(${Math.trunc(this.evalNum(expr.index))})`
          : expr.name;
        return this.storage.get(key) ?? 0;
      }
      case "Bin": {
        const l = this.evalNum(expr.left);
        const r = this.evalNum(expr.right);
        if (expr.op === "+") return l + r;
        if (expr.op === "-") return l - r;
        if (expr.op === "*") return l * r;
        return r === 0 ? 0 : l / r; // "/"
      }
    }
  }

  evalNum(expr: Expr): number {
    const v = this.evalExpr(expr);
    return typeof v === "number" ? v : parseFloat(v as string) || 0;
  }

  // -------------------------------------------------------------------------
  // Condition evaluation
  // -------------------------------------------------------------------------

  evalCond(cond: Cond): boolean {
    switch (cond.kind) {
      case "Cmp": {
        const l = this.evalExpr(cond.left);
        const r = this.evalExpr(cond.right);
        // Compare as numbers when both are numeric; otherwise as strings.
        if (typeof l === "number" && typeof r === "number") {
          return numCmp(l, r, cond.op);
        }
        return strCmp(String(l), String(r), cond.op);
      }
      case "And":
        return this.evalCond(cond.left) && this.evalCond(cond.right);
      case "Or":
        return this.evalCond(cond.left) || this.evalCond(cond.right);
      case "Not":
        return !this.evalCond(cond.inner);
    }
  }

  // -------------------------------------------------------------------------
  // Storage helpers
  // -------------------------------------------------------------------------

  /**
   * Store a value under `name`.  If the field has a numeric PIC, apply
   * truncateToPic.  For alphanumeric/alphabetic fields, the value is stored
   * as a string.
   */
  /** `WS-ARR(WS-I)` -> `WS-ARR(2)` using the subscript's current value. */
  private resolveKey(name: string): string {
    const m = /^(.+)\(([^()]+)\)$/.exec(name);
    if (!m || /^\d+$/.test(m[2]!)) return name;
    return `${m[1]}(${Math.trunc(this.loadNum(m[2]!))})`;
  }

  private store(rawName: string, value: number | string): void {
    const name = this.resolveKey(rawName);
    const picRaw = this.picMap.get(name);
    if (picRaw !== undefined) {
      try {
        const info = parsePic(picRaw);
        if (info.type === "numeric") {
          const num = typeof value === "number" ? value : parseFloat(value) || 0;
          this.storage.set(name, this.numericMode === "ieee754" ? num : truncateToPic(num, info));
          return;
        }
        // Text fields hold exactly `length` characters: cut long values, pad short ones.
        this.storage.set(name, String(value).slice(0, info.length).padEnd(info.length, " "));
        return;
      } catch {
        // Malformed PIC — fall through to raw store
      }
    }
    this.storage.set(name, value);
  }

  private loadNum(rawName: string): number {
    const v = this.storage.get(this.resolveKey(rawName)) ?? 0;
    return typeof v === "number" ? v : parseFloat(v) || 0;
  }

  private truncate(value: number, picRaw: string): number {
    try {
      return truncateToPic(value, parsePic(picRaw));
    } catch {
      return value;
    }
  }
}

// ---------------------------------------------------------------------------
// Type guards
// ---------------------------------------------------------------------------

/** Narrows `Expr | Cond | "OTHER"` to the "OTHER" sentinel. */
function isOther(match: import("./ast.ts").Expr | import("./ast.ts").Cond | "OTHER"): match is "OTHER" {
  return typeof match === "string";
}

// ---------------------------------------------------------------------------
// Comparison helpers
// ---------------------------------------------------------------------------

function numCmp(l: number, r: number, op: string): boolean {
  switch (op) {
    case "=":  return l === r;
    case "<>": return l !== r;
    case "<":  return l < r;
    case ">":  return l > r;
    case "<=": return l <= r;
    case ">=": return l >= r;
    default:   return false;
  }
}

function strCmp(a: string, b: string, op: string): boolean {
  // COBOL pads the shorter operand with spaces, so "AB   " = "AB" and a PIC X(10) of spaces = SPACES.
  const n = Math.max(a.length, b.length);
  const l = a.padEnd(n, " ");
  const r = b.padEnd(n, " ");
  switch (op) {
    case "=":  return l === r;
    case "<>": return l !== r;
    case "<":  return l < r;
    case ">":  return l > r;
    case "<=": return l <= r;
    case ">=": return l >= r;
    default:   return false;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Execute a parsed COBOL Program AST.
 *
 * @param program  The parsed Program from `parse()`.
 * @returns        DISPLAY output lines, final storage map, and optional error.
 */
/**
 * "cobol" applies PIC truncation on every numeric store (the real behaviour).
 * "ieee754" skips it, to show what a naive float port of the same program would print.
 */
export type NumericMode = "cobol" | "ieee754";

export function interpret(program: Program, options: { numericMode?: NumericMode } = {}): InterpreterResult {
  const interp = new Interpreter(program, options.numericMode ?? "cobol");
  return interp.run();
}
