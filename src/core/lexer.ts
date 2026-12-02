/**
 * COBOL Lexer — tokenises fixed-format and free-format COBOL source.
 *
 * Fixed format (the historical default):
 *   Columns  1-6  : sequence number area — ignored.
 *   Column   7    : indicator area — `*` or `/` marks a comment line; `-` marks
 *                   a continuation line (treated as whitespace here).
 *   Columns  8-72 : program text area — lexed normally.
 *   Columns 73+   : identification area — ignored.
 *
 * Free format:
 *   `*>` anywhere on a line starts an inline comment that runs to end of line.
 *   No column restrictions.
 *
 * Both formats produce the same token stream. The caller opts in to free-format
 * mode via the `format` option (default: `"fixed"`).
 *
 * Token kinds
 * -----------
 * - WORD        : keywords and identifiers (letters, digits, hyphens; not
 *                 starting with a digit or hyphen).
 * - NUMBER      : integer or decimal literal, optionally signed (+/-).
 * - STRING      : quoted literal with `'` or `"` delimiters; embedded doubled
 *                 delimiter is the escape sequence.
 * - PERIOD      : a full stop that is not part of a decimal number.
 * - LPAREN / RPAREN
 * - COMMA / SEMICOLON
 * - COLON
 * - EOF
 */

export type TokenKind =
  | "WORD"
  | "NUMBER"
  | "STRING"
  | "PERIOD"
  | "LPAREN"
  | "RPAREN"
  | "COMMA"
  | "SEMICOLON"
  | "COLON"
  | "PLUS"
  | "MINUS"
  | "STAR"
  | "SLASH"
  | "EQUALS"
  | "LESS"
  | "GREATER"
  | "EOF";

export interface Token {
  kind: TokenKind;
  value: string;
  /** 1-based line number in the original source. */
  line: number;
  /** 1-based column in the original source (after stripping fixed-format areas). */
  col: number;
}

export type LexerFormat = "fixed" | "free";

