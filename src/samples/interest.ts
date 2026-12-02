/**
 * Sample 2: Compound interest schedule using PERFORM VARYING.
 *
 * Compounds a 1000.00 principal at 5% per year for 5 years, truncating
 * each year's interest to PIC 9(6)V99.
 *
 * Formatted with 7-column left margin and <= 72 columns per line so it parses
 * identically in both fixed-format and free-format modes.
 */
export const INTEREST_SOURCE = [
  "       IDENTIFICATION DIVISION.",
  "       PROGRAM-ID. INTEREST.",
  "       DATA DIVISION.",
  "       WORKING-STORAGE SECTION.",
  "       01 WS-PRINCIPAL  PIC 9(6)V99 VALUE 1000.00.",
  "       01 WS-BALANCE    PIC 9(6)V99 VALUE 1000.00.",
  "       01 WS-RATE       PIC 9V99 VALUE 0.05.",
  "       01 WS-INTEREST   PIC 9(6)V99 VALUE 0.",
  "       01 WS-YEAR       PIC 9(2) VALUE 0.",
  "       01 WS-YEARS      PIC 9(2) VALUE 5.",
  "       01 WS-TOTAL-GAIN PIC 9(6)V99 VALUE 0.",
  "       PROCEDURE DIVISION.",
  "       MAIN-PARA.",
  "           DISPLAY 'COMPOUND INTEREST SCHEDULE'.",
  "           DISPLAY 'PRINCIPAL: ' WS-PRINCIPAL.",
  "           PERFORM COMPOUND-YEAR",
  "               VARYING WS-YEAR FROM 1 BY 1",
  "               UNTIL WS-YEAR > WS-YEARS.",
  "           SUBTRACT WS-PRINCIPAL FROM WS-BALANCE",
  "               GIVING WS-TOTAL-GAIN.",
  "           DISPLAY 'FINAL BALANCE: ' WS-BALANCE.",
  "           DISPLAY 'TOTAL GAIN: ' WS-TOTAL-GAIN.",
  "           STOP RUN.",
  "       COMPOUND-YEAR.",
  "           COMPUTE WS-INTEREST = WS-BALANCE * WS-RATE.",
  "           ADD WS-INTEREST TO WS-BALANCE.",
  "           DISPLAY 'YEAR ' WS-YEAR ' BAL: ' WS-BALANCE.",
].join("\n");
