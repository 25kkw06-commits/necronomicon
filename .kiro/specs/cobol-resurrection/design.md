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
type Pic = { kind: "numeric" | "alphanumeric"; length: number; scale: number; signed: boolean; raw: string };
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
  | { kind: "Entombed"; text: string; line: number };
type Program = { id: string; data: DataItem[]; paragraphs: { name: string; body: Stmt[]; line: number }[]; diagnostics: Diagnostic[] };
```

## Numeric semantics
`truncateToPic(x, pic)`: drop sign if unsigned; truncate toward zero to `scale` decimals; keep the last `length - scale` integer digits (high-order truncation, as COBOL does). Use integer arithmetic on scaled values to avoid float drift.

## Interpreter
Tree-walking over AST, `storage: Map<string, number | string>`, step counter, paragraph fall-through: execution starts at the first paragraph and continues to the next paragraph unless STOP RUN / GOBACK, like real COBOL.

## Transpiler output shape
```js
const storage = { WS_TOTAL: 0, WS_NAME: "     " };
function MAIN_PARA() { storage.WS_TOTAL = pic(storage.WS_TOTAL + storage.WS_BONUS, "9(5)V99"); ... }
```
Names: `-` → `_`. A small `pic()` helper is emitted at the top.

## Theme
CSS variables: `--ink #e8dcc0` on `--void #0d0b0f`, accent `--ember #ff7a1a`, `--ecto #7dffb3`. Fonts: "IM Fell English" (headings, Google Fonts), "JetBrains Mono" (code). Candle flicker = CSS keyframes on text-shadow, disabled under reduced motion.

## Error handling
Parser never throws to the UI; it returns `diagnostics`. Interpreter returns `{ output, storage, error? }`.
