export interface DashboardQuery {
  from: string;
  to: string;
  search: string;
  /** Client-side usage provider filter. Omitted means all providers. */
  provider?: ProviderFilter;
}

export type ProviderFilter = "all" | "gpt" | "claude";

export type UsagePrecision = "exact" | "batch_only";

export interface DailyUsageSummary {
  source_bytes: string;
  archive_count: number;
  archive_hour_count: number;
  active_key_count: number;
  day_count: number;
}

export interface DailyUsageTotal {
  date: string;
  source_bytes: string;
  archive_count: number;
  archive_hour_count: number;
  active_key_count: number;
}

export interface DailyUsageCell {
  date: string;
  key_name: string;
  source_count: string;
  source_bytes: string;
  gpt_source_bytes: string;
  claude_source_bytes: string;
  grok_source_bytes: string;
  usage_precision: UsagePrecision;
  jsonl_bytes: string | null;
  gpt_bytes: string | null;
  claude_bytes: string | null;
  grok_bytes: string | null;
  batch_count: number;
}

export interface DailyUsageResponse {
  metric_basis: "source_bytes";
  timezone: string;
  from: string;
  to: string;
  using_test_data: boolean;
  names: string[];
  days: string[];
  cells: DailyUsageCell[];
  summary: DailyUsageSummary;
  daily_totals: DailyUsageTotal[];
  latest_sync_at: string | null;
}

export interface DailyUsagePageResponse extends DailyUsageResponse {
  pagination: {
    page: number;
    page_size: number;
    total: number;
  };
}

export interface HourlyUsageEntry {
  hour_start: string;
  source_count: string;
  source_bytes: string;
  gpt_source_bytes: string;
  claude_source_bytes: string;
  grok_source_bytes: string;
  batch_count: number;
  usage_precision: UsagePrecision;
}

export interface HourlyUsageResponse {
  metric_basis: "source_bytes";
  timezone: string;
  date: string;
  key_name: string;
  latest_sync_at: string | null;
  hours: HourlyUsageEntry[];
}
