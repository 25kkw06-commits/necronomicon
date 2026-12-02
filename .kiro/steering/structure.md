---
inclusion: always
---

# Project structure

```
src/
  core/
    lexer.ts          # COBOL source -> tokens (fixed & free format, comments, periods)
    parser.ts         # tokens -> AST (divisions, data items, paragraphs, statements)
    ast.ts            # AST type definitions (discriminated unions)
    pic.ts            # PIC clause parsing: 9(5), X(10), S9(3)V99 -> {type, length, scale, signed}
    callgraph.ts      # paragraph PERFORM graph + unreachable paragraph detection
    explain.ts        # AST -> plain-English explanation per paragraph/statement
    transpile.ts      # AST -> modern JavaScript source text
    interpreter.ts    # executes AST safely (step limit), returns DISPLAY output + final storage
  ui/
    App.tsx           # layout: Tomb (input) | Grimoire (tabs: Explain, Flow, Data, Resurrected JS, Run)
    FlowGraph.tsx     # SVG call graph
    DataTable.tsx     # data dictionary from DATA DIVISION
    RunPanel.tsx      # run original (interpreter) and compare output
    theme.css
  samples/            # 4 sample COBOL programs (payroll, interest, inventory, fizzbuzz)
tests/
  *.test.ts           # unit tests
  *.prop.test.ts      # fast-check property tests
```
