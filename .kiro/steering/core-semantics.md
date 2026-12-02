---
inclusion: fileMatch
fileMatchPattern: "src/core/**/*.ts"
---

# COBOL semantics the core must honour

Loaded only while editing `src/core`, so UI work does not carry these rules around.

- **Numeric store:** chop to the PIC scale (never round), keep only the low-order integer digits, drop the sign on unsigned fields. Work on decimal strings, never `Math.floor(x * 10^n)` — fast-check found float drift there twice.
- **DIVIDE:** the AST stores `operands = [divisor, dividend]` for both forms. `DIVIDE x BY y GIVING z` is `x / y`; `DIVIDE x INTO y` is `y / x`. The printer always prints the INTO form so round trips are lossless.
- **Text fields:** `PIC X(n)` holds exactly n characters. Longer values are cut, shorter ones padded with spaces. Comparisons pad the shorter side, so a blank `PIC X(10)` equals `SPACES`.
- **Subscripts:** receiving names keep their subscript in the name (`WS-ARR(2)`, `WS-ARR(WS-I)`); the interpreter resolves a data-name subscript at run time.
- **Control flow:** execution starts at the first paragraph and falls through to the next until STOP RUN or GOBACK. STOP RUN inside a PERFORMed paragraph halts the whole program.
- **Two engines, one behaviour:** the interpreter and the generated JavaScript must print identical output. `tests/cross-engine.test.ts` executes the transpiler output and compares it with `interpret()`; keep it green.
- **Never throw to the UI:** the parser reports problems as diagnostics with line numbers; unsupported statements become `Entombed` nodes and parsing continues.
