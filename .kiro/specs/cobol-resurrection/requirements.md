# Requirements — COBOL Resurrection

## Introduction
Necronomicon turns a COBOL program into an explained, visualized and runnable artifact entirely in the browser. Requirements use EARS notation.

## Requirement 1 — Ingest COBOL
**User story:** As a developer, I want to paste or upload a COBOL program so that I can analyze it without installing anything.

1. WHEN the user pastes text or drops a `.cbl`/`.cob`/`.txt` file THEN the system SHALL load it into the editor.
2. WHEN the source uses fixed format (columns 1-6 sequence, column 7 indicator) THEN the lexer SHALL ignore columns 1-6 and 73+, and treat `*` or `/` in column 7 as a comment line.
3. WHEN the source uses free format (`*>` comments) THEN the lexer SHALL handle it as well.
4. The system SHALL provide at least 4 built-in sample programs selectable in one click.

## Requirement 2 — Parse a documented subset
**User story:** As a developer, I want the program parsed into structure so that the tool understands it.

1. The parser SHALL recognize IDENTIFICATION, ENVIRONMENT, DATA (WORKING-STORAGE) and PROCEDURE divisions.
2. The parser SHALL parse data items with level numbers 01-49 and 77, group items, `PIC`/`PICTURE`, `VALUE`, and `OCCURS n TIMES`.
3. The parser SHALL parse these statements: MOVE, ADD, SUBTRACT, MULTIPLY, DIVIDE (with GIVING), COMPUTE (+ - * / and parentheses), IF/ELSE/END-IF, EVALUATE/WHEN/WHEN OTHER/END-EVALUATE, PERFORM paragraph, PERFORM paragraph n TIMES, PERFORM UNTIL / VARYING ... END-PERFORM (inline and out-of-line), DISPLAY, STOP RUN, GOBACK.
4. IF a statement is not supported THEN the system SHALL record an "entombed" diagnostic with line number and continue parsing the rest.
5. IF the source has a syntax error THEN the system SHALL show the line number and a human-readable message instead of crashing.

## Requirement 3 — Explain
1. WHEN parsing succeeds THEN the system SHALL show a plain-English explanation of each paragraph, one sentence per statement (e.g. "Adds WS-BONUS to WS-TOTAL").
2. The system SHALL show a one-paragraph program summary: name, number of data items, paragraphs, and the entry paragraph.

## Requirement 4 — Visualize control flow
1. The system SHALL draw an SVG graph with one node per paragraph and an edge for each PERFORM.
2. Paragraphs that can never be reached from the entry paragraph SHALL be highlighted as "unreachable (dead code)".
3. Clicking a node SHALL scroll the explanation to that paragraph.

## Requirement 5 — Data dictionary
1. The system SHALL list every data item with level, name, PIC, decoded type (numeric/alphanumeric, length, decimals, signed), initial VALUE and OCCURS.

## Requirement 6 — Resurrect as JavaScript
1. The system SHALL generate readable modern JavaScript: one function per paragraph, a `storage` object for data items, numeric PIC fields truncated to their PIC size on every assignment.
2. The user SHALL be able to copy the generated code.

## Requirement 7 — Run
1. WHEN the user opens the Run tab (or clicks "Run again") THEN the interpreter SHALL execute the AST and print DISPLAY output line by line, and SHALL also run the program with plain floating-point numbers and list every field and printed line that differs.
2. The interpreter SHALL stop after 100,000 steps and report "the spirit is trapped in an infinite loop".
3. The interpreter SHALL apply COBOL numeric semantics: assignments to `PIC 9(n)V9(m)` truncate (not round) to n integer and m decimal digits; unsigned fields drop the sign.

## Requirement 8 — Correctness properties (PBT)
1. For any valid PIC string generated from the grammar, `parsePic` SHALL return a length equal to the number of digit/character positions.
2. For any number x and numeric PIC p, storing x then reading it SHALL equal `truncateToPic(x, p)`, and storing it twice SHALL be idempotent.
3. For any generated program from the supported subset, the lexer SHALL never throw, and parse → print → parse SHALL produce an equal AST (round-trip).
4. For any generated arithmetic COMPUTE expression, the interpreter result SHALL equal the transpiled-JS-semantics evaluator result.

## Requirement 9 — Theme and accessibility
1. The UI SHALL use a mainframe machine-room theme (punched cards, green-bar paper, tombstones for paragraphs) while keeping body text at WCAG AA contrast.
2. All animations SHALL be disabled under `prefers-reduced-motion: reduce`.
3. All controls SHALL be keyboard reachable with visible focus.
