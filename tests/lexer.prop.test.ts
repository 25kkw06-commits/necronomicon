/**
 * Property-based tests for the COBOL lexer (src/core/lexer.ts).
 *
 * Covers Requirement 8.3:
 *   "For any generated program from the supported subset, the lexer SHALL
 *   never throw."
 *
 * We test both directions:
 *   1. Arbitrary strings — the lexer must never throw, no matter the input.
 *   2. Structured COBOL-like strings — the lexer must produce a well-formed
 *      token stream (always ends with EOF, all tokens have valid kinds and
 *      positive line/col).
 */

import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { tokenise, type LexerFormat } from "../src/core/lexer.ts";

// ---------------------------------------------------------------------------
// Valid token kinds
// ---------------------------------------------------------------------------

const VALID_KINDS = new Set([
  "WORD", "NUMBER", "STRING", "PERIOD",
  "LPAREN", "RPAREN", "COMMA", "SEMICOLON", "COLON",
  "PLUS", "MINUS", "STAR", "SLASH", "EQUALS", "LESS", "GREATER",
  "EOF",
]);

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/** Any Unicode string (fast-check default string arbitrary). */
const anyStringArb = fc.string();

/** Printable ASCII string — closer to what a user might paste. */
const printableAsciiArb = fc.stringOf(
  fc.integer({ min: 0x20, max: 0x7e }).map((n) => String.fromCharCode(n))
);

/** Multi-line string with arbitrary line endings. */
const multiLineArb = fc.array(fc.string(), { minLength: 0, maxLength: 20 }).map(
  (lines) => lines.join("\n")
);

/** Either "fixed" or "free". */
const formatArb: fc.Arbitrary<LexerFormat> = fc.oneof(
  fc.constant("fixed" as LexerFormat),
  fc.constant("free" as LexerFormat)
);

// ---------------------------------------------------------------------------
// Arbitraries for structured COBOL-like fragments
// ---------------------------------------------------------------------------

const cobolKeywords = [
  "IDENTIFICATION", "DIVISION", "PROGRAM-ID", "DATA", "WORKING-STORAGE",
  "SECTION", "PROCEDURE", "DISPLAY", "STOP", "RUN", "MOVE", "TO",
  "COMPUTE", "ADD", "SUBTRACT", "MULTIPLY", "DIVIDE", "GIVING",
  "PERFORM", "UNTIL", "VARYING", "FROM", "BY", "IF", "ELSE", "END-IF",
  "EVALUATE", "WHEN", "OTHER", "END-EVALUATE", "PIC", "PICTURE", "VALUE",
  "OCCURS", "TIMES",
];

const cobolDataNames = [
  "WS-TOTAL", "WS-NAME", "WS-COUNTER", "WS-ITEM-1", "RESULT",
  "INPUT-VAL", "OUTPUT-VAL", "TEMP", "BONUS", "SALARY",
];

const wordArb = fc.oneof(
  fc.constantFrom(...cobolKeywords),
  fc.constantFrom(...cobolDataNames)
);

const intLiteralArb = fc.integer({ min: 0, max: 9999 }).map(String);
const decLiteralArb = fc
  .tuple(fc.integer({ min: 0, max: 999 }), fc.integer({ min: 1, max: 9999 }))
  .map(([a, b]) => `${a}.${b}`);

const stringLiteralArb = fc.string({ maxLength: 20 }).map(
  (s) => `'${s.replace(/'/g, "''")}'` // escape single quotes
);

const tokenSourceArb: fc.Arbitrary<string> = fc
  .array(
    fc.oneof(
      wordArb,
      intLiteralArb,
      decLiteralArb,
      stringLiteralArb,
      fc.constant("."),
      fc.constant("("),
      fc.constant(")"),
      fc.constant("+"),
      fc.constant("-"),
      fc.constant("*"),
      fc.constant("/"),
      fc.constant("="),
    ),
    { minLength: 1, maxLength: 30 }
  )
  .map((parts) => parts.join(" "));

// ---------------------------------------------------------------------------
// Property 8.3a — lexer never throws on arbitrary input
// ---------------------------------------------------------------------------

