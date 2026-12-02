---
inclusion: always
---

# Tech rules

- Stack: Vite + React 18 + TypeScript (strict). Plain CSS (CSS variables), no UI framework.
- Tests: Vitest for unit tests, **fast-check** for property-based tests.
- No runtime dependencies beyond react, react-dom. Flow diagrams are rendered as hand-built SVG (no mermaid/d3).
- Pure core: everything under `src/core/` is pure TypeScript with no DOM or React imports, so it is fully unit- and property-testable.
- Never use `eval` or `new Function` on user input. Generated JavaScript is executed by the project's own interpreter over the AST (`src/core/interpreter.ts`), not by the JS engine. The generated JS text is for reading/copying only.
- Keep functions small; prefer discriminated unions for AST nodes (`{ kind: "Move", ... }`).
- Every parser/transpiler change must keep `npm test` and `npm run build` green.
- English everywhere (UI, code, comments, docs).
