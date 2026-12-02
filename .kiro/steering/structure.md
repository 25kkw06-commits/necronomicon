---
inclusion: always
---

# Project structure

```
src/
  core/                 pure TypeScript, no DOM; fully unit- and property-tested
    lexer.ts            COBOL source -> tokens (fixed & free format, comments, periods)
    parser.ts           tokens -> AST; never throws, reports diagnostics; unsupported -> Entombed
    ast.ts              AST types (discriminated unions)
    printer.ts          AST -> COBOL text (used by the parse/print/parse round-trip property)
    pic.ts              PIC parsing and exact decimal truncation
    callgraph.ts        paragraph graph (PERFORM + fall-through) and unreachable detection
    explain.ts          AST -> plain-English sentences and a step tree per paragraph
    transpile.ts        AST -> runnable JavaScript that behaves exactly like the interpreter
    interpreter.ts      executes the AST (step limit, COBOL or naive-float number mode)
  ui/
    App.tsx             layout: Source (samples, editor) | tabs Explain, Flow, Data, JavaScript, Run
    analyze.ts          format detection + runs the core pipeline for the UI
    FlowGraph.tsx       SVG tombstone graph
    DataTable.tsx       data dictionary
    RunPanel.tsx        green-bar printout + COBOL-vs-float autopsy
    highlight.ts        tiny JS syntax highlighter
    theme.css
  samples/              payroll, interest, inventory, fizzbuzz
tests/
  *.test.ts             unit and regression tests
  *.prop.test.ts        fast-check properties
  cross-engine.test.ts  runs the generated JS and compares it with the interpreter
```
