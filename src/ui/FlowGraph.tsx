import type { CallGraph } from "../core/callgraph.ts";

interface Props {
  graph: CallGraph;
  performs: Map<string, Set<string>>;
  onSelect: (paragraph: string) => void;
}

const W = 160;
const H = 78;
const GAP_X = 40;
const GAP_Y = 64;
const PAD = 24;

/** Layer paragraphs by BFS depth from the entry; unreachable ones go to a final row. */
function layout(graph: CallGraph) {
  const depth = new Map<string, number>();
  if (graph.entry) {
    depth.set(graph.entry, 0);
    const queue = [graph.entry];
    while (queue.length) {
      const n = queue.shift()!;
      for (const m of graph.edges.get(n) ?? []) {
        if (!depth.has(m)) {
          depth.set(m, depth.get(n)! + 1);
          queue.push(m);
        }
      }
    }
  }
  const maxDepth = Math.max(-1, ...depth.values());
  const rows: string[][] = [];
  for (const n of graph.nodes) {
    const d = depth.get(n) ?? maxDepth + 1;
    (rows[d] ??= []).push(n);
  }
  const widest = Math.max(1, ...rows.map((r) => r?.length ?? 0));
  const body = PAD * 2 + widest * W + (widest - 1) * GAP_X;
  // Loop / back edges curve around the right side of the stones and need room there.
  const hasBack = [...graph.edges].some(([from, tos]) =>
    [...tos].some((to) => (depth.get(to) ?? maxDepth + 1) <= (depth.get(from) ?? maxDepth + 1)),
  );
  const width = body + (hasBack ? 72 : 0);
  const pos = new Map<string, { x: number; y: number }>();
  rows.forEach((row, r) => {
    if (!row) return;
    const rowWidth = row.length * W + (row.length - 1) * GAP_X;
    const start = (body - rowWidth) / 2;
    row.forEach((n, i) => pos.set(n, { x: start + i * (W + GAP_X), y: PAD + r * (H + GAP_Y) }));
  });
  const height = PAD * 2 + rows.length * H + Math.max(0, rows.length - 1) * GAP_Y;
  return { pos, width, height };
}

/** A tombstone: flat base, arched top. */
function stonePath(x: number, y: number) {
  const r = 34;
  return `M${x},${y + H} L${x},${y + r} C${x},${y + 6} ${x + W * 0.2},${y} ${x + W / 2},${y} C${x + W * 0.8},${y} ${x + W},${y + 6} ${x + W},${y + r} L${x + W},${y + H} Z`;
}

export function FlowGraph({ graph, performs, onSelect }: Props) {
  if (graph.nodes.length === 0) {
    return <p className="empty">No paragraphs found. Add a PROCEDURE DIVISION with at least one paragraph.</p>;
  }
  const { pos, width, height } = layout(graph);
  const edges: { from: string; to: string; call: boolean }[] = [];
  for (const [from, tos] of graph.edges) {
    for (const to of tos) edges.push({ from, to, call: performs.get(from)?.has(to) ?? false });
  }

  return (
    <figure className="flow">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        role="img"
        aria-label={`Control flow of ${graph.nodes.length} paragraphs. ${graph.unreachable.size} unreachable.`}
      >
        <defs>
          <marker id="arrow-call" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="arrow-call" />
          </marker>
          <marker id="arrow-fall" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="arrow-fall" />
          </marker>
        </defs>
        {edges.map(({ from, to, call }) => {
          const a = pos.get(from);
          const b = pos.get(to);
          if (!a || !b) return null;
          const x1 = a.x + W / 2;
          const y1 = a.y + H;
          const x2 = b.x + W / 2;
          const y2 = b.y;
          // Back-edges and same-row edges curve around the side so they never hide under a stone.
          const d =
            y2 > y1
              ? `M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}`
              : `M${a.x + W},${a.y + H / 2} C${a.x + W + 60},${a.y + H / 2} ${b.x + W + 60},${b.y + H / 2} ${b.x + W},${b.y + H / 2}`;
          return (
            <path
              key={`${from}->${to}`}
              d={d}
              className={call ? "edge-call" : "edge-fall"}
              markerEnd={`url(#${call ? "arrow-call" : "arrow-fall"})`}
            />
          );
        })}
        {graph.nodes.map((n) => {
          const p = pos.get(n)!;
          const dead = graph.unreachable.has(n);
          const entry = n === graph.entry;
          return (
            <g
              key={n}
              className={`stone${dead ? " dead" : ""}${entry ? " entry" : ""}`}
              tabIndex={0}
              role="button"
              aria-label={`${n}${entry ? ", entry point" : ""}${dead ? ", unreachable dead code" : ""}. Show explanation.`}
              onClick={() => onSelect(n)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(n);
                }
              }}
            >
              <path d={stonePath(p.x, p.y)} />
              <text x={p.x + W / 2} y={p.y + (dead ? 44 : 50)} textAnchor="middle" className="stone-name">
                {n.length > 18 ? n.slice(0, 17) + "…" : n}
              </text>
              {dead && (
                <text x={p.x + W / 2} y={p.y + 62} textAnchor="middle" className="stone-epitaph">
                  never reached
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="legend">
        <span><i className="key key-call" /> PERFORM call</span>
        <span><i className="key key-fall" /> falls through to next paragraph</span>
        <span><i className="key key-dead" /> dead code, never reached</span>
      </figcaption>
    </figure>
  );
}
