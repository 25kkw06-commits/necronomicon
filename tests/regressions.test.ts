// Bugs found by the round-1 judge review; each test pins the COBOL-correct behaviour.
import { describe, expect, it } from "vitest";
import { tokenise } from "../src/core/lexer";
import { parse } from "../src/core/parser";
import { print } from "../src/core/printer";
import { interpret } from "../src/core/interpreter";

const prog = (body: string) => `       IDENTIFICATION DIVISION.
       PROGRAM-ID. P.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01 WS-OUT PIC 9(3)V99 VALUE 0.
       01 WS-X PIC X(5) VALUE SPACES.
       01 WS-ARR PIC 9(2) OCCURS 3 TIMES VALUE 0.
       01 WS-I PIC 9 VALUE 2.
       PROCEDURE DIVISION.
       MAIN-PARA.
${body}
           STOP RUN.`;
const run = (body: string) => interpret(parse(tokenise(prog(body))));

describe("round-1 regressions", () => {
  it("DIVIDE a BY b GIVING c computes a / b", () => {
    expect(run("           DIVIDE 120 BY 12 GIVING WS-OUT.").storage.get("WS-OUT")).toBe(10);
  });
  it("DIVIDE a INTO b GIVING c computes b / a", () => {
    expect(run("           DIVIDE 12 INTO 120 GIVING WS-OUT.").storage.get("WS-OUT")).toBe(10);
  });
  it("DIVIDE BY survives print -> parse round trip", () => {
    const p1 = parse(tokenise(prog("           DIVIDE 120 BY 12 GIVING WS-OUT.")));
    const p2 = parse(tokenise(print(p1), { format: "free" }));
    expect(interpret(p2).storage.get("WS-OUT")).toBe(10);
  });
  it("PIC X(n) truncates long values and pads short ones", () => {
    expect(run("           MOVE 'ABCDEFGH' TO WS-X.").storage.get("WS-X")).toBe("ABCDE");
    expect(run("           MOVE 'AB' TO WS-X.").storage.get("WS-X")).toBe("AB   ");
  });
  it("a blank PIC X(5) equals SPACES and 'AB' equals 'AB   '", () => {
    expect(run("           IF WS-X = SPACES DISPLAY 'Y' END-IF.").output).toEqual(["Y"]);
    expect(run("           MOVE 'AB' TO WS-X.\n           IF WS-X = 'AB' DISPLAY 'Y' END-IF.").output).toEqual(["Y"]);
  });
  it("MOVE and COMPUTE honour a variable subscript", () => {
    expect(run("           MOVE 7 TO WS-ARR(WS-I).").storage.get("WS-ARR(2)")).toBe(7);
    expect(run("           COMPUTE WS-ARR(WS-I) = 5 + 4.").storage.get("WS-ARR(2)")).toBe(9);
  });
  it("ieee754 mode skips PIC truncation for comparison", () => {
    const p = parse(tokenise(prog("           COMPUTE WS-OUT = 10 / 3.")));
    expect(interpret(p).storage.get("WS-OUT")).toBe(3.33);
    expect(interpret(p, { numericMode: "ieee754" }).storage.get("WS-OUT")).toBeCloseTo(3.3333, 3);
  });
});

const prog2 = (body: string) => `       IDENTIFICATION DIVISION.
       PROGRAM-ID. P.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01 WS-A PIC 9(3) VALUE 10.
       01 WS-B PIC 9(3) VALUE 20.
       01 WS-C PIC 9(3) VALUE 0.
       01 WS-ARR PIC 9(3) OCCURS 2 TIMES VALUE 10.
       PROCEDURE DIVISION.
       MAIN-PARA.
${body}
           STOP RUN.`;
const run2 = (body: string) => {
  const p = parse(tokenise(prog2(body)));
  return { ...interpret(p), errors: p.diagnostics.filter((d) => d.level === "error"), paragraphs: p.paragraphs.length };
};

describe("round-2 regressions", () => {
  it("commas, semicolons and unary plus never hang the parser", () => {
    const r = run2("           DISPLAY 'A', 'B'.\n           ADD +1, 2; TO WS-A.\n           DISPLAY WS-A.");
    expect(r.output).toEqual(["AB", "13"]);
    expect(r.errors).toEqual([]);
  });
  it("a stray token is reported, not looped on", () => {
    const r = run2("           DISPLAY 'X' ).");
    expect(r.errors.length).toBeGreaterThan(0);
  });
  it("ADD a b GIVING c and ADD a TO b GIVING c", () => {
    expect(run2("           ADD WS-A WS-B GIVING WS-C.").storage.get("WS-C")).toBe(30);
    expect(run2("           ADD 10 TO 20 GIVING WS-C.").storage.get("WS-C")).toBe(30);
    expect(run2("           ADD WS-A TO WS-B GIVING WS-C.").storage.get("WS-B")).toBe(20);
  });
  it("SUBTRACT a FROM b GIVING c leaves b alone", () => {
    const r = run2("           SUBTRACT 3 FROM WS-A GIVING WS-C.");
    expect(r.storage.get("WS-C")).toBe(7);
    expect(r.storage.get("WS-A")).toBe(10);
  });
  it("MULTIPLY and DIVIDE INTO keep the subscript of the receiving field", () => {
    const r = run2("           MULTIPLY 3 BY WS-ARR(1).\n           DIVIDE 2 INTO WS-ARR(2).");
    expect([r.storage.get("WS-ARR(1)"), r.storage.get("WS-ARR(2)")]).toEqual([30, 5]);
  });
  it("IS EQUAL TO, NOT =, CONTINUE and EXIT parse", () => {
    const r = run2("           IF WS-A IS EQUAL TO 10 CONTINUE END-IF.\n           IF WS-A NOT = 3 DISPLAY 'NE' END-IF.\n           CONTINUE.\n           EXIT.\n           DISPLAY 'OK'.");
    expect(r.errors).toEqual([]);
    expect(r.paragraphs).toBe(1);
    expect(r.output).toEqual(["NE", "OK"]);
  });
});
