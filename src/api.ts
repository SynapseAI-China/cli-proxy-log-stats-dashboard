import type {
  DailyUsageCell,
  DailyUsagePageResponse,
  DailyUsageResponse,
  DailyUsageSummary,
  DailyUsageTotal,
  DashboardQuery,
} from "./types";
import {
  isDateString,
  isDecimalString,
  isRecord,
  isSafeInteger,
  isTimestampOrNull,
  isTimezone,
} from "./api-validation";

export const DAILY_PAGE_SIZE = 20;
export const MAX_DAILY_NAMES = 2_000;
export const MAX_DAILY_POSITIONS = 100_000;

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isCell(value: unknown): value is DailyUsageCell {
  if (!isRecord(value)) return false;
  if (!isDateString(value.date)) return false;
  if (typeof value.key_name !== "string" || value.key_name.length === 0) return false;
  if (![
    "source_count",
    "source_bytes",
    "gpt_source_bytes",
    "claude_source_bytes",
    "grok_source_bytes",
  ].every((field) => isDecimalString(value[field])) ||
    !isSafeInteger(value.batch_count)) {
    return false;
  }
  if (value.usage_precision === "exact") {
    return ["jsonl_bytes", "gpt_bytes", "claude_bytes", "grok_bytes"].every(
      (field) => isDecimalString(value[field]),
    );
  }
  if (value.usage_precision === "batch_only") {
    return ["jsonl_bytes", "gpt_bytes", "claude_bytes", "grok_bytes"].every(
      (field) => value[field] === null,
    );
  }
  return false;
}

function isSummary(value: unknown): value is DailyUsageSummary {
  return isRecord(value) &&
    isDecimalString(value.source_bytes) &&
    isSafeInteger(value.archive_count) &&
    isSafeInteger(value.archive_hour_count) &&
    isSafeInteger(value.active_key_count) &&
    isSafeInteger(value.day_count, 1);
}

function isDailyTotal(value: unknown): value is DailyUsageTotal {
  return isRecord(value) &&
    isDateString(value.date) &&
    isDecimalString(value.source_bytes) &&
    isSafeInteger(value.archive_count) &&
    isSafeInteger(value.archive_hour_count) &&
    isSafeInteger(value.active_key_count);
}

function expectedDays(from: string, to: string): string[] {
  const result: string[] = [];
  for (let cursor = Date.parse(`${from}T00:00:00Z`); cursor <= Date.parse(`${to}T00:00:00Z`); cursor += 86_400_000) {
    result.push(new Date(cursor).toISOString().slice(0, 10));
  }
  return result;
}

function expectedPageNameCount(total: number, page: number): number {
  return Math.min(
    DAILY_PAGE_SIZE,
    Math.max(0, total - (page - 1) * DAILY_PAGE_SIZE),
  );
}

