/**
 * COBOL Parser
 *
 * Consumes a Token[] from the lexer and produces a Program AST.
 * Guarantees:
 *   - Never throws to the caller.
 *   - Unsupported statements become Entombed nodes with the offending text.
 *   - Syntax errors are recorded in Program.diagnostics with line numbers.
 *
 * Supported subset (Requirement 2.3):
 *   MOVE, ADD, SUBTRACT, MULTIPLY, DIVIDE (GIVING), COMPUTE,
 *   IF/ELSE/END-IF, EVALUATE/WHEN/WHEN OTHER/END-EVALUATE,
 *   PERFORM (paragraph / n TIMES / UNTIL / VARYING … END-PERFORM),
 *   DISPLAY, STOP RUN, GOBACK.
 */

import type { Token, TokenKind } from "./lexer.ts";
import type {
  Cond,
  DataItem,
  Diagnostic,
  Expr,
  Paragraph,
  Pic,
  Program,
  Stmt,
  VaryingClause,
  WhenClause,
} from "./ast.ts";
import { parsePic } from "./pic.ts";

// ---------------------------------------------------------------------------
// Token cursor
// ---------------------------------------------------------------------------

class Cursor {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  peek(): Token {
    return this.tokens[this.pos] ?? { kind: "EOF", value: "", line: 0, col: 0 };
  }

  peekKind(): TokenKind {
    return this.peek().kind;
  }

  peekKindAt(offset: number): TokenKind {
    return this.tokens[this.pos + offset]?.kind ?? "EOF";
  }

  peekValueAt(offset: number): string {
    return this.tokens[this.pos + offset]?.value.toUpperCase() ?? "";
  }

  peekValue(): string {
    return this.peek().value;
  }

  /** Look ahead by `n` positions (0 = current). */
  lookAhead(n: number): Token {
    return (
      this.tokens[this.pos + n] ?? { kind: "EOF", value: "", line: 0, col: 0 }
    );
  }

  advance(): Token {
    const t = this.peek();
    if (t.kind !== "EOF") this.pos++;
    return t;
  }

  currentLine(): number {
    return this.peek().line;
  }

  /** Save the current position for speculative parsing. */
  save(): number {
    return this.pos;
  }

  /** Restore a previously saved position. */
  restore(savedPos: number): void {
    this.pos = savedPos;
  }

  /** Consume a WORD token with the given value (case-insensitive). Returns it or undefined. */
  eat(value: string): Token | undefined {
    const t = this.peek();
    if (t.kind === "WORD" && t.value === value.toUpperCase()) {
      this.advance();
      return t;
    }
    return undefined;
  }

  /** Consume any WORD token matching any of the given values. */
  eatAny(...values: string[]): Token | undefined {
    const t = this.peek();
    if (t.kind === "WORD" && values.some((v) => v.toUpperCase() === t.value)) {
      this.advance();
      return t;
    }
    return undefined;
  }

  /** Consume a token of the given kind. Returns it or undefined. */
  eatKind(kind: TokenKind): Token | undefined {
    const t = this.peek();
    if (t.kind === kind) {
      this.advance();
      return t;
    }
    return undefined;
  }

  isWord(value: string): boolean {
    const t = this.peek();
    return t.kind === "WORD" && t.value === value.toUpperCase();
  }

  isAnyWord(...values: string[]): boolean {
    const t = this.peek();
    return t.kind === "WORD" && values.some((v) => v.toUpperCase() === t.value);
  }

  /** Consume tokens up to and including the next PERIOD. */
  skipToNextPeriod(): void {
    while (this.peekKind() !== "PERIOD" && this.peekKind() !== "EOF") {
      this.advance();
    }
    this.eatKind("PERIOD");
  }

  /** Consume tokens up to and including the token before the given WORD (or EOF). */
  skipUntilWord(...words: string[]): void {
    while (
      this.peekKind() !== "EOF" &&
      !this.isAnyWord(...words)
    ) {
      this.advance();
    }
  }
}

// ---------------------------------------------------------------------------
// Parser state
// ---------------------------------------------------------------------------

class Parser {
  private readonly diagnostics: Diagnostic[] = [];

  constructor(private readonly cur: Cursor) {}

  error(message: string, line?: number): void {
    this.diagnostics.push({
      level: "error",
      message,
      line: line ?? this.cur.currentLine(),
    });
  }

  warn(message: string, line?: number): void {
    this.diagnostics.push({
      level: "warning",
      message,
      line: line ?? this.cur.currentLine(),
    });
  }

  // -------------------------------------------------------------------------
  // Top-level
  // -------------------------------------------------------------------------

  parse(): Program {
    const id = this.parseIdentificationDivision();
    this.skipEnvironmentDivision();
    const data = this.parseDataDivision();
    const paragraphs = this.parseProcedureDivision();

    return {
      id,
      data,
      paragraphs,
      diagnostics: this.diagnostics,
    };
  }

  // -------------------------------------------------------------------------
  // IDENTIFICATION DIVISION
  // -------------------------------------------------------------------------

  private parseIdentificationDivision(): string {
    // Optional keyword
    this.cur.eat("IDENTIFICATION");
    this.cur.eat("DIVISION");
    this.cur.eatKind("PERIOD");

    // PROGRAM-ID. name.
    if (this.cur.eat("PROGRAM-ID")) {
      this.cur.eatKind("PERIOD");
      const nameTok = this.cur.eatKind("WORD");
      this.cur.eatKind("PERIOD");
      if (nameTok) return nameTok.value;
    }
    return "UNKNOWN";
  }

  // -------------------------------------------------------------------------
  // ENVIRONMENT DIVISION — skip entirely
  // -------------------------------------------------------------------------

  private skipEnvironmentDivision(): void {
    if (!this.cur.isWord("ENVIRONMENT")) return;
    // Skip until DATA DIVISION or PROCEDURE DIVISION or EOF
    while (
      !this.cur.isAnyWord("DATA", "PROCEDURE") &&
      this.cur.peekKind() !== "EOF"
    ) {
      this.cur.advance();
    }
  }

  // -------------------------------------------------------------------------
  // DATA DIVISION
  // -------------------------------------------------------------------------

