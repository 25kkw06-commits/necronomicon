/**
 * Unit tests for the COBOL lexer (src/core/lexer.ts).
 *
 * Covers Requirement 1.2 (fixed format), 1.3 (free format), and the lexer
 * portion of Requirement 8.3 (never throws).
 */

import { describe, it, expect } from "vitest";
import { tokenise, type Token, type TokenKind } from "../src/core/lexer.ts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------



/** Return kinds only (excluding EOF). */
function kinds(tokens: Token[]): TokenKind[] {
  return tokens.filter((t) => t.kind !== "EOF").map((t) => t.kind);
}

/** Return values only (excluding EOF). */
function values(tokens: Token[]): string[] {
  return tokens.filter((t) => t.kind !== "EOF").map((t) => t.value);
}

// ---------------------------------------------------------------------------
// Fixed format — basic column stripping
// ---------------------------------------------------------------------------

describe("Fixed format — column layout", () => {
  it("strips columns 1-7 and 73+", () => {
    // Columns 1-6: sequence area, column 7: indicator, columns 8-72: program
    // text, columns 73+: identification area (ignored).
    // "000010 " = cols 1-7 (7 chars). "DISPLAY 'HELLO'." = 16 chars = cols 8-23.
    // We need 72 - 7 - 16 = 49 spaces of padding to fill cols 24-72, then
    // X's starting at index 72 (column 73) so they are in the ignored area.
    const line = "000010 " + "DISPLAY 'HELLO'." + " ".repeat(49) + "X".repeat(20);
    const tokens = tokenise(line, { format: "fixed" });
    // Should see DISPLAY, STRING, PERIOD, EOF — no X from column 73+
    expect(kinds(tokens)).toEqual(["WORD", "STRING", "PERIOD"]);
    expect(values(tokens)).toEqual(["DISPLAY", "HELLO", "."]);
  });

  it("treats * in column 7 as a comment line — produces no tokens", () => {
    const line = "000010*  THIS IS A COMMENT LINE";
    const tokens = tokenise(line, { format: "fixed" });
    expect(kinds(tokens)).toEqual([]);
  });

  it("treats / in column 7 as a comment line — produces no tokens", () => {
    const line = "000020/  PAGE EJECT COMMENT";
    const tokens = tokenise(line, { format: "fixed" });
    expect(kinds(tokens)).toEqual([]);
  });

  it("treats - in column 7 as continuation — still lexes the content", () => {
    const line = "000030-  CONTINUATION TEXT.";
    const tokens = tokenise(line, { format: "fixed" });
    expect(kinds(tokens)).toContain("WORD");
  });

  it("handles lines shorter than 7 characters without throwing", () => {
    expect(() => tokenise("short", { format: "fixed" })).not.toThrow();
  });

  it("line exactly 7 chars (empty content area) produces no content tokens", () => {
    const tokens = tokenise("000010 ", { format: "fixed" });
    expect(kinds(tokens)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Free format — *> comments
// ---------------------------------------------------------------------------

describe("Free format — inline comments", () => {
  it("strips everything after *>", () => {
    const src = "DISPLAY 'HI' *> this is a comment";
    const tokens = tokenise(src, { format: "free" });
    expect(kinds(tokens)).toEqual(["WORD", "STRING"]);
  });

  it("*> at start of line produces no tokens", () => {
    const src = "*> full line comment";
    const tokens = tokenise(src, { format: "free" });
    expect(kinds(tokens)).toEqual([]);
  });

  it("does not apply column stripping in free format", () => {
    // In free format column 1 is ordinary text.
    const src = "000010 DISPLAY 'TEST'.";
    const tokens = tokenise(src, { format: "free" });
    // "000010" is a number, not stripped.
    const ws = kinds(tokens);
    expect(ws).toContain("NUMBER");
    expect(ws).toContain("WORD");
  });
});

// ---------------------------------------------------------------------------
// String literals
// ---------------------------------------------------------------------------

describe("String literals", () => {
  it("tokenises a double-quoted string", () => {
    const tokens = tokenise('MOVE "hello world" TO WS-NAME.', { format: "free" });
    const str = tokens.find((t) => t.kind === "STRING");
    expect(str).toBeDefined();
    expect(str!.value).toBe("hello world");
  });

  it("tokenises a single-quoted string", () => {
    const tokens = tokenise("MOVE 'hello world' TO WS-NAME.", { format: "free" });
    const str = tokens.find((t) => t.kind === "STRING");
    expect(str).toBeDefined();
    expect(str!.value).toBe("hello world");
  });

  it("handles doubled single-quote escape inside single-quoted string", () => {
    const tokens = tokenise("MOVE 'it''s fine' TO X.", { format: "free" });
    const str = tokens.find((t) => t.kind === "STRING");
    expect(str).toBeDefined();
    expect(str!.value).toBe("it's fine");
  });

  it("handles doubled double-quote escape inside double-quoted string", () => {
    const tokens = tokenise('MOVE "say ""hi""" TO X.', { format: "free" });
    const str = tokens.find((t) => t.kind === "STRING");
    expect(str).toBeDefined();
    expect(str!.value).toBe('say "hi"');
  });

  it("handles empty string literal", () => {
    const tokens = tokenise("MOVE '' TO X.", { format: "free" });
    const str = tokens.find((t) => t.kind === "STRING");
    expect(str).toBeDefined();
    expect(str!.value).toBe("");
  });

  it("handles unterminated string literal without throwing", () => {
    expect(() => tokenise("MOVE 'unterminated TO X.", { format: "free" })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

describe("Numbers", () => {
  it("tokenises an integer", () => {
    const tokens = tokenise("42", { format: "free" });
    expect(tokens[0]!.kind).toBe("NUMBER");
    expect(tokens[0]!.value).toBe("42");
  });

  it("tokenises a decimal number", () => {
    const tokens = tokenise("3.14", { format: "free" });
    expect(tokens[0]!.kind).toBe("NUMBER");
    expect(tokens[0]!.value).toBe("3.14");
  });

  it("tokenises a negative number literal in sign context", () => {
    // After EQUALS, `-5` should be a signed number.
    const tokens = tokenise("COMPUTE X = -5.", { format: "free" });
    const num = tokens.find((t) => t.kind === "NUMBER");
    expect(num).toBeDefined();
    expect(num!.value).toBe("-5");
  });

  it("tokenises a positive number literal in sign context", () => {
    const tokens = tokenise("COMPUTE X = +3.14.", { format: "free" });
    const num = tokens.find((t) => t.kind === "NUMBER");
    expect(num).toBeDefined();
    expect(num!.value).toBe("+3.14");
  });

  it("emits MINUS operator between two values", () => {
    const tokens = tokenise("COMPUTE X = A - 5.", { format: "free" });
    const minus = tokens.find((t) => t.kind === "MINUS");
    expect(minus).toBeDefined();
    // The 5 that follows is a plain unsigned NUMBER.
    const num = tokens.find((t) => t.kind === "NUMBER");
    expect(num!.value).toBe("5");
  });

  it("tokenises 0", () => {
    const tokens = tokenise("0", { format: "free" });
    expect(tokens[0]!.kind).toBe("NUMBER");
    expect(tokens[0]!.value).toBe("0");
  });
});

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

describe("Periods", () => {
  it("emits PERIOD for statement-ending dot", () => {
    const tokens = tokenise("STOP RUN.", { format: "free" });
    expect(kinds(tokens)).toContain("PERIOD");
  });

  it("does not emit PERIOD for decimal point inside a number", () => {
    const tokens = tokenise("3.14", { format: "free" });
    expect(kinds(tokens)).not.toContain("PERIOD");
    expect(tokens[0]!.kind).toBe("NUMBER");
    expect(tokens[0]!.value).toBe("3.14");
  });

  it("emits two PERIOD tokens for two consecutive full stops", () => {
    const tokens = tokenise("..", { format: "free" });
    expect(kinds(tokens)).toEqual(["PERIOD", "PERIOD"]);
  });
});

// ---------------------------------------------------------------------------
// Words / identifiers / keywords
// ---------------------------------------------------------------------------

describe("Words", () => {
  it("tokenises a simple keyword", () => {
    const tokens = tokenise("DISPLAY", { format: "free" });
    expect(tokens[0]!.kind).toBe("WORD");
    expect(tokens[0]!.value).toBe("DISPLAY");
  });

  it("uppercases keywords", () => {
    const tokens = tokenise("display", { format: "free" });
    expect(tokens[0]!.value).toBe("DISPLAY");
  });

  it("tokenises a hyphenated data name", () => {
    const tokens = tokenise("WS-TOTAL", { format: "free" });
    expect(tokens[0]!.kind).toBe("WORD");
    expect(tokens[0]!.value).toBe("WS-TOTAL");
  });

  it("strips trailing hyphens from a word", () => {
    const tokens = tokenise("WORD-", { format: "free" });
    expect(tokens[0]!.kind).toBe("WORD");
    expect(tokens[0]!.value).toBe("WORD");
  });

  it("tokenises data name with digits", () => {
    const tokens = tokenise("WS-ITEM-1", { format: "free" });
    expect(tokens[0]!.kind).toBe("WORD");
    expect(tokens[0]!.value).toBe("WS-ITEM-1");
  });
});

// ---------------------------------------------------------------------------
// Operators and punctuation
// ---------------------------------------------------------------------------

describe("Operators and punctuation", () => {
  it("tokenises LPAREN and RPAREN", () => {
    const tokens = tokenise("(A)", { format: "free" });
    expect(kinds(tokens)).toEqual(["LPAREN", "WORD", "RPAREN"]);
  });

  it("tokenises STAR and SLASH", () => {
    const tokens = tokenise("A * B / C", { format: "free" });
    expect(kinds(tokens)).toContain("STAR");
    expect(kinds(tokens)).toContain("SLASH");
  });

  it("tokenises EQUALS", () => {
    const tokens = tokenise("X = 1", { format: "free" });
    expect(kinds(tokens)).toContain("EQUALS");
  });

  it("tokenises LESS and GREATER", () => {
    const tokens = tokenise("A < B > C", { format: "free" });
    expect(kinds(tokens)).toContain("LESS");
    expect(kinds(tokens)).toContain("GREATER");
  });

  it("tokenises COMMA and SEMICOLON", () => {
    const tokens = tokenise("A, B; C", { format: "free" });
    expect(kinds(tokens)).toContain("COMMA");
    expect(kinds(tokens)).toContain("SEMICOLON");
  });

  it("tokenises COLON", () => {
    const tokens = tokenise("A:B", { format: "free" });
    expect(kinds(tokens)).toContain("COLON");
  });
});

// ---------------------------------------------------------------------------
// Line and column tracking
// ---------------------------------------------------------------------------

describe("Line and column tracking", () => {
  it("tracks line numbers across multiple lines (free format)", () => {
    const src = "IDENTIFICATION DIVISION.\nPROGRAM-ID. HELLO.";
    const tokens = tokenise(src, { format: "free" });
    const identDiv = tokens.find((t) => t.value === "IDENTIFICATION");
    const programId = tokens.find((t) => t.value === "PROGRAM-ID");
    expect(identDiv!.line).toBe(1);
    expect(programId!.line).toBe(2);
  });

  it("reports correct column in free format", () => {
    const src = "   DISPLAY";
    const tokens = tokenise(src, { format: "free" });
    expect(tokens[0]!.col).toBe(4); // 3 spaces, word starts at col 4
  });

  it("reports correct column in fixed format (content starts at col 8)", () => {
    // Content in columns 8+: "   DISPLAY" starts at column 8+3=11
    const line = "000010 " + "   DISPLAY";
    const tokens = tokenise(line, { format: "fixed" });
    // colOffset=7, i=3 (3 spaces), col = 7 + 3 + 1 = 11
    expect(tokens[0]!.col).toBe(11);
  });
});

// ---------------------------------------------------------------------------
// EOF token
// ---------------------------------------------------------------------------

describe("EOF token", () => {
  it("always ends with an EOF token", () => {
    const tokens = tokenise("STOP RUN.", { format: "free" });
    expect(tokens[tokens.length - 1]!.kind).toBe("EOF");
  });

  it("empty source produces just EOF", () => {
    const tokens = tokenise("", { format: "free" });
    expect(tokens).toHaveLength(1);
    expect(tokens[0]!.kind).toBe("EOF");
  });
});

// ---------------------------------------------------------------------------
// Realistic COBOL fragment (fixed format)
// ---------------------------------------------------------------------------

describe("Realistic COBOL fragment", () => {
  const source = [
    "000010 IDENTIFICATION DIVISION.                                        ",
    "000020 PROGRAM-ID. FIZZBUZZ.                                           ",
    "000030*---------------------------------------------------------------",
    "000040 DATA DIVISION.                                                  ",
    "000050 WORKING-STORAGE SECTION.                                        ",
    "000060 01 WS-COUNTER PIC 9(3) VALUE 0.                                 ",
    "000070 PROCEDURE DIVISION.                                              ",
    "000080 MAIN-PARA.                                                       ",
    "000090     DISPLAY 'HELLO'.                                             ",
    "000100     STOP RUN.                                                    ",
  ].join("\n");

  it("tokenises without throwing", () => {
    expect(() => tokenise(source, { format: "fixed" })).not.toThrow();
  });

  it("produces expected keywords", () => {
    const tokens = tokenise(source, { format: "fixed" });
    const ws = values(tokens);
    expect(ws).toContain("IDENTIFICATION");
    expect(ws).toContain("DIVISION");
    expect(ws).toContain("PROGRAM-ID");
    expect(ws).toContain("DATA");
    expect(ws).toContain("WORKING-STORAGE");
    expect(ws).toContain("DISPLAY");
    expect(ws).toContain("STOP");
    expect(ws).toContain("RUN");
  });

  it("comment line (000030*) produces no tokens", () => {
    const tokens = tokenise(source, { format: "fixed" });
    // Words can't start with hyphen, and MINUS is an operator — the dashes
    // row is stripped entirely as a comment line.
    const fromDashLine = tokens.filter((t) => t.line === 3);
    expect(fromDashLine).toHaveLength(0);
  });

  it("string literal 'HELLO' is captured", () => {
    const tokens = tokenise(source, { format: "fixed" });
    const str = tokens.find((t) => t.kind === "STRING");
    expect(str).toBeDefined();
    expect(str!.value).toBe("HELLO");
  });

  it("PIC clause digits and parens are tokenised", () => {
    const tokens = tokenise(source, { format: "fixed" });
    const ks = kinds(tokens);
    expect(ks).toContain("LPAREN");
    expect(ks).toContain("RPAREN");
    expect(ks).toContain("NUMBER");
  });
});

// ---------------------------------------------------------------------------
// CRLF line endings
// ---------------------------------------------------------------------------

describe("CRLF line endings", () => {
  it("handles CRLF without producing spurious tokens", () => {
    const src = "DISPLAY 'A'.\r\nSTOP RUN.";
    const tokens = tokenise(src, { format: "free" });
    expect(kinds(tokens)).toEqual(["WORD", "STRING", "PERIOD", "WORD", "WORD", "PERIOD"]);
  });
});
