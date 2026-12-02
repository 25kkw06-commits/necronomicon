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
  const nodes = program.paragraphs.map((p) => p.name);
  const edges = new Map<string, Set<string>>();

  // Initialise adjacency sets for every paragraph
  for (const name of nodes) {
    edges.set(name, new Set<string>());
  }

  // Known paragraph names for validation
  const paraSet = new Set(nodes);

  for (let i = 0; i < program.paragraphs.length; i++) {
    const para = program.paragraphs[i]!;
    const adj = edges.get(para.name)!;

    // PERFORM edges (all nested)
    const targets = collectPerformTargets(para.body);
    for (const t of targets) {
      if (paraSet.has(t)) {
        adj.add(t);
      }
    }

    // Fall-through edge to the next paragraph (unless explicit terminator)
    if (i + 1 < program.paragraphs.length && !endsWithTerminator(para.body)) {
      adj.add(program.paragraphs[i + 1]!.name);
    }
  }

  const entry = nodes.length > 0 ? nodes[0]! : null;

  // BFS from entry to find reachable nodes
  const reachable = new Set<string>();
  if (entry !== null) {
    const queue: string[] = [entry];
    reachable.add(entry);
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const neighbour of edges.get(current) ?? []) {
        if (!reachable.has(neighbour)) {
          reachable.add(neighbour);
          queue.push(neighbour);
        }
      }
    }
  }

  const unreachable = new Set<string>(nodes.filter((n) => !reachable.has(n)));

  return { nodes, edges, entry, unreachable };
}
