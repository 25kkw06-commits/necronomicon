# Necronomicon: a COBOL resurrection lab

Read, map and run legacy COBOL in your browser. Paste a program and Necronomicon explains every paragraph in plain English, draws which paragraph runs which, lists every field, translates the program into JavaScript that behaves identically, and runs the original with real COBOL arithmetic. Nothing is sent over the network.

Built with Kiro for **Kiroween 2026**, category **Resurrection**.

- Live demo: https://necronomicon-cobol.vercel.app
- Video: https://youtu.be/zvSJ7DTzq0A

![Run tab: the payroll sample printed on green-bar paper, and the fields a naive port would get wrong](docs/screenshots/run.png)

## The problem

COBOL still runs payroll, banking and benefits systems, and the people who wrote it are retiring. A developer who inherits one of these programs needs to know what data it holds, which paragraph calls which, and what it really does with numbers.

Arithmetic is where rewrites silently break. COBOL keeps every number in a fixed number of decimal digits and chops whatever does not fit on every assignment: a `PIC 9(5)V99` field turns 1670.375 into 1670.37, and a `PIC 9(3)` field turns 1250 into 250. JavaScript numbers do neither. Necronomicon runs your program both ways and shows exactly where the answers part.

Legacy source is usually confidential, so the whole tool runs locally in the browser. There is no server and no language model involved, and the same input always gives the same output.

## What it does

| Tab | |
|---|---|
| **Explain** | A summary of the program, then each paragraph as numbered steps in plain English, including what happens inside every IF, EVALUATE branch and loop. Unsupported statements are listed with their line number; click one to jump to it in the editor. |
| **Flow** | Paragraphs drawn as tombstones. Solid lines are PERFORM calls, dashed lines are fall-through into the next paragraph, and paragraphs that can never run are marked as dead code. A PERFORMed paragraph returns to its caller, exactly as in COBOL. |
| **Data** | The data dictionary: level, name, PIC, the range of values the field can hold, starting value and OCCURS. |
| **JavaScript** | The program as runnable JavaScript. Numeric stores keep their COBOL size, text fields keep their length, STOP RUN halts from anywhere and paragraphs fall through. A test runs this output and checks it prints exactly what the interpreter prints. |
| **Run** | Runs the original COBOL and prints to green-bar fan-fold paper. It then runs the same program with ordinary floating-point numbers and lists every field and printed line that comes out different. In the payroll sample, a naive port pays 2720.375 instead of 1720.37. |

| | |
|---|---|
| ![Explain tab](docs/screenshots/explain.png) | ![Flow tab with a dead paragraph](docs/screenshots/flow.png) |
| ![Data tab](docs/screenshots/data.png) | ![JavaScript tab](docs/screenshots/javascript.png) |

Four sample programs come with it: payroll (decimal chopping and a silent overflow), compound interest (PERFORM VARYING), an inventory audit of tape, ribbon, card and disk stock (EVALUATE and OCCURS tables), and FizzBuzz with a deliberately unreachable paragraph.

## Supported COBOL

| Area | Supported |
|---|---|
| Source format | Fixed (sequence area, column 7 indicator including `*`, `/` and `D` debug lines, code to column 72) and free format with `*>` comments, detected automatically |
| Divisions | IDENTIFICATION, ENVIRONMENT, DATA (WORKING-STORAGE), PROCEDURE |
| Data | Levels 01 to 49 and 77, group items, `PIC 9 / X / A / S / V` with repeat counts, `VALUE` including `ZERO` and `SPACES`, `OCCURS n TIMES` |
| Statements | MOVE; ADD, SUBTRACT, MULTIPLY, DIVIDE in all their `TO`, `FROM`, `BY`, `INTO` and `GIVING` forms; COMPUTE; IF / ELSE / END-IF; EVALUATE with a subject or TRUE and WHEN OTHER; PERFORM of a paragraph, `n TIMES`, `UNTIL` and `VARYING`, inline or out of line; DISPLAY; CONTINUE; EXIT; STOP RUN; GOBACK |
| Conditions | `=`, `<`, `>`, `<=`, `>=`, `<>`, `NOT =`, and the word forms such as `IS EQUAL TO` and `IS GREATER THAN`, combined with AND, OR and NOT |
| Subscripts | Literal or data-name subscripts on fields being read and fields being written |

