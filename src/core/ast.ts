/**
 * AST type definitions for the COBOL Resurrection Lab.
 *
 * All nodes use discriminated unions on the `kind` field.
 * Every node that maps to source text carries a `line` number (1-based).
 */

// ---------------------------------------------------------------------------
// PIC descriptor (mirrors PicInfo from pic.ts but embedded in the AST)
// ---------------------------------------------------------------------------

/** The decoded shape of a COBOL PIC clause, stored on DataItem nodes. */
export interface Pic {
  kind: "numeric" | "alphanumeric" | "alphabetic";
  /** Total storage positions (integer digits + decimal digits, or character count). */
  length: number;
  /** Decimal digit positions (0 for non-numeric or integer-only). */
  scale: number;
  signed: boolean;
  /** Original raw PIC string, e.g. "S9(5)V99". */
  raw: string;
}

// ---------------------------------------------------------------------------
// Data items
// ---------------------------------------------------------------------------

/**
 * A single data item from the DATA DIVISION (WORKING-STORAGE SECTION).
 *
 * Level 01-49: elementary or group.
 * Level 77:    elementary standalone.
 * Children populate only for group items (items with no PIC themselves).
 */
export interface DataItem {
  level: number;
  name: string;
  /** Absent on group items. */
  pic?: Pic;
  /** Initial VALUE clause — string for alphanumeric fields, number for numeric. */
  value?: string | number;
  /** OCCURS n TIMES — number of repetitions. */
  occurs?: number;
  /** Child items for group items. Empty array for elementary items. */
  children: DataItem[];
  line: number;
}

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------

export type Expr =
  | { kind: "Num"; value: number }
  | { kind: "Str"; value: string }
  | { kind: "Ref"; name: string; index?: Expr }
  | { kind: "Bin"; op: "+" | "-" | "*" | "/"; left: Expr; right: Expr };

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

export type Cond =
  | { kind: "Cmp"; op: "=" | "<>" | "<" | ">" | "<=" | ">="; left: Expr; right: Expr }
  | { kind: "And" | "Or"; left: Cond; right: Cond }
  | { kind: "Not"; inner: Cond };

// ---------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------

/** A WHEN clause inside an EVALUATE statement. */
export interface WhenClause {
  /** An expression, a condition, or the literal string "OTHER". */
  match: Expr | Cond | "OTHER";
  body: Stmt[];
}

/** PERFORM VARYING variable binding. */
export interface VaryingClause {
  name: string;
  from: Expr;
  by: Expr;
}

export type Stmt =
  | { kind: "Move";     from: Expr; to: string[];                                          line: number }
  | { kind: "Arith";   op: "ADD" | "SUBTRACT" | "MULTIPLY" | "DIVIDE";
                        operands: Expr[]; target: string; giving?: string;                  line: number }
  | { kind: "Compute"; target: string; expr: Expr;                                         line: number }
  | { kind: "If";      cond: Cond; then: Stmt[]; else: Stmt[];                             line: number }
  | { kind: "Evaluate"; subject: Expr | "TRUE"; whens: WhenClause[];                       line: number }
  | { kind: "Perform"; target?: string; times?: Expr; until?: Cond;
                        varying?: VaryingClause; body?: Stmt[];                             line: number }
  | { kind: "Display"; items: Expr[];                                                       line: number }
  | { kind: "Stop";                                                                         line: number }
  | { kind: "GoBack";                                                                       line: number }
  | { kind: "Entombed"; text: string;                                                       line: number };

// ---------------------------------------------------------------------------
// Paragraphs
// ---------------------------------------------------------------------------

export interface Paragraph {
  name: string;
  body: Stmt[];
  line: number;
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

export type DiagnosticLevel = "error" | "warning";

export interface Diagnostic {
  level: DiagnosticLevel;
  message: string;
  line: number;
}

// ---------------------------------------------------------------------------
// Program (root node)
// ---------------------------------------------------------------------------

export interface Program {
  /** PROGRAM-ID value. */
  id: string;
  data: DataItem[];
  paragraphs: Paragraph[];
  diagnostics: Diagnostic[];
}
