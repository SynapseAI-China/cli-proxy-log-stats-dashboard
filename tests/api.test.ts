import { afterEach, describe, expect, test, vi } from "vitest";
import {
  DAILY_PAGE_SIZE,
  fetchDailyUsage,
  mergeDailyUsagePages,
  validateDailyPageResponse,
} from "../src/api";
import type {
  DailyUsageCell,
  DailyUsagePageResponse,
  DashboardQuery,
} from "../src/types";

const query: DashboardQuery = {
  from: "2026-08-02",
  to: "2026-08-08",
  search: "",
};

const days = [
  "2026-08-02",
  "2026-08-03",
  "2026-08-04",
  "2026-08-05",
  "2026-08-06",
  "2026-08-07",
  "2026-08-08",
];

function usageCell(name = "运营一组", date = query.to): DailyUsageCell {
  return {
    date,
    key_name: name,
    source_bytes: "7007199254740993",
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

function validResponse(): DailyUsagePageResponse {
  return {
    metric_basis: "source_bytes",
    timezone: "Asia/Hong_Kong",
    from: query.from,
    to: query.to,
    using_test_data: false,
    pagination: { page: 1, page_size: DAILY_PAGE_SIZE, total: 2 },
    names: ["运营一组", "零用量"],
    days,
    cells: [
      usageCell(),
      {
        ...usageCell("零用量", "2026-08-07"),
        source_bytes: "0",
        gpt_source_bytes: "0",
        claude_source_bytes: "0",
        jsonl_bytes: "0",
        gpt_bytes: "0",
        claude_bytes: "0",
      },
    ],
    latest_sync_at: "2026-08-08T03:00:00.123+08:00",
  };
}

const allNames = Array.from({ length: 21 }, (_, index) => `人员 ${index + 1}`);

function multiPageResponse(page: number): DailyUsagePageResponse {
  return {
    ...validResponse(),
    pagination: { page, page_size: DAILY_PAGE_SIZE, total: allNames.length },
    names: page === 1 ? allNames.slice(0, DAILY_PAGE_SIZE) : allNames.slice(DAILY_PAGE_SIZE),
    cells: page === 1 ? [usageCell(allNames[0])] : [usageCell(allNames[20])],
  };
}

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
    expect(result.cells.map((cell) => cell.key_name)).toEqual(["人员 1", "人员 21"]);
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

  test("filters fallback and non-rendering names only after merging valid pages", () => {
    const hiddenNames = ["unauthenticated", "key-0123456789ab", "KEY-ABCDEF012345", "\t\u200B\u2060"];
    const visibleNames = ["key-operations", "key-123", "key-0123456789abc", "Unauthenticated Team", "  可见名称  "];
    const names = [...hiddenNames, ...visibleNames];
    const page: DailyUsagePageResponse = {
      ...validResponse(),
      pagination: { page: 1, page_size: DAILY_PAGE_SIZE, total: names.length },
      names,
      cells: names.map((name) => usageCell(name)),
    };

    const result = mergeDailyUsagePages([page]);

    expect(result.names).toEqual(visibleNames);
    expect(result.cells.map((cell) => cell.key_name)).toEqual(visibleNames);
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

  test("rejects pages whose name counts do not match their expected cardinality", () => {
    const first = multiPageResponse(1);
    const second = multiPageResponse(2);
    first.names = allNames.slice(0, 19);
    first.cells = [];
    second.names = allNames.slice(19);
    second.cells = [];

    expect(() => mergeDailyUsagePages([first, second])).toThrow("invalid response");
  });

  test.each([
    ["timezone", (page: DailyUsagePageResponse) => { page.timezone = "Europe/London"; }],
    ["using test data", (page: DailyUsagePageResponse) => { page.using_test_data = true; }],
    ["total", (page: DailyUsagePageResponse) => { page.pagination.total = 22; }],
    ["days", (page: DailyUsagePageResponse) => { page.days = [...page.days].reverse(); }],
    ["latest sync timestamp", (page: DailyUsagePageResponse) => { page.latest_sync_at = null; }],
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
    expect(result?.cells[0].jsonl_bytes).toBe("9007199254740993");
    expect(result?.cells[1].jsonl_bytes).toBe("0");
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
    ["cell date is outside days", () => ({ ...validResponse(), cells: [{ ...validResponse().cells[0], date: "2026-08-09" }] })],
    ["cell name is outside current names", () => ({ ...validResponse(), cells: [{ ...validResponse().cells[0], key_name: "其他" }] })],
    ["cell date and name pair is duplicated", () => ({ ...validResponse(), cells: [validResponse().cells[0], validResponse().cells[0]] })],
    ["provider source bytes do not sum to source bytes", () => ({ ...validResponse(), cells: [{ ...validResponse().cells[0], grok_source_bytes: "1" }] })],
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
