import type {
  DailyUsageCell,
  DailyUsagePageResponse,
  DailyUsageTotal,
  DashboardQuery,
} from "../../src/types";

export const usageQuery: DashboardQuery = {
  from: "2026-08-02",
  to: "2026-08-08",
  search: "",
};

export const usageDays = [
  "2026-08-02",
  "2026-08-03",
  "2026-08-04",
  "2026-08-05",
  "2026-08-06",
  "2026-08-07",
  "2026-08-08",
];

export const largeSourceBytes = "7007199254740993";
export const allNames = Array.from(
  { length: 21 },
  (_, index) => `人员 ${index + 1}`,
);

export function usageCell(
  name = "运营一组",
  date = usageQuery.to,
): DailyUsageCell {
  return {
    date,
    key_name: name,
    source_count: "3",
    source_bytes: largeSourceBytes,
    gpt_source_bytes: "7007199254740000",
    claude_source_bytes: "993",
    grok_source_bytes: "0",
    usage_precision: "exact",
    jsonl_bytes: "9007199254740993",
    gpt_bytes: "9007199254740000",
    claude_bytes: "993",
    grok_bytes: "0",
    batch_count: 2,
  };
}

export function zeroUsageCell(
  name: string,
  date = usageQuery.to,
): DailyUsageCell {
  return {
    ...usageCell(name, date),
    source_count: "0",
    source_bytes: "0",
    gpt_source_bytes: "0",
    claude_source_bytes: "0",
    grok_source_bytes: "0",
    jsonl_bytes: "0",
    gpt_bytes: "0",
    claude_bytes: "0",
    grok_bytes: "0",
    batch_count: 0,
  };
}

export function dailyTotals(activeKeyCount = 2): DailyUsageTotal[] {
  return usageDays.map((date) => ({
    date,
    source_bytes: date === usageQuery.to ? largeSourceBytes : "0",
    archive_count: date === usageQuery.to ? 2 : 0,
    archive_hour_count: date === usageQuery.to ? 1 : 0,
    active_key_count: date === usageQuery.to ? activeKeyCount : 0,
  }));
}

export function cellsForNames(names: string[]): DailyUsageCell[] {
  return names.map((name, index) =>
    index === 0 && name === allNames[0]
      ? usageCell(name)
      : zeroUsageCell(name));
}

export function validResponse(): DailyUsagePageResponse {
  return {
    metric_basis: "source_bytes",
    timezone: "Asia/Hong_Kong",
    from: usageQuery.from,
    to: usageQuery.to,
    using_test_data: false,
    pagination: { page: 1, page_size: 20, total: 2 },
    names: ["运营一组", "零用量"],
    days: [...usageDays],
    cells: [usageCell(), zeroUsageCell("零用量")],
    summary: {
      source_bytes: largeSourceBytes,
      archive_count: 2,
      archive_hour_count: 1,
      active_key_count: 2,
      day_count: usageDays.length,
    },
    daily_totals: dailyTotals(),
    latest_sync_at: "2026-08-08T03:00:00.123+08:00",
  };
}

export function multiPageResponse(page: number): DailyUsagePageResponse {
  const names = page === 1 ? allNames.slice(0, 20) : allNames.slice(20);
  return {
    ...validResponse(),
    pagination: { page, page_size: 20, total: allNames.length },
    names,
    cells: cellsForNames(names),
    summary: {
      ...validResponse().summary,
      active_key_count: allNames.length,
    },
    daily_totals: dailyTotals(allNames.length),
  };
}
