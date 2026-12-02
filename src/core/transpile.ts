/**
 * COBOL-to-JavaScript Transpiler (Requirement 6).
 *
 * Converts a parsed COBOL Program AST into readable modern JavaScript source
 * text for display and copying:
 *   - Small `pic()` numeric-truncation helper emitted at the top.
 *   - `storage` object initialised from WORKING-STORAGE data items.
 *   - One JavaScript function per COBOL paragraph (`-` converted to `_`).
 *   - Numeric PIC fields wrapped in `pic(..., "...")` on every assignment.
 *
 * Pure TypeScript — no DOM/React imports, never uses eval or new Function.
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
// Identifier conversion
// ---------------------------------------------------------------------------

/**
 * Convert a COBOL identifier (e.g. `WS-TOTAL`, `MAIN-PARA`) to a valid
 * JavaScript identifier by replacing hyphens with underscores.
 */
export function toJsName(cobolName: string): string {
  const cleaned = cobolName.replace(/-/g, "_");
  if (/^[0-9]/.test(cleaned)) {
    return `_${cleaned}`;
  }
  return cleaned;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const INDENT = "  ";

function indent(level: number): string {
  return INDENT.repeat(level);
}

/**
 * Emit the runtime `pic()` helper placed at the top of generated JS output.
 * Mirrors COBOL numeric truncation semantics (Requirement 7.3):
 * drops sign for unsigned PICs, chops decimal digits to scale, and keeps
 * the rightmost `length - scale` integer digits.
 */
const RUNTIME = [
  "// ---- COBOL runtime rules (helpers are hoisted, so they can live down here) ----",
  "",
  "// Numeric store: chop (never round) to the PIC's decimals, keep only its low-order digits.",
  "function pic(value, format) {",
  '  const raw = String(format).trim().toUpperCase();',
  '  const signed = raw.startsWith("S");',
  '  const [intSpec = "", decSpec = ""] = (signed ? raw.slice(1) : raw).split("V");',
  "  const count9 = (s) => [...s.matchAll(/9(?:\\((\\d+)\\))?/g)].reduce((n, m) => n + (m[1] ? Number(m[1]) : 1), 0);",
  "  const intDigits = count9(intSpec);",
  "  const scale = count9(decSpec);",
  "  const num = Number(value) || 0;",
  '  const [intStr, decStr = ""] = plainDigits(Math.abs(num)).split(".");',
  "  const keptInt = intStr.slice(-intDigits) || \"0\";",
  '  const keptDec = decStr.slice(0, scale).padEnd(scale, "0");',
  "  const result = Number(scale > 0 ? `${keptInt}.${keptDec}` : keptInt);",
  "  return signed && num < 0 ? -result : result;",
  "}",
  "",
  "// Text store: a PIC X(n) field holds exactly n characters.",
  "function text(value, length) {",
  '  return String(value).slice(0, length).padEnd(length, " ");',
  "}",
  "",
  "// COBOL compares text after padding the shorter side with spaces.",
  "function same(a, b) {",
  '  return typeof a === "number" && typeof b === "number" ? a === b : String(a).trimEnd() === String(b).trimEnd();',
  "}",
  "",
  "// 1e-7 -> \"0.0000001\", so digit chopping never sees exponent notation.",
  "function plainDigits(n) {",
  "  const s = String(n);",
  "  if (!/e/i.test(s)) return s;",
  "  const [mantissa, exp] = s.split(/e/i);",
  '  const [i, d = ""] = mantissa.split(".");',
  "  const digits = i + d;",
  "  const point = i.length + Number(exp);",
  '  if (point <= 0) return "0." + "0".repeat(-point) + digits;',
  '  if (point >= digits.length) return digits + "0".repeat(point - digits.length);',
  '  return digits.slice(0, point) + "." + digits.slice(point);',
  "}",
].join("\n");

// ---------------------------------------------------------------------------
// Storage metadata collection
// ---------------------------------------------------------------------------

interface StorageEntry {
  jsName: string;
  initJs: string;
}

function defaultLiteral(item: DataItem): string {
  const pic = item.pic;
  if (pic) {
    if (pic.kind === "numeric") {
      const v = typeof item.value === "number" ? item.value : 0;
      return String(v);
    }
    const v = typeof item.value === "string" ? item.value : "";
    return JSON.stringify(v.slice(0, pic.length).padEnd(pic.length, " "));
  }
  return JSON.stringify(item.value ?? 0);
}

function collectDataItems(
  items: DataItem[],
  entries: StorageEntry[],
  picMap: Map<string, Pic>,
  inheritedOccurs?: number
): void {
  for (const item of items) {
    const effectiveOccurs =
      item.occurs && item.occurs > 1 ? item.occurs : inheritedOccurs;

    if (item.children.length > 0) {
      collectDataItems(item.children, entries, picMap, effectiveOccurs);
      continue;
    }

    if (item.pic) {
      picMap.set(item.name.toUpperCase(), item.pic);
    }

    const lit = defaultLiteral(item);
    // FILLER can repeat; number the copies so the storage object keeps every one.
    const fillers = entries.filter((e) => /^FILLER(_\d+)?$/.test(e.jsName)).length;
    const jsName = /^FILLER$/i.test(item.name) ? `FILLER_${fillers + 1}` : toJsName(item.name);

    if (effectiveOccurs && effectiveOccurs > 1) {
      const elems = Array.from({ length: effectiveOccurs }, () => lit).join(", ");
      entries.push({ jsName, initJs: `[${elems}]` });
    } else {
      entries.push({ jsName, initJs: lit });
    }
  }
}

function emitStorage(entries: StorageEntry[]): string {
  if (entries.length === 0) {
    return "const storage = {};";
  }
  const lines = ["const storage = {"];
  for (const entry of entries) {
    lines.push(`${INDENT}${entry.jsName}: ${entry.initJs},`);
  }
  lines.push("};");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Expressions & Conditions
// ---------------------------------------------------------------------------

function emitExpr(expr: Expr): string {
  switch (expr.kind) {
    case "Num":
      return String(expr.value);
    case "Str":
      return JSON.stringify(expr.value);
    case "Ref": {
      const prop = toJsName(expr.name);
      if (expr.index !== undefined) {
        if (expr.index.kind === "Num") {
          return `storage.${prop}[${Math.trunc(expr.index.value) - 1}]`;
        }
        return `storage.${prop}[${emitExpr(expr.index)} - 1]`;
      }
      return `storage.${prop}`;
    }
    case "Bin": {
      const left =
        expr.left.kind === "Bin" ? `(${emitExpr(expr.left)})` : emitExpr(expr.left);
      const right =
        expr.right.kind === "Bin" ? `(${emitExpr(expr.right)})` : emitExpr(expr.right);
      return `${left} ${expr.op} ${right}`;
    }
  }
}

function mapRelOp(op: "=" | "<>" | "<" | ">" | "<=" | ">="): string {
  switch (op) {
    case "=":  return "===";
    case "<>": return "!==";
    case "<":  return "<";
    case ">":  return ">";
    case "<=": return "<=";
    case ">=": return ">=";
  }
}

function emitCond(cond: Cond): string {
  switch (cond.kind) {
    case "Cmp":
      if (cond.op === "=") return `same(${emitExpr(cond.left)}, ${emitExpr(cond.right)})`;
      if (cond.op === "<>") return `!same(${emitExpr(cond.left)}, ${emitExpr(cond.right)})`;
      return `${emitExpr(cond.left)} ${mapRelOp(cond.op)} ${emitExpr(cond.right)}`;
    case "And": {
      const l = cond.left.kind === "Or" ? `(${emitCond(cond.left)})` : emitCond(cond.left);
      const r = cond.right.kind === "Or" ? `(${emitCond(cond.right)})` : emitCond(cond.right);
      return `${l} && ${r}`;
    }
    case "Or":
      return `${emitCond(cond.left)} || ${emitCond(cond.right)}`;
    case "Not":
      return `!(${emitCond(cond.inner)})`;
  }
}

function isCondNode(match: Expr | Cond | "OTHER"): match is Cond {
  if (typeof match === "string") return false;
  return (
    match.kind === "Cmp" ||
    match.kind === "And" ||
    match.kind === "Or" ||
    match.kind === "Not"
  );
}

// ---------------------------------------------------------------------------
// Assignment helper (applies pic() for numeric PIC targets)
// ---------------------------------------------------------------------------

/**
 * Emit a storage assignment for a COBOL target name (possibly constant-subscripted
 * such as `WS-ARR(2)`), wrapping the RHS in `pic(..., "...")` when the target
 * has a numeric PIC clause.
 */
/** `WS-ARR(2)` -> storage.WS_ARR[1]; `WS-ARR(WS-I)` -> storage.WS_ARR[storage.WS_I - 1]. */
function targetRef(target: string): { base: string; js: string } {
  const sub = /^([A-Z0-9-]+)\(([A-Z0-9-]+)\)$/i.exec(target);
  if (!sub) return { base: target.toUpperCase(), js: `storage.${toJsName(target)}` };
  const base = sub[1]!.toUpperCase();
  const index = /^\d+$/.test(sub[2]!) ? String(Number(sub[2]) - 1) : `storage.${toJsName(sub[2]!)} - 1`;
  return { base, js: `storage.${toJsName(base)}[${index}]` };
}

function emitAssign(
  target: string,
  valueJs: string,
  picMap: Map<string, Pic>
): string {
  const { base, js } = targetRef(target);
  const pic = picMap.get(base);
  if (pic?.kind === "numeric") return `${js} = pic(${valueJs}, ${JSON.stringify(pic.raw)});`;
  if (pic) return `${js} = text(${valueJs}, ${pic.length});`;
  return `${js} = ${valueJs};`;
}

// ---------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------

interface EmitContext {
  picMap: Map<string, Pic>;
  loopDepth: number;
}

function emitStmts(stmts: Stmt[], level: number, ctx: EmitContext): string[] {
  const lines: string[] = [];
  for (const stmt of stmts) {
    lines.push(...emitStmt(stmt, level, ctx));
  }
  return lines;
}

function emitStmt(stmt: Stmt, level: number, ctx: EmitContext): string[] {
  const ind = indent(level);

  switch (stmt.kind) {
    case "Move": {
      const rhs = emitExpr(stmt.from);
      return stmt.to.map((dst) => `${ind}${emitAssign(dst, rhs, ctx.picMap)}`);
    }

    case "Arith": {
      const dest = stmt.giving ?? stmt.target;
      const targetJs = targetRef(stmt.target).js;
      const opsJs = stmt.operands.map(emitExpr);
      let rhs: string;

      switch (stmt.op) {
        case "ADD": {
          const sum = opsJs.length > 0 ? opsJs.join(" + ") : "0";
          rhs = `${targetJs} + ${sum}`;
          break;
        }
        case "SUBTRACT": {
          const sub =
            opsJs.length > 1
              ? `(${opsJs.join(" + ")})`
              : (opsJs[0] ?? "0");
          rhs = `${targetJs} - ${sub}`;
          break;
        }
        case "MULTIPLY": {
          rhs =
            opsJs.length >= 2
              ? `${opsJs[0]} * ${opsJs[1]}`
              : `${targetJs} * ${opsJs[0] ?? "1"}`;
          break;
        }
        case "DIVIDE": {
          const divisor = opsJs[0] ?? "1";
          const dividend = opsJs.length >= 2 ? opsJs[1]! : targetJs;
          rhs = `(${divisor}) === 0 ? 0 : (${dividend}) / (${divisor})`;
          break;
        }
      }

      return [`${ind}${emitAssign(dest, rhs, ctx.picMap)}`];
    }

    case "Compute":
      return [`${ind}${emitAssign(stmt.target, emitExpr(stmt.expr), ctx.picMap)}`];

    case "If": {
      const lines: string[] = [`${ind}if (${emitCond(stmt.cond)}) {`];
      lines.push(...emitStmts(stmt.then, level + 1, ctx));
      if (stmt.else.length > 0) {
        lines.push(`${ind}} else {`);
        lines.push(...emitStmts(stmt.else, level + 1, ctx));
      }
      lines.push(`${ind}}`);
      return lines;
    }

    case "Evaluate":
      return emitEvaluate(stmt.subject, stmt.whens, level, ctx);

    case "Perform":
      return emitPerform(stmt, level, ctx);

    case "Display": {
      if (stmt.items.length === 0) {
        return [`${ind}console.log("");`];
      }
      if (stmt.items.length === 1) {
        return [`${ind}console.log(${emitExpr(stmt.items[0]!)});`];
      }
      const parts = stmt.items.map(emitExpr).join(", ");
      return [`${ind}console.log([${parts}].join(""));`];
    }

    case "Stop":
      return [`${ind}throw STOP_RUN;`];

    case "GoBack":
      return [`${ind}throw STOP_RUN; // GOBACK`];

    case "Entombed":
      return [`${ind}// ENTOMBED (unsupported): ${stmt.text}`];
  }
}

function emitEvaluate(
  subject: Expr | "TRUE",
  whens: WhenClause[],
  level: number,
  ctx: EmitContext
): string[] {
  const ind = indent(level);
  if (whens.length === 0) return [];

  // Both EVALUATE forms become an if / else-if chain; subject matches use COBOL
  // comparison (same()), which a JS switch's strict === cannot express for padded text.
  const subjectJs = subject === "TRUE" ? null : emitExpr(subject);
  const lines: string[] = [];
  for (let i = 0; i < whens.length; i++) {
    const when = whens[i]!;
    if (when.match === "OTHER") {
      if (i === 0) {
        lines.push(`${ind}{`);
      } else {
        lines.push(`${ind}} else {`);
      }
    } else {
      const condJs = isCondNode(when.match)
        ? emitCond(when.match)
        : subjectJs !== null
          ? `same(${subjectJs}, ${emitExpr(when.match)})`
          : `Boolean(${emitExpr(when.match)})`;
      const kw = i === 0 ? "if" : "} else if";
      lines.push(`${ind}${kw} (${condJs}) {`);
    }
    lines.push(...emitStmts(when.body, level + 1, ctx));
  }
  lines.push(`${ind}}`);
  return lines;
}

function emitPerformBody(
  stmt: Extract<Stmt, { kind: "Perform" }>,
  level: number,
  ctx: EmitContext
): string[] {
  if (stmt.body && stmt.body.length > 0) {
    return emitStmts(stmt.body, level, ctx);
  }
  if (stmt.target) {
    return [`${indent(level)}${toJsName(stmt.target)}();`];
  }
  return [];
}

function emitPerform(
  stmt: Extract<Stmt, { kind: "Perform" }>,
  level: number,
  ctx: EmitContext
): string[] {
  const ind = indent(level);

  if (stmt.varying) {
    const v = stmt.varying;
    const varJs = `storage.${toJsName(v.name)}`;
    const condJs = stmt.until ? emitCond(stmt.until) : "true";
    const lines: string[] = [];
    lines.push(`${ind}${emitAssign(v.name, emitExpr(v.from), ctx.picMap)}`);
    lines.push(`${ind}while (!(${condJs})) {`);
    lines.push(...emitPerformBody(stmt, level + 1, ctx));
    lines.push(
      `${indent(level + 1)}${emitAssign(v.name, `${varJs} + ${emitExpr(v.by)}`, ctx.picMap)}`
    );
    lines.push(`${ind}}`);
    return lines;
  }

  if (stmt.until) {
    const lines: string[] = [`${ind}while (!(${emitCond(stmt.until)})) {`];
    lines.push(...emitPerformBody(stmt, level + 1, ctx));
    lines.push(`${ind}}`);
    return lines;
  }

  if (stmt.times) {
    const loopVar = ctx.loopDepth === 0 ? "_i" : `_i${ctx.loopDepth}`;
    const innerCtx: EmitContext = { ...ctx, loopDepth: ctx.loopDepth + 1 };
    const lines: string[] = [
      `${ind}for (let ${loopVar} = 0; ${loopVar} < ${emitExpr(stmt.times)}; ${loopVar}++) {`,
    ];
    lines.push(...emitPerformBody(stmt, level + 1, innerCtx));
    lines.push(`${ind}}`);
    return lines;
  }

  if (stmt.body && stmt.body.length > 0) {
    const lines: string[] = [`${ind}{`];
    lines.push(...emitStmts(stmt.body, level + 1, ctx));
    lines.push(`${ind}}`);
    return lines;
  }

  if (stmt.target) {
    return [`${ind}${toJsName(stmt.target)}();`];
  }

  return [];
}

// ---------------------------------------------------------------------------
// Paragraph & Program
// ---------------------------------------------------------------------------

function emitParagraph(para: Paragraph, ctx: EmitContext): string {
  const fnName = toJsName(para.name);
  const lines: string[] = [`function ${fnName}() {`];
  lines.push(...emitStmts(para.body, 1, ctx));
  lines.push("}");
  return lines.join("\n");
}

/**
 * Transpile a parsed COBOL Program AST into readable modern JavaScript text.
 */
export function transpile(program: Program): string {
  const entries: StorageEntry[] = [];
  const picMap = new Map<string, Pic>();
  collectDataItems(program.data, entries, picMap);

  const ctx: EmitContext = { picMap, loopDepth: 0 };
  const names = program.paragraphs.map((p) => toJsName(p.name));
  const sections: string[] = [
    `// ${program.id}, resurrected from COBOL. Every numeric store keeps its PIC size.`,
    'const STOP_RUN = Symbol("STOP RUN");',
    "",
    emitStorage(entries),
  ];

  for (const para of program.paragraphs) {
    sections.push("");
    sections.push(emitParagraph(para, ctx));
  }

  sections.push(
    "",
    "// Like COBOL, start at the first paragraph and fall through to the next until STOP RUN.",
    "try {",
    `  for (const paragraph of [${names.join(", ")}]) paragraph();`,
    "} catch (signal) {",
    "  if (signal !== STOP_RUN) throw signal;",
    "}",
    "",
    RUNTIME,
  );

  return sections.join("\n") + "\n";
}