  private parseDataDivision(): DataItem[] {
    if (!this.cur.eat("DATA")) return [];
    this.cur.eat("DIVISION");
    this.cur.eatKind("PERIOD");

    // Skip to WORKING-STORAGE SECTION or PROCEDURE DIVISION
    while (
      !this.cur.isAnyWord("WORKING-STORAGE", "PROCEDURE") &&
      this.cur.peekKind() !== "EOF"
    ) {
      this.cur.advance();
    }

    if (!this.cur.eat("WORKING-STORAGE")) return [];
    this.cur.eat("SECTION");
    this.cur.eatKind("PERIOD");

    const items: DataItem[] = [];
    while (!this.cur.isAnyWord("PROCEDURE") && this.cur.peekKind() !== "EOF") {
      const item = this.tryParseDataItem();
      if (item) {
        items.push(item);
      } else {
        // Skip a bad token to avoid infinite loop
        if (this.cur.peekKind() !== "EOF") this.cur.advance();
      }
    }

    // Nest items into a tree by level number
    return nestDataItems(items);
  }

  /** Parse a single flat data item declaration. Returns undefined on failure. */
  private tryParseDataItem(): DataItem | undefined {
    const line = this.cur.currentLine();

    const levelTok = this.cur.eatKind("NUMBER");
    if (!levelTok) return undefined;
    const level = parseInt(levelTok.value, 10);
    if (isNaN(level) || level < 1 || level > 88) return undefined;

    // FILLER or name
    let name: string;
    const nameTok = this.cur.eatKind("WORD");
    if (!nameTok) {
      this.error(`Expected data item name after level ${level}`, line);
      this.cur.skipToNextPeriod();
      return undefined;
    }
    name = nameTok.value === "FILLER" ? "FILLER" : nameTok.value;

    let pic: Pic | undefined;
    let value: string | number | undefined;
    let occurs: number | undefined;

    // Parse clauses until PERIOD
    while (
      this.cur.peekKind() !== "PERIOD" &&
      this.cur.peekKind() !== "EOF"
    ) {
      if (this.cur.isAnyWord("PIC", "PICTURE")) {
        this.cur.advance(); // consume PIC/PICTURE
        this.cur.eat("IS"); // optional IS
        pic = this.parsePicClause(line);
      } else if (this.cur.isWord("VALUE")) {
        this.cur.advance();
        this.cur.eat("IS"); // optional IS
        value = this.parseValueLiteral();
      } else if (this.cur.isWord("OCCURS")) {
        this.cur.advance();
        const countTok = this.cur.eatKind("NUMBER");
        occurs = countTok ? parseInt(countTok.value, 10) : undefined;
        this.cur.eat("TIMES");
      } else if (this.cur.isAnyWord("REDEFINES", "RENAMES", "USAGE", "COMP", "COMPUTATIONAL", "BINARY", "PACKED-DECIMAL", "SYNC", "SYNCHRONIZED", "JUSTIFIED", "JUST")) {
        // Silently skip unsupported clauses
        this.cur.advance();
      } else {
        // Unknown token in data clause — skip it
        this.cur.advance();
      }
    }

    this.cur.eatKind("PERIOD");

    return {
      level,
      name,
      pic,
      value,
      occurs,
      children: [],
      line,
    };
  }

  private parsePicClause(line: number): Pic | undefined {
    // The PIC string may be a single WORD token like "9(5)V99" or "X(10)"
    // or it may span multiple tokens when the lexer splits it:
    //   "S9(5)V99" → WORD "S9", LPAREN, NUMBER "5", RPAREN, WORD "V99"
    // We reassemble the raw string token-by-token and then call parsePic.
    let raw = "";

    // Track whether we are inside a parenthesised repetition count so we know
    // whether a following WORD is still part of the PIC clause.
    let insideParen = false;

    while (this.cur.peekKind() !== "PERIOD" && this.cur.peekKind() !== "EOF") {
      const k = this.cur.peekKind();
      const v = this.cur.peekValue();

      if (k === "WORD") {
        // Stop if this word is a data-division clause keyword.
        if (isDataClauseKeyword(v)) break;
        // After closing a paren the next WORD continues the PIC only when it
        // looks like a PIC continuation (e.g. "V99", "V9", "9").
        if (!insideParen && raw.length > 0 && !isPicWord(v)) break;
        raw += v;
        this.cur.advance();
        insideParen = false;
      } else if (k === "LPAREN") {
        raw += "(";
        this.cur.advance();
        insideParen = true;
      } else if (k === "RPAREN") {
        raw += ")";
        this.cur.advance();
        insideParen = false;
        // Do NOT break here — a WORD like "V99" may follow the closing paren.
      } else if (k === "NUMBER") {
        raw += v;
        this.cur.advance();
      } else {
        break;
      }
    }

    if (!raw) {
      this.error("Expected PIC clause string", line);
      return undefined;
    }

    try {
      const info = parsePic(raw);
      return {
        kind: info.type === "alphabetic" ? "alphabetic" : info.type,
        length: info.length,
        scale: info.scale,
        signed: info.signed,
        raw,
      };
    } catch {
      this.error(`Invalid PIC clause: "${raw}"`, line);
      return undefined;
    }
  }

  private parseValueLiteral(): string | number | undefined {
    if (this.cur.peekKind() === "NUMBER") {
      const tok = this.cur.advance();
      return parseFloat(tok.value);
    }
    if (this.cur.peekKind() === "MINUS" && this.cur.lookAhead(1).kind === "NUMBER") {
      this.cur.advance();
      const tok = this.cur.advance();
      return -parseFloat(tok.value);
    }
    if (this.cur.peekKind() === "PLUS" && this.cur.lookAhead(1).kind === "NUMBER") {
      this.cur.advance();
      const tok = this.cur.advance();
      return parseFloat(tok.value);
    }
    if (this.cur.peekKind() === "STRING") {
      return this.cur.advance().value;
    }
    if (this.cur.isAnyWord("ZERO", "ZEROS", "ZEROES")) {
      this.cur.advance();
      return 0;
    }
    if (this.cur.isAnyWord("SPACE", "SPACES")) {
      this.cur.advance();
      return " ";
    }
    if (this.cur.isAnyWord("LOW-VALUE", "LOW-VALUES", "HIGH-VALUE", "HIGH-VALUES")) {
      this.cur.advance();
      return 0;
    }
    return undefined;
  }