export function validateDailyPageResponse(
  value: unknown,
  query: DashboardQuery,
  expectedPage: number,
): DailyUsagePageResponse | null {
  if (!isRecord(value) || value.metric_basis !== "source_bytes" || !isTimezone(value.timezone) ||
    !isDateString(value.from) || !isDateString(value.to) ||
    typeof value.using_test_data !== "boolean" ||
    !isStringArray(value.names) || !isStringArray(value.days) ||
    !Array.isArray(value.cells) || !value.cells.every(isCell) ||
    !isSummary(value.summary) ||
    !Array.isArray(value.daily_totals) ||
    !value.daily_totals.every(isDailyTotal) ||
    !isTimestampOrNull(value.latest_sync_at) ||
    !isRecord(value.pagination) ||
    !isSafeInteger(value.pagination.page, 1) ||
    value.pagination.page_size !== DAILY_PAGE_SIZE ||
    !isSafeInteger(value.pagination.total)) {
    return null;
  }
  if (!isDateString(query.from) || !isDateString(query.to) || query.from > query.to ||
    value.from !== query.from || value.to !== query.to || value.from > value.to ||
    value.pagination.page !== expectedPage) {
    return null;
  }

  const days = value.days;
  const dailyTotals = value.daily_totals;
  const summary = value.summary;
  const requiredDays = expectedDays(query.from, query.to);
  if (days.length !== requiredDays.length ||
    !days.every((day, index) => isDateString(day) && day === requiredDays[index])) {
    return null;
  }
  if (
    dailyTotals.length !== days.length ||
    !dailyTotals.every((total, index) => total.date === days[index]) ||
    summary.day_count !== days.length ||
    summary.active_key_count !== value.pagination.total
  ) {
    return null;
  }
  const dailySourceBytes = dailyTotals.reduce(
    (total, entry) => total + BigInt(entry.source_bytes),
    0n,
  );
  if (dailySourceBytes !== BigInt(summary.source_bytes)) return null;
  if (value.names.length !== expectedPageNameCount(value.pagination.total, expectedPage) ||
    value.names.some((name) => name.length === 0) ||
    new Set(value.names).size !== value.names.length) {
    return null;
  }

  const allowedDays = new Set(value.days);
  const allowedNames = new Set(value.names);
  const cellPairs = new Set<string>();
  for (const cell of value.cells) {
    if (!allowedDays.has(cell.date) || !allowedNames.has(cell.key_name)) return null;
    const pair = JSON.stringify([cell.date, cell.key_name]);
    if (cellPairs.has(pair)) return null;
    cellPairs.add(pair);
    if (BigInt(cell.gpt_source_bytes) + BigInt(cell.claude_source_bytes) + BigInt(cell.grok_source_bytes) !== BigInt(cell.source_bytes)) {
      return null;
    }
    if (cell.usage_precision === "exact" &&
      BigInt(cell.gpt_bytes!) + BigInt(cell.claude_bytes!) + BigInt(cell.grok_bytes!) !== BigInt(cell.jsonl_bytes!)) {
      return null;
    }
  }
  return value as unknown as DailyUsagePageResponse;
}

async function fetchDailyPage(
  query: DashboardQuery,
  page: number,
  signal?: AbortSignal,
): Promise<DailyUsagePageResponse> {
  const response = await fetch("/api/daily", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      p_from: query.from,
      p_to: query.to,
      p_search: query.search,
      p_page: page,
      p_page_size: DAILY_PAGE_SIZE,
    }),
    signal,
  });
  if (!response.ok) throw new Error("request failed");
  let raw: unknown;
  try {
    raw = await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new Error("invalid response");
  }
  const data = validateDailyPageResponse(raw, query, page);
  if (data === null) throw new Error("invalid response");
  return data;
}

function sameStrings(left: string[], right: string[]): boolean {
  return left.length === right.length &&
    left.every((value, index) => value === right[index]);
}

function sameSummary(
  left: DailyUsageSummary,
  right: DailyUsageSummary,
): boolean {
  return left.source_bytes === right.source_bytes &&
    left.archive_count === right.archive_count &&
    left.archive_hour_count === right.archive_hour_count &&
    left.active_key_count === right.active_key_count &&
    left.day_count === right.day_count;
}

function sameDailyTotals(
  left: DailyUsageTotal[],
  right: DailyUsageTotal[],
): boolean {
  return left.length === right.length && left.every((entry, index) => {
    const candidate = right[index];
    return entry.date === candidate.date &&
      entry.source_bytes === candidate.source_bytes &&
      entry.archive_count === candidate.archive_count &&
      entry.archive_hour_count === candidate.archive_hour_count &&
      entry.active_key_count === candidate.active_key_count;
  });
}

const HIDDEN_FINGERPRINT = /^key-[0-9a-f]{12}$/i;
const NON_VISIBLE = /[\p{White_Space}\p{Cc}\p{Cf}]/gu;

export function isPublicKeyName(name: string): boolean {
  if (name === "unauthenticated" || HIDDEN_FINGERPRINT.test(name)) {
    return false;
  }
  return name.replace(NON_VISIBLE, "").length > 0;
}

