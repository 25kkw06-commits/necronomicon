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

- [ ] 4. Parser and AST
  - [ ] 4.1 Divisions, WORKING-STORAGE data items (levels, groups, PIC, VALUE, OCCURS).
  - [ ] 4.2 Procedure statements from Requirement 2.3; entombed diagnostics for anything else.
  - [ ] 4.3 AST printer + round-trip property test (8.3).
  - _Requirements: 2.1-2.5, 8.3_

- [ ] 5. Interpreter
  - [ ] 5.1 Tree-walk, paragraph fall-through, PERFORM variants, step limit.
  - [ ] 5.2 Property test 8.4 (COMPUTE vs evaluator).
  - _Requirements: 7.1-7.3, 8.4_

- [ ] 6. Analysis
  - [ ] 6.1 `callgraph.ts` + unreachable detection.
  - [ ] 6.2 `explain.ts` sentences + program summary.
  - [ ] 6.3 `transpile.ts` JS generator with `pic()` helper.
  - _Requirements: 3, 4.1-4.2, 6_

- [ ] 7. Sample programs
  - payroll (PIC truncation visible), compound interest (PERFORM VARYING), inventory (EVALUATE + OCCURS), fizzbuzz (dead paragraph included on purpose).
  - Each sample must parse with zero errors and run to STOP RUN.
  - _Requirements: 1.4_

- [ ] 8. UI
  - [ ] 8.1 Layout: Tomb (editor + file drop + samples) | Grimoire tabs.
  - [ ] 8.2 FlowGraph SVG with layered layout, click-to-scroll, dead-code styling.
  - [ ] 8.3 DataTable, Resurrected JS with copy button, RunPanel with typewriter output.
  - [ ] 8.4 Haunted theme, reduced-motion, focus styles, AA contrast.
  - _Requirements: 3-7, 9_

- [ ] 9. Polish and ship
  - README with supported subset table, screenshots, how to run; `npm run build` produces static `dist/`.
  - _Requirements: all_