  // -------------------------------------------------------------------------
  // PROCEDURE DIVISION
  // -------------------------------------------------------------------------

  private parseProcedureDivision(): Paragraph[] {
    if (!this.cur.eat("PROCEDURE")) return [];
    this.cur.eat("DIVISION");
    this.cur.eatKind("PERIOD");
    // Skip USING clause if present
    if (this.cur.eat("USING")) {
      while (!this.cur.isWord("SECTION") && this.cur.peekKind() !== "PERIOD" && this.cur.peekKind() !== "EOF") {
        this.cur.advance();
      }
      this.cur.eatKind("PERIOD");
    }

    const paragraphs: Paragraph[] = [];

    while (this.cur.peekKind() !== "EOF") {
      const para = this.tryParseParagraph();
      if (para) {
        paragraphs.push(para);
      } else if (this.cur.peekKind() !== "EOF") {
        this.cur.advance(); // skip unexpected token
      }
    }

    return paragraphs;
  }

  /**
   * A paragraph starts with a WORD (paragraph name) followed by a PERIOD,
   * then zero or more statements until the next paragraph name or EOF.
   */
  private tryParseParagraph(): Paragraph | undefined {
    const line = this.cur.currentLine();

    // Look ahead: WORD followed by PERIOD (or WORD SECTION PERIOD) = paragraph/section header
    if (this.cur.peekKind() !== "WORD") return undefined;

    // Statement keywords (like GOBACK, STOP, MOVE …) followed by a PERIOD are
    // statements, not paragraph headers.  Treat them as statements so the caller
    // falls through to parseStatement().
    if (isStatementKeyword(this.cur.peekValue())) return undefined;

    // Check it is a paragraph header: next token is PERIOD
    if (this.cur.lookAhead(1).kind !== "PERIOD") {
      // Could be WORD SECTION PERIOD (section header — treat like paragraph)
      if (
        this.cur.lookAhead(1).kind === "WORD" &&
        this.cur.lookAhead(1).value === "SECTION" &&
        this.cur.lookAhead(2).kind === "PERIOD"
      ) {
        const name = this.cur.advance().value; // section name
        this.cur.advance(); // SECTION
        this.cur.eatKind("PERIOD");
        return { name, body: [], line };
      }
      return undefined;
    }

    const nameTok = this.cur.advance(); // paragraph name
    this.cur.eatKind("PERIOD"); // the period after the name

    const body: Stmt[] = [];

    while (this.cur.peekKind() !== "EOF") {
      // Stop if we see the next paragraph header (WORD then PERIOD),
      // but NOT if the WORD is a statement keyword — those are statements,
      // not paragraph names (e.g. GOBACK., END-IF., END-EVALUATE.).
      if (
        this.cur.peekKind() === "WORD" &&
        this.cur.lookAhead(1).kind === "PERIOD" &&
        !isStatementKeyword(this.cur.peekValue())
      ) {
        break;
      }
      // Also stop at section header
      if (
        this.cur.peekKind() === "WORD" &&
        this.cur.lookAhead(1).kind === "WORD" &&
        this.cur.lookAhead(1).value === "SECTION" &&
        this.cur.lookAhead(2).kind === "PERIOD"
      ) {
        break;
      }
      const posBefore = this.cur.save();
      const stmt = this.parseStatement();
      if (stmt) {
        body.push(stmt);
      } else if (this.cur.save() === posBefore && this.cur.peekKind() !== "EOF") {
        // Skip unexpected token only if parseStatement did not already advance
        this.cur.advance();
      }
    }

    return { name: nameTok.value, body, line };
  }

  // -------------------------------------------------------------------------
  // Statements
  // -------------------------------------------------------------------------

  private parseStatement(): Stmt | undefined {
    const tok = this.cur.peek();
    if (tok.kind !== "WORD") {
      // Consume stray periods
      if (tok.kind === "PERIOD") { this.cur.advance(); return undefined; }
      return undefined;
    }

    const line = tok.line;
    const word = tok.value;

    switch (word) {
      case "MOVE":     return this.parseMove(line);
      case "ADD":      return this.parseAdd(line);
      case "SUBTRACT": return this.parseSubtract(line);
      case "MULTIPLY": return this.parseMultiply(line);
      case "DIVIDE":   return this.parseDivide(line);
      case "COMPUTE":  return this.parseCompute(line);
      case "IF":       return this.parseIf(line);
      case "EVALUATE": return this.parseEvaluate(line);
      case "PERFORM":  return this.parsePerform(line);
      case "DISPLAY":  return this.parseDisplay(line);
      case "STOP":     return this.parseStop(line);
      case "GOBACK":   return this.parseGoBack(line);

      // CONTINUE and EXIT do nothing; consuming them here keeps "CONTINUE." from
      // being mistaken for a paragraph header.
      case "CONTINUE":
      case "EXIT":
        this.cur.advance();
        this.cur.eat("PROGRAM");
        this.cur.eatKind("PERIOD");
        return undefined;

      // Explicit no-ops / structural keywords consumed elsewhere
      case "END-IF":
      case "END-EVALUATE":
      case "END-PERFORM":
        // These are consumed by their parent parsers; seeing them here is a
        // structural error but we can skip to avoid getting stuck.
        this.cur.advance();
        this.error(`Unexpected ${word}`, line);
        return undefined;

      default: {
        // Unknown statement — collect tokens until period as Entombed
        return this.parseEntombed(line);
      }
    }
  }

  private collectEntombedText(): string {
    const parts: string[] = [];
    while (this.cur.peekKind() !== "PERIOD" && this.cur.peekKind() !== "EOF") {
      // Stop at a structural keyword that closes a block
      if (
        this.cur.isAnyWord(
          "END-IF", "END-EVALUATE", "END-PERFORM",
          "ELSE", "WHEN",
        )
      ) {
        break;
      }
      parts.push(this.cur.advance().value);
    }
    // Consume trailing period if present
    this.cur.eatKind("PERIOD");

    return parts.join(" ");
  }

  private parseEntombed(line: number): Stmt {
    const firstWord = this.cur.advance().value; // consume the first token (the verb)
    const rest = this.collectEntombedText();
    const text = rest ? `${firstWord} ${rest}` : firstWord;
    // Emit the diagnostic with the full text including the verb so callers can
    // find it by verb name (e.g. message.includes("CALL")).
    this.warn(`Entombed (unsupported): ${text}`, line);
    return { kind: "Entombed", text, line };
  }

