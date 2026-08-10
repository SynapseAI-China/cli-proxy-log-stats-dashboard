import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  DashboardApp,
} from "../src/app";
import type {
  DailyFetcher,
  HourlyFetcher,
} from "../src/app";
import type {
  DailyUsageCell,
  DailyUsageResponse,
  HourlyUsageResponse,
} from "../src/types";

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  return {
    promise: new Promise<T>((done, fail) => {
      resolve = done;
      reject = fail;
    }),
    resolve,
    reject,
  };
}

function cell(
  date: string,
  name: string,
  sourceBytes: string,
): DailyUsageCell {
  return {
    date,
    key_name: name,
    source_count: sourceBytes === "0" ? "0" : "1",
    source_bytes: sourceBytes,
    gpt_source_bytes: sourceBytes,
    claude_source_bytes: "0",
    grok_source_bytes: "0",
    usage_precision: "exact",
    jsonl_bytes: sourceBytes,
    gpt_bytes: sourceBytes,
    claude_bytes: "0",
    grok_bytes: "0",
    batch_count: 1,
  };
}

function dailyResponse(latestSyncAt = "old"): DailyUsageResponse {
  const days = ["2026-08-06", "2026-08-07", "2026-08-08"];
  return {
    metric_basis: "source_bytes",
    timezone: "Asia/Hong_Kong",
    from: days[0],
    to: days[2],
    using_test_data: false,
    names: ["甲", "乙"],
    days,
    cells: [
      cell("2026-08-07", "甲", "10"),
      cell("2026-08-08", "乙", "20"),
    ],
    summary: {
      source_bytes: "30",
      archive_count: 2,
      archive_hour_count: 2,
      active_key_count: 2,
      day_count: days.length,
    },
    daily_totals: [
      {
        date: "2026-08-06",
        source_bytes: "0",
        archive_count: 0,
        archive_hour_count: 0,
        active_key_count: 0,
      },
      {
        date: "2026-08-07",
        source_bytes: "10",
        archive_count: 1,
        archive_hour_count: 1,
        active_key_count: 1,
      },
      {
        date: "2026-08-08",
        source_bytes: "20",
        archive_count: 1,
        archive_hour_count: 1,
        active_key_count: 1,
      },
    ],
    latest_sync_at: latestSyncAt,
  };
}

function dailyResponseWithoutFirstPerson(
  latestSyncAt = "new",
): DailyUsageResponse {
  const response = dailyResponse(latestSyncAt);
  response.names = ["乙"];
  response.cells = response.cells.filter((entry) => entry.key_name === "乙");
  response.summary = {
    ...response.summary,
    source_bytes: "20",
    archive_count: 1,
    archive_hour_count: 1,
    active_key_count: 1,
  };
  response.daily_totals = response.daily_totals.map((total) => ({
    ...total,
    source_bytes: total.date === "2026-08-08" ? "20" : "0",
    archive_count: total.date === "2026-08-08" ? 1 : 0,
    archive_hour_count: total.date === "2026-08-08" ? 1 : 0,
    active_key_count: total.date === "2026-08-08" ? 1 : 0,
  }));
  return response;
}

function emptyDailyResponse(): DailyUsageResponse {
  const response = dailyResponse();
  response.names = [];
  response.cells = [];
  return response;
}

function hourStart(date: string, hour = 0): string {
  return new Date(
    Date.parse(`${date}T00:00:00+08:00`) + hour * 3_600_000,
  ).toISOString();
}