export function mergeDailyUsagePages(
  pages: DailyUsagePageResponse[],
): DailyUsageResponse {
  if (pages.length === 0) throw new Error("invalid response");
  const first = pages[0];
  const expectedPageCount = Math.max(
    1,
    Math.ceil(first.pagination.total / DAILY_PAGE_SIZE),
  );
  if (pages.length !== expectedPageCount) throw new Error("invalid response");

  const names: string[] = [];
  const cells: DailyUsageCell[] = [];
  const seenNames = new Set<string>();
  const seenCells = new Set<string>();
  const namesWithCells = new Set<string>();

  pages.forEach((page, index) => {
    const expectedNameCount = expectedPageNameCount(
      first.pagination.total,
      index + 1,
    );
    const metadataMatches =
      page.pagination.page === index + 1 &&
      page.pagination.page_size === first.pagination.page_size &&
      page.pagination.total === first.pagination.total &&
      page.metric_basis === first.metric_basis &&
      page.timezone === first.timezone &&
      page.from === first.from &&
      page.to === first.to &&
      page.using_test_data === first.using_test_data &&
      page.latest_sync_at === first.latest_sync_at &&
      sameStrings(page.days, first.days) &&
      sameSummary(page.summary, first.summary) &&
      sameDailyTotals(page.daily_totals, first.daily_totals);
    if (!metadataMatches || page.names.length !== expectedNameCount) {
      throw new Error("invalid response");
    }

    page.names.forEach((name) => {
      if (seenNames.has(name)) throw new Error("invalid response");
      seenNames.add(name);
      names.push(name);
    });
    page.cells.forEach((cell) => {
      const key = JSON.stringify([cell.date, cell.key_name]);
      if (seenCells.has(key)) throw new Error("invalid response");
      seenCells.add(key);
      namesWithCells.add(cell.key_name);
      cells.push(cell);
    });
  });

  if (
    names.length !== first.pagination.total ||
    names.length !== first.summary.active_key_count ||
    namesWithCells.size !== names.length ||
    names.some((name) => !namesWithCells.has(name))
  ) {
    throw new Error("invalid response");
  }
  let mergedSourceBytes = 0n;
  const dailySourceBytes = new Map<string, bigint>();
  const dailyNames = new Map<string, Set<string>>();
  for (const cell of cells) {
    const sourceBytes = BigInt(cell.source_bytes);
    mergedSourceBytes += sourceBytes;
    dailySourceBytes.set(
      cell.date,
      (dailySourceBytes.get(cell.date) ?? 0n) + sourceBytes,
    );
    const namesForDay = dailyNames.get(cell.date) ?? new Set<string>();
    namesForDay.add(cell.key_name);
    dailyNames.set(cell.date, namesForDay);
  }
  if (mergedSourceBytes !== BigInt(first.summary.source_bytes)) {
    throw new Error("invalid response");
  }
  for (const total of first.daily_totals) {
    if (
      (dailySourceBytes.get(total.date) ?? 0n) !==
        BigInt(total.source_bytes) ||
      (dailyNames.get(total.date)?.size ?? 0) !== total.active_key_count
    ) {
      throw new Error("invalid response");
    }
  }

  const visibleNames = names.filter(isPublicKeyName);
  const visibleNameSet = new Set(visibleNames);
  const visibleCells = cells.filter((cell) => visibleNameSet.has(cell.key_name));
  return {
    metric_basis: first.metric_basis,
    timezone: first.timezone,
    from: first.from,
    to: first.to,
    using_test_data: first.using_test_data,
    names: visibleNames,
    days: first.days,
    cells: visibleCells,
    summary: first.summary,
    daily_totals: first.daily_totals,
    latest_sync_at: first.latest_sync_at,
  };
}

export async function fetchDailyUsage(
  query: DashboardQuery,
  signal?: AbortSignal,
): Promise<DailyUsageResponse> {
  const first = await fetchDailyPage(query, 1, signal);
  if (first.pagination.total > MAX_DAILY_NAMES ||
    BigInt(first.pagination.total) * BigInt(first.days.length) >
      BigInt(MAX_DAILY_POSITIONS)) {
    throw new Error("invalid response");
  }
  const pageCount = Math.max(
    1,
    Math.ceil(first.pagination.total / DAILY_PAGE_SIZE),
  );
  const pages = [first];
  for (let page = 2; page <= pageCount; page += 1) {
    pages.push(await fetchDailyPage(query, page, signal));
  }
  return mergeDailyUsagePages(pages);
}