  // -------------------------------------------------------------------------
  // MOVE
  // -------------------------------------------------------------------------

  private parseMove(line: number): Stmt {
    this.cur.advance(); // MOVE
    const from = this.parseExpr();
    this.cur.eat("TO");
    const to: string[] = [];
    // Destinations run until a period, EOF, or the next statement verb.
    // Subscripts are kept in the name: WS-ARR(2) or WS-ARR(WS-I).
    while (
      this.cur.peekKind() === "WORD" &&
      !isStatementKeyword(this.cur.peekValue())
    ) {
      const name = this.eatName("MOVE destination");
      if (name) to.push(name);
    }
    this.cur.eatKind("PERIOD");
    if (to.length === 0) {
      this.error("MOVE statement has no destination", line);
    }
    return { kind: "Move", from, to, line };
  }

  // -------------------------------------------------------------------------
  // ADD
  // -------------------------------------------------------------------------

  private parseAdd(line: number): Stmt {
    this.cur.advance(); // ADD
    const operands: Expr[] = [];

    // ADD x [y ...] TO target [GIVING result]
    // ADD CORRESPONDING src TO dst
    if (this.cur.isWord("CORRESPONDING") || this.cur.isWord("CORR")) {
      return this.parseEntombedWithPrefix("ADD", line);
    }

    while (
      !this.cur.isAnyWord("TO", "GIVING") &&
      this.cur.peekKind() !== "PERIOD" &&
      this.cur.peekKind() !== "EOF"
    ) {
      operands.push(this.parseSimpleExpr());
    }

    // ADD a b GIVING c  /  ADD a TO b GIVING c: c gets the sum and nothing else changes,
    // so it is the same as COMPUTE c = a + b (literals allowed on either side).
    if (this.cur.eat("TO") && !this.isGivingAhead()) {
      const target = this.eatName("ADD target") ?? "?";
      this.cur.eatKind("PERIOD");
      return { kind: "Arith", op: "ADD", operands, target, line };
    }
    if (!this.cur.isWord("GIVING")) operands.push(this.parseSimpleExpr());
    this.cur.eat("GIVING");
    const giving = this.eatName("ADD GIVING") ?? "?";
    this.cur.eatKind("PERIOD");
    const expr = operands.slice(1).reduce<Expr>((l, r) => ({ kind: "Bin", op: "+", left: l, right: r }), operands[0] ?? { kind: "Num", value: 0 });
    return { kind: "Compute", target: giving, expr, line };
  }

  // -------------------------------------------------------------------------
  // SUBTRACT
  // -------------------------------------------------------------------------

  private parseSubtract(line: number): Stmt {
    this.cur.advance(); // SUBTRACT
    const operands: Expr[] = [];

    if (this.cur.isWord("CORRESPONDING") || this.cur.isWord("CORR")) {
      return this.parseEntombedWithPrefix("SUBTRACT", line);
    }

    while (
      !this.cur.isAnyWord("FROM") &&
      this.cur.peekKind() !== "PERIOD" &&
      this.cur.peekKind() !== "EOF"
    ) {
      operands.push(this.parseSimpleExpr());
    }

    this.cur.eat("FROM");
    if (!this.isGivingAhead()) {
      const target = this.eatName("SUBTRACT target") ?? "?";
      this.cur.eatKind("PERIOD");
      return { kind: "Arith", op: "SUBTRACT", operands, target, line };
    }
    // SUBTRACT a b FROM x GIVING c  ==  COMPUTE c = x - a - b
    const from = this.parseSimpleExpr();
    this.cur.eat("GIVING");
    const giving = this.eatName("SUBTRACT GIVING") ?? "?";
    this.cur.eatKind("PERIOD");
    const expr = operands.reduce<Expr>((l, r) => ({ kind: "Bin", op: "-", left: l, right: r }), from);
    return { kind: "Compute", target: giving, expr, line };
  }

  // -------------------------------------------------------------------------
  // MULTIPLY
  // -------------------------------------------------------------------------

  private parseMultiply(line: number): Stmt {
    this.cur.advance(); // MULTIPLY
    const lhs = this.parseSimpleExpr();
    this.cur.eat("BY");
    const rhs = this.parseSimpleExpr();
    const operands = [lhs, rhs];
    let target: string;
    let giving: string | undefined;

    if (this.cur.eat("GIVING")) {
      target = this.eatName("MULTIPLY target") ?? "?";
      giving = target;
      // The first operand goes into operands; target is rhs if no GIVING
    } else {
      // MULTIPLY A BY B — result stored in B
      target = refTarget(rhs);
    }

    this.cur.eatKind("PERIOD");
    return { kind: "Arith", op: "MULTIPLY", operands, target, giving, line };
  }

  // -------------------------------------------------------------------------
  // DIVIDE
  // -------------------------------------------------------------------------

  private parseDivide(line: number): Stmt {
    this.cur.advance(); // DIVIDE
    const first = this.parseSimpleExpr();
    // Canonical AST shape for both forms: operands = [divisor, dividend].
    //   DIVIDE x INTO y [GIVING z]  -> y / x
    //   DIVIDE x BY y GIVING z      -> x / y
    let target: string;
    let giving: string | undefined;
    const operands = [first];

    if (this.cur.eat("INTO")) {
      const dividend = this.parseSimpleExpr();
      operands.push(dividend);
      if (this.cur.eat("GIVING")) {
        giving = this.eatName("DIVIDE GIVING") ?? "?";
        target = giving;
      } else {
        target = refTarget(dividend);
      }
    } else if (this.cur.eat("BY")) {
      const divisor = this.parseSimpleExpr();
      operands.unshift(divisor);
      this.cur.eat("GIVING");
      giving = this.eatName("DIVIDE GIVING") ?? "?";
      target = giving;
    } else {
      this.error("Expected INTO or BY after DIVIDE operand", line);
      target = "?";
    }

    // Skip optional REMAINDER clause
    if (this.cur.eat("REMAINDER")) {
      this.cur.eatKind("WORD"); // remainder target name
    }

    this.cur.eatKind("PERIOD");
    return { kind: "Arith", op: "DIVIDE", operands, target, giving, line };
  }