function hourlyResponse(
  date: string,
  keyName: string,
  sourceBytes = "1",
): HourlyUsageResponse {
  return {
    metric_basis: "source_bytes",
    timezone: "Asia/Hong_Kong",
    date,
    key_name: keyName,
    latest_sync_at: "2026-08-08T16:05:00Z",
    hours: [{
      hour_start: hourStart(date),
      source_count: "1",
      source_bytes: sourceBytes,
      gpt_source_bytes: sourceBytes,
      claude_source_bytes: "0",
      grok_source_bytes: "0",
      batch_count: 1,
      usage_precision: "exact",
    }],
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function personButton(root: HTMLElement, name: string): HTMLButtonElement {
  const button = Array.from(
    root.querySelectorAll<HTMLButtonElement>('[data-action="toggle-person"]'),
  ).find((candidate) => candidate.textContent?.includes(name));
  if (button === undefined) throw new Error(`Missing person ${name}`);
  return button;
}

function dayButton(root: HTMLElement, date: string): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(
    `[data-action="toggle-day"][data-date="${date}"]`,
  );
  if (button === null) throw new Error(`Missing day ${date}`);
  return button;
}

function tabButton(root: HTMLElement, tab: "day" | "hour"): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(
    `[data-action="person-tab"][data-tab="${tab}"]`,
  );
  if (button === null) throw new Error(`Missing ${tab} tab`);
  return button;
}

function startApp(
  dailyFetcher: DailyFetcher,
  hourlyFetcher: HourlyFetcher,
): HTMLElement {
  window.history.replaceState(
    null,
    "",
    "/?from=2026-08-06&to=2026-08-08&search=",
  );
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  const app = new DashboardApp(root, dailyFetcher, hourlyFetcher);
  activeApps.push(app);
  app.start();
  return root;
}

const activeApps: DashboardApp[] = [];

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  while (activeApps.length > 0) {
    activeApps.pop()!.stop();
  }
});

