import type {
  DailyUsageCell,
  DailyUsageResponse,
  DailyUsageTotal,
  HourlyUsageEntry,
  HourlyUsageResponse,
} from "./types";

const DECIMAL = /^(?:0|[1-9]\d*)$/;

const BYTE_BASE = 1024n;
const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const;

export interface DailyNameRow {
  name: string;
  sourceBytes: string;
  formattedSourceBytes: string;
  barBasisPoints: number;
}

export interface PersonUsageRow {
  name: string;
  sourceBytes: string;
  formattedSourceBytes: string;
  percentageLabel: string;
  barBasisPoints: number;
  daysWithRecords: number;
  archiveCount: number;
  newestRecordedDate: string | null;
  daily: Array<{ date: string; cell: DailyUsageCell | null }>;
}

export interface DashboardViewModel {
  newestDate: string;
  newestDaySourceBytes: string;
  daily: Array<{ total: DailyUsageTotal; names: DailyNameRow[] }>;
  people: PersonUsageRow[];
}

export interface HourlySlot {
  hour: number;
  label: string;
  entry: HourlyUsageEntry | null;
}

interface SortablePersonUsageRow extends PersonUsageRow {
  sortBytes: bigint;
}

type ProviderUsage = Pick<
  DailyUsageCell | HourlyUsageEntry,
  "gpt_source_bytes" | "claude_source_bytes" | "grok_source_bytes"
>;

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

function usageKey(date: string, name: string): string {
  return JSON.stringify([date, name]);
}

function basisPoints(value: bigint, total: bigint): number {
  if (total === 0n) return 0;
  const rounded = (value * 10_000n + total / 2n) / total;
  return Number(rounded > 10_000n ? 10_000n : rounded);
}

function percentageLabel(
  value: bigint,
  total: bigint,
  valueBasisPoints: number,
): string {
  if (total === 0n || value === 0n) return "0%";
  if (valueBasisPoints === 0) return "<0.01%";
  const whole = Math.floor(valueBasisPoints / 100);
  const fraction = valueBasisPoints % 100;
  if (fraction === 0) return `${whole}%`;
  if (fraction % 10 === 0) return `${whole}.${fraction / 10}%`;
  return `${whole}.${fraction.toString().padStart(2, "0")}%`;
}

function compareBigIntDescending(left: bigint, right: bigint): number {
  if (left > right) return -1;
  if (left < right) return 1;
  return 0;
}

export function buildDashboardViewModel(
  data: DailyUsageResponse,
): DashboardViewModel {
  const reversedDays = [...data.days].reverse();
  const nameOrder = new Map(data.names.map((name, index) => [name, index]));
  const cellsByDate = new Map<string, DailyUsageCell[]>();
  const cellsByName = new Map<string, DailyUsageCell[]>();
  const cellsByPosition = new Map<string, DailyUsageCell>();
  for (const cell of data.cells) {
    const dateCells = cellsByDate.get(cell.date) ?? [];
    dateCells.push(cell);
    cellsByDate.set(cell.date, dateCells);

    const nameCells = cellsByName.get(cell.key_name) ?? [];
    nameCells.push(cell);
    cellsByName.set(cell.key_name, nameCells);
    cellsByPosition.set(usageKey(cell.date, cell.key_name), cell);
  }

  const daily = [...data.daily_totals].reverse().map((total) => {
    const totalBytes = BigInt(total.source_bytes);
    const names = (cellsByDate.get(total.date) ?? []).map((cell) => {
      const sourceBytes = BigInt(cell.source_bytes);
      return {
        name: cell.key_name,
        sourceBytes: cell.source_bytes,
        formattedSourceBytes: formatBytes(cell.source_bytes),
        barBasisPoints: basisPoints(sourceBytes, totalBytes),
        sortBytes: sourceBytes,
      };
    }).sort((left, right) =>
      compareBigIntDescending(left.sortBytes, right.sortBytes) ||
      (nameOrder.get(left.name) ?? 0) - (nameOrder.get(right.name) ?? 0))
      .map(({ sortBytes: _sortBytes, ...row }) => row);
    return { total, names };
  });

  const rangeBytes = BigInt(data.summary.source_bytes);
  const people = data.names.map((name): SortablePersonUsageRow => {
    const cells = cellsByName.get(name) ?? [];
    const sourceBytes = cells.reduce(
      (total, cell) => total + BigInt(cell.source_bytes),
      0n,
    );
    const personBasisPoints = basisPoints(sourceBytes, rangeBytes);
    const personDaily = reversedDays.map((date) => ({
      date,
      cell: cellsByPosition.get(usageKey(date, name)) ?? null,
    }));
    const archiveCountValue = cells.reduce(
      (total, cell) => total + BigInt(cell.batch_count),
      0n,
    );
    if (archiveCountValue > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("Invalid archive count");
    }
    return {
      name,
      sourceBytes: sourceBytes.toString(),
      formattedSourceBytes: formatBytes(sourceBytes.toString()),
      percentageLabel: percentageLabel(
        sourceBytes,
        rangeBytes,
        personBasisPoints,
      ),
      barBasisPoints: personBasisPoints,
      daysWithRecords: cells.length,
      archiveCount: Number(archiveCountValue),
      newestRecordedDate: personDaily.find((entry) => entry.cell !== null)
        ?.date ?? null,
      daily: personDaily,
      sortBytes: sourceBytes,
    };
  }).sort((left, right) =>
    compareBigIntDescending(left.sortBytes, right.sortBytes) ||
    (nameOrder.get(left.name) ?? 0) - (nameOrder.get(right.name) ?? 0))
    .map(({ sortBytes: _sortBytes, ...person }) => person);

  const newestDate = data.days[data.days.length - 1];
  const newestDaySourceBytes = data.daily_totals[data.daily_totals.length - 1]
    .source_bytes;
  return {
    newestDate,
    newestDaySourceBytes,
    daily,
    people,
  };
}

function localHour(hourStart: string, timezone: string): number {
  const part = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(hourStart)).find((entry) => entry.type === "hour");
  return Number(part?.value);
}

export function buildHourlySlots(response: HourlyUsageResponse): HourlySlot[] {
  const entries = new Map(
    response.hours.map((entry) => [
      localHour(entry.hour_start, response.timezone),
      entry,
    ]),
  );
  return Array.from({ length: 24 }, (_, index) => {
    const hour = 23 - index;
    return {
      hour,
      label: `${hour.toString().padStart(2, "0")}:00`,
      entry: entries.get(hour) ?? null,
    };
  });
}

export function hourlyCacheKey(
  date: string,
  keyName: string,
  latestSyncAt: string | null,
): string {
  return JSON.stringify([date, keyName, latestSyncAt]);
}

export function providerBreakdown(cell: ProviderUsage) {
  return [
    { label: "GPT", bytes: cell.gpt_source_bytes },
    { label: "Claude", bytes: cell.claude_source_bytes },
    { label: "Grok", bytes: cell.grok_source_bytes },
  ];
}

export function buildMatrix(cells: DailyUsageCell[]) {
  const values = new Map(
    cells.map((cell) => [usageKey(cell.date, cell.key_name), cell]),
  );
  return {
    get(date: string, name: string): DailyUsageCell | undefined {
      return values.get(usageKey(date, name));
    },
  };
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
