# Necronomicon: a COBOL resurrection lab

Paste COBOL that nobody on your team can read anymore. Necronomicon explains it in plain English, draws which paragraph runs which, lists every field it stores, turns it into JavaScript you can run, and runs the original right in your browser.

Built for **Kiroween 2026**, category **Resurrection**.

- Live demo: _link added at submission_
- Video: _link added at submission_

![Run tab: the payroll sample printed on green-bar paper, with the COBOL-vs-float comparison](docs/screenshots/run.png)

## Why

Banks, insurers and governments still run on COBOL, and the people who wrote it are retiring. A developer who inherits a COBOL program has to work out three things before touching it: what data it holds, what calls what, and what it actually does with numbers. That last one bites. COBOL stores every number in a fixed number of digits and silently drops what does not fit, without rounding. Port the same logic to ordinary floating-point code and the answers change.

Necronomicon shows all three in one page, and it never sends your code anywhere. There is no server and no AI model in the loop: legacy code is usually confidential, so everything runs locally in the browser and gives the same answer every time.

## What it does

| Tab | What you get |
|---|---|
| **Explain** | A summary of the program, then every paragraph as numbered plain-English steps, including what happens inside each IF, EVALUATE branch and loop. Unsupported statements are listed with their line number; click the line to jump to it in the editor. |
| **Flow** | Paragraphs drawn as tombstones. Solid lines are PERFORM calls, dashed lines are fall-through to the next paragraph, and paragraphs that can never run are marked as dead code. Click a stone to read its explanation. |
| **Data** | The data dictionary: level, name, PIC, what the PIC means in words, starting value, and OCCURS. |
| **JavaScript** | The same program as runnable JavaScript. Every numeric store keeps its COBOL size limit, text fields keep their length, STOP RUN halts from anywhere and paragraphs fall through, exactly like COBOL. |
| **Run** | Runs the original COBOL and prints the output on green-bar fan-fold paper. Below it, the same program is run with plain floating-point numbers, and every field that ends up different is listed. In the payroll sample a naive port pays 2720.375 instead of 1720.37. |

Four sample programs are included: payroll (decimal chopping and a silent overflow), compound interest (PERFORM VARYING), inventory audit (EVALUATE and OCCURS tables) and FizzBuzz with a deliberately unreachable paragraph.

## Supported COBOL

| Area | Supported |
|---|---|
| Source format | Fixed (sequence area, column 7 indicator, code to column 72) and free format with `*>` comments; detected automatically |
| Divisions | IDENTIFICATION, ENVIRONMENT, DATA (WORKING-STORAGE), PROCEDURE |
| Data | Levels 01–49 and 77, group items, `PIC 9 / X / A / S / V` with repeat counts, `VALUE` (including `ZERO`, `SPACES`), `OCCURS n TIMES` |
| Statements | MOVE, ADD, SUBTRACT, MULTIPLY, DIVIDE (`INTO` and `BY`, with `GIVING`), COMPUTE, IF / ELSE / END-IF, EVALUATE (subject or TRUE, WHEN OTHER), PERFORM paragraph, `n TIMES`, `UNTIL`, `VARYING` (inline and out of line), DISPLAY, STOP RUN, GOBACK |
| Subscripts | Literal or data-name subscripts on both reading and receiving fields |

Anything else is shown as **still entombed**: a warning with its line number, while the rest of the program keeps working. Not yet supported: file I/O, level-88 condition names, edited PICs (`Z`, `$`, `,`), `PERFORM THRU`, `REDEFINES`, `CALL`.

## Run it locally

```bash
npm install
npm test        # 305 unit, regression, property and cross-engine tests
npm run dev     # http://localhost:5173
npm run build   # static site in dist/
```

## How it is built

```
source ─▶ lexer ─▶ parser ─▶ AST ─┬─▶ explain      (Explain tab)
                                  ├─▶ call graph   (Flow tab)
                                  ├─▶ data items   (Data tab)
                                  ├─▶ transpile    (JavaScript tab)
                                  └─▶ interpreter  (Run tab, COBOL and float modes)
```