  // -------------------------------------------------------------------------
  // COMPUTE
  // -------------------------------------------------------------------------

  private parseCompute(line: number): Stmt {
    this.cur.advance(); // COMPUTE
    const target = this.eatName("COMPUTE target") ?? "?";
    // Consume = or EQUALS
    if (!this.cur.eatKind("EQUALS")) {
      this.cur.eat("EQUAL");
    }
    const expr = this.parseExpr();
    this.cur.eatKind("PERIOD");
    return { kind: "Compute", target, expr, line };
  }

  // -------------------------------------------------------------------------
  // IF
  // -------------------------------------------------------------------------

  private parseIf(line: number): Stmt {
    this.cur.advance(); // IF
    const cond = this.parseCond();
    this.cur.eat("THEN"); // optional THEN

    const then: Stmt[] = this.parseStmtList(["ELSE", "END-IF"]);

    const els: Stmt[] = [];
    if (this.cur.eat("ELSE")) {
      const elseStmts = this.parseStmtList(["END-IF"]);
      els.push(...elseStmts);
    }

    this.cur.eat("END-IF");
    this.cur.eatKind("PERIOD");

    return { kind: "If", cond, then, else: els, line };
  }

  // -------------------------------------------------------------------------
  // EVALUATE
  // -------------------------------------------------------------------------

  private parseEvaluate(line: number): Stmt {
    this.cur.advance(); // EVALUATE

    let subject: Expr | "TRUE";
    if (this.cur.eat("TRUE")) {
      subject = "TRUE";
    } else {
      subject = this.parseExpr();
    }

    const whens: WhenClause[] = [];

    while (this.cur.isWord("WHEN") && !this.cur.isWord("END-EVALUATE")) {
      this.cur.advance(); // WHEN

      let match: Expr | Cond | "OTHER";
      if (this.cur.isAnyWord("OTHER")) {
        this.cur.advance();
        match = "OTHER";
      } else if (subject === "TRUE") {
        // EVALUATE TRUE WHEN cond
        match = this.parseCond();
      } else {
        match = this.parseExpr();
      }

      const body = this.parseStmtList(["WHEN", "END-EVALUATE"]);
      whens.push({ match, body });
    }

    this.cur.eat("END-EVALUATE");
    this.cur.eatKind("PERIOD");

    return { kind: "Evaluate", subject, whens, line };
  }

  // -------------------------------------------------------------------------
  // PERFORM
  // -------------------------------------------------------------------------

  private parsePerform(line: number): Stmt {
    this.cur.advance(); // PERFORM

    // Inline perform: PERFORM ... END-PERFORM
    // Cases that trigger inline (no target paragraph) mode:
    //   1. Next token is a NUMBER  → PERFORM n TIMES … END-PERFORM
    //   2. Next word is UNTIL      → PERFORM UNTIL cond … END-PERFORM
    //   3. Next word is VARYING    → PERFORM VARYING … END-PERFORM
    //   4. Next word is a statement keyword (e.g. MOVE, ADD …) — body first
    const nextKind = this.cur.peekKind();
    const nextVal  = nextKind === "WORD" ? this.cur.peekValue() : "";
    const isInline =
      nextKind === "NUMBER" ||
      (nextKind === "WORD" &&
        (isStatementKeyword(nextVal) || nextVal === "UNTIL" || nextVal === "VARYING"));

    if (isInline) {
      if (nextKind === "NUMBER") {
        // PERFORM n TIMES … END-PERFORM
        const timesExpr = this.parseSimpleExpr();
        this.cur.eat("TIMES");
        const body = this.parseStmtList(["END-PERFORM"]);
        this.cur.eat("END-PERFORM");
        this.cur.eatKind("PERIOD");
        return { kind: "Perform", times: timesExpr, body, line };
      }
      // PERFORM (no target) UNTIL/VARYING … END-PERFORM
      const { until, varying } = this.parsePerformClauses();
      const body = this.parseStmtList(["END-PERFORM"]);
      this.cur.eat("END-PERFORM");
      this.cur.eatKind("PERIOD");
      return { kind: "Perform", until, varying, body, line };
    }

    // Named target
    if (this.cur.peekKind() !== "WORD") {
      this.error("Expected paragraph name after PERFORM", line);
      this.cur.eatKind("PERIOD");
      return { kind: "Perform", line };
    }

    // Possibly PERFORM para THROUGH/THRU para2 (entomb that for now — just take first name)
    const target = this.cur.advance().value;

    // PERFORM para THROUGH/THRU para2
    if (this.cur.isAnyWord("THROUGH", "THRU")) {
      this.cur.advance();
      const thruTarget = this.cur.eatKind("WORD")?.value ?? "?";
      this.warn(`PERFORM ${target} THRU ${thruTarget} — THRU treated as single PERFORM`, line);
    }

    // PERFORM para n TIMES — where n is a number literal
    if (this.cur.peekKind() === "NUMBER") {
      const timesExpr = this.parseSimpleExpr();
      this.cur.eat("TIMES");
      this.cur.eatKind("PERIOD");
      return { kind: "Perform", target, times: timesExpr, line };
    }

    // PERFORM para name TIMES — where n is a variable name
    if (
      this.cur.peekKind() === "WORD" &&
      !isStatementKeyword(this.cur.peekValue()) &&
      !isPerformClauseKeyword(this.cur.peekValue()) &&
      this.cur.lookAhead(1).value === "TIMES"
    ) {
      const timesExpr = this.parseSimpleExpr();
      this.cur.eat("TIMES");
      this.cur.eatKind("PERIOD");
      return { kind: "Perform", target, times: timesExpr, line };
    }

    const { until, varying } = this.parsePerformClauses();

    // Named-target PERFORM (with or without UNTIL/VARYING) is always out-of-line.
    if (until || varying) {
      this.cur.eatKind("PERIOD");
      return { kind: "Perform", target, until, varying, line };
    }

    this.cur.eatKind("PERIOD");
    return { kind: "Perform", target, line };
  }

