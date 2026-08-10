import type {
  DailyUsageCell,
  DailyUsagePageResponse,
  DailyUsageSummary,
  DailyUsageTotal,
  DashboardQuery,
  HourlyUsageEntry,
  HourlyUsageResponse,
  UsagePrecision,
} from "../src/types";

export const FIXTURE_QUERY: DashboardQuery = {
  from: "2026-08-06",
  to: "2026-08-08",
  search: "",
};

export const FIXTURE_DATES = [
  "2026-08-06",
  "2026-08-07",
  "2026-08-08",
] as const;

// At the 8.015 PiB rounding boundary: BigInt => 8.01 PiB, Number => 8.02 PiB.
export const HUGE_SOURCE_BYTES = "9024087753343631";
export const HUGE_NAME = "巨量归档 Key";
export const SEARCH_NAME = "财务";
export const ZERO_AND_MISSING_NAME = "零字节与缺失";
export const BATCH_ONLY_NAME = "历史批次 Key";
export const OLDER_ONLY_NAME = "只有旧记录";

export const VISIBLE_NAMES = [
  HUGE_NAME,
  SEARCH_NAME,
  ZERO_AND_MISSING_NAME,
  BATCH_ONLY_NAME,
  OLDER_ONLY_NAME,
  ...Array.from(
    { length: 39 },
    (_, index) => `人员 ${String(index + 6).padStart(2, "0")}`,
  ),
];

export interface DailyRpcParameters {
  p_from: string;
  p_to: string;
  p_search: string;
  p_page: number;
  p_page_size: number;
}

export interface HourlyRpcParameters {
  p_date: string;
  p_key_name: string;
}

export type DailyFixtureSnapshot = Omit<
  DailyUsagePageResponse,
  "pagination"
>;

function dateRange(from: string, to: string): string[] {
  const dates: string[] = [];
  for (
    let cursor = Date.parse(`${from}T00:00:00Z`);
    cursor <= Date.parse(`${to}T00:00:00Z`);
    cursor += 86_400_000
  ) {
    dates.push(new Date(cursor).toISOString().slice(0, 10));
  }
  return dates;
}

function providerBytes(sourceBytes: bigint): {
  gpt: string;
  claude: string;
  grok: string;
} {
  if (sourceBytes < 10n) {
    return {
      gpt: sourceBytes.toString(),
      claude: "0",
      grok: "0",
    };
  }
  return {
    gpt: (sourceBytes - 10n).toString(),
    claude: "7",
    grok: "3",
  };
}

function dailyCell(
  date: string,
  name: string,
  sourceBytes: bigint,
  batchCount: number,
  usagePrecision: UsagePrecision = "exact",
): DailyUsageCell {
  const bytes = sourceBytes.toString();
  const providers = providerBytes(sourceBytes);
  return {
    date,
    key_name: name,
    source_count: batchCount === 0 ? "0" : "1",
    source_bytes: bytes,
    gpt_source_bytes: providers.gpt,
    claude_source_bytes: providers.claude,
    grok_source_bytes: providers.grok,
    usage_precision: usagePrecision,
    jsonl_bytes: usagePrecision === "exact" ? bytes : null,
    gpt_bytes: usagePrecision === "exact" ? providers.gpt : null,
    claude_bytes: usagePrecision === "exact" ? providers.claude : null,
    grok_bytes: usagePrecision === "exact" ? providers.grok : null,
    batch_count: batchCount,
  };
}

function baseCells(days: string[]): DailyUsageCell[] {
  const newest = days.at(-1);
  if (newest === undefined) throw new Error("Fixture range must contain a day");
  const previous = days.at(-2);
  const oldest = days.at(-3);
  const cells: DailyUsageCell[] = [];

  for (const [index, name] of VISIBLE_NAMES.entries()) {
    if (name === HUGE_NAME) {
      cells.push(dailyCell(newest, name, BigInt(HUGE_SOURCE_BYTES), 2));
      continue;
    }
    if (name === SEARCH_NAME) {
      cells.push(dailyCell(newest, name, 10n * 1024n * 1024n, 2));
      if (previous !== undefined) {
        cells.push(dailyCell(previous, name, 2n * 1024n, 1));
      }
      continue;
    }
    if (name === ZERO_AND_MISSING_NAME) {
      cells.push(dailyCell(newest, name, 0n, 0));
      if (oldest !== undefined) {
        cells.push(dailyCell(oldest, name, 4n * 1024n, 2));
      }
      continue;
    }
    if (name === BATCH_ONLY_NAME) {
      cells.push(dailyCell(
        newest,
        name,
        7n * 1024n * 1024n,
        3,
        "batch_only",
      ));
      continue;
    }
    if (name === OLDER_ONLY_NAME) {
      cells.push(dailyCell(previous ?? newest, name, 1024n ** 5n, 4));
      continue;
    }

    const sourceBytes = BigInt(VISIBLE_NAMES.length - index + 1) * 4096n;
    cells.push(dailyCell(newest, name, sourceBytes, 1));
  }

  return cells;
}

