import type {
  DailyUsageCell,
  DailyUsagePageResponse,
  DailyUsageResponse,
  DashboardQuery,
} from "./types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL = /^(?:0|[1-9]\d*)$/;
const FALLBACK_KEY_NAME = /^key-[0-9a-f]{12}$/i;
const NON_RENDERING_KEY_NAME_CHARACTERS = /[\p{White_Space}\p{Cc}\p{Cf}]/gu;

function isDisplayableKeyName(name: string): boolean {
  if (name === "unauthenticated" || FALLBACK_KEY_NAME.test(name)) return false;
  return name.replace(NON_RENDERING_KEY_NAME_CHARACTERS, "").length > 0;
}

export const DAILY_PAGE_SIZE = 20;
export const MAX_DAILY_NAMES = 2_000;
export const MAX_DAILY_MATRIX_CELLS = 100_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown, minimum = 0): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
}

function isDateString(value: unknown): value is string {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function isTimezone(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 100) return false;
  try {
    new Intl.DateTimeFormat("zh-CN", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

function isTimestampOrNull(value: unknown): value is string | null {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(value);
  if (match === null) return false;
  const [, year, month, day, hour, minute, second, offsetHour, offsetMinute] = match;
  if (!isDateString(`${year}-${month}-${day}`) || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) {
    return false;
  }
  if (offsetHour !== undefined && (Number(offsetHour) > 23 || Number(offsetMinute) > 59)) return false;
  return !Number.isNaN(Date.parse(value));
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isDecimalString(value: unknown): value is string {
  return typeof value === "string" && DECIMAL.test(value);
}

function isCell(value: unknown): value is DailyUsageCell {
  if (!isRecord(value)) return false;
  if (!isDateString(value.date)) return false;
  if (typeof value.key_name !== "string" || value.key_name.length === 0) return false;
  if (![
    "source_bytes",
    "gpt_source_bytes",
    "claude_source_bytes",
    "grok_source_bytes",
  ].every((field) => isDecimalString(value[field])) || !isInteger(value.batch_count)) {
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
    !isTimestampOrNull(value.latest_sync_at) ||
    !isRecord(value.pagination) || !isInteger(value.pagination.page, 1) ||
    value.pagination.page_size !== DAILY_PAGE_SIZE || !isInteger(value.pagination.total)) {
    return null;
  }
  if (!isDateString(query.from) || !isDateString(query.to) || query.from > query.to ||
    value.from !== query.from || value.to !== query.to || value.from > value.to ||
    value.pagination.page !== expectedPage) {
    return null;
  }

  const requiredDays = expectedDays(query.from, query.to);
  if (value.days.length !== requiredDays.length ||
    !value.days.every((day, index) => isDateString(day) && day === requiredDays[index])) {
    return null;
  }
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
      sameStrings(page.days, first.days);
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
      cells.push(cell);
    });
  });

  if (names.length !== first.pagination.total) throw new Error("invalid response");
  const visibleNames = names.filter(isDisplayableKeyName);
  const visibleNameSet = new Set(visibleNames);
  return {
    metric_basis: first.metric_basis,
    timezone: first.timezone,
    from: first.from,
    to: first.to,
    using_test_data: first.using_test_data,
    names: visibleNames,
    days: first.days,
    cells: cells.filter((cell) => visibleNameSet.has(cell.key_name)),
    latest_sync_at: first.latest_sync_at,
  };
}

export async function fetchDailyUsage(
  query: DashboardQuery,
  signal?: AbortSignal,
): Promise<DailyUsageResponse> {
  const first = await fetchDailyPage(query, 1, signal);
  if (first.pagination.total > MAX_DAILY_NAMES ||
    BigInt(first.pagination.total) * BigInt(first.days.length) > BigInt(MAX_DAILY_MATRIX_CELLS)) {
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