  private parsePerformClauses(): { until?: Cond; varying?: VaryingClause } {
    let until: Cond | undefined;
    let varying: VaryingClause | undefined;

    if (this.cur.eat("WITH")) {
      this.cur.eat("TEST");
      this.cur.eatAny("BEFORE", "AFTER");
    }

    if (this.cur.eat("VARYING")) {
      const name = this.cur.eatKind("WORD")?.value ?? "?";
      this.cur.eat("FROM");
      const from = this.parseSimpleExpr();
      this.cur.eat("BY");
      const by = this.parseSimpleExpr();
      varying = { name, from, by };
      this.cur.eat("UNTIL");
      until = this.parseCond();
    } else if (this.cur.eat("UNTIL")) {
      until = this.parseCond();
    }

    return { until, varying };
  }

  // -------------------------------------------------------------------------
  // DISPLAY
  // -------------------------------------------------------------------------

  private parseDisplay(line: number): Stmt {
    this.cur.advance(); // DISPLAY
    const items: Expr[] = [];

    while (
      this.cur.peekKind() !== "PERIOD" &&
      this.cur.peekKind() !== "EOF" &&
      !isStatementKeyword(this.cur.peekValue())
    ) {
      // Check for UPON / NO ADVANCING clauses
      if (this.cur.isAnyWord("UPON", "WITH", "NO")) {
        // Skip UPON CONSOLE / NO ADVANCING
        while (
          this.cur.peekKind() !== "PERIOD" &&
          this.cur.peekKind() !== "EOF"
        ) {
          this.cur.advance();
        }
        break;
      }
      items.push(this.parseSimpleExpr());
    }

    this.cur.eatKind("PERIOD");
    return { kind: "Display", items, line };
  }

  // -------------------------------------------------------------------------
  // STOP / GOBACK
  // -------------------------------------------------------------------------

  private parseStop(line: number): Stmt {
    this.cur.advance(); // STOP
    this.cur.eat("RUN");
    this.cur.eatKind("PERIOD");
    return { kind: "Stop", line };
  }

