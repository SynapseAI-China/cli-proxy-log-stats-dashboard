import { afterEach, describe, expect, test, vi } from "vitest";
import {
  fetchHourlyUsage,
  validateHourlyUsageResponse,
} from "../src/hourly-api";
import type {
  HourlyUsageEntry,
  HourlyUsageResponse,
} from "../src/types";

const query = {
  date: "2026-08-08",
  keyName: "运营一组",
  timezone: "Asia/Hong_Kong",
};

function hourlyEntry(
  hourStart: string,
  overrides: Partial<HourlyUsageEntry> = {},
): HourlyUsageEntry {
  return {
    hour_start: hourStart,
    source_count: "41",
    source_bytes: "7007199254740963",
    gpt_source_bytes: "7007199254740963",
    claude_source_bytes: "0",
    grok_source_bytes: "0",
    batch_count: 1,
    usage_precision: "batch_only",
    ...overrides,
  };
}

function validResponse(): HourlyUsageResponse {
  return {
    metric_basis: "source_bytes",
    timezone: query.timezone,
    date: query.date,
    key_name: query.keyName,
    latest_sync_at: "2026-08-08T03:05:00+00:00",
    hours: [
      hourlyEntry("2026-08-07T16:00:00+00:00"),
      hourlyEntry("2026-08-07T19:00:00+00:00", {
        source_count: "1",
        source_bytes: "30",
        gpt_source_bytes: "30",
        batch_count: 1,
        usage_precision: "exact",
      }),
    ],
  };
}

function responseJson(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("hourly response validation", () => {
  test("accepts sparse ascending archive hours and decimals above 2^53", () => {
    const result = validateHourlyUsageResponse(validResponse(), query);

    expect(result?.hours).toHaveLength(2);
    expect(result?.hours[0].source_bytes).toBe("7007199254740963");
    expect(result?.hours[1].hour_start).toBe("2026-08-07T19:00:00+00:00");
  });

  test("accepts an empty sparse-hour result", () => {
    const response = validResponse();
    response.hours = [];

    expect(validateHourlyUsageResponse(response, query)?.hours).toEqual([]);
  });

  test.each([
    ["metric basis", (response: HourlyUsageResponse) => {
      response.metric_basis = "jsonl_bytes" as "source_bytes";
    }],
    ["date", (response: HourlyUsageResponse) => {
      response.date = "2026-08-07";
    }],
    ["key name", (response: HourlyUsageResponse) => {
      response.key_name = "其他人";
    }],
    ["timezone", (response: HourlyUsageResponse) => {
      response.timezone = "UTC";
    }],
  ])("rejects a mismatched %s", (_name, mutate) => {
    const response = validResponse();
    mutate(response);

    expect(validateHourlyUsageResponse(response, query)).toBeNull();
  });

  test.each([
    "2026-08-07T16:00:00",
    "2026-02-30T16:00:00Z",
    "2026-08-07T16:30:00Z",
    "2026-08-07T16:00:01Z",
    "2026-08-07T16:00:00.500Z",
    "2026-08-07T16:00:00.0001Z",
  ])("rejects invalid or non-hour-aligned hour_start %s", (hourStart) => {
    const response = validResponse();
    response.hours = [hourlyEntry(hourStart)];

    expect(validateHourlyUsageResponse(response, query)).toBeNull();
  });

  test("rejects an archive hour outside the requested date in the response timezone", () => {
    const response = validResponse();
    response.hours = [hourlyEntry("2026-08-08T16:00:00Z")];

    expect(validateHourlyUsageResponse(response, query)).toBeNull();
  });

  test("rejects duplicate archive-hour timestamps", () => {
    const response = validResponse();
    response.hours = [
      hourlyEntry("2026-08-07T16:00:00Z"),
      hourlyEntry("2026-08-07T16:00:00+00:00"),
    ];

    expect(validateHourlyUsageResponse(response, query)).toBeNull();
  });

  test("rejects descending archive-hour timestamps", () => {
    const response = validResponse();
    response.hours.reverse();

    expect(validateHourlyUsageResponse(response, query)).toBeNull();
  });

  test("rejects distinct instants that collide on one DST fallback local hour", () => {
    const fallbackQuery = {
      date: "2026-11-01",
      keyName: query.keyName,
      timezone: "America/New_York",
    };
    const response: HourlyUsageResponse = {
      ...validResponse(),
      timezone: fallbackQuery.timezone,
      date: fallbackQuery.date,
      hours: [
        hourlyEntry("2026-11-01T05:00:00Z"),
        hourlyEntry("2026-11-01T06:00:00Z"),
      ],
    };

    expect(validateHourlyUsageResponse(response, fallbackQuery)).toBeNull();
  });

  test("rejects more than 24 archive-hour entries even on a DST fallback date", () => {
    const fallbackQuery = {
      date: "2026-11-01",
      keyName: query.keyName,
      timezone: "America/New_York",
    };
    const firstHour = Date.parse("2026-11-01T04:00:00Z");
    const response: HourlyUsageResponse = {
      ...validResponse(),
      timezone: fallbackQuery.timezone,
      date: fallbackQuery.date,
      hours: Array.from({ length: 25 }, (_, index) =>
        hourlyEntry(new Date(firstHour + index * 3_600_000).toISOString())),
    };

    expect(validateHourlyUsageResponse(response, fallbackQuery)).toBeNull();
  });

  test.each([
    ["source count", (entry: HourlyUsageEntry) => { entry.source_count = "01"; }],
    ["source bytes", (entry: HourlyUsageEntry) => { entry.source_bytes = "-1"; }],
    ["GPT bytes", (entry: HourlyUsageEntry) => { entry.gpt_source_bytes = "1.5"; }],
    ["Claude bytes", (entry: HourlyUsageEntry) => { entry.claude_source_bytes = " 0"; }],
    ["Grok bytes", (entry: HourlyUsageEntry) => { entry.grok_source_bytes = ""; }],
  ])("rejects invalid decimal %s", (_name, mutate) => {
    const response = validResponse();
    mutate(response.hours[0]);

    expect(validateHourlyUsageResponse(response, query)).toBeNull();
  });

  test("rejects provider bytes that do not sum to source bytes", () => {
    const response = validResponse();
    response.hours[0].grok_source_bytes = "1";

    expect(validateHourlyUsageResponse(response, query)).toBeNull();
  });

  test.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid batch_count %s",
    (batchCount) => {
      const response = validResponse();
      response.hours[0].batch_count = batchCount;

      expect(validateHourlyUsageResponse(response, query)).toBeNull();
    },
  );

  test("rejects an invalid usage precision", () => {
    const response = validResponse();
    response.hours[0].usage_precision = "estimated" as "exact";

    expect(validateHourlyUsageResponse(response, query)).toBeNull();
  });

  test("rejects an invalid latest-sync timestamp", () => {
    const response = validResponse();
    response.latest_sync_at = "2026-08-08T03:05:00";

    expect(validateHourlyUsageResponse(response, query)).toBeNull();
  });
});

