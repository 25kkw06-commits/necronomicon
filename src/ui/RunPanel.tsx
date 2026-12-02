import { useEffect, useRef, useState } from "react";
import type { Program } from "../core/ast.ts";
import { interpret, type InterpreterResult } from "../core/interpreter.ts";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function RunPanel({ program, blocked }: { program: Program; blocked: boolean }) {
  const [result, setResult] = useState<InterpreterResult | null>(null);
  const [shown, setShown] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  // A new program invalidates the old printout.
  useEffect(() => {
    setResult(null);
    setShown(0);
  }, [program]);

  useEffect(() => {
    if (!result) return;
    if (reducedMotion()) {
      setShown(result.output.length);
      return;
    }
    timer.current = window.setInterval(() => {
      setShown((n) => {
        if (n >= result.output.length) {
          window.clearInterval(timer.current);
          return n;
        }
        return n + 1;
      });
    }, 140);
    return () => window.clearInterval(timer.current);
  }, [result]);

  const run = () => {
    setShown(0);
    setResult(interpret(program));
  };

  const done = result !== null && shown >= result.output.length;

  return (
    <div className="run">
      <div className="run-bar">
        <button className="raise" onClick={run} disabled={blocked}>
          {result ? "Raise it again" : "Raise the dead"}
        </button>
        <p className="hint">
          {blocked
            ? "Fix the errors in the Explain tab before running."
            : "Runs the original COBOL in your browser, with real COBOL number rules."}
        </p>
      </div>

      {result && (
        <>
          <div className="printout" aria-live="polite">
            <div className="feed" aria-hidden="true" />
            <ol className="lines">
              {result.output.slice(0, shown).map((line, i) => (
                <li key={i}>{line === "" ? " " : line}</li>
              ))}
              {result.output.length === 0 && <li className="quiet">The program ran but printed nothing.</li>}
            </ol>
            <div className="feed" aria-hidden="true" />
          </div>
          {done && result.error && (
            <p className="error-note" role="alert">
              {result.error}
            </p>
          )}
          {done && (
            <details className="storage" open>
              <summary>Memory after the run</summary>
              <table className="data compact">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {[...result.storage].map(([k, v]) => (
                    <tr key={k}>
                      <th scope="row">{k}</th>
                      <td className="mono">{typeof v === "string" ? JSON.stringify(v) : v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </>
      )}
    </div>
  );
}
