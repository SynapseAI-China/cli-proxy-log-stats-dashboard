import {
  isDateString,
  isDecimalString,
  isRecord,
  isSafeInteger,
  isTimestampOrNull,
  isTimezone,
} from "./api-validation";
import type {
  HourlyUsageEntry,
  HourlyUsageResponse,
} from "./types";

export interface HourlyUsageQuery {
  date: string;
  keyName: string;
  timezone: string;
}

interface ZonedHour {
  epochMilliseconds: number;
  date: string;
  hour: string;
  minute: string;
  second: string;
}

function zonedHour(value: unknown, timezone: string): ZonedHour | null {
  if (!isTimestampOrNull(value) || value === null) return null;
  const fraction = /\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1];
  if (fraction !== undefined && /[1-9]/.test(fraction)) return null;
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime()) || instant.getUTCMilliseconds() !== 0) {
    return null;
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  const year = values.get("year");
  const month = values.get("month");
  const day = values.get("day");
  const hour = values.get("hour");
  const minute = values.get("minute");
  const second = values.get("second");
  if (
    !year ||
    !month ||
    !day ||
    hour === undefined ||
    minute === undefined ||
    second === undefined
  ) {
    return null;
  }
  return {
    epochMilliseconds: instant.getTime(),
    date: `${year}-${month}-${day}`,
    hour,
    minute,
    second,
  };
}

function isHourlyEntry(value: unknown): value is HourlyUsageEntry {
  return isRecord(value) &&
    typeof value.hour_start === "string" &&
    [
      "source_count",
      "source_bytes",
      "gpt_source_bytes",
      "claude_source_bytes",
      "grok_source_bytes",
    ].every((field) => isDecimalString(value[field])) &&
    isSafeInteger(value.batch_count) &&
    (value.usage_precision === "exact" ||
      value.usage_precision === "batch_only");
}

export function validateHourlyUsageResponse(
  value: unknown,
  query: HourlyUsageQuery,
): HourlyUsageResponse | null {
  if (
    !isDateString(query.date) ||
    !isTimezone(query.timezone) ||
    typeof query.keyName !== "string" ||
    query.keyName.length === 0 ||
    !isRecord(value) ||
    value.metric_basis !== "source_bytes" ||
    value.timezone !== query.timezone ||
    value.date !== query.date ||
    value.key_name !== query.keyName ||
    !isTimestampOrNull(value.latest_sync_at) ||
    !Array.isArray(value.hours) ||
    value.hours.length > 24
  ) {
    return null;
  }

  let previousEpoch = Number.NEGATIVE_INFINITY;
  const localHours = new Set<string>();
  for (const entry of value.hours) {
    if (!isHourlyEntry(entry)) return null;
    if (
      BigInt(entry.gpt_source_bytes) +
        BigInt(entry.claude_source_bytes) +
        BigInt(entry.grok_source_bytes) !==
      BigInt(entry.source_bytes)
    ) {
      return null;
    }
    const archiveHour = zonedHour(entry.hour_start, query.timezone);
    const localHourKey = archiveHour === null
      ? ""
      : `${archiveHour.date}T${archiveHour.hour}`;
    if (
      archiveHour === null ||
      archiveHour.date !== query.date ||
      archiveHour.minute !== "00" ||
      archiveHour.second !== "00" ||
      archiveHour.epochMilliseconds <= previousEpoch ||
      localHours.has(localHourKey)
    ) {
      return null;
    }
    previousEpoch = archiveHour.epochMilliseconds;
    localHours.add(localHourKey);
  }

  return value as unknown as HourlyUsageResponse;
}

export async function fetchHourlyUsage(
  query: HourlyUsageQuery,
  signal?: AbortSignal,
): Promise<HourlyUsageResponse> {
  const response = await fetch("/api/hourly", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      p_date: query.date,
      p_key_name: query.keyName,
    }),
    signal,
  });
  if (!response.ok) throw new Error("request failed");

  let raw: unknown;
  try {
    raw = await response.json();
  } catch (error) {
    if (isRecord(error) && error.name === "AbortError") throw error;
    throw new Error("invalid response");
  }
  const data = validateHourlyUsageResponse(raw, query);
  if (data === null) throw new Error("invalid response");
  return data;
}