describe("lazy archive-hour loading", () => {
  test("loads only after the hour tab opens and defaults to the newest recorded date", async () => {
    const requests: Array<{
      query: Parameters<HourlyFetcher>[0];
      deferred: Deferred<HourlyUsageResponse>;
    }> = [];
    const hourlyFetcher: HourlyFetcher = (query) => {
      const pending = deferred<HourlyUsageResponse>();
      requests.push({ query: { ...query }, deferred: pending });
      return pending.promise;
    };
    const root = startApp(async () => dailyResponse(), hourlyFetcher);
    await flush();

    personButton(root, "甲").click();
    expect(requests).toHaveLength(0);
    tabButton(root, "hour").click();

    expect(requests).toHaveLength(1);
    expect(requests[0].query).toEqual({
      date: "2026-08-07",
      keyName: "甲",
      timezone: "Asia/Hong_Kong",
    });
    expect(root.textContent).toContain("正在加载归档小时");

    requests[0].deferred.resolve(hourlyResponse("2026-08-07", "甲", "11"));
    await flush();
    expect(root.querySelector('[data-hour="0"]')?.textContent).toContain("11 B");
    expect(root.querySelectorAll("[data-hour]")).toHaveLength(24);
  });

  test("aborts an obsolete person request and suppresses its late response", async () => {
    const requests: Array<{
      query: Parameters<HourlyFetcher>[0];
      signal: AbortSignal | undefined;
      deferred: Deferred<HourlyUsageResponse>;
    }> = [];
    const hourlyFetcher: HourlyFetcher = (query, signal) => {
      const pending = deferred<HourlyUsageResponse>();
      requests.push({ query: { ...query }, signal, deferred: pending });
      return pending.promise;
    };
    const root = startApp(async () => dailyResponse(), hourlyFetcher);
    await flush();

    personButton(root, "甲").click();
    tabButton(root, "hour").click();
    expect(requests).toHaveLength(1);

    personButton(root, "乙").click();
    expect(requests[0].signal?.aborted).toBe(true);
    tabButton(root, "hour").click();
    expect(requests).toHaveLength(2);

    requests[0].deferred.resolve(hourlyResponse("2026-08-07", "甲", "999"));
    await flush();
    expect(root.textContent).not.toContain("999 B");
    expect(root.textContent).toContain("正在加载归档小时");

    requests[1].deferred.resolve(hourlyResponse("2026-08-08", "乙", "22"));
    await flush();
    expect(root.querySelector('[data-hour="0"]')?.textContent).toContain("22 B");
  });

  test("aborts and replaces an hourly request when the selected date changes", async () => {
    const requests: Array<{
      query: Parameters<HourlyFetcher>[0];
      signal: AbortSignal | undefined;
      deferred: Deferred<HourlyUsageResponse>;
    }> = [];
    const hourlyFetcher: HourlyFetcher = (query, signal) => {
      const pending = deferred<HourlyUsageResponse>();
      requests.push({ query: { ...query }, signal, deferred: pending });
      return pending.promise;
    };
    const root = startApp(async () => dailyResponse(), hourlyFetcher);
    await flush();

    personButton(root, "乙").click();
    tabButton(root, "hour").click();
    const select = root.querySelector<HTMLSelectElement>(
      '[data-action="hourly-date"]',
    )!;
    select.value = "2026-08-07";
    select.dispatchEvent(new Event("change", { bubbles: true }));

    expect(requests).toHaveLength(2);
    expect(requests[0].signal?.aborted).toBe(true);
    expect(requests[1].query.date).toBe("2026-08-07");

    requests[0].deferred.resolve(hourlyResponse("2026-08-08", "乙", "999"));
    await flush();
    expect(root.textContent).not.toContain("999 B");
    expect(root.textContent).toContain("正在加载归档小时");

    requests[1].deferred.resolve(hourlyResponse("2026-08-07", "乙", "17"));
    await flush();
    expect(root.querySelector('[data-hour="0"]')?.textContent).toContain("17 B");
  });

  test("aborts an hourly request when the dashboard query changes", async () => {
    const requests: Array<{
      signal: AbortSignal | undefined;
      deferred: Deferred<HourlyUsageResponse>;
    }> = [];
    const hourlyFetcher: HourlyFetcher = (_query, signal) => {
      const pending = deferred<HourlyUsageResponse>();
      requests.push({ signal, deferred: pending });
      return pending.promise;
    };
    const root = startApp(async () => dailyResponse(), hourlyFetcher);
    await flush();

    personButton(root, "乙").click();
    tabButton(root, "hour").click();
    const search = root.querySelector<HTMLInputElement>('input[name="search"]')!;
    search.value = "refresh";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector<HTMLFormElement>("#search-form")!.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true }),
    );

    expect(requests[0].signal?.aborted).toBe(true);
    await flush();
    expect(requests).toHaveLength(2);

    requests[0].deferred.resolve(hourlyResponse("2026-08-08", "乙", "999"));
    await flush();
    expect(root.textContent).not.toContain("999 B");

    requests[1].deferred.resolve(hourlyResponse("2026-08-08", "乙", "25"));
    await flush();
    expect(root.querySelector('[data-hour="0"]')?.textContent).toContain("25 B");
  });

  test("aborts an hourly request when switching back to the day tab", async () => {
    const requests: Array<{
      signal: AbortSignal | undefined;
      deferred: Deferred<HourlyUsageResponse>;
    }> = [];
    const root = startApp(async () => dailyResponse(), (_query, signal) => {
      const pending = deferred<HourlyUsageResponse>();
      requests.push({ signal, deferred: pending });
      return pending.promise;
    });
    await flush();

    personButton(root, "乙").click();
    tabButton(root, "hour").click();
    tabButton(root, "day").click();
    expect(requests[0].signal?.aborted).toBe(true);

    requests[0].deferred.resolve(hourlyResponse("2026-08-08", "乙", "999"));
    await flush();
    expect(root.textContent).not.toContain("999 B");

    tabButton(root, "hour").click();
    expect(requests).toHaveLength(2);
  });

  test("aborts an hourly request when its person is collapsed", async () => {
    const requests: Array<{
      signal: AbortSignal | undefined;
      deferred: Deferred<HourlyUsageResponse>;
    }> = [];
    const root = startApp(async () => dailyResponse(), (_query, signal) => {
      const pending = deferred<HourlyUsageResponse>();
      requests.push({ signal, deferred: pending });
      return pending.promise;
    });
    await flush();

    personButton(root, "乙").click();
    tabButton(root, "hour").click();
    personButton(root, "乙").click();
    expect(requests[0].signal?.aborted).toBe(true);

    requests[0].deferred.resolve(hourlyResponse("2026-08-08", "乙", "999"));
    await flush();
    expect(root.textContent).not.toContain("999 B");

    personButton(root, "乙").click();
    tabButton(root, "hour").click();
    expect(requests).toHaveLength(2);
  });

  test("aborts and invalidates hourly work when the daily expansion changes", async () => {
    const requests: Array<{
      signal: AbortSignal | undefined;
      deferred: Deferred<HourlyUsageResponse>;
    }> = [];
    const root = startApp(async () => dailyResponse(), (_query, signal) => {
      const pending = deferred<HourlyUsageResponse>();
      requests.push({ signal, deferred: pending });
      return pending.promise;
    });
    await flush();

    personButton(root, "乙").click();
    tabButton(root, "hour").click();
    dayButton(root, "2026-08-07").click();
    expect(requests[0].signal?.aborted).toBe(true);

    requests[0].deferred.resolve(hourlyResponse("2026-08-08", "乙", "999"));
    await flush();
    expect(root.textContent).not.toContain("999 B");

    tabButton(root, "hour").click();
    expect(requests).toHaveLength(2);
    requests[1].deferred.resolve(hourlyResponse("2026-08-08", "乙", "26"));
    await flush();
    expect(root.querySelector('[data-hour="0"]')?.textContent).toContain("26 B");
  });

  test("aborts an hourly request opened while a successful daily refresh removes that person", async () => {
    const refreshed = deferred<DailyUsageResponse>();
    let dailyAttempt = 0;
    const dailyFetcher: DailyFetcher = async () => {
      dailyAttempt += 1;
      return dailyAttempt === 1 ? dailyResponse() : refreshed.promise;
    };
    const hourlyPending = deferred<HourlyUsageResponse>();
    let hourlySignal: AbortSignal | undefined;
    let snapshotAtHourlyAbort = "";
    let root!: HTMLElement;
    root = startApp(dailyFetcher, async (_query, signal) => {
      hourlySignal = signal;
      signal?.addEventListener("abort", () => {
        window.dispatchEvent(new Event("offline"));
        snapshotAtHourlyAbort = root.textContent ?? "";
      }, { once: true });
      return hourlyPending.promise;
    });
    await flush();

    const search = root.querySelector<HTMLInputElement>('input[name="search"]')!;
    search.value = "refresh";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector<HTMLFormElement>("#search-form")!.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true }),
    );
    personButton(root, "甲").click();
    tabButton(root, "hour").click();
    expect(hourlySignal?.aborted).toBe(false);

    refreshed.resolve(dailyResponseWithoutFirstPerson());
    await flush();
    expect(hourlySignal?.aborted).toBe(true);
    expect(snapshotAtHourlyAbort).toContain("甲");
    expect(root.textContent).not.toContain("甲");
  });
});

