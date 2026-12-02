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
