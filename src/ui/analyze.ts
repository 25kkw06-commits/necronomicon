import { tokenise, type LexerFormat } from "../core/lexer.ts";
import { parse } from "../core/parser.ts";
import { buildCallGraph, type CallGraph } from "../core/callgraph.ts";
import { explainProgram, type ProgramExplanation } from "../core/explain.ts";
import { transpile } from "../core/transpile.ts";
import type { Program, Stmt } from "../core/ast.ts";

export interface Analysis {
  program: Program;
  graph: CallGraph;
  explanation: ProgramExplanation;
  js: string;
  /** PERFORM targets per paragraph, so the graph can tell calls from fall-through. */
  performs: Map<string, Set<string>>;
  format: LexerFormat;
  /** Set when the pipeline itself threw; the UI shows it instead of results. */
  crash?: string;
}

/**
 * Fixed format only when every line has a full 6-column sequence area (digits or blanks)
 * followed by a valid column-7 indicator, and nothing runs past column 80.
 * Anything else is treated as free format, so indented free-form code is never cut.
 */
export function detectFormat(source: string): LexerFormat {
  // A *> inside a string literal is text, not a free-format comment.
  if (source.replace(/'[^'\n]*'|"[^"\n]*"/g, "").includes("*>")) return "free";
  const lines = source.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) return "fixed";
  const fixedLine = (l: string) =>
    /^\d{1,6}\s*$/.test(l) || // a sequence number on an otherwise blank line
    (l.trimEnd().length <= 80 && /^(\d{6}| {6})[ *\/dD-]/.test(l));
  return lines.every(fixedLine) ? "fixed" : "free";
}

function collectPerforms(body: Stmt[], out: Set<string>): void {
  for (const s of body) {
    if (s.kind === "Perform") {
      if (s.target) out.add(s.target);
      if (s.body) collectPerforms(s.body, out);
    } else if (s.kind === "If") {
      collectPerforms(s.then, out);
      collectPerforms(s.else, out);
    } else if (s.kind === "Evaluate") {
      for (const w of s.whens) collectPerforms(w.body, out);
    }
  }
}

export function analyze(source: string): Analysis {
  const format = detectFormat(source);
  const program = parse(tokenise(source, { format }));
  const performs = new Map<string, Set<string>>();
  for (const p of program.paragraphs) {
    const set = new Set<string>();
    collectPerforms(p.body, set);
    performs.set(p.name, set);
  }
  try {
    return {
      program,
      graph: buildCallGraph(program),
      explanation: explainProgram(program),
      js: transpile(program),
      performs,
      format,
    };
  } catch (e) {
    return {
      program,
      graph: { nodes: [], edges: new Map(), entry: null, unreachable: new Set() },
      explanation: { id: program.id, summary: "", dataItems: [], paragraphs: [] },
      js: "",
      performs,
      format,
      crash: e instanceof Error ? e.message : String(e),
    };
  }
}