describe("hourly cache and local errors", () => {
  test("reuses a fresh cache entry and refetches after daily freshness changes", async () => {
    let latestSync = "old";
    const dailyFetcher: DailyFetcher = async () => dailyResponse(latestSync);
    const hourlyFetcher = vi.fn<HourlyFetcher>(async (query) =>
      hourlyResponse(query.date, query.keyName, latestSync === "old" ? "21" : "22"));
    const root = startApp(dailyFetcher, hourlyFetcher);
    await flush();

    personButton(root, "乙").click();
    tabButton(root, "hour").click();
    await flush();
    expect(hourlyFetcher).toHaveBeenCalledTimes(1);

    tabButton(root, "day").click();
    tabButton(root, "hour").click();
    await flush();
    expect(hourlyFetcher).toHaveBeenCalledTimes(1);

    latestSync = "new";
    const search = root.querySelector<HTMLInputElement>('input[name="search"]')!;
    search.value = "refresh";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector<HTMLFormElement>("#search-form")!.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true }),
    );
    await flush();
    expect(hourlyFetcher).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[data-hour="0"]')?.textContent).toContain("22 B");

    latestSync = "old";
    const searchAgain = root.querySelector<HTMLInputElement>('input[name="search"]')!;
    searchAgain.value = "refresh-again";
    searchAgain.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector<HTMLFormElement>("#search-form")!.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true }),
    );
    await flush();
    expect(hourlyFetcher).toHaveBeenCalledTimes(3);
  });

  test("keeps an hourly failure local and retries without blanking the dashboard", async () => {
    let attempt = 0;
    const hourlyFetcher: HourlyFetcher = async (query) => {
      attempt += 1;
      if (attempt === 1) throw new Error("private upstream body");
      return hourlyResponse(query.date, query.keyName, "23");
    };
    const root = startApp(async () => dailyResponse(), hourlyFetcher);
    await flush();

    personButton(root, "乙").click();
    tabButton(root, "hour").click();
    await flush();
    expect(root.textContent).toContain("归档小时暂时无法加载");
    expect(root.textContent).toContain("已上传归档日志总计");
    expect(root.textContent).not.toContain("private upstream body");

    const retry = root.querySelector<HTMLButtonElement>(
      '[data-action="retry-hourly"]',
    )!;
    retry.focus();
    retry.click();
    await flush();
    expect(attempt).toBe(2);
    expect(root.querySelector('[data-hour="0"]')?.textContent).toContain("23 B");
    expect(document.activeElement).toBe(tabButton(root, "hour"));
  });

  test("keeps the last successful hourly panel visible after a daily refresh failure", async () => {
    let dailyAttempt = 0;
    const dailyFetcher: DailyFetcher = async () => {
      dailyAttempt += 1;
      if (dailyAttempt === 1) return dailyResponse();
      throw new Error("refresh failed");
    };
    const root = startApp(
      dailyFetcher,
      async (query) => hourlyResponse(query.date, query.keyName, "24"),
    );
    await flush();
    personButton(root, "乙").click();
    tabButton(root, "hour").click();
    await flush();
    expect(root.querySelector('[data-hour="0"]')?.textContent).toContain("24 B");

    const search = root.querySelector<HTMLInputElement>('input[name="search"]')!;
    search.value = "refresh";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector<HTMLFormElement>("#search-form")!.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true }),
    );
    await flush();

    expect(root.textContent).toContain("刷新失败");
    expect(root.querySelector('[data-hour="0"]')?.textContent).toContain("24 B");
  });
});

