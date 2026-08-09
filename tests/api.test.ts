import { afterEach, describe, expect, test, vi } from "vitest";
import {
  DAILY_PAGE_SIZE,
  fetchDailyUsage,
  isPublicKeyName,
  mergeDailyUsagePages,
  validateDailyPageResponse,
} from "../src/api";
import type { DailyUsagePageResponse, DashboardQuery } from "../src/types";
import {
  allNames,
  cellsForNames,
  dailyTotals,
  largeSourceBytes,
  multiPageResponse,
  usageCell,
  usageDays as days,
  usageQuery as query,
  validResponse,
  zeroUsageCell,
} from "./fixtures/usage";

function responseJson(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function requestPage(request: RequestInit): number {
  return JSON.parse(String(request.body)).p_page as number;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("daily API requests", () => {
  test("posts the dashboard query to the same-origin API without browser credentials", async () => {
    const fetchMock = vi.fn(async () => responseJson(validResponse()));
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    await fetchDailyUsage(query, controller.signal);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/daily", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        p_from: "2026-08-02",
        p_to: "2026-08-08",
        p_search: "",
        p_page: 1,
        p_page_size: DAILY_PAGE_SIZE,
      }),
      signal: controller.signal,
    });

    const [, request] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const serializedHeaders = JSON.stringify(request.headers).toLowerCase();
    for (const forbidden of ["apikey", "authorization", "sb_publishable_", "sb_secret_"]) {
      expect(serializedHeaders).not.toContain(forbidden);
    }
    expect(request).not.toHaveProperty("credentials");
  });

  test("fetches and merges 21 names in page order using the original signal for every request", async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, request?: RequestInit) => {
      return responseJson(multiPageResponse(requestPage(request!)));
    });
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    const result = await fetchDailyUsage(query, controller.signal);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([, request]) => requestPage(request!))).toEqual([1, 2]);
    expect(fetchMock.mock.calls.every(([, request]) => {
      const body = JSON.parse(String(request!.body));
      return body.p_page_size === DAILY_PAGE_SIZE && request!.signal === controller.signal;
    })).toBe(true);
    expect(result.names).toEqual(allNames);
    expect(result.cells.map((cell) => cell.key_name)).toEqual(allNames);
    expect(result.summary.source_bytes).toBe(largeSourceBytes);
    expect(result.daily_totals).toEqual(dailyTotals(allNames.length));
    expect(result).not.toHaveProperty("pagination");
  });

  test("rejects a total above the all-name limit before requesting page two", async () => {
    const requestedPages: number[] = [];
    const fetchMock = vi.fn(async (_input: string | URL | Request, request?: RequestInit) => {
      const page = requestPage(request!);
      requestedPages.push(page);
      return responseJson({
        ...validResponse(),
        pagination: { page, page_size: DAILY_PAGE_SIZE, total: 2_001 },
        names: page === 1 ? allNames.slice(0, DAILY_PAGE_SIZE) : [],
        cells: [],
        summary: {
          ...validResponse().summary,
          active_key_count: 2_001,
        },
        daily_totals: dailyTotals(2_001),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchDailyUsage(query)).rejects.toThrow("invalid response");

    expect(requestedPages).toEqual([1]);
  });

  test("rejects a matrix above the cell limit before requesting page two", async () => {
    const matrixQuery: DashboardQuery = {
      from: "2026-01-01",
      to: "2026-02-20",
      search: "",
    };
    const matrixDays = Array.from({ length: 51 }, (_, index) =>
      new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10));
    const matrixDailyTotals = matrixDays.map((date) => ({
      date,
      source_bytes: date === matrixQuery.to ? largeSourceBytes : "0",
      archive_count: date === matrixQuery.to ? 2 : 0,
      archive_hour_count: date === matrixQuery.to ? 1 : 0,
      active_key_count: date === matrixQuery.to ? 2_000 : 0,
    }));
    const requestedPages: number[] = [];
    const fetchMock = vi.fn(async (_input: string | URL | Request, request?: RequestInit) => {
      const page = requestPage(request!);
      requestedPages.push(page);
      return responseJson({
        ...validResponse(),
        from: matrixQuery.from,
        to: matrixQuery.to,
        pagination: { page, page_size: DAILY_PAGE_SIZE, total: 2_000 },
        names: page === 1 ? allNames.slice(0, DAILY_PAGE_SIZE) : [],
        days: matrixDays,
        cells: [],
        summary: {
          ...validResponse().summary,
          active_key_count: 2_000,
          day_count: matrixDays.length,
        },
        daily_totals: matrixDailyTotals,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchDailyUsage(matrixQuery)).rejects.toThrow("invalid response");

    expect(requestedPages).toEqual([1]);
  });

  test("stops requesting later pages after a page-two failure", async () => {
    const threePageNames = Array.from({ length: 41 }, (_, index) => `人员 ${index + 1}`);
    const requestedPages: number[] = [];
    const fetchMock = vi.fn(async (_input: string | URL | Request, request?: RequestInit) => {
      const page = requestPage(request!);
      requestedPages.push(page);
      if (page === 2) return responseJson({ error: "private database detail" }, 500);
      const start = (page - 1) * DAILY_PAGE_SIZE;
      return responseJson({
        ...validResponse(),
        pagination: { page, page_size: DAILY_PAGE_SIZE, total: threePageNames.length },
        names: threePageNames.slice(start, start + DAILY_PAGE_SIZE),
        cells: [],
        summary: {
          ...validResponse().summary,
          active_key_count: threePageNames.length,
        },
        daily_totals: dailyTotals(threePageNames.length),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchDailyUsage(query)).rejects.toThrow("request failed");

    expect(requestedPages).toEqual([1, 2]);
  });

  test("rejects a non-success page-two response without exposing its body", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_input: string | URL | Request, request?: RequestInit) => {
      return requestPage(request!) === 1
        ? responseJson(multiPageResponse(1))
        : responseJson({ error: "private database detail" }, 500);
    }));

    let caught: Error | undefined;
    try {
      await fetchDailyUsage(query);
    } catch (error) {
      caught = error as Error;
    }

    expect(caught?.message).toBe("request failed");
    expect(caught?.message).not.toContain("private database detail");
  });

  test("propagates a page-two AbortError as-is", async () => {
    const abortError = new DOMException("The operation was aborted.", "AbortError");
    vi.stubGlobal("fetch", vi.fn(async (_input: string | URL | Request, request?: RequestInit) => {
      if (requestPage(request!) === 2) throw abortError;
      return responseJson(multiPageResponse(1));
    }));

    let caught: unknown;
    try {
      await fetchDailyUsage(query);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBe(abortError);
  });

  test("rejects a non-success first-page response without exposing its body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => responseJson({ error: "private database detail" }, 500)));

    let caught: Error | undefined;
    try {
      await fetchDailyUsage(query);
    } catch (error) {
      caught = error as Error;
    }

    expect(caught?.message).toBe("request failed");
    expect(caught?.message).not.toContain("private database detail");
  });

  test("rejects malformed RPC JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not-json", { status: 200 })));

    await expect(fetchDailyUsage(query)).rejects.toThrow("invalid response");
  });

  test("rejects duplicate names across pages", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_input: string | URL | Request, request?: RequestInit) => {
      const page = requestPage(request!);
      const payload = multiPageResponse(page);
      if (page === 2) payload.names = [allNames[0]];
      return responseJson(payload);
    }));

    await expect(fetchDailyUsage(query)).rejects.toThrow("invalid response");
  });

  test("rejects duplicate date and name cells across pages", () => {
    const first = multiPageResponse(1);
    const second = multiPageResponse(2);
    second.cells = [{ ...first.cells[0] }];

    expect(() => mergeDailyUsagePages([first, second])).toThrow("invalid response");
  });

  test("rejects a final unique-name count that differs from total", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_input: string | URL | Request, request?: RequestInit) => {
      const page = requestPage(request!);
      const payload = multiPageResponse(page);
      if (page === 2) {
        payload.names = [];
        payload.cells = [];
      }
      return responseJson(payload);
    }));

    await expect(fetchDailyUsage(query)).rejects.toThrow("invalid response");
  });

  test("rejects a visible name that never appears in any merged cell", () => {
    const response = validResponse();
    response.cells = [usageCell()];
    response.daily_totals = dailyTotals(1);

    expect(() => mergeDailyUsagePages([response])).toThrow("invalid response");
  });

  test("rejects a hidden fallback name that never appears in any merged cell", () => {
    const response = validResponse();
    response.names = ["运营一组", "key-0123456789ab"];
    response.cells = [usageCell()];
    response.daily_totals = dailyTotals(1);

    expect(() => mergeDailyUsagePages([response])).toThrow("invalid response");
  });

  test("rejects pages whose name counts do not match their expected cardinality", () => {
    const first = multiPageResponse(1);
    const second = multiPageResponse(2);
    first.names = allNames.slice(0, 19);
    first.cells = [];
    second.names = allNames.slice(19);
    second.cells = [];

    expect(() => mergeDailyUsagePages([first, second])).toThrow("invalid response");
  });

  test("reconciles complete transport totals before hiding fallback names", () => {
    const hiddenNames = [
      "unauthenticated",
      "key-0123456789ab",
      "KEY-ABCDEF012345",
    ];
    const response = validResponse();
    response.names = ["运营一组", "key-operations", ...hiddenNames];
    response.pagination.total = response.names.length;
    response.cells = [
      usageCell(),
      zeroUsageCell("key-operations"),
      ...hiddenNames.map((name) => zeroUsageCell(name)),
    ];
    response.summary.active_key_count = response.names.length;
    response.daily_totals = dailyTotals(response.names.length);

    const result = mergeDailyUsagePages([response]);

    expect(result.names).toEqual(["运营一组", "key-operations"]);
    expect(result.cells.map((cell) => cell.key_name)).toEqual([
      "运营一组",
      "key-operations",
    ]);
    expect(result.summary.active_key_count).toBe(5);
    expect(result.summary.source_bytes).toBe(largeSourceBytes);
  });

  test("rejects merged cells whose bytes differ from the page-independent summary", () => {
    const response = validResponse();
    response.summary.source_bytes = "1";

    expect(() => mergeDailyUsagePages([response])).toThrow("invalid response");
  });

  test("rejects daily active-key totals that differ from merged cells", () => {
    const response = validResponse();
    response.daily_totals[response.daily_totals.length - 1].active_key_count = 1;

    expect(() => mergeDailyUsagePages([response])).toThrow("invalid response");
  });

  test.each([
    ["timezone", (page: DailyUsagePageResponse) => { page.timezone = "Europe/London"; }],
    ["using test data", (page: DailyUsagePageResponse) => { page.using_test_data = true; }],
    ["total", (page: DailyUsagePageResponse) => { page.pagination.total = 22; }],
    ["days", (page: DailyUsagePageResponse) => { page.days = [...page.days].reverse(); }],
    ["latest sync timestamp", (page: DailyUsagePageResponse) => { page.latest_sync_at = null; }],
    ["summary", (page: DailyUsagePageResponse) => { page.summary.archive_count += 1; }],
    ["daily totals", (page: DailyUsagePageResponse) => { page.daily_totals[0].archive_count += 1; }],
  ])("rejects page-two %s metadata mismatches", async (_name, mutate) => {
    vi.stubGlobal("fetch", vi.fn(async (_input: string | URL | Request, request?: RequestInit) => {
      const page = requestPage(request!);
      const payload = multiPageResponse(page);
      if (page === 2) mutate(payload);
      return responseJson(payload);
    }));

    await expect(fetchDailyUsage(query)).rejects.toThrow("invalid response");
  });
});

