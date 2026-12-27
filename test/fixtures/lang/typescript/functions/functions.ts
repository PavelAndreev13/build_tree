import { clamp } from './math';

/**
 *
 * Adds two numbers.
 * Negative input is allowed.
 */
export function add(a: number, b: number): number {
  const sum = a + b;
  return sum;
}

export function format(value: number): string;
export function format(value: Date): string;
export function format(value: number | Date): string {
  return String(value);
}

declare function lookup(key: string): string;
declare function lookup(key: number): number;

export function* ids(start = 0): Generator<number> {
  while (true) yield start++;
}

export async function connect(
  host: string, // where to dial
  /* in seconds */ timeout: number = 30,
): Promise<Socket> {
  return open(host, timeout);
}

export const double = (n: number): number => n * 2;

// Writes one line to the console, prefixed with the current time in ISO 8601 form, so that the output of several concurrent workers can be merged, sorted and compared afterwards without a separate log collector or any further tooling.
const log = function (message: string) {
  console.log(new Date().toISOString(), message);
};

export const MIN = 1,
  MAX: number = clamp(10);

let cursor: number;
var legacy = false;

const [first, second] = ids();
const { env, argv: args } = process;

if (legacy) {
  var separator = ',';
} else {
  var separator = ';';
}

export function buildReconciliationReport<TRecord extends Record<string, unknown>>(
  currentRecords: readonly TRecord[],
  previousSnapshot: ReadonlyMap<string, TRecord>,
  includeUnchangedRecords: boolean = false,
  maximumReportedDifferences: number = 100,
): ReadonlyArray<string> {
  return [];
}

export default function () {
  function helper() {}
  const inner = () => helper();
  interface Local {
    a: string;
  }
  return inner;
}
