import type { DailyUsageCell } from "./types";

const DECIMAL = /^(?:0|[1-9]\d*)$/;

const BYTE_BASE = 1024n;
const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const;

function formatScaledBytes(bytes: bigint, divisor: bigint, digits: number): string {
  const factor = 10n ** BigInt(digits);
  const rounded = (bytes * factor + divisor / 2n) / divisor;
  if (digits === 0) return rounded.toString();
  const whole = rounded / factor;
  const fraction = (rounded % factor).toString().padStart(digits, "0");
  return `${whole}.${fraction}`;
}

export function formatBytes(value: string): string {
  if (!DECIMAL.test(value)) throw new Error("Invalid decimal byte string");
  const bytes = BigInt(value);
  if (bytes === 0n) return "0 B";

  let unitIndex = 0;
  let divisor = 1n;
  while (unitIndex < BYTE_UNITS.length - 1 && bytes >= divisor * BYTE_BASE) {
    divisor *= BYTE_BASE;
    unitIndex += 1;
  }

  const digits = unitIndex === 0 || bytes >= divisor * 100n
    ? 0
    : bytes >= divisor * 10n
      ? 1
      : 2;
  return `${formatScaledBytes(bytes, divisor, digits)} ${BYTE_UNITS[unitIndex]}`;
}

export const formatDecimalBytes = formatBytes;

function matrixKey(date: string, name: string): string {
  return JSON.stringify([date, name]);
}

export function buildMatrix(cells: DailyUsageCell[]) {
  const values = new Map(cells.map((cell) => [matrixKey(cell.date, cell.key_name), cell]));
  return {
    get(date: string, name: string): DailyUsageCell | undefined {
      return values.get(matrixKey(date, name));
    },
  };
}

export function providerBreakdown(cell: DailyUsageCell) {
  return [
    { label: "GPT", bytes: cell.gpt_source_bytes },
    { label: "Claude", bytes: cell.claude_source_bytes },
    { label: "Grok", bytes: cell.grok_source_bytes },
  ];
}

export function intensityLevel(value: string, maximum: bigint): number {
  const bytes = BigInt(value);
  if (bytes === 0n || maximum === 0n) return 0;
  const scaled = bytes * 4n;
  if (scaled <= maximum) return 1;
  if (scaled <= maximum * 2n) return 2;
  if (scaled <= maximum * 3n) return 3;
  return 4;
}