describe("daily API page validation", () => {
  test("accepts missing cells, explicit zero, and decimal strings above 2^53", () => {
    const result = validateDailyPageResponse(validResponse(), query, 1);

    expect(result?.cells).toHaveLength(2);
    expect(result?.metric_basis).toBe("source_bytes");
    expect(result?.cells[0].source_bytes).toBe("7007199254740993");
    expect(result?.cells[0].source_count).toBe("3");
    expect(result?.cells[0].jsonl_bytes).toBe("9007199254740993");
    expect(result?.cells[1].source_count).toBe("0");
    expect(result?.cells[1].jsonl_bytes).toBe("0");
    expect(result?.summary.source_bytes).toBe(largeSourceBytes);
    expect(result?.daily_totals).toEqual(dailyTotals());
  });

  test("accepts batch-only cells with exact source bytes and unknown per-name JSONL", () => {
    const response = validResponse();
    response.cells[0] = {
      ...response.cells[0],
      usage_precision: "batch_only",
      jsonl_bytes: null,
      gpt_bytes: null,
      claude_bytes: null,
      grok_bytes: null,
    };

    const result = validateDailyPageResponse(response, query, 1);

    expect(result?.cells[0].source_bytes).toBe("7007199254740993");
    expect(result?.cells[0].jsonl_bytes).toBeNull();
  });

  test.each([
    ["metric basis differs", () => ({ ...validResponse(), metric_basis: "jsonl_bytes" })],
    ["response from differs from request", () => ({ ...validResponse(), from: "2026-08-03" })],
    ["response to differs from request", () => ({ ...validResponse(), to: "2026-08-07" })],
    ["response range is reversed", () => ({ ...validResponse(), from: "2026-08-09" })],
    ["pagination page differs from expected page", () => ({ ...validResponse(), pagination: { page: 2, page_size: DAILY_PAGE_SIZE, total: 2 } })],
    ["pagination page is invalid", () => ({ ...validResponse(), pagination: { page: 0, page_size: DAILY_PAGE_SIZE, total: 2 } })],
    ["pagination page size differs from the transport size", () => ({ ...validResponse(), pagination: { page: 1, page_size: DAILY_PAGE_SIZE - 1, total: 2 } })],
    ["days are descending", () => ({ ...validResponse(), days: [...days].reverse() })],
    ["days contain a duplicate", () => ({ ...validResponse(), days: [...days.slice(0, 6), "2026-08-07"] })],
    ["days omit a date", () => ({ ...validResponse(), days: days.filter((day) => day !== "2026-08-04") })],
    ["names contain a duplicate", () => ({ ...validResponse(), names: ["运营一组", "运营一组"] })],
    ["names exceed page size", () => ({ ...validResponse(), names: Array.from({ length: DAILY_PAGE_SIZE + 1 }, (_, index) => `人员 ${index}`) })],
    ["summary is missing", () => {
      const response = validResponse() as unknown as Record<string, unknown>;
      delete response.summary;
      return response;
    }],
    ["summary is malformed", () => ({ ...validResponse(), summary: { ...validResponse().summary, source_bytes: "01" } })],
    ["summary bytes differ from daily totals", () => ({ ...validResponse(), summary: { ...validResponse().summary, source_bytes: "1" } })],
    ["summary day count differs from days", () => ({ ...validResponse(), summary: { ...validResponse().summary, day_count: days.length - 1 } })],
    ["daily totals are missing", () => {
      const response = validResponse() as unknown as Record<string, unknown>;
      delete response.daily_totals;
      return response;
    }],
    ["daily total dates differ from days", () => ({ ...validResponse(), daily_totals: [{ ...dailyTotals()[0], date: "2026-08-01" }, ...dailyTotals().slice(1)] })],
    ["daily total is malformed", () => ({ ...validResponse(), daily_totals: [{ ...dailyTotals()[0], active_key_count: -1 }, ...dailyTotals().slice(1)] })],
    ["cell date is outside days", () => ({ ...validResponse(), cells: [{ ...validResponse().cells[0], date: "2026-08-09" }] })],
    ["cell name is outside current names", () => ({ ...validResponse(), cells: [{ ...validResponse().cells[0], key_name: "其他" }] })],
    ["cell date and name pair is duplicated", () => ({ ...validResponse(), cells: [validResponse().cells[0], validResponse().cells[0]] })],
    ["provider source bytes do not sum to source bytes", () => ({ ...validResponse(), cells: [{ ...validResponse().cells[0], grok_source_bytes: "1" }] })],
    ["cell source count is invalid", () => ({ ...validResponse(), cells: [{ ...validResponse().cells[0], source_count: "01" }] })],
    ["exact JSONL provider bytes do not sum to JSONL bytes", () => ({ ...validResponse(), cells: [{ ...validResponse().cells[0], grok_bytes: "1" }] })],
    ["batch-only precision exposes JSONL bytes", () => ({ ...validResponse(), cells: [{ ...validResponse().cells[0], usage_precision: "batch_only" }] })],
    ["exact precision omits JSONL bytes", () => ({ ...validResponse(), cells: [{ ...validResponse().cells[0], jsonl_bytes: null, gpt_bytes: null, claude_bytes: null, grok_bytes: null }] })],
    ["timestamp has no RFC3339 offset", () => ({ ...validResponse(), latest_sync_at: "2026-08-08T03:00:00" })],
    ["timestamp has an invalid calendar date", () => ({ ...validResponse(), latest_sync_at: "2026-02-30T03:00:00Z" })],
    ["timestamp has an invalid time", () => ({ ...validResponse(), latest_sync_at: "2026-08-08T24:00:00Z" })],
  ])("rejects when %s", (_name, buildResponse) => {
    expect(validateDailyPageResponse(buildResponse(), query, 1)).toBeNull();
  });

  test("fetch rejects a structurally valid payload for a different query", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => responseJson({
      ...validResponse(),
      from: "2026-08-03",
    })));

    await expect(fetchDailyUsage(query)).rejects.toThrow("invalid response");
  });
});

describe("public key-name defense in depth", () => {
  test.each(["unauthenticated", "key-0123456789ab", "KEY-ABCDEF012345", " \t\n", "\u200b"])(
    "hides %j",
    (name) => {
      expect(isPublicKeyName(name)).toBe(false);
    },
  );

  test.each(["key-operations", "key-123", "Unauthenticated Team", "运营一组"])(
    "keeps %j visible",
    (name) => {
      expect(isPublicKeyName(name)).toBe(true);
    },
  );

  test("validates a hidden-name page before applying the fallback filter", async () => {
    const response = validResponse();
    response.names = ["运营一组", "key-0123456789ab"];
    response.cells = [
      usageCell(),
      { ...zeroUsageCell("key-0123456789ab"), source_count: "01" },
    ];

    vi.stubGlobal("fetch", vi.fn(async () => responseJson(response)));

    await expect(fetchDailyUsage(query)).rejects.toThrow("invalid response");
  });
});