describe("application lifecycle and fallback states", () => {
  test("stop is idempotent, aborts requests, and removes global listeners", async () => {
    const dailyPending = deferred<DailyUsageResponse>();
    const dailySignals: Array<AbortSignal | undefined> = [];
    let dailyAttempt = 0;
    const dailyFetcher = vi.fn<DailyFetcher>(async (_query, signal) => {
      dailySignals.push(signal);
      dailyAttempt += 1;
      return dailyAttempt === 1 ? dailyResponse() : dailyPending.promise;
    });
    const hourlyPending = deferred<HourlyUsageResponse>();
    const hourlyFetcher = vi.fn<HourlyFetcher>(async (_query, signal) => {
      hourlySignal = signal;
      return hourlyPending.promise;
    });
    let hourlySignal: AbortSignal | undefined;
    const root = startApp(dailyFetcher, hourlyFetcher);
    await flush();

    const search = root.querySelector<HTMLInputElement>('input[name="search"]')!;
    search.value = "pending";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector<HTMLFormElement>("#search-form")!.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true }),
    );
    personButton(root, "乙").click();
    tabButton(root, "hour").click();
    const app = activeApps.pop()!;

    app.stop();
    app.stop();
    expect(dailySignals[1]?.aborted).toBe(true);
    expect(hourlySignal?.aborted).toBe(true);

    const stoppedMarkup = root.innerHTML;
    const stoppedShell = root.firstElementChild;
    window.history.pushState(
      null,
      "",
      "/?from=2026-08-06&to=2026-08-08&search=stopped",
    );
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("offline"));
    await flush();
    expect(dailyFetcher).toHaveBeenCalledTimes(2);
    expect(hourlyFetcher).toHaveBeenCalledTimes(1);
    expect(root.innerHTML).toBe(stoppedMarkup);
    expect(root.firstElementChild).toBe(stoppedShell);
  });

  test("preserves a focused filter draft and caret across loading and success renders", async () => {
    const refreshed = deferred<DailyUsageResponse>();
    let dailyAttempt = 0;
    const root = startApp(async () => {
      dailyAttempt += 1;
      return dailyAttempt === 1 ? dailyResponse() : refreshed.promise;
    }, async (query) => hourlyResponse(query.date, query.keyName));
    await flush();

    const search = root.querySelector<HTMLInputElement>('input[name="search"]')!;
    search.focus();
    search.value = "abcdef";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    search.setSelectionRange(2, 4, "forward");
    root.querySelector<HTMLFormElement>("#search-form")!.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true }),
    );

    let current = root.querySelector<HTMLInputElement>('input[name="search"]')!;
    expect(document.activeElement).toBe(current);
    expect(current.value).toBe("abcdef");
    expect([current.selectionStart, current.selectionEnd]).toEqual([2, 4]);

    refreshed.resolve(dailyResponse("new"));
    await flush();
    current = root.querySelector<HTMLInputElement>('input[name="search"]')!;
    expect(document.activeElement).toBe(current);
    expect(current.value).toBe("abcdef");
    expect([current.selectionStart, current.selectionEnd]).toEqual([2, 4]);
  });

  test("keeps the truthful range summary when no names are returned", async () => {
    const root = startApp(
      async () => emptyDailyResponse(),
      async (query) => hourlyResponse(query.date, query.keyName),
    );
    await flush();

    expect(root.textContent).toContain("已上传归档日志总计");
    expect(root.textContent).toContain("30 B");
    expect(root.textContent).toContain("20 B");
    expect(root.textContent).toContain("当前筛选条件下没有可见名称");
  });
});