Anything else is reported as **still entombed**, with its line number, and the rest of the program keeps working. Not supported yet: file I/O, level-88 condition names, edited PICs such as `Z,ZZ9.99`, `PERFORM THRU`, `REDEFINES` and `CALL`.

## Run it locally

```bash
npm install
npm test        # unit, regression, property and cross-engine tests
npm run dev     # http://localhost:5173
npm run build   # static site in dist/
```

## How it is built

```
source ─▶ lexer ─▶ parser ─▶ AST ─┬─▶ explain      Explain tab
                                  ├─▶ call graph   Flow tab
                                  ├─▶ data items   Data tab
                                  ├─▶ transpile    JavaScript tab
                                  └─▶ interpreter  Run tab (COBOL and float modes)
```

Everything in `src/core` is plain TypeScript with no browser code, so it is tested directly. React draws the UI and there are no other runtime dependencies. The app never evaluates user code; the interpreter walks the syntax tree. Only the test suite executes the generated JavaScript, to prove it matches the interpreter.

## How Kiro was used

### Spec first
The project started as a Kiro spec in `.kiro/specs/cobol-resurrection/`: nine requirements written in EARS form, four of them correctness properties; a design that fixed the AST as discriminated unions and wrote down the COBOL number rules; and a task list. Kiro then implemented the tasks one at a time, starting with the scaffold, PIC rules, lexer, parser, printer, interpreter, call graph and explainer that make up the engine.

Fixing the AST in `design.md` before any code existed is what kept six modules consistent. When a later bug needed a change to how DIVIDE stores its operands, the design note and one parser function changed, and every consumer kept working.

### Steering
- `product.md`, `tech.md` and `structure.md` are always loaded: what the product is for, the hard rules (no eval, pure core, no new dependencies), and where files live.
- `core-semantics.md` loads only for `src/core/**`. It holds the COBOL rules that are easy to get wrong: chop instead of round, the two DIVIDE forms, padded text comparison, and what PERFORM and fall-through do.
- `ui-craft.md` loads only for `src/ui/**`: palette, type, the accessibility floor and the visual language.

Scoping the COBOL rules to the core files put them in front of Kiro exactly when it was editing the engine, without filling its context during UI work.

### Hooks
- `test-on-core-save` runs the tests when a core file is saved and tells Kiro to fix the root cause from the shrunk counterexample rather than edit the test.
- `sample-guard` checks that every sample program parses cleanly and reaches STOP RUN.
- `build-on-ui-save` type-checks and builds on UI changes and reviews the edit against the UI steering.

### Property-based tests found the hard bugs
The spec asked for fast-check properties, and they caught problems no hand-written example would have:
- **Float drift in PIC truncation.** Kiro's first `truncateToPic` used `Math.floor(fraction * 10^scale)`. "Storing twice equals storing once" failed on `87.21000000000001` in `S9V99`, then on `2.563` in `9V999`, which came back as `2.5629999999999997`, then on `1e-7`. The final version works on the decimal digits of the number instead of float arithmetic.
- **Parse, print, parse.** The round-trip property found that `GOBACK.` was read as a paragraph header, that an inline `PERFORM UNTIL` lost its body, and that `NOT (A AND B)` was printed without parentheses and came back as `(NOT A) AND B`.
- **Two engines, one answer.** A property generates random arithmetic, stores it into random PIC fields, runs the interpreter and the generated JavaScript, and requires identical output.
- **Robustness.** Random text and random COBOL-like token soup must never make the parser throw or stall.

### Custom agent
`.kiro/agents/cobol-semantics-auditor.json` is a reviewer for engine changes. It carries the spec and the COBOL steering as resources and must write a failing regression test before it proposes a fix. It validates with `kiro-cli agent validate`.

### Kiro CLI, headless
Most of the engine was built with `kiro-cli chat --no-interactive`, one spec task per run, with only the file read and write tools trusted. Between runs the tests and the type checker ran outside Kiro, and their failures, with the fast-check counterexamples, went into the next run's prompt. Keeping the shell out of Kiro's hands made every run a small diff that was easy to review.

When the free Kiro plan's monthly quota ran out after the engine was built, the transpiler, the sample programs, the UI and the fixes from two review rounds were finished with other coding assistants (Gemini and Claude Code) working from the same spec, steering and hooks. The review fixes are recorded as task 10 in `tasks.md`.

## License

MIT. See [LICENSE](LICENSE).