function dailyTotals(
  days: string[],
  cells: DailyUsageCell[],
): DailyUsageTotal[] {
  return days.map((date) => {
    const dateCells = cells.filter((cell) => cell.date === date);
    return {
      date,
      source_bytes: dateCells.reduce(
        (total, cell) => total + BigInt(cell.source_bytes),
        0n,
      ).toString(),
      archive_count: dateCells.reduce(
        (total, cell) => total + cell.batch_count,
        0,
      ),
      archive_hour_count: dateCells.filter((cell) => cell.batch_count > 0).length,
      active_key_count: new Set(dateCells.map((cell) => cell.key_name)).size,
    };
  });
}

function summary(
  names: string[],
  totals: DailyUsageTotal[],
): DailyUsageSummary {
  return {
    source_bytes: totals.reduce(
      (total, day) => total + BigInt(day.source_bytes),
      0n,
    ).toString(),
    archive_count: totals.reduce(
      (total, day) => total + day.archive_count,
      0,
    ),
    archive_hour_count: totals.reduce(
      (total, day) => total + day.archive_hour_count,
      0,
    ),
    active_key_count: names.length,
    day_count: totals.length,
  };
}

export function makeDailySnapshot(
  query: DashboardQuery = FIXTURE_QUERY,
): DailyFixtureSnapshot {
  const days = dateRange(query.from, query.to);
  const needle = query.search.trim().toLowerCase();
  const names = needle.length === 0
    ? [...VISIBLE_NAMES]
    : VISIBLE_NAMES.filter((name) => name.toLowerCase().includes(needle));
  const nameSet = new Set(names);
  const cells = baseCells(days).filter((cell) => nameSet.has(cell.key_name));
  const totals = dailyTotals(days, cells);
  return {
    metric_basis: "source_bytes",
    timezone: "Asia/Hong_Kong",
    from: query.from,
    to: query.to,
    using_test_data: false,
    names,
    days,
    cells,
    summary: summary(names, totals),
    daily_totals: totals,
    latest_sync_at: "2026-08-08T16:05:00Z",
  };
}

export function makeDailyPage(
  parameters: DailyRpcParameters,
): DailyUsagePageResponse {
  if (parameters.p_page_size !== 20) {
    throw new Error("Unexpected daily page size");
  }
  const snapshot = makeDailySnapshot({
    from: parameters.p_from,
    to: parameters.p_to,
    search: parameters.p_search,
  });
  const start = (parameters.p_page - 1) * parameters.p_page_size;
  const names = snapshot.names.slice(start, start + parameters.p_page_size);
  const nameSet = new Set(names);
  return {
    ...snapshot,
    names,
    cells: snapshot.cells.filter((cell) => nameSet.has(cell.key_name)),
    pagination: {
      page: parameters.p_page,
      page_size: parameters.p_page_size,
      total: snapshot.names.length,
    },
  };
}

function hourlyEntry(
  date: string,
  hour: number,
  sourceBytes: bigint,
  batchCount: number,
  usagePrecision: UsagePrecision,
): HourlyUsageEntry {
  const providers = providerBytes(sourceBytes);
  const localMidnight = Date.parse(`${date}T00:00:00+08:00`);
  return {
    hour_start: new Date(localMidnight + hour * 3_600_000).toISOString(),
    source_count: batchCount === 0 ? "0" : "1",
    source_bytes: sourceBytes.toString(),
    gpt_source_bytes: providers.gpt,
    claude_source_bytes: providers.claude,
    grok_source_bytes: providers.grok,
    batch_count: batchCount,
    usage_precision: usagePrecision,
  };
}

export function makeHourlyResponse(
  parameters: HourlyRpcParameters,
): HourlyUsageResponse {
  return {
    metric_basis: "source_bytes",
    timezone: "Asia/Hong_Kong",
    date: parameters.p_date,
    key_name: parameters.p_key_name,
    latest_sync_at: "2026-08-08T16:05:00Z",
    hours: [
      hourlyEntry(parameters.p_date, 0, 1024n, 1, "exact"),
      hourlyEntry(parameters.p_date, 3, 0n, 0, "exact"),
      hourlyEntry(parameters.p_date, 12, 4096n, 1, "batch_only"),
      hourlyEntry(
        parameters.p_date,
        23,
        BigInt(HUGE_SOURCE_BYTES),
        2,
        "exact",
      ),
    ],
  };
}