export interface LexerOptions {
  format?: LexerFormat;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Strip fixed-format structural columns from a single source line.
 *  Returns `null` if the line is a comment (indicator `*` or `/`).
 *  Returns the text with the sequence / identification areas removed.
 */
function processFixedLine(raw: string): string | null {
  // Pad to at least 7 characters so the indicator column always exists.
  const line = raw.padEnd(7, " ");
  const indicator = line[6]; // column 7, 0-indexed as 6
  if (indicator === "*" || indicator === "/" || indicator === "D" || indicator === "d") return null; // D: debugging line, off unless compiled WITH DEBUGGING MODE // comment
  // Continuation (`-`) is treated as a space separator — just include the text.
  // Columns 8-72 are indices 7-71.
  const text = line.slice(7, 72);
  return text;
}

/** Strip free-format inline comments (`*>` to end of line). */
function stripFreeComment(text: string): string {
  const idx = text.indexOf("*>");
  return idx === -1 ? text : text.slice(0, idx);
}

// ---------------------------------------------------------------------------
// Tokeniser
// ---------------------------------------------------------------------------

/** Tokenise a COBOL source string into a flat array of tokens. */
export function tokenise(source: string, options: LexerOptions = {}): Token[] {
  const format: LexerFormat = options.format ?? "fixed";
  const tokens: Token[] = [];

  const rawLines = source.split(/\r\n|\r|\n/);

  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx++) {
    const rawLine = rawLines[lineIdx]!;
    const lineNum = lineIdx + 1;

    let text: string;
    let colOffset: number; // how many source columns precede the text we're scanning

    if (format === "fixed") {
      const processed = processFixedLine(rawLine);
      if (processed === null) continue; // comment line
      text = processed;
      colOffset = 7; // columns 1-7 were stripped; col 8 = text[0]
    } else {
      text = stripFreeComment(rawLine);
      colOffset = 0;
    }

    // Scan the extracted text character by character.
    let i = 0;
    while (i < text.length) {
      const ch = text[i]!;

      // Whitespace
      if (ch === " " || ch === "\t") {
        i++;
        continue;
      }

      // Free-format inline comment: already stripped above, but guard anyway.
      if (format === "free" && ch === "*" && text[i + 1] === ">") break;

      const col = colOffset + i + 1; // 1-based

      // String literals — single or double quoted with doubled-delimiter escape.
      if (ch === '"' || ch === "'") {
        const delim = ch;
        let value = "";
        i++; // skip opening delimiter
        while (i < text.length) {
          if (text[i] === delim) {
            if (text[i + 1] === delim) {
              // Escaped delimiter inside the string.
              value += delim;
              i += 2;
            } else {
              i++; // skip closing delimiter
              break;
            }
          } else {
            value += text[i]!;
            i++;
          }
        }
        tokens.push({ kind: "STRING", value, line: lineNum, col });
        continue;
      }

      // Single-character punctuation.
      if (ch === "(") { tokens.push({ kind: "LPAREN",    value: ch, line: lineNum, col }); i++; continue; }
      if (ch === ")") { tokens.push({ kind: "RPAREN",    value: ch, line: lineNum, col }); i++; continue; }
      if (ch === ",") { tokens.push({ kind: "COMMA",     value: ch, line: lineNum, col }); i++; continue; }
      if (ch === ";") { tokens.push({ kind: "SEMICOLON", value: ch, line: lineNum, col }); i++; continue; }
      if (ch === ":") { tokens.push({ kind: "COLON",     value: ch, line: lineNum, col }); i++; continue; }
      if (ch === "=") { tokens.push({ kind: "EQUALS",    value: ch, line: lineNum, col }); i++; continue; }
      if (ch === "<") { tokens.push({ kind: "LESS",      value: ch, line: lineNum, col }); i++; continue; }
      if (ch === ">") { tokens.push({ kind: "GREATER",   value: ch, line: lineNum, col }); i++; continue; }

      // Arithmetic operators. `*` and `/` are always operators (the comment
      // indicator `*` in column 7 was already stripped above).
      if (ch === "*") { tokens.push({ kind: "STAR",  value: ch, line: lineNum, col }); i++; continue; }
      if (ch === "/") { tokens.push({ kind: "SLASH", value: ch, line: lineNum, col }); i++; continue; }

      // `+` and `-`: operator unless immediately followed by a digit AND the
      // previous token (if any) makes a sign plausible.
      // Heuristic: treat as sign when the last emitted token was an operator,
      // delimiter, or nothing (start of expression context). Otherwise emit
      // as PLUS/MINUS operator.
      if (ch === "+" || ch === "-") {
        const lastKind = tokens.length > 0 ? tokens[tokens.length - 1]!.kind : null;
        const signContext =
          lastKind === null ||
          lastKind === "LPAREN" ||
          lastKind === "EQUALS" ||
          lastKind === "PLUS" ||
          lastKind === "MINUS" ||
          lastKind === "STAR" ||
          lastKind === "SLASH" ||
          lastKind === "COMMA";
        const nextIsDigit = i + 1 < text.length && /\d/.test(text[i + 1]!);
        if (signContext && nextIsDigit) {
          // Consume as sign prefix of a number literal below.
          // Fall through to number scanner.
        } else {
          tokens.push({
            kind: ch === "+" ? "PLUS" : "MINUS",
            value: ch,
            line: lineNum,
            col,
          });
          i++;
          continue;
        }
      }

      // Period: disambiguate from decimal point.
      // A standalone `.` is a PERIOD; a `.` between digits is consumed as
      // part of a number literal by the number scanner below.
      if (ch === ".") {
        const nextIsDigit = i + 1 < text.length && /\d/.test(text[i + 1]!);
        if (!nextIsDigit) {
          tokens.push({ kind: "PERIOD", value: ".", line: lineNum, col });
          i++;
          continue;
        }
        // `123.45` — the digits before `.` have already been consumed as a
        // NUMBER token ending without a decimal. A bare `.` followed by digits
        // means the whole sequence was started as digits; this branch should
        // not be reachable in left-to-right scanning because the number scanner
        // grabs the dot. If we do land here, emit as PERIOD anyway.
        tokens.push({ kind: "PERIOD", value: ".", line: lineNum, col });
        i++;
        continue;
      }

      // Numbers: digits, optional sign prefix (handled above by fall-through),
      // optional decimal point + digits.
      if (/\d/.test(ch) || ((ch === "+" || ch === "-") && i + 1 < text.length && /\d/.test(text[i + 1]!))) {
        let num = ch;
        i++;
        while (i < text.length && /\d/.test(text[i]!)) { num += text[i]!; i++; }
        // Optional decimal point followed by more digits.
        if (
          i < text.length &&
          text[i] === "." &&
          i + 1 < text.length &&
          /\d/.test(text[i + 1]!)
        ) {
          num += ".";
          i++;
          while (i < text.length && /\d/.test(text[i]!)) { num += text[i]!; i++; }
        }
        tokens.push({ kind: "NUMBER", value: num, line: lineNum, col });
        continue;
      }

      // Words: start with a letter; continue with letters, digits, hyphens.
      // Trailing hyphens are not part of the word.
      if (/[A-Za-z]/.test(ch)) {
        let word = "";
        while (i < text.length && /[A-Za-z0-9-]/.test(text[i]!)) {
          word += text[i]!;
          i++;
        }
        // Strip trailing hyphens (can appear at column 72 continuation boundary).
        word = word.replace(/-+$/, "");
        if (word.length > 0) {
          tokens.push({ kind: "WORD", value: word.toUpperCase(), line: lineNum, col });
        }
        continue;
      }

      // Any other character (special symbols, etc.) — skip silently.
      // The lexer must never throw (Requirement 8.3).
      i++;
    }
  }

  tokens.push({ kind: "EOF", value: "", line: rawLines.length, col: 1 });
  return tokens;
}
