import { useEffect, useMemo, useRef, useState } from "react";
import type { Program } from "../core/ast.ts";
import { interpret } from "../core/interpreter.ts";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const show = (v: number | string | undefined) => (v === undefined ? "" : typeof v === "string" ? JSON.stringify(v) : String(v));

export function RunPanel({ program, blocked }: { program: Program; blocked: boolean }) {
  const [runId, setRunId] = useState(0);
  const [shown, setShown] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  // Opening the tab runs the program; "Run again" bumps runId to replay the printout.
  const result = useMemo(() => (blocked ? null : interpret(program)), [program, blocked, runId]);
  const naive = useMemo(() => (blocked ? null : interpret(program, { numericMode: "ieee754" })), [program, blocked]);

  useEffect(() => {
    window.clearInterval(timer.current);
    if (!result) return;
    if (reducedMotion()) {
      setShown(result.output.length);
      return;
    }
    setShown(0);
    timer.current = window.setInterval(() => {
      setShown((n) => {
        if (n >= result.output.length) window.clearInterval(timer.current);
        return Math.min(n + 1, result.output.length);
      });
    }, 140);
    return () => window.clearInterval(timer.current);
  }, [result]);

  if (blocked || !result || !naive) {
    return <p className="empty">This program has errors. Fix the lines listed in the Explain tab, then come back to run it.</p>;
  }

  const printing = shown < result.output.length;
  const drift = [...result.storage]
    .filter(([k, v]) => naive.storage.get(k) !== v)
    .map(([k, v]) => ({ name: k, cobol: v, naive: naive.storage.get(k) }));
  const printedDiff = Array.from({ length: Math.max(result.output.length, naive.output.length) }, (_, i) => i)
    .filter((i) => result.output[i] !== naive.output[i])
    .map((i) => ({ line: i + 1, cobol: result.output[i] ?? "", naive: naive.output[i] ?? "" }));

  return (
    <div className="run">
      <div className="run-bar">
        <button className="raise" onClick={() => setRunId((n) => n + 1)}>
          Run again
        </button>
        {printing && (
          <button className="quiet-button" onClick={() => setShown(result.output.length)}>
            Show all output
          </button>
        )}
        <p className="hint">The original COBOL, executed in your browser with real COBOL number rules.</p>
      </div>

      <div className="printout">
        <div className="feed" aria-hidden="true" />
        <ol className="lines" aria-label="Program output">
          {result.output.slice(0, shown).map((line, i) => (
            <li key={`${runId}-${i}`}>{line === "" ? " " : line}</li>
          ))}
          {result.output.length === 0 && <li className="quiet">The program ran but printed nothing.</li>}
        </ol>
        <div className="feed" aria-hidden="true" />
      </div>
      <p className="sr-only" aria-live="polite">
        {printing ? "" : `${result.output.length} lines printed.`}
      </p>

      {!printing && result.error && (
        <p className="error-note" role="alert">
          Stopped: {result.error}. Check the loop conditions in the Flow tab.
        </p>
      )}

      {!printing && (
        <section className="autopsy" aria-labelledby="autopsy-title">
          <h3 id="autopsy-title">What a naive port would get wrong</h3>
          {drift.length === 0 && printedDiff.length === 0 ? (
            <p>
              Running the same steps with ordinary JavaScript numbers gives identical results here. Try the Payroll or
              Compound Interest sample to see COBOL number rules change the answer.
            </p>
          ) : (
            <>
              {drift.length > 0 && <p>
                COBOL stores every number in a fixed number of digits and drops whatever does not fit, without rounding.
                Rewrite this program with ordinary floating-point numbers and {drift.length === 1 ? "this field ends" : `these ${drift.length} fields end`} up different:
              </p>}
              {drift.length > 0 && <table className="data compact drift">
                <thead>
                  <tr>
                    <th scope="col">Field</th>
                    <th scope="col">COBOL keeps</th>
                    <th scope="col">Plain JavaScript</th>
                  </tr>
                </thead>
                <tbody>
                  {drift.map((d) => (
                    <tr key={d.name}>
                      <th scope="row">{d.name}</th>
                      <td className="mono">{show(d.cobol)}</td>
                      <td className="mono naive">{show(d.naive)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>}
              {printedDiff.length > 0 && (
                <>
                  <p>{drift.length > 0 ? "So the printout changes too:" : "With ordinary floating-point numbers the printout changes:"}</p>
                  <table className="data compact drift">
                    <thead>
                      <tr>
                        <th scope="col">Line</th>
                        <th scope="col">COBOL prints</th>
                        <th scope="col">Plain JavaScript</th>
                      </tr>
                    </thead>
                    <tbody>
                      {printedDiff.map((d) => (
                        <tr key={d.line}>
                          <th scope="row">{d.line}</th>
                          <td className="mono">{d.cobol}</td>
                          <td className="mono naive">{d.naive}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </>
          )}
        </section>
      )}

      {!printing && (
        <details className="storage">
          <summary>All fields after the run</summary>
          <table className="data compact">
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Value</th>
              </tr>
            </thead>
            <tbody>
              {[...result.storage].map(([k, v]) => (
                <tr key={k}>
                  <th scope="row">{k}</th>
                  <td className="mono">{show(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
