/**
 * Sample 4: FizzBuzz (1..15) with an intentionally unreachable dead paragraph.
 *
 * `LEGACY-AUDIT` is placed after `MAIN-PARA`'s `STOP RUN` and is never
 * targeted by any `PERFORM`, so `buildCallGraph` reports it as unreachable
 * dead code.
 *
 * Formatted with 7-column left margin and <= 72 columns per line so it parses
 * identically in both fixed-format and free-format modes.
 */
export const FIZZBUZZ_SOURCE = [
  "       IDENTIFICATION DIVISION.",
  "       PROGRAM-ID. FIZZBUZZ.",
  "       DATA DIVISION.",
  "       WORKING-STORAGE SECTION.",
  "       01 WS-NUM   PIC 9(3) VALUE 0.",
  "       01 WS-QUOT  PIC 9(3) VALUE 0.",
  "       01 WS-REM3  PIC 9(3) VALUE 0.",
  "       01 WS-REM5  PIC 9(3) VALUE 0.",
  "       PROCEDURE DIVISION.",
  "       MAIN-PARA.",
  "           PERFORM CHECK-NUMBER",
  "               VARYING WS-NUM FROM 1 BY 1",
  "               UNTIL WS-NUM > 15.",
  "           STOP RUN.",
  "       LEGACY-AUDIT.",
  "           DISPLAY 'LEGACY AUDIT - DEAD CODE'.",
  "           STOP RUN.",
  "       CHECK-NUMBER.",
  "           COMPUTE WS-QUOT = WS-NUM / 3.",
  "           COMPUTE WS-REM3 = WS-NUM - (WS-QUOT * 3).",
  "           COMPUTE WS-QUOT = WS-NUM / 5.",
  "           COMPUTE WS-REM5 = WS-NUM - (WS-QUOT * 5).",
  "           EVALUATE TRUE",
  "               WHEN WS-REM3 = 0 AND WS-REM5 = 0",
  "                   DISPLAY 'FIZZBUZZ'.",
  "               WHEN WS-REM3 = 0",
  "                   DISPLAY 'FIZZ'.",
  "               WHEN WS-REM5 = 0",
  "                   DISPLAY 'BUZZ'.",
  "               WHEN OTHER",
  "                   DISPLAY WS-NUM.",
  "           END-EVALUATE.",
].join("\n");