describe("accordion, tabs, and focus", () => {
  test("keeps one row expanded per accordion and restores trigger focus", async () => {
    const root = startApp(
      async () => dailyResponse(),
      async (query) => hourlyResponse(query.date, query.keyName),
    );
    await flush();

    const dayTriggers = Array.from(
      root.querySelectorAll<HTMLButtonElement>('[data-action="toggle-day"]'),
    );
    dayTriggers[1].focus();
    dayTriggers[1].click();
    expect(root.querySelectorAll('[data-action="toggle-day"][aria-expanded="true"]'))
      .toHaveLength(1);
    expect((document.activeElement as HTMLElement).dataset.date).toBe("2026-08-07");

    personButton(root, "乙").click();
    personButton(root, "甲").focus();
    personButton(root, "甲").click();
    expect(root.querySelectorAll('[data-action="toggle-person"][aria-expanded="true"]'))
      .toHaveLength(1);
    expect(document.activeElement?.textContent).toContain("甲");
  });

  test("supports ArrowLeft, ArrowRight, Home, and End activation with focus on the selected tab", async () => {
    const root = startApp(
      async () => dailyResponse(),
      async (query) => ({
        ...hourlyResponse(query.date, query.keyName),
        hours: [],
      }),
    );
    await flush();
    personButton(root, "甲").click();

    tabButton(root, "day").focus();
    tabButton(root, "day").dispatchEvent(new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
    }));
    expect(tabButton(root, "hour").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabButton(root, "hour"));

    tabButton(root, "hour").dispatchEvent(new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      bubbles: true,
    }));
    expect(tabButton(root, "day").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabButton(root, "day"));

    tabButton(root, "day").dispatchEvent(new KeyboardEvent("keydown", {
      key: "End",
      bubbles: true,
    }));
    expect(tabButton(root, "hour").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabButton(root, "hour"));

    tabButton(root, "hour").dispatchEvent(new KeyboardEvent("keydown", {
      key: "Home",
      bubbles: true,
    }));
    expect(tabButton(root, "day").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabButton(root, "day"));
  });
});