Everything in `src/core` is plain TypeScript with no browser code, so all of it is tested directly. React renders the UI; there are no other runtime dependencies. The app never evaluates user code: the interpreter walks the syntax tree. Only the test suite executes the generated JavaScript, to prove it prints exactly what the interpreter prints.

## How Kiro was used

### Spec first, then tasks
Before any code existed, the spec was written in `.kiro/specs/cobol-resurrection/`: requirements in EARS form (nine requirements, including four correctness properties), a design with the AST types and the numeric rules, and a task list. Kiro then implemented the tasks one at a time. The spec paid off most in the AST: because `design.md` fixed the discriminated unions up front, the lexer, parser, printer, interpreter, call graph and explainer all agreed on one shape, and later fixes stayed local.

### Steering
- `product.md`, `tech.md`, `structure.md` are always loaded: what the product is for, hard rules (no eval, pure core, no new dependencies), and where files live.
- `core-semantics.md` loads only for `src/core/**` and holds the COBOL rules Kiro kept getting wrong: chop never round, DIVIDE operand order, text padding, fall-through.
- `ui-craft.md` loads only for `src/ui/**`: palette, type, accessibility floor, and the visual language.

Scoping the COBOL rules to the core files kept them in front of Kiro exactly when they mattered without filling the context during UI work.

### Hooks
- `test-on-core-save` runs the tests whenever a core file is saved and asks Kiro to fix the root cause from the shrunk counterexample, not the test.
- `sample-guard` makes sure every sample program parses cleanly and reaches STOP RUN.
- `build-on-ui-save` type-checks and builds on UI changes and re-checks the edit against the UI steering.

### Property-based testing caught real bugs
fast-check properties were part of the requirements, and they found bugs a hand-written unit test would not have:
- **Float drift in PIC truncation.** Kiro's first `truncateToPic` used `Math.floor(fraction * 10^scale)`. The property "storing twice equals storing once" failed with the counterexample `87.21000000000001` in `S9V99`, then `2.563` in `9V999` (rebuilt as `2.5629999999999997`), then `1e-7`. The fix works on the decimal digits of the number instead of float arithmetic.
- **Parser and printer round trip.** `parse(print(parse(src))) == parse(src)` found that `GOBACK.` was read as a paragraph header, that an inline `PERFORM UNTIL` lost its body, and that `NOT (A AND B)` was printed without parentheses and came back as `(NOT A) AND B`.
- **Cross-engine equivalence.** A property generates random arithmetic, stores it into random PIC fields, and checks that the interpreter and the generated JavaScript print the same digits.

### Custom agent
`.kiro/agents/cobol-semantics-auditor.json` is a reviewer agent for core changes. It carries the COBOL rules and the spec as resources, and is told to write a failing regression test before proposing any fix.

### Kiro CLI, headless
Kiro was driven mostly through `kiro-cli chat --no-interactive`, one spec task per run, with only the file read and write tools trusted. Kiro wrote the code; `npm test` and `tsc` ran between runs, and the failures, with their fast-check counterexamples, went back into the next run. Keeping shell access out of Kiro's hands made each run a small, reviewable diff.

### What was not built with Kiro
Honesty matters here. The free Kiro plan hit its monthly limit partway through task 6, and the requested hackathon credits had not arrived. Kiro built tasks 1 to 6 (scaffold, PIC rules, lexer, parser, printer, interpreter, call graph, explainer). The transpiler and samples were then written by Gemini (Google's coding agent), and the UI plus the fixes from a judge-style review by Claude Code (Anthropic's coding agent), all following the same Kiro spec, steering and hooks in `.kiro/`. Claude Code also helped draft the spec and steering documents before Kiro started. That review round is recorded as task 10 in `tasks.md`.

## License

MIT. See [LICENSE](LICENSE).

_Written as part of the Kiroween 2026 hackathon._
