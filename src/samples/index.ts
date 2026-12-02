/**
 * Built-in sample COBOL programs for one-click loading (Requirement 1.4).
 */

import { PAYROLL_SOURCE } from "./payroll.ts";
import { INTEREST_SOURCE } from "./interest.ts";
import { INVENTORY_SOURCE } from "./inventory.ts";
import { FIZZBUZZ_SOURCE } from "./fizzbuzz.ts";

export interface SampleProgram {
  id: string;
  title: string;
  description: string;
  source: string;
}

export const SAMPLES: SampleProgram[] = [
  {
    id: "payroll",
    title: "Payroll (PIC Truncation)",
    description:
      "Computes gross and net pay while demonstrating COBOL decimal chopping (PIC 9(5)V99) and high-order integer overflow (PIC 9(3)).",
    source: PAYROLL_SOURCE,
  },
  {
    id: "interest",
    title: "Compound Interest",
    description:
      "Uses PERFORM VARYING to compound a balance over 5 years at 5% interest with COBOL numeric truncation.",
    source: INTEREST_SOURCE,
  },
  {
    id: "inventory",
    title: "Inventory Audit",
    description:
      "Stores warehouse items in OCCURS tables and classifies them with EVALUATE and EVALUATE TRUE.",
    source: INVENTORY_SOURCE,
  },
  {
    id: "fizzbuzz",
    title: "FizzBuzz (Dead Code)",
    description:
      "Runs FizzBuzz from 1 to 15 and includes an intentionally unreachable LEGACY-AUDIT paragraph detected by call-graph analysis.",
    source: FIZZBUZZ_SOURCE,
  },
];

export { PAYROLL_SOURCE, INTEREST_SOURCE, INVENTORY_SOURCE, FIZZBUZZ_SOURCE };