describe("hourly API requests", () => {
  test("posts only the exact date and key to the same-origin API", async () => {
    const fetchMock = vi.fn(async () => responseJson(validResponse()));
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    await fetchHourlyUsage(query, controller.signal);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/hourly", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        p_date: "2026-08-08",
        p_key_name: "运营一组",
      }),
      signal: controller.signal,
    });
    const [, request] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(request).not.toHaveProperty("credentials");
    expect(JSON.stringify(request.headers).toLowerCase()).not.toMatch(
      /apikey|authorization|sb_publishable_|sb_secret_/,
    );
  });

  test("rejects a non-success response without exposing its body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      responseJson({ error: "private database detail" }, 500)));

    let caught: Error | undefined;
    try {
      await fetchHourlyUsage(query);
    } catch (error) {
      caught = error as Error;
    }

    expect(caught?.message).toBe("request failed");
    expect(caught?.message).not.toContain("private database detail");
  });

  test("rejects malformed RPC JSON with a generic error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response("not-json", { status: 200 })));

    await expect(fetchHourlyUsage(query)).rejects.toThrow("invalid response");
  });

  test("propagates AbortError without wrapping it", async () => {
    const abortError = new DOMException("The operation was aborted.", "AbortError");
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw abortError;
    }));

    let caught: unknown;
    try {
      await fetchHourlyUsage(query);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBe(abortError);
  });

  test("propagates AbortError raised while parsing the response body", async () => {
    const abortError = new DOMException("The operation was aborted.", "AbortError");
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => {
        throw abortError;
      },
    }) as unknown as Response));

    let caught: unknown;
    try {
      await fetchHourlyUsage(query);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBe(abortError);
  });
});
