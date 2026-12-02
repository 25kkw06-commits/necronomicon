import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { SAMPLES } from "../samples/index.ts";
import { analyze } from "./analyze.ts";
import { FlowGraph } from "./FlowGraph.tsx";
import { DataTable } from "./DataTable.tsx";
import { RunPanel } from "./RunPanel.tsx";
import { highlightJs } from "./highlight.ts";
import type { Step } from "../core/explain.ts";
import "./theme.css";

const TABS = [
  { id: "explain", label: "Explain" },
  { id: "flow", label: "Flow" },
  { id: "data", label: "Data" },
  { id: "js", label: "JavaScript" },
  { id: "run", label: "Run" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function StepList({ steps }: { steps: Step[] }) {
  return (
    <ol className="steps">
      {steps.map((s, i) => (
        <li key={i}>
          {s.text}
          {s.branches?.map((b, j) => (
            <div key={j} className="branch">
              {b.label && <span className="branch-label">{b.label}</span>}
              {b.steps.length > 0 ? <StepList steps={b.steps} /> : <p className="quiet">nothing happens</p>}
            </div>
          ))}
        </li>
      ))}
    </ol>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function App() {
  const [sampleId, setSampleId] = useState<string | null>(SAMPLES[0]!.id);
  const [source, setSource] = useState(SAMPLES[0]!.source);
  const [tab, setTab] = useState<TabId>("explain");
  const [copied, setCopied] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Typing is debounced; picking a sample or opening a file applies at once.
  const debounced = useDebounced(source, sampleId ? 0 : 300);
  const a = useMemo(() => analyze(debounced), [debounced]);
  const errors = a.program.diagnostics.filter((d) => d.level === "error");
  const warnings = a.program.diagnostics.filter((d) => d.level === "warning");
  const lineCount = source.split("\n").length;

  const pickSample = (id: string) => {
    const s = SAMPLES.find((x) => x.id === id)!;
    setSampleId(id);
    setSource(s.source);
    setTab("explain");
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    setSource(await file.text());
    setSampleId(null);
    setTab("explain");
  };

  const onTabKey = (e: KeyboardEvent, i: number) => {
    const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (i + delta + TABS.length) % TABS.length;
    if (delta || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setTab(TABS[to]!.id);
      tabRefs.current[to]?.focus();
    }
  };

  const showParagraph = (name: string) => {
    setTab("explain");
    requestAnimationFrame(() => {
      const el = document.getElementById(`para-${name}`);
      el?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
      el?.focus({ preventScroll: true });
    });
  };

  const copyJs = async () => {
    try {
      await navigator.clipboard.writeText(a.js);
      setCopied(true);
      setCopyFailed(false);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopyFailed(true);
    }
  };

  /** Put the caret on a source line and scroll it into view. */
  const goToLine = (line: number) => {
    const ta = textRef.current;
    if (!ta) return;
    const lines = source.split("\n");
    const start = lines.slice(0, Math.max(0, line - 1)).reduce((n, l) => n + l.length + 1, 0);
    ta.focus();
    ta.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
    ta.scrollTop = Math.max(0, (line - 4) * 20);
  };

  const activeSample = SAMPLES.find((x) => x.id === sampleId);

  return (
    <div className="shell">
      <header className="masthead">
        <h1>Necronomicon</h1>
        <p>Read, map and run legacy COBOL in your browser, with exact COBOL arithmetic and nothing sent over the network.</p>
      </header>

      <main className="lab">
        <section className="tomb" aria-labelledby="tomb-title">
          <h2 id="tomb-title">Source</h2>

          <div className="deck" role="group" aria-label="Sample programs">
            {SAMPLES.map((s) => (
              <button
                key={s.id}
                className="card"
                aria-pressed={sampleId === s.id}
                onClick={() => pickSample(s.id)}
              >
                <span className="card-title">{s.title}</span>
              </button>
            ))}
          </div>

          <p className="sample-note" aria-live="polite">
            {activeSample ? activeSample.description : "Your own program. Pick a sample card to load an example instead."}
          </p>

          <div
            className={`editor${dragging ? " dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void loadFile(e.dataTransfer.files[0]);
            }}
          >
            <div className="gutter" ref={gutterRef} aria-hidden="true">
              {Array.from({ length: lineCount }, (_, i) => (
                <span key={i}>{i + 1}</span>
              ))}
            </div>
            <div className="code-area">
              {a.format === "fixed" && <div className="col-guides" aria-hidden="true" />}
              <label htmlFor="source" className="sr-only">
                COBOL source code
              </label>
              <textarea
                ref={textRef}
                id="source"
                value={source}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                wrap="off"
                onChange={(e) => {
                  setSource(e.target.value);
                  setSampleId(null);
                }}
                onScroll={(e) => {
                  if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                }}
              />
            </div>
          </div>

          <div className="editor-foot">
            <span>
              {lineCount} lines of {a.format === "fixed" ? "fixed-format COBOL (code in columns 8 to 72)" : "free-format COBOL"}
            </span>
            <button className="link" onClick={() => fileRef.current?.click()}>
              Open a .cbl file
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".cbl,.cob,.cpy,.txt"
              className="sr-only"
              tabIndex={-1}
              onChange={(e) => void loadFile(e.target.files?.[0])}
            />
          </div>
        </section>

        <section className="grimoire" aria-label="Analysis">
          <div role="tablist" aria-label="Views" className="tabs">
            {TABS.map((t, i) => (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={`panel-${t.id}`}
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => onTabKey(e, i)}
              >
                {t.label}
                {t.id === "explain" && errors.length + warnings.length > 0 && (
                  <span className={`badge${errors.length ? " bad" : ""}`} aria-label={`${errors.length + warnings.length} issues`}>
                    {errors.length + warnings.length}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="panel" tabIndex={0}>
            {a.crash && (
              <p className="error-note" role="alert">
                The analyzer stopped on this input: {a.crash}
              </p>
            )}

            {tab === "explain" && (
              <article className="explain">
                <p className="summary">{a.explanation.summary || "Paste a COBOL program to begin."}</p>
                {a.program.diagnostics.length > 0 && (
                  <ul className="diagnostics">
                    {a.program.diagnostics.map((d, i) => (
                      <li key={i} className={d.level}>
                        <button className="line" onClick={() => goToLine(d.line)}>
                          Line {d.line}
                        </button>{" "}
                        {d.message}
                      </li>
                    ))}
                  </ul>
                )}
                {a.explanation.paragraphs.map((p) => (
                  <section
                    key={p.name}
                    id={`para-${p.name}`}
                    tabIndex={-1}
                    className={`para${a.graph.unreachable.has(p.name) ? " dead" : ""}`}
                  >
                    <h3>
                      {p.name}
                      {a.graph.unreachable.has(p.name) && <span className="tag">never reached</span>}
                      {p.name === a.graph.entry && <span className="tag entry">starts here</span>}
                    </h3>
                    {p.summary && <p className="para-summary">{p.summary}</p>}
                    <StepList steps={p.steps} />
                  </section>
                ))}
              </article>
            )}

            {tab === "flow" && <FlowGraph graph={a.graph} performs={a.performs} onSelect={showParagraph} />}

            {tab === "data" && <DataTable items={a.program.data} />}

            {tab === "js" && (
              <div className="js">
                <div className="js-bar">
                  <p>The same program as modern JavaScript. Number fields keep their COBOL size limits.</p>
                  <button onClick={copyJs} disabled={!a.js}>
                    {copied ? "Copied" : "Copy code"}
                  </button>
                  {copyFailed && <p className="error-inline">Your browser blocked copying. Select the code and copy it by hand.</p>}
                </div>
                <pre>
                  <code dangerouslySetInnerHTML={{ __html: highlightJs(a.js) }} />
                </pre>
              </div>
            )}

            {tab === "run" && <RunPanel program={a.program} blocked={errors.length > 0 || !!a.crash} />}
          </div>
        </section>
      </main>

      <footer className="colophon">
        Runs entirely in your browser. Your code never leaves this page.
      </footer>
    </div>
  );
}
