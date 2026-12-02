# Design — COBOL Resurrection

## Architecture
```
source text ─▶ lexer ─▶ parser ─▶ AST ─┬─▶ explain      ─▶ Explain tab
                                       ├─▶ callgraph    ─▶ Flow tab (SVG)
                                       ├─▶ data items   ─▶ Data tab
                                       ├─▶ transpile    ─▶ Resurrected JS tab
                                       └─▶ interpreter  ─▶ Run tab
```
All of `src/core` is pure and synchronous. The UI re-parses on input with a 300 ms debounce.

## Key types (src/core/ast.ts)
```ts
type Pic = { kind: "numeric" | "alphanumeric" | "alphabetic"; length: number; scale: number; signed: boolean; raw: string };
type DataItem = { level: number; name: string; pic?: Pic; value?: string | number; occurs?: number; children: DataItem[]; line: number };
type Expr =
  | { kind: "Num"; value: number }
  | { kind: "Str"; value: string }
  | { kind: "Ref"; name: string; index?: Expr }
  | { kind: "Bin"; op: "+" | "-" | "*" | "/"; left: Expr; right: Expr };
type Cond =
  | { kind: "Cmp"; op: "=" | "<>" | "<" | ">" | "<=" | ">="; left: Expr; right: Expr }
  | { kind: "And" | "Or"; left: Cond; right: Cond }
  | { kind: "Not"; inner: Cond };
type Stmt =
  | { kind: "Move"; from: Expr; to: string[]; line: number }
  | { kind: "Arith"; op: "ADD" | "SUBTRACT" | "MULTIPLY" | "DIVIDE"; operands: Expr[]; target: string; giving?: string; line: number }
  | { kind: "Compute"; target: string; expr: Expr; line: number }
  | { kind: "If"; cond: Cond; then: Stmt[]; else: Stmt[]; line: number }
  | { kind: "Evaluate"; subject: Expr | "TRUE"; whens: { match: Expr | Cond | "OTHER"; body: Stmt[] }[]; line: number }
  | { kind: "Perform"; target?: string; times?: Expr; until?: Cond; varying?: { name: string; from: Expr; by: Expr }; body?: Stmt[]; line: number }
  | { kind: "Display"; items: Expr[]; line: number }
  | { kind: "Stop"; line: number }
  | { kind: "GoBack"; line: number }
  | { kind: "Entombed"; text: string; line: number };
type Program = { id: string; data: DataItem[]; paragraphs: { name: string; body: Stmt[]; line: number }[]; diagnostics: Diagnostic[] };
```

## Numeric semantics
`truncateToPic(x, pic)`: drop sign if unsigned; truncate toward zero to `scale` decimals; keep the last `length - scale` integer digits (high-order truncation, as COBOL does). Work on the decimal string of the value (never `Math.floor(x * 10^n)`), so float drift cannot change a digit.

## Receiving names and DIVIDE
Receiving names keep their subscript as text (`WS-ARR(2)`, `WS-ARR(WS-I)`); the interpreter resolves data-name subscripts at run time.
For DIVIDE the AST always stores `operands = [divisor, dividend]`, whichever form (BY or INTO) the source used.

## Interpreter
Tree-walking over AST, `storage: Map<string, number | string>`, step counter, paragraph fall-through: execution starts at the first paragraph and continues to the next paragraph unless STOP RUN / GOBACK, like real COBOL.

## Transpiler output shape
```js
const STOP_RUN = Symbol("STOP RUN");
const storage = { WS_TOTAL: 0, WS_NAME: "     " };
function MAIN_PARA() { storage.WS_TOTAL = pic(storage.WS_TOTAL + storage.WS_BONUS, "9(5)V99"); ... throw STOP_RUN; }
try { for (const paragraph of [MAIN_PARA, NEXT_PARA]) paragraph(); } catch (s) { if (s !== STOP_RUN) throw s; }
// runtime helpers last: pic(), text(), same(), plainDigits()
```
Names: `-` → `_`. User code comes first; helpers are hoisted function declarations at the bottom.
The generated code must print exactly what the interpreter prints (tests/cross-engine.test.ts).

## Run panel: COBOL vs naive float
The interpreter takes `numericMode: "cobol" | "ieee754"`. The Run tab executes both and lists every field whose final value differs, showing what a naive rewrite with floating-point numbers would get wrong.

## Theme
An abandoned machine room after dark (see steering/ui-craft.md). Soot `#161412`, bone `#ece3cf`, lantern `#f0a43a`, bruise `#a58ad0`, green-bar paper `#f4eedc`/`#dbe8cf`. Fonts: UnifrakturMaguntia (title), Spectral (prose), IBM Plex Mono (code). The only ambient motion is a candle flicker on the title, disabled under reduced motion.

## Error handling
Parser never throws to the UI; it returns `diagnostics`. Interpreter returns `{ output, storage, error? }`.
