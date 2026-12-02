/**
 * Call-graph analysis for COBOL programs.
 *
 * Builds a directed graph where:
 *   - Nodes  = paragraph names
 *   - Edges  = PERFORM targets (direct calls), including those nested inside
 *              IF / EVALUATE / inline PERFORM bodies
 *   - Entry  = first paragraph in PROCEDURE DIVISION order
 *   - Fall-through edge = from paragraph[i] to paragraph[i+1] when paragraph[i]
 *              does not end with STOP RUN or GOBACK
 *
 * Unreachable paragraphs are those with no path from the entry node.
 */

import type { Program, Stmt } from "./ast.ts";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface CallGraph {
  /** Ordered list of all paragraph names (source order). */
  nodes: string[];
  /**
   * Adjacency list: for each paragraph name, the set of paragraph names it
   * calls (PERFORM) or falls through to.
   */
  edges: Map<string, Set<string>>;
  /** Entry point — name of the first paragraph. */
  entry: string | null;
  /** Paragraphs unreachable from the entry point. */
  unreachable: Set<string>;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

/**
 * True when every path through `body` hits STOP RUN / GOBACK, so control can
 * never fall through to the next paragraph. Covers a STOP RUN in the middle of
 * a paragraph, an IF whose both branches stop, and an EVALUATE with WHEN OTHER
 * whose every branch stops.
 */
function endsWithTerminator(body: Stmt[]): boolean {
  return body.some((s) => {
    if (s.kind === "Stop" || s.kind === "GoBack") return true;
    if (s.kind === "If") return endsWithTerminator(s.then) && endsWithTerminator(s.else);
    if (s.kind === "Evaluate") {
      return s.whens.some((w) => w.match === "OTHER") && s.whens.every((w) => endsWithTerminator(w.body));
    }
    return false;
  });
}

/**
 * Collect all PERFORM targets mentioned in a list of statements,
 * recursively descending into nested IF / EVALUATE / inline PERFORM bodies.
 */
function collectPerformTargets(stmts: Stmt[]): Set<string> {
  const targets = new Set<string>();

  function walk(stmt: Stmt): void {
    switch (stmt.kind) {
      case "Perform": {
        if (stmt.target !== undefined) {
          targets.add(stmt.target);
        }
        // Also walk nested inline body (may itself PERFORM other paragraphs)
        if (stmt.body) {
          for (const s of stmt.body) walk(s);
        }
        break;
      }
      case "If": {
        for (const s of stmt.then) walk(s);
        for (const s of stmt.else) walk(s);
        break;
      }
      case "Evaluate": {
        for (const when of stmt.whens) {
          for (const s of when.body) walk(s);
        }
        break;
      }
      // Leaf statements — no nesting
      default:
        break;
    }
  }

  for (const stmt of stmts) walk(stmt);
  return targets;
}

/**
 * Build the call graph for a parsed COBOL program.
 */
export function buildCallGraph(program: Program): CallGraph {
  const paras = program.paragraphs;
  const nodes = paras.map((p) => p.name);
  const known = new Set(nodes);
  const index = new Map(nodes.map((n, i) => [n, i]));
  const performs = paras.map((p) => [...collectPerformTargets(p.body)].filter((t) => known.has(t)));
  const fallsThrough = paras.map((p, i) => i + 1 < paras.length && !endsWithTerminator(p.body));

  // A paragraph entered by PERFORM returns to its caller when it ends; only a paragraph
  // entered by falling through (or the entry) continues into the next one. So reachability
  // walks (paragraph, how it was entered) pairs.
  const seen = new Set<string>();
  const fellInto = new Set<number>();
  const queue: [number, "fall" | "call"][] = paras.length ? [[0, "fall"]] : [];
  while (queue.length) {
    const [i, mode] = queue.shift()!;
    const key = i + mode;
    if (seen.has(key)) continue;
    seen.add(key);
    if (mode === "fall") fellInto.add(i);
    for (const t of performs[i]!) queue.push([index.get(t)!, "call"]);
    if (mode === "fall" && fallsThrough[i]) queue.push([i + 1, "fall"]);
  }
  const reached = new Set([...seen].map((k) => parseInt(k, 10)));

  // Draw a fall-through edge only where control can really fall through: from a paragraph
  // that is itself entered by falling through, or from dead code (to show its structure).
  const edges = new Map<string, Set<string>>();
  paras.forEach((p, i) => {
    const adj = new Set(performs[i]);
    if (fallsThrough[i] && (fellInto.has(i) || !reached.has(i))) adj.add(paras[i + 1]!.name);
    edges.set(p.name, adj);
  });

  const entry = nodes[0] ?? null;
  const unreachable = new Set(nodes.filter((_, i) => !reached.has(i)));
  return { nodes, edges, entry, unreachable };
}
