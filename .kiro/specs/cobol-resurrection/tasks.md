# Implementation Plan

- [x] 1. Scaffold project
  - Vite + React + TS strict, Vitest, fast-check; `npm test`, `npm run build` scripts; MIT LICENSE; README stub.
  - _Requirements: tech.md_

- [x] 2. PIC clause parser and numeric semantics
  - [x] 2.1 `src/core/pic.ts`: parse `9(5)`, `X(10)`, `S9(3)V99`, `999V9`, `A(3)`; `truncateToPic`.
  - [x] 2.2 Unit tests + property tests for Requirement 8.1 and 8.2.
  - _Requirements: 5.1, 7.3, 8.1, 8.2_

- [x] 3. Lexer
  - [x] 3.1 Fixed + free format, comments, string literals with `'` and `"`, periods, numbers with decimals and sign.
  - [x] 3.2 Property test: lexer never throws on arbitrary strings.
  - _Requirements: 1.2, 1.3, 8.3_

- [x] 4. Parser and AST
  - [x] 4.1 Divisions, WORKING-STORAGE data items (levels, groups, PIC, VALUE, OCCURS).
  - [x] 4.2 Procedure statements from Requirement 2.3; entombed diagnostics for anything else.
  - [x] 4.3 AST printer + round-trip property test (8.3).
  - _Requirements: 2.1-2.5, 8.3_

- [x] 5. Interpreter
  - [x] 5.1 Tree-walk, paragraph fall-through, PERFORM variants, step limit.
  - [x] 5.2 Property test 8.4 (COMPUTE vs evaluator).
  - _Requirements: 7.1-7.3, 8.4_

- [x] 6. Analysis
  - [x] 6.1 `callgraph.ts` + unreachable detection.
  - [x] 6.2 `explain.ts` sentences + program summary.
  - [x] 6.3 `transpile.ts` JS generator with `pic()` helper.
  - _Requirements: 3, 4.1-4.2, 6_

- [x] 7. Sample programs
  - payroll (PIC truncation visible), compound interest (PERFORM VARYING), inventory (EVALUATE + OCCURS), fizzbuzz (dead paragraph included on purpose).
  - Each sample must parse with zero errors and run to STOP RUN.
  - _Requirements: 1.4_

- [x] 8. UI
  - [x] 8.1 Layout: Source (samples, editor, file drop) | analysis tabs.
  - [x] 8.2 FlowGraph SVG with layered layout, click-to-scroll, dead-code styling.
  - [x] 8.3 DataTable, Resurrected JS with copy button, RunPanel with typewriter output.
  - [x] 8.4 Haunted theme, reduced-motion, focus styles, AA contrast.
  - _Requirements: 3-7, 9_

- [x] 9. Polish and ship
  - README with supported subset table, screenshots, how to run; `npm run build` produces static `dist/`.
  - _Requirements: all_

- [x] 10. Judge review round 1 fixes (Gemini as reviewer, see README)
  - [x] 10.1 DIVIDE BY computed the reciprocal: canonical operand order in parser + printer; regression tests.
  - [x] 10.2 PIC X(n) sizing and space-padded comparison; variable subscripts on receiving fields.
  - [x] 10.3 Free-format code was misdetected as fixed and lost 7 characters per line: strict detection.
  - [x] 10.4 Generated JS: STOP RUN halts from any paragraph, paragraphs fall through, helpers moved last; cross-engine property test runs the generated code.
  - [x] 10.5 Call graph: mid-paragraph STOP RUN and fully-stopping IF/EVALUATE end fall-through.
  - [x] 10.6 Explain shows every IF/EVALUATE branch and loop body; counts nested data items; names the entry paragraph.
  - [x] 10.7 Run tab runs on open and compares COBOL results with a naive float port.
  - [x] 10.8 Accessibility: inner focus ring on clipped cards, AA contrast, reduced-motion scroll, phone tab bar.
  - _Requirements: 2.3, 3.1, 3.2, 4.2, 6.1, 7.1, 7.3, 8.4, 9.1-9.3_
