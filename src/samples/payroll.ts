/**
 * Sample 1: Payroll calculator demonstrating COBOL PIC numeric truncation.
 *
 * - Decimal truncation (chop, not round): 41.5 * 40.25 = 1670.375 -> 1670.37
 *   in PIC 9(5)V99.
 * - High-order integer truncation: moving 1250 into PIC 9(3) keeps the
 *   rightmost 3 digits -> 250.
 *
 * Formatted with 7-column left margin and <= 72 columns per line so it parses
 * identically in both fixed-format and free-format modes.
 */
export const PAYROLL_SOURCE = [
  "       IDENTIFICATION DIVISION.",
  "       PROGRAM-ID. PAYROLL.",
  "       DATA DIVISION.",
  "       WORKING-STORAGE SECTION.",
  "       01 WS-EMP-NAME    PIC X(12) VALUE 'ADA LOVELACE'.",
  "       01 WS-HOURS       PIC 9(3)V9 VALUE 41.5.",
  "       01 WS-RATE        PIC 9(3)V99 VALUE 40.25.",
  "       01 WS-GROSS       PIC 9(5)V99 VALUE 0.",
  "       01 WS-BONUS-RAW   PIC 9(4) VALUE 1250.",
  "       01 WS-BONUS-CAP   PIC 9(3) VALUE 0.",
  "       01 WS-NET         PIC S9(5)V99 VALUE 0.",
  "       PROCEDURE DIVISION.",
  "       MAIN-PARA.",
  "           PERFORM CALC-GROSS.",
  "           PERFORM APPLY-BONUS.",
  "           PERFORM PRINT-PAYSTUB.",
  "           STOP RUN.",
  "       CALC-GROSS.",
  "           COMPUTE WS-GROSS = WS-HOURS * WS-RATE.",
  "       APPLY-BONUS.",
  "           MOVE WS-BONUS-RAW TO WS-BONUS-CAP.",
  "           ADD WS-BONUS-CAP TO WS-GROSS GIVING WS-NET.",
  "           SUBTRACT 200 FROM WS-NET.",
  "       PRINT-PAYSTUB.",
  "           DISPLAY 'EMPLOYEE: ' WS-EMP-NAME.",
  "           DISPLAY 'GROSS (TRUNCATED): ' WS-GROSS.",
  "           DISPLAY 'BONUS (PIC 9(3) OVERFLOW): ' WS-BONUS-CAP.",
  "           DISPLAY 'NET PAY: ' WS-NET.",
].join("\n");