describe("Property 8.3a — lexer never throws on arbitrary input", () => {
  it("does not throw for any string in free format", () => {
    fc.assert(
      fc.property(anyStringArb, (s) => {
        expect(() => tokenise(s, { format: "free" })).not.toThrow();
      }),
      { numRuns: 2000 }
    );
  });

  it("does not throw for any string in fixed format", () => {
    fc.assert(
      fc.property(anyStringArb, (s) => {
        expect(() => tokenise(s, { format: "fixed" })).not.toThrow();
      }),
      { numRuns: 2000 }
    );
  });

  it("does not throw for any printable ASCII string in either format", () => {
    fc.assert(
      fc.property(printableAsciiArb, formatArb, (s, fmt) => {
        expect(() => tokenise(s, { format: fmt })).not.toThrow();
      }),
      { numRuns: 2000 }
    );
  });

  it("does not throw for any multi-line string in either format", () => {
    fc.assert(
      fc.property(multiLineArb, formatArb, (s, fmt) => {
        expect(() => tokenise(s, { format: fmt })).not.toThrow();
      }),
      { numRuns: 1000 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 8.3b — well-formed token stream invariants
// ---------------------------------------------------------------------------

describe("Property 8.3b — token stream is well-formed", () => {
  it("last token is always EOF", () => {
    fc.assert(
      fc.property(anyStringArb, formatArb, (s, fmt) => {
        const tokens = tokenise(s, { format: fmt });
        expect(tokens.length).toBeGreaterThan(0);
        expect(tokens[tokens.length - 1]!.kind).toBe("EOF");
      }),
      { numRuns: 1000 }
    );
  });

  it("all token kinds are valid", () => {
    fc.assert(
      fc.property(anyStringArb, formatArb, (s, fmt) => {
        const tokens = tokenise(s, { format: fmt });
        for (const tok of tokens) {
          expect(VALID_KINDS.has(tok.kind)).toBe(true);
        }
      }),
      { numRuns: 1000 }
    );
  });

  it("all tokens have positive line numbers", () => {
    fc.assert(
      fc.property(anyStringArb, formatArb, (s, fmt) => {
        const tokens = tokenise(s, { format: fmt });
        for (const tok of tokens) {
          expect(tok.line).toBeGreaterThan(0);
        }
      }),
      { numRuns: 1000 }
    );
  });

  it("all tokens have positive column numbers", () => {
    fc.assert(
      fc.property(anyStringArb, formatArb, (s, fmt) => {
        const tokens = tokenise(s, { format: fmt });
        for (const tok of tokens) {
          expect(tok.col).toBeGreaterThan(0);
        }
      }),
      { numRuns: 1000 }
    );
  });

  it("exactly one EOF token, always at the end", () => {
    fc.assert(
      fc.property(anyStringArb, formatArb, (s, fmt) => {
        const tokens = tokenise(s, { format: fmt });
        const eofCount = tokens.filter((t) => t.kind === "EOF").length;
        expect(eofCount).toBe(1);
        expect(tokens[tokens.length - 1]!.kind).toBe("EOF");
      }),
      { numRuns: 1000 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 8.3c — structured COBOL-like input produces meaningful output
// ---------------------------------------------------------------------------

describe("Property 8.3c — structured COBOL input is lexed without throwing", () => {
  it("structured COBOL-like token source: never throws", () => {
    fc.assert(
      fc.property(tokenSourceArb, formatArb, (src, fmt) => {
        expect(() => tokenise(src, { format: fmt })).not.toThrow();
      }),
      { numRuns: 1000 }
    );
  });

  it("structured COBOL-like token source: ends with EOF", () => {
    fc.assert(
      fc.property(tokenSourceArb, formatArb, (src, fmt) => {
        const tokens = tokenise(src, { format: fmt });
        expect(tokens[tokens.length - 1]!.kind).toBe("EOF");
      }),
      { numRuns: 1000 }
    );
  });

  it("structured COBOL-like token source: all token kinds valid", () => {
    fc.assert(
      fc.property(tokenSourceArb, (src) => {
        // Use free format so column restrictions don't eat COBOL content.
        const tokens = tokenise(src, { format: "free" });
        for (const tok of tokens) {
          expect(VALID_KINDS.has(tok.kind)).toBe(true);
        }
      }),
      { numRuns: 1000 }
    );
  });

  it("free-format source with *> comment: tokens before comment are retained", () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 40 }).filter((s) => !s.includes("*>")),
        fc.string({ maxLength: 40 }),
        (before, after) => {
          const src = `${before} *> ${after}`;
          // Everything in `after` should be treated as comment — no extra tokens.
          const withComment = tokenise(src, { format: "free" });
          const withoutComment = tokenise(before, { format: "free" });
          // The non-EOF tokens should be the same (comment stripped).
          const contentWith = withComment.filter((t) => t.kind !== "EOF");
          const contentWithout = withoutComment.filter((t) => t.kind !== "EOF");
          expect(contentWith.length).toBe(contentWithout.length);
        }
      ),
      { numRuns: 500 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 8.3d — NUMBER tokens parse to finite numbers
// ---------------------------------------------------------------------------

describe("Property 8.3d — NUMBER tokens are parseable", () => {
  it("every NUMBER token value parses to a finite number (free format, structured input)", () => {
    fc.assert(
      fc.property(tokenSourceArb, (src) => {
        const tokens = tokenise(src, { format: "free" });
        for (const tok of tokens) {
          if (tok.kind === "NUMBER") {
            const n = Number(tok.value);
            expect(Number.isFinite(n)).toBe(true);
          }
        }
      }),
      { numRuns: 1000 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 8.3e — WORD tokens contain only valid COBOL identifier characters
// ---------------------------------------------------------------------------

describe("Property 8.3e — WORD tokens have valid identifier structure", () => {
  const WORD_PATTERN = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)*$/;

  it("every WORD token matches COBOL identifier pattern (structured input)", () => {
    fc.assert(
      fc.property(tokenSourceArb, (src) => {
        const tokens = tokenise(src, { format: "free" });
        for (const tok of tokens) {
          if (tok.kind === "WORD") {
            expect(WORD_PATTERN.test(tok.value)).toBe(true);
          }
        }
      }),
      { numRuns: 1000 }
    );
  });
});