  private parseGoBack(line: number): Stmt {
    this.cur.advance(); // GOBACK
    this.cur.eatKind("PERIOD");
    return { kind: "GoBack", line };
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private parseEntombedWithPrefix(prefix: string, line: number): Stmt {
    const parts: string[] = [prefix];
    while (this.cur.peekKind() !== "PERIOD" && this.cur.peekKind() !== "EOF") {
      parts.push(this.cur.advance().value);
    }
    this.cur.eatKind("PERIOD");
    const text = parts.join(" ");
    this.warn(`Entombed (unsupported): ${text}`, line);
    return { kind: "Entombed", text, line };
  }

  /** True when the operand right after the cursor is followed by GIVING. */
  private isGivingAhead(): boolean {
    let offset = 1;
    if (this.cur.peekKindAt(1) === "LPAREN") {
      while (!["RPAREN", "PERIOD", "EOF"].includes(this.cur.peekKindAt(offset))) offset++;
      offset++;
    }
    return this.cur.peekValueAt(offset) === "GIVING";
  }

  /** Eat a receiving data name, keeping an optional subscript as `NAME(3)` or `NAME(WS-I)`. */
  private eatName(context: string): string | undefined {
    const tok = this.cur.eatKind("WORD");
    if (!tok) {
      this.error(`Expected identifier in ${context}`, this.cur.currentLine());
      return undefined;
    }
    if (this.cur.peekKind() !== "LPAREN") return tok.value;
    const line = this.cur.currentLine();
    this.cur.advance(); // (
    const index = this.parseExpr();
    this.cur.eatKind("RPAREN");
    if (index.kind === "Num") return `${tok.value}(${Math.trunc(index.value)})`;
    if (index.kind === "Ref" && !index.index) return `${tok.value}(${index.name})`;
    this.error(`Subscript of ${tok.value} must be a number or a single data name`, line);
    return tok.value;
  }

  /**
   * Parse a list of statements, stopping before any of the given stop-words
   * or at a paragraph boundary (WORD PERIOD where the word is not a statement
   * keyword and not in the stop list).
   */
  private parseStmtList(stopWords: string[]): Stmt[] {
    const stmts: Stmt[] = [];
    while (
      this.cur.peekKind() !== "EOF" &&
      !this.cur.isAnyWord(...stopWords)
    ) {
      // Paragraph boundary: a WORD followed immediately by a PERIOD that is
      // neither a stop-word nor a statement keyword.  Statement keywords like
      // END-IF, END-EVALUATE, GOBACK that happen to appear as WORD+PERIOD are
      // NOT paragraph headers — they are handled as statements.
      if (
        this.cur.peekKind() === "WORD" &&
        this.cur.lookAhead(1).kind === "PERIOD" &&
        !stopWords.includes(this.cur.peekValue()) &&
        !isStatementKeyword(this.cur.peekValue())
      ) {
        break;
      }
      const posBefore = this.cur.save();
      const stmt = this.parseStatement();
      if (stmt) {
        stmts.push(stmt);
      } else if (
        this.cur.save() === posBefore &&
        this.cur.peekKind() !== "EOF" &&
        !this.cur.isAnyWord(...stopWords)
      ) {
        this.cur.advance();
      }
    }
    return stmts;
  }

  // -------------------------------------------------------------------------
  // Expression parsing
  // -------------------------------------------------------------------------

  /**
   * Full expression parser for COMPUTE (supports + - * / and parentheses).
   * Uses recursive descent with standard precedence.
   */
  parseExpr(): Expr {
    return this.parseAddSubExpr();
  }

  private parseAddSubExpr(): Expr {
    let left = this.parseMulDivExpr();
    while (
      this.cur.peekKind() === "PLUS" ||
      this.cur.peekKind() === "MINUS"
    ) {
      const op = this.cur.advance().kind === "PLUS" ? "+" : "-";
      const right = this.parseMulDivExpr();
      left = { kind: "Bin", op, left, right };
    }
    return left;
  }

  private parseMulDivExpr(): Expr {
    let left = this.parseUnaryExpr();
    while (
      this.cur.peekKind() === "STAR" ||
      this.cur.peekKind() === "SLASH"
    ) {
      const op = this.cur.advance().kind === "STAR" ? "*" : "/";
      const right = this.parseUnaryExpr();
      left = { kind: "Bin", op, left, right };
    }
    return left;
  }

  private parseUnaryExpr(): Expr {
    if (this.cur.peekKind() === "MINUS") {
      this.cur.advance();
      const inner = this.parsePrimaryExpr();
      // Fold constant negation
      if (inner.kind === "Num") return { kind: "Num", value: -inner.value };
      return { kind: "Bin", op: "-", left: { kind: "Num", value: 0 }, right: inner };
    }
    if (this.cur.peekKind() === "PLUS") {
      this.cur.advance();
    }
    return this.parsePrimaryExpr();
  }

  private parsePrimaryExpr(): Expr {
    if (this.cur.peekKind() === "LPAREN") {
      this.cur.advance(); // (
      const inner = this.parseExpr();
      this.cur.eatKind("RPAREN");
      return inner;
    }
    if (this.cur.peekKind() === "NUMBER") {
      const tok = this.cur.advance();
      return { kind: "Num", value: parseFloat(tok.value) };
    }
    if (this.cur.peekKind() === "STRING") {
      return { kind: "Str", value: this.cur.advance().value };
    }
    if (this.cur.peekKind() === "WORD") {
      const v = this.cur.peekValue();
      if (v === "ZERO" || v === "ZEROS" || v === "ZEROES") {
        this.cur.advance();
        return { kind: "Num", value: 0 };
      }
      if (v === "SPACE" || v === "SPACES") {
        this.cur.advance();
        return { kind: "Str", value: " " };
      }
      const name = this.cur.advance().value;
      // Optional subscript: name(index)
      if (this.cur.peekKind() === "LPAREN") {
        this.cur.advance(); // (
        const index = this.parseExpr();
        this.cur.eatKind("RPAREN");
        return { kind: "Ref", name, index };
      }
      return { kind: "Ref", name };
    }
    // Fallback: return 0 to avoid undefined
    return { kind: "Num", value: 0 };
  }

  /**
   * Simple expression — only literals and references, no operators.
   * Used for MOVE/ADD/etc operands (not COMPUTE).
   */
  private parseSimpleExpr(): Expr {
    if (this.cur.peekKind() === "NUMBER") {
      const tok = this.cur.advance();
      return { kind: "Num", value: parseFloat(tok.value) };
    }
    if (this.cur.peekKind() === "STRING") {
      return { kind: "Str", value: this.cur.advance().value };
    }
    if (this.cur.peekKind() === "MINUS" || this.cur.peekKind() === "PLUS") {
      const sign = this.cur.advance().kind === "MINUS" ? -1 : 1;
      if (this.cur.peekKind() === "NUMBER") {
        const tok = this.cur.advance();
        return { kind: "Num", value: sign * parseFloat(tok.value) };
      }
    }
    if (this.cur.peekKind() === "LPAREN") {
      this.cur.advance();
      const inner = this.parseExpr();
      this.cur.eatKind("RPAREN");
      return inner;
    }
    if (this.cur.peekKind() === "WORD") {
      const v = this.cur.peekValue();
      if (v === "ZERO" || v === "ZEROS" || v === "ZEROES") {
        this.cur.advance();
        return { kind: "Num", value: 0 };
      }
      if (v === "SPACE" || v === "SPACES") {
        this.cur.advance();
        return { kind: "Str", value: " " };
      }
      const name = this.cur.advance().value;
      if (this.cur.peekKind() === "LPAREN") {
        this.cur.advance();
        const index = this.parseExpr();
        this.cur.eatKind("RPAREN");
        return { kind: "Ref", name, index };
      }
      return { kind: "Ref", name };
    }
    // Never return without consuming something, or callers looping on operands would spin forever.
    const stray = this.cur.peek();
    if (stray.kind !== "PERIOD" && stray.kind !== "EOF") {
      this.cur.advance();
      this.error(`Unexpected "${stray.value}"`, stray.line);
    }
    return { kind: "Num", value: 0 };
  }

  // -------------------------------------------------------------------------
  // Condition parsing
  // -------------------------------------------------------------------------

  parseCond(): Cond {
    return this.parseOrCond();
  }

  private parseOrCond(): Cond {
    let left = this.parseAndCond();
    while (this.cur.eat("OR")) {
      const right = this.parseAndCond();
      left = { kind: "Or", left, right };
    }
    return left;
  }

  private parseAndCond(): Cond {
    let left = this.parseNotCond();
    while (this.cur.eat("AND")) {
      const right = this.parseNotCond();
      left = { kind: "And", left, right };
    }
    return left;
  }

  private parseNotCond(): Cond {
    if (this.cur.eat("NOT")) {
      // NOT NOT ... — recurse to handle double (or deeper) negation
      if (this.cur.isWord("NOT")) {
        const inner = this.parseNotCond();
        return { kind: "Not", inner };
      }
      // Delegate to parsePrimCond so both NOT (cond) and NOT (expr) op expr work
      const inner = this.parsePrimCond();
      return { kind: "Not", inner };
    }
    return this.parsePrimCond();
  }

  /**
   * Parse a primary condition:
   *   (cond)              — grouped condition (prioritised over arithmetic grouping)
   *   expr OP expr        — comparison
   *
   * When we see `(` as the first token, we speculatively parse a full condition
   * inside the parens.  If the closing `)` is NOT followed by a relational
   * operator, we return the grouped condition directly (round-trip-safe).
   * If it IS followed by a relop, we treat the whole thing as a comparison
   * between a grouped condition and something else — that is not generated by
   * our printer so we fall back to parsing as a comparison with a 0 left-side.
   */
  private parsePrimCond(): Cond {
    if (this.cur.peekKind() === "LPAREN") {
      // Speculatively try to parse as a grouped condition.
      // If the closing ) is followed by a relop (e.g. (A + B) > C), restore
      // position and fall through to parseCmpCond which handles arithmetic.
      const savedPos = this.cur.save();
      const diagsBefore = this.diagnostics.length;

      this.cur.advance(); // consume (

      let inner: Cond | undefined;
      try {
        inner = this.parseCond();
      } catch {
        // parseCond never throws in practice (parser is non-throwing),
        // but be safe.
      }

      if (
        inner !== undefined &&
        this.diagnostics.length === diagsBefore &&
        this.cur.eatKind("RPAREN")
      ) {
        // If the next token is a relational operator, this was arithmetic
        // grouping as the LHS of a comparison — restore and re-parse.
        if (this.isRelOp()) {
          this.cur.restore(savedPos);
          this.diagnostics.splice(diagsBefore);
          return this.parseCmpCond();
        }
        // Not followed by a relop — this is a grouped condition.
        return inner;
      }

      // Could not find closing ) or parseCond failed — restore and fall through.
      this.cur.restore(savedPos);
      this.diagnostics.splice(diagsBefore);
    }
    return this.parseCmpCond();
  }

  /** True if the current token looks like the start of a relational operator. */
  private isRelOp(): boolean {
    const k = this.cur.peekKind();
    if (k === "EQUALS" || k === "LESS" || k === "GREATER") return true;
    const v = this.cur.peekValue();
    return v === "EQUAL" || v === "NOT" || v === "GREATER" || v === "LESS";
  }

  private parseCmpCond(): Cond {
    const left = this.parseExpr();
    const op = this.parseRelOp();
    const right = this.parseExpr();
    return { kind: "Cmp", op, left, right };
  }

  private parseRelOp(): "=" | "<>" | "<" | ">" | "<=" | ">=" {
    this.cur.eat("IS"); // IF A IS EQUAL TO B
    // NOT followed by a symbol: NOT = / NOT < / NOT >
    if (this.cur.isWord("NOT") && ["EQUALS", "LESS", "GREATER"].includes(this.cur.peekKindAt(1))) {
      this.cur.advance();
      const op = this.parseRelOp();
      return op === "=" ? "<>" : op === "<" ? ">=" : op === ">" ? "<=" : op;
    }
    // Symbolic operators from lexer
    if (this.cur.peekKind() === "EQUALS") { this.cur.advance(); return "="; }
    if (this.cur.peekKind() === "LESS") {
      this.cur.advance();
      if (this.cur.peekKind() === "GREATER") { this.cur.advance(); return "<>"; }
      if (this.cur.peekKind() === "EQUALS") { this.cur.advance(); return "<="; }
      return "<";
    }
    if (this.cur.peekKind() === "GREATER") {
      this.cur.advance();
      if (this.cur.peekKind() === "EQUALS") { this.cur.advance(); return ">="; }
      return ">";
    }

    // Word-based operators
    if (this.cur.eat("EQUAL")) {
      this.cur.eat("TO");
      return "=";
    }
    if (this.cur.eat("NOT")) {
      if (this.cur.eat("EQUAL")) { this.cur.eat("TO"); return "<>"; }
      if (this.cur.eat("GREATER")) { this.cur.eat("THAN"); return "<="; }
      if (this.cur.eat("LESS")) { this.cur.eat("THAN"); return ">="; }
      return "<>";
    }
    if (this.cur.eat("GREATER")) {
      this.cur.eat("THAN");
      if (this.cur.eat("OR")) { this.cur.eat("EQUAL"); this.cur.eat("TO"); return ">="; }
      return ">";
    }
    if (this.cur.eat("LESS")) {
      this.cur.eat("THAN");
      if (this.cur.eat("OR")) { this.cur.eat("EQUAL"); this.cur.eat("TO"); return "<="; }
      return "<";
    }

    this.error("Expected relational operator");
    return "=";
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const STATEMENT_KEYWORDS = new Set([
  "MOVE", "ADD", "SUBTRACT", "MULTIPLY", "DIVIDE", "COMPUTE",
  "IF", "ELSE", "END-IF",
  "EVALUATE", "WHEN", "END-EVALUATE",
  "PERFORM", "END-PERFORM",
  "DISPLAY", "STOP", "GOBACK",
  "GO", "CONTINUE", "EXIT",
]);

const DATA_CLAUSE_KEYWORDS = new Set([
  "PIC", "PICTURE", "VALUE", "OCCURS", "REDEFINES", "RENAMES",
  "USAGE", "COMP", "COMPUTATIONAL", "BINARY",
  "PACKED-DECIMAL", "SYNC", "SYNCHRONIZED", "JUSTIFIED", "JUST",
  "GLOBAL", "EXTERNAL",
]);

const PERFORM_CLAUSE_KEYWORDS = new Set([
  "TIMES", "UNTIL", "VARYING", "FROM", "BY", "WITH", "TEST", "AFTER",
  "BEFORE", "THROUGH", "THRU",
]);

function isStatementKeyword(word: string): boolean {
  return STATEMENT_KEYWORDS.has(word.toUpperCase());
}

/** Receiving-field name for an operand that is also the result: keeps WS-ARR(2) / WS-ARR(WS-I). */
function refTarget(e: Expr): string {
  if (e.kind !== "Ref") return "?";
  if (!e.index) return e.name;
  if (e.index.kind === "Num") return `${e.name}(${Math.trunc(e.index.value)})`;
  if (e.index.kind === "Ref" && !e.index.index) return `${e.name}(${e.index.name})`;
  return e.name;
}

function isDataClauseKeyword(word: string): boolean {
  return DATA_CLAUSE_KEYWORDS.has(word.toUpperCase());
}

function isPerformClauseKeyword(word: string): boolean {
  return PERFORM_CLAUSE_KEYWORDS.has(word.toUpperCase());
}

function isPicWord(word: string): boolean {
  // A WORD token is a valid PIC continuation if every character is a PIC symbol:
  // digits, V, S, X, A (after the initial word has been started).
  return /^[0-9XAVSxavs]+$/i.test(word);
}

/**
 * Nest a flat list of DataItem[] (all with children: []) into a tree based on
 * level numbers. Items with higher level numbers become children of the
 * most-recent item with a lower level number.
 */
function nestDataItems(flat: DataItem[]): DataItem[] {
  const roots: DataItem[] = [];
  const stack: DataItem[] = [];

  for (const item of flat) {
    // Pop stack until we find a parent (lower level)
    while (stack.length > 0 && stack[stack.length - 1]!.level >= item.level) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(item);
    } else {
      stack[stack.length - 1]!.children.push(item);
    }
    stack.push(item);
  }

  return roots;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Parse a Token[] produced by the lexer into a Program AST.
 * Never throws; all errors are recorded in Program.diagnostics.
 */
export function parse(tokens: Token[]): Program {
  // In COBOL a comma or semicolon followed by a space is just a separator, like a space.
  const cursor = new Cursor(tokens.filter((t) => t.kind !== "COMMA" && t.kind !== "SEMICOLON"));
  const parser = new Parser(cursor);
  return parser.parse();
}
