import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import type { DailyUsagePageResponse } from "../src/types";
import {
  BATCH_ONLY_NAME,
  FIXTURE_DATES,
  FIXTURE_QUERY,
  HUGE_NAME,
  HUGE_SOURCE_BYTES,
  OLDER_ONLY_NAME,
  SEARCH_NAME,
  VISIBLE_NAMES,
  ZERO_AND_MISSING_NAME,
  makeDailyPage,
  makeDailySnapshot,
  makeHourlyResponse,
  type DailyRpcParameters,
  type HourlyRpcParameters,
} from "./usage-fixtures";

interface JsonReply {
  body: unknown;
  status?: number;
}

interface DailyCall {
  parameters: DailyRpcParameters;
  headers: Record<string, string>;
  reply: JsonReply;
}

interface HourlyCall {
  parameters: HourlyRpcParameters;
  headers: Record<string, string>;
  reply: JsonReply;
}

interface UsageMockOptions {
  daily?: (
    parameters: DailyRpcParameters,
    attempt: number,
  ) => JsonReply | Promise<JsonReply>;
  hourly?: (
    parameters: HourlyRpcParameters,
    attempt: number,
  ) => JsonReply | Promise<JsonReply>;
}

function fixtureUrl(search = ""): string {
  const parameters = new URLSearchParams({
    from: FIXTURE_QUERY.from,
    to: FIXTURE_QUERY.to,
    search,
  });
  return `/?${parameters.toString()}`;
}

function assertPublicJsonPost(
  page: Page,
  route: Route,
  expectedPath: string,
  expectedKeys: string[],
): Record<string, unknown> {
  const request = route.request();
  if (request.method() !== "POST") throw new Error("Expected a POST request");
  const requestUrl = new URL(request.url());
  if (requestUrl.origin !== new URL(page.url()).origin) {
    throw new Error(`Unexpected request origin: ${request.url()}`);
  }
  if (requestUrl.search !== "") {
    throw new Error(`Unexpected request query: ${request.url()}`);
  }
  if (requestUrl.pathname !== expectedPath) {
    throw new Error(`Unexpected request path: ${request.url()}`);
  }
  const headers = request.headers();
  if (headers.apikey !== undefined || headers.authorization !== undefined) {
    throw new Error("Public usage requests must not send credentials");
  }
  if (!/^application\/json(?:\s*;|$)/i.test(headers["content-type"] ?? "")) {
    throw new Error("Public usage requests must send JSON");
  }
  const rawBody = request.postDataJSON() as unknown;
  if (rawBody === null || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    throw new Error("Public usage request body must be an object");
  }
  const body = rawBody as Record<string, unknown>;
  if (JSON.stringify(Object.keys(body).sort()) !==
    JSON.stringify([...expectedKeys].sort())) {
    throw new Error("Unexpected public usage request body");
  }
  return body;
}

function isDateString(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value;
}

function dailyParameters(page: Page, body: Record<string, unknown>): DailyRpcParameters {
  if (
    !isDateString(body.p_from) ||
    !isDateString(body.p_to) ||
    body.p_from > body.p_to ||
    typeof body.p_search !== "string" ||
    typeof body.p_page !== "number" ||
    !Number.isSafeInteger(body.p_page) ||
    body.p_page < 1 ||
    body.p_page_size !== 20
  ) {
    throw new Error("Unexpected daily request parameters");
  }
  const parameters = body as unknown as DailyRpcParameters;
  const url = new URL(page.url());
  if (
    parameters.p_from !== url.searchParams.get("from") ||
    parameters.p_to !== url.searchParams.get("to") ||
    parameters.p_search !== (url.searchParams.get("search") ?? "")
  ) {
    throw new Error("Daily request parameters must match URL state");
  }
  return parameters;
}

function hourlyParameters(body: Record<string, unknown>): HourlyRpcParameters {
  if (
    !isDateString(body.p_date) ||
    typeof body.p_key_name !== "string" ||
    body.p_key_name.length === 0
  ) {
    throw new Error("Unexpected hourly request parameters");
  }
  return body as unknown as HourlyRpcParameters;
}

async function fulfillJson(route: Route, reply: JsonReply): Promise<void> {
  await route.fulfill({
    status: reply.status ?? 200,
    contentType: "application/json",
    body: JSON.stringify(reply.body),
  });
}

async function mockUsageApis(
  page: Page,
  options: UsageMockOptions = {},
): Promise<{ daily: DailyCall[]; hourly: HourlyCall[] }> {
  const calls: { daily: DailyCall[]; hourly: HourlyCall[] } = {
    daily: [],
    hourly: [],
  };

  await page.route("**/api/daily", async (route) => {
    const body = assertPublicJsonPost(page, route, "/api/daily", [
      "p_from",
      "p_page",
      "p_page_size",
      "p_search",
      "p_to",
    ]);
    const parameters = dailyParameters(page, body);
    const attempt = calls.daily.length + 1;
    const reply = options.daily === undefined
      ? { body: makeDailyPage(parameters) }
      : await options.daily(parameters, attempt);
    calls.daily.push({
      parameters: { ...parameters },
      headers: { ...route.request().headers() },
      reply,
    });
    await fulfillJson(route, reply);
  });

  await page.route("**/api/hourly", async (route) => {
    const body = assertPublicJsonPost(page, route, "/api/hourly", [
      "p_date",
      "p_key_name",
    ]);
    const parameters = hourlyParameters(body);
    const attempt = calls.hourly.length + 1;
    const reply = options.hourly === undefined
      ? { body: makeHourlyResponse(parameters) }
      : await options.hourly(parameters, attempt);
    calls.hourly.push({
      parameters: { ...parameters },
      headers: { ...route.request().headers() },
      reply,
    });
    await fulfillJson(route, reply);
  });

  return calls;
}

async function expectDashboardReady(
  page: Page,
  expectedPeople: number,
): Promise<void> {
  await expect(page.getByRole("heading", { name: "已上传归档日志总计" }))
    .toBeVisible();
  await expect(page.locator(
    '[data-dashboard-section="people"] [data-action="toggle-person"]',
  )).toHaveCount(expectedPeople);
  await expect(page.locator("#announcements")).toContainText("数据已更新");
}

function personTrigger(page: Page, name: string): Locator {
  return page.locator('[data-action="toggle-person"]').filter({
    hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
  });
}

function dayTrigger(page: Page, date: string): Locator {
  return page.locator(
    `[data-action="toggle-day"][data-date="${date}"]`,
  );
}

function card(page: Page, label: string): Locator {
  return page.locator(".summary-card").filter({ hasText: label });
}

async function expectNoDocumentOverflow(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollWidth ===
      document.documentElement.clientWidth)).toBe(true);
}

async function expectVisibleControlsAtLeast44px(page: Page): Promise<void> {
  const undersized = await page.locator("button, input, select").evaluateAll(
    (elements) => elements.flatMap((element) => {
      const node = element as HTMLElement;
      const style = getComputedStyle(node);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        node.getClientRects().length === 0
      ) {
        return [];
      }
      const bounds = node.getBoundingClientRect();
      return bounds.width >= 43.5 && bounds.height >= 43.5
        ? []
        : [
          `${node.tagName.toLowerCase()} ${node.textContent?.trim() ?? ""}: ` +
          `${bounds.width} × ${bounds.height}`,
        ];
    }),
  );
  expect(undersized).toEqual([]);
}

test("merges 20/20/4 daily pages into summaries and one-page drill-downs", async ({ page }) => {
  const calls = await mockUsageApis(page);
  await page.goto(fixtureUrl());
  await expectDashboardReady(page, VISIBLE_NAMES.length);

  expect(calls.daily.map((call) => call.parameters)).toEqual([
    {
      p_from: FIXTURE_QUERY.from,
      p_to: FIXTURE_QUERY.to,
      p_search: "",
      p_page: 1,
      p_page_size: 20,
    },
    {
      p_from: FIXTURE_QUERY.from,
      p_to: FIXTURE_QUERY.to,
      p_search: "",
      p_page: 2,
      p_page_size: 20,
    },
    {
      p_from: FIXTURE_QUERY.from,
      p_to: FIXTURE_QUERY.to,
      p_search: "",
      p_page: 3,
      p_page_size: 20,
    },
  ]);
  expect(calls.daily.every((call) =>
    call.headers.apikey === undefined &&
    call.headers.authorization === undefined)).toBe(true);

  const pages = calls.daily.map((call) =>
    call.reply.body as DailyUsagePageResponse);
  expect(pages.map((response) => response.names.length)).toEqual([20, 20, 4]);
  expect(pages.flatMap((response) => response.names)).toEqual(VISIBLE_NAMES);
  for (const response of pages.slice(1)) {
    expect(response.summary).toEqual(pages[0].summary);
    expect(response.daily_totals).toEqual(pages[0].daily_totals);
  }

  const mergedCells = pages.flatMap((response) => response.cells);
  expect(mergedCells.reduce(
    (total, cell) => total + BigInt(cell.source_bytes),
    0n,
  ).toString()).toBe(pages[0].summary.source_bytes);
  for (const total of pages[0].daily_totals) {
    const dateCells = mergedCells.filter((cell) => cell.date === total.date);
    expect(dateCells.reduce(
      (bytes, cell) => bytes + BigInt(cell.source_bytes),
      0n,
    ).toString()).toBe(total.source_bytes);
    expect(new Set(dateCells.map((cell) => cell.key_name)).size)
      .toBe(total.active_key_count);
  }
  expect(BigInt(HUGE_SOURCE_BYTES)).toBeGreaterThan(
    BigInt(Number.MAX_SAFE_INTEGER),
  );
  expect(mergedCells.some((cell) => cell.usage_precision === "exact"))
    .toBe(true);
  expect(mergedCells.some((cell) => cell.usage_precision === "batch_only"))
    .toBe(true);

  const snapshot = makeDailySnapshot();
  await expect(page.locator(".summary-card")).toHaveCount(4);
  await expect(card(page, "选定范围总量").locator("strong"))
    .toHaveText("9.02 PiB");
  await expect(card(page, "最新一天总量").locator("strong"))
    .toHaveText("8.02 PiB");
  await expect(card(page, "归档批次总数").locator("strong"))
    .toHaveText(String(snapshot.summary.archive_count));
  await expect(card(page, "归档批次总数"))
    .toContainText(`${snapshot.summary.archive_hour_count} 个归档小时`);
  await expect(card(page, "人员 / Key 总数").locator("strong"))
    .toHaveText(String(VISIBLE_NAMES.length));
  await expect(personTrigger(page, HUGE_NAME)).toContainText("8.01 PiB");

  const dailyTriggers = page.locator('[data-action="toggle-day"]');
  await expect(dailyTriggers).toHaveCount(FIXTURE_DATES.length);
  expect(await dailyTriggers.evaluateAll((buttons) =>
    buttons.map((button) => (button as HTMLElement).dataset.date)))
    .toEqual([...FIXTURE_DATES].reverse());
  await expect(dailyTriggers.first()).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(
    '[data-action="toggle-day"][aria-expanded="true"]',
  )).toHaveCount(1);

  const newest = FIXTURE_DATES.at(-1)!;
  const newestCells = snapshot.cells.filter((cell) => cell.date === newest);
  const nameOrder = new Map(snapshot.names.map((name, index) => [name, index]));
  const expectedNewestNames = [...newestCells]
    .sort((left, right) => {
      const leftBytes = BigInt(left.source_bytes);
      const rightBytes = BigInt(right.source_bytes);
      if (leftBytes > rightBytes) return -1;
      if (leftBytes < rightBytes) return 1;
      return nameOrder.get(left.key_name)! - nameOrder.get(right.key_name)!;
    })
    .map((cell) => cell.key_name);
  const newestPanel = page.locator(`#${await dailyTriggers.first()
    .getAttribute("aria-controls")}`);
  expect(await newestPanel.locator("[data-daily-name]").evaluateAll((rows) =>
    rows.map((row) => (row as HTMLElement).dataset.dailyName)))
    .toEqual(expectedNewestNames);

  const people = page.locator(
    '[data-dashboard-section="people"] [data-action="toggle-person"]',
  );
  expect(new Set(await people.locator(".row-primary > strong").allTextContents()))
    .toEqual(new Set(VISIBLE_NAMES));
  await expect(page.getByRole("button", { name: "上一页" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "下一页" })).toHaveCount(0);

  const middleDay = dayTrigger(page, FIXTURE_DATES[1]);
  const middleDayPanel = page.locator(`#${await middleDay
    .getAttribute("aria-controls")}`);
  await middleDay.focus();
  await middleDay.press("Enter");
  await expect(middleDay).toHaveAttribute("aria-expanded", "true");
  await expect(middleDayPanel).toBeVisible();
  await expect(middleDay).toBeFocused();
  await expect(page.locator(
    '[data-action="toggle-day"][aria-expanded="true"]',
  )).toHaveCount(1);

  const firstPerson = personTrigger(page, HUGE_NAME);
  const firstPersonPanel = page.locator(`#${await firstPerson
    .getAttribute("aria-controls")}`);
  await firstPerson.focus();
  await firstPerson.press("Space");
  await expect(firstPerson).toHaveAttribute("aria-expanded", "true");
  await expect(firstPersonPanel).toBeVisible();
  await expect(firstPerson).toBeFocused();
  const secondPerson = personTrigger(page, SEARCH_NAME);
  const secondPersonPanel = page.locator(`#${await secondPerson
    .getAttribute("aria-controls")}`);
  await secondPerson.click();
  await expect(firstPerson).toHaveAttribute("aria-expanded", "false");
  await expect(firstPersonPanel).toBeHidden();
  await expect(secondPerson).toHaveAttribute("aria-expanded", "true");
  await expect(secondPersonPanel).toBeVisible();
  await expect(page.locator(
    '[data-action="toggle-person"][aria-expanded="true"]',
  )).toHaveCount(1);
  await expect(page.locator(
    '[data-action="toggle-day"][aria-expanded="true"]',
  )).toHaveCount(1);
});

test("distinguishes missing and zero daily records and lazily renders 24 reverse hours", async ({ page }) => {
  const calls = await mockUsageApis(page);
  await page.goto(fixtureUrl());
  await expectDashboardReady(page, VISIBLE_NAMES.length);

  expect(calls.hourly).toHaveLength(0);
  const zeroPerson = personTrigger(page, ZERO_AND_MISSING_NAME);
  await zeroPerson.focus();
  await zeroPerson.press("Space");
  await expect(zeroPerson).toBeFocused();
  expect(calls.hourly).toHaveLength(0);

  const personDays = page.locator("[data-person-day]");
  expect(await personDays.evaluateAll((rows) =>
    rows.map((row) => (row as HTMLElement).dataset.personDay)))
    .toEqual([...FIXTURE_DATES].reverse());
  await expect(personDays.filter({ hasText: FIXTURE_DATES[2] }))
    .toContainText("0 B");
  await expect(personDays.filter({ hasText: FIXTURE_DATES[1] }))
    .toContainText("无记录");
  await expect(personDays.filter({ hasText: FIXTURE_DATES[0] }))
    .toContainText("4.00 KiB");

  await personTrigger(page, BATCH_ONLY_NAME).click();
  await expect(page.locator("[data-person-day]").first())
    .toContainText("历史批次口径");
  await personTrigger(page, OLDER_ONLY_NAME).click();
  expect(calls.hourly).toHaveLength(0);

  const dayTab = page.getByRole("tab", { name: "按日明细" });
  await dayTab.focus();
  await dayTab.press("End");
  const hourTab = page.getByRole("tab", { name: "归档小时" });
  await expect(hourTab).toHaveAttribute("aria-selected", "true");
  await expect(hourTab).toBeFocused();
  await expect.poll(() => calls.hourly.length).toBe(1);
  expect(calls.hourly[0].parameters).toEqual({
    p_date: FIXTURE_DATES[1],
    p_key_name: OLDER_ONLY_NAME,
  });
  expect(calls.hourly[0].headers.apikey).toBeUndefined();
  expect(calls.hourly[0].headers.authorization).toBeUndefined();
  await expect(page.getByLabel("归档日期")).toHaveValue(FIXTURE_DATES[1]);

  const hourlyRows = page.locator("[data-hour]");
  await expect(hourlyRows).toHaveCount(24);
  expect(await hourlyRows.evaluateAll((rows) =>
    rows.map((row) => Number((row as HTMLElement).dataset.hour))))
    .toEqual(Array.from({ length: 24 }, (_, index) => 23 - index));
  await expect(page.locator('[data-hour="23"]')).toContainText("23:00");
  await expect(page.locator('[data-hour="23"]')).toContainText("8.01 PiB");
  await expect(page.locator('[data-hour="12"]')).toContainText("历史批次口径");
  await expect(page.locator('[data-hour="3"]')).toContainText("0 B");
  await expect(page.locator('[data-hour="2"]')).toContainText("无记录");
  await expect(page.locator('[data-hour="0"]')).toContainText("00:00");

  await hourTab.press("Home");
  await expect(dayTab).toHaveAttribute("aria-selected", "true");
  await expect(dayTab).toBeFocused();
  await dayTab.press("ArrowRight");
  await expect(hourTab).toHaveAttribute("aria-selected", "true");
  await expect(hourTab).toBeFocused();
  expect(calls.hourly).toHaveLength(1);
});

test("keeps an hourly failure local and retries with focus restored", async ({ page }) => {
  const calls = await mockUsageApis(page, {
    hourly: (parameters, attempt) => attempt === 1
      ? { status: 502, body: { error: "private hourly upstream detail" } }
      : { body: makeHourlyResponse(parameters) },
  });
  await page.goto(fixtureUrl());
  await expectDashboardReady(page, VISIBLE_NAMES.length);

  await personTrigger(page, SEARCH_NAME).click();
  expect(calls.hourly).toHaveLength(0);
  await page.getByRole("tab", { name: "归档小时" }).click();

  const hourlyError = page.locator(".hourly-error[role=alert]");
  await expect(hourlyError).toContainText("归档小时暂时无法加载");
  await expect(page.getByRole("heading", { name: "已上传归档日志总计" }))
    .toBeVisible();
  await expect(page.locator('[data-action="toggle-person"]'))
    .toHaveCount(VISIBLE_NAMES.length);
  await expect(page.getByText("private hourly upstream detail")).toHaveCount(0);

  await hourlyError.getByRole("button", { name: "重试" }).click();
  await expect(page.locator("[data-hour]")).toHaveCount(24);
  expect(calls.hourly).toHaveLength(2);
  expect(calls.hourly.map((call) => call.parameters)).toEqual([
    { p_date: FIXTURE_DATES[2], p_key_name: SEARCH_NAME },
    { p_date: FIXTURE_DATES[2], p_key_name: SEARCH_NAME },
  ]);
  await expect(page.getByRole("tab", { name: "归档小时" })).toBeFocused();
});

test("keeps from, to, and search in URL history without legacy pagination", async ({ page }) => {
  const calls = await mockUsageApis(page);
  await page.goto(`${fixtureUrl()}&page=2`);
  await expectDashboardReady(page, VISIBLE_NAMES.length);

  let url = new URL(page.url());
  expect(url.searchParams.get("from")).toBe(FIXTURE_QUERY.from);
  expect(url.searchParams.get("to")).toBe(FIXTURE_QUERY.to);
  expect(url.searchParams.get("search")).toBe("");
  expect(url.searchParams.has("page")).toBe(false);

  await page.getByLabel("按名称搜索").fill(SEARCH_NAME);
  await page.getByRole("button", { name: "搜索" }).click();
  await expect(page.locator('[data-action="toggle-person"]')).toHaveCount(1);
  await expect(personTrigger(page, SEARCH_NAME)).toBeVisible();
  url = new URL(page.url());
  expect(url.searchParams.get("search")).toBe(SEARCH_NAME);
  expect(url.searchParams.get("from")).toBe(FIXTURE_QUERY.from);
  expect(url.searchParams.get("to")).toBe(FIXTURE_QUERY.to);
  expect(calls.daily.at(-1)?.parameters).toEqual({
    p_from: FIXTURE_QUERY.from,
    p_to: FIXTURE_QUERY.to,
    p_search: SEARCH_NAME,
    p_page: 1,
    p_page_size: 20,
  });

  await page.getByLabel("开始日期").fill("2026-08-05");
  await page.getByLabel("结束日期").fill("2026-08-07");
  await page.getByRole("button", { name: "应用日期" }).click();
  await expect.poll(() => calls.daily.at(-1)?.parameters).toEqual({
    p_from: "2026-08-05",
    p_to: "2026-08-07",
    p_search: SEARCH_NAME,
    p_page: 1,
    p_page_size: 20,
  });
  url = new URL(page.url());
  expect(url.searchParams.get("from")).toBe("2026-08-05");
  expect(url.searchParams.get("to")).toBe("2026-08-07");
  expect(url.searchParams.get("search")).toBe(SEARCH_NAME);
  await expect(page.getByLabel("开始日期")).toHaveValue("2026-08-05");
  await expect(page.getByLabel("结束日期")).toHaveValue("2026-08-07");
  await expect(page.getByLabel("按名称搜索")).toHaveValue(SEARCH_NAME);

  await page.goBack();
  await expect.poll(() => calls.daily.at(-1)?.parameters).toEqual({
    p_from: FIXTURE_QUERY.from,
    p_to: FIXTURE_QUERY.to,
    p_search: SEARCH_NAME,
    p_page: 1,
    p_page_size: 20,
  });
  url = new URL(page.url());
  expect(url.searchParams.get("from")).toBe(FIXTURE_QUERY.from);
  expect(url.searchParams.get("to")).toBe(FIXTURE_QUERY.to);
  expect(url.searchParams.get("search")).toBe(SEARCH_NAME);
  await expect(page.getByLabel("开始日期")).toHaveValue(FIXTURE_QUERY.from);
  await expect(page.getByLabel("结束日期")).toHaveValue(FIXTURE_QUERY.to);
  await expect(page.getByLabel("按名称搜索")).toHaveValue(SEARCH_NAME);

  await page.goForward();
  await expect.poll(() => calls.daily.at(-1)?.parameters).toEqual({
    p_from: "2026-08-05",
    p_to: "2026-08-07",
    p_search: SEARCH_NAME,
    p_page: 1,
    p_page_size: 20,
  });
  url = new URL(page.url());
  expect(url.searchParams.get("from")).toBe("2026-08-05");
  expect(url.searchParams.get("to")).toBe("2026-08-07");
  expect(url.searchParams.get("search")).toBe(SEARCH_NAME);
  await expect(page.getByLabel("开始日期")).toHaveValue("2026-08-05");
  await expect(page.getByLabel("结束日期")).toHaveValue("2026-08-07");
  await expect(page.getByLabel("按名称搜索")).toHaveValue(SEARCH_NAME);

  await page.goBack();
  await expect.poll(() => calls.daily.at(-1)?.parameters).toEqual({
    p_from: FIXTURE_QUERY.from,
    p_to: FIXTURE_QUERY.to,
    p_search: SEARCH_NAME,
    p_page: 1,
    p_page_size: 20,
  });
  await page.goBack();
  await expect(page.locator('[data-action="toggle-person"]'))
    .toHaveCount(VISIBLE_NAMES.length);
  url = new URL(page.url());
  expect(url.searchParams.get("from")).toBe(FIXTURE_QUERY.from);
  expect(url.searchParams.get("to")).toBe(FIXTURE_QUERY.to);
  expect(url.searchParams.get("search")).toBe("");
  await expect(page.getByLabel("开始日期")).toHaveValue(FIXTURE_QUERY.from);
  await expect(page.getByLabel("结束日期")).toHaveValue(FIXTURE_QUERY.to);
  await expect(page.getByLabel("按名称搜索")).toHaveValue("");
  expect(calls.daily.slice(-3).map((call) => call.parameters)).toEqual([
    {
      p_from: FIXTURE_QUERY.from,
      p_to: FIXTURE_QUERY.to,
      p_search: "",
      p_page: 1,
      p_page_size: 20,
    },
    {
      p_from: FIXTURE_QUERY.from,
      p_to: FIXTURE_QUERY.to,
      p_search: "",
      p_page: 2,
      p_page_size: 20,
    },
    {
      p_from: FIXTURE_QUERY.from,
      p_to: FIXTURE_QUERY.to,
      p_search: "",
      p_page: 3,
      p_page_size: 20,
    },
  ]);
});

test("retains the last successful daily dashboard after refresh failure", async ({ page }) => {
  const calls = await mockUsageApis(page, {
    daily: (parameters) => parameters.p_search === "刷新失败"
      ? { status: 502, body: { error: "private daily refresh detail" } }
      : { body: makeDailyPage(parameters) },
  });
  await page.goto(fixtureUrl());
  await expectDashboardReady(page, VISIBLE_NAMES.length);
  await personTrigger(page, HUGE_NAME).click();

  await page.getByLabel("按名称搜索").fill("刷新失败");
  await page.getByRole("button", { name: "搜索" }).click();
  await expect(page.locator("#announcements"))
    .toContainText("刷新失败，正在显示上一次成功加载的数据");
  await expect(page.locator('[data-action="toggle-person"]'))
    .toHaveCount(VISIBLE_NAMES.length);
  await expect(personTrigger(page, HUGE_NAME))
    .toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("heading", { name: "已上传归档日志总计" }))
    .toBeVisible();
  await expect(page.getByText("private daily refresh detail")).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("search")).toBe("刷新失败");
  expect(calls.daily.at(-1)?.parameters).toEqual({
    p_from: FIXTURE_QUERY.from,
    p_to: FIXTURE_QUERY.to,
    p_search: "刷新失败",
    p_page: 1,
    p_page_size: 20,
  });
});

test("keeps the full drill-down usable at 390 by 844 without document overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockUsageApis(page);
  await page.goto(fixtureUrl());
  await expectDashboardReady(page, VISIBLE_NAMES.length);

  const summaryPositions = await page.locator(".summary-card").evaluateAll(
    (elements) => elements.map((element) => {
      const bounds = element.getBoundingClientRect();
      return {
        left: bounds.left,
        top: bounds.top,
        bottom: bounds.bottom,
      };
    }),
  );
  expect(summaryPositions).toHaveLength(4);
  expect(summaryPositions.every((position) =>
    Math.abs(position.left - summaryPositions[0].left) < 1)).toBe(true);
  for (let index = 1; index < summaryPositions.length; index += 1) {
    expect(summaryPositions[index].top)
      .toBeGreaterThan(summaryPositions[index - 1].bottom);
  }

  const metadataTops = await personTrigger(page, HUGE_NAME)
    .locator(".row-metadata > span")
    .evaluateAll((elements) =>
      elements.map((element) => element.getBoundingClientRect().top));
  expect(metadataTops[2]).toBeGreaterThan(metadataTops[0]);
  await expectVisibleControlsAtLeast44px(page);
  await expectNoDocumentOverflow(page);

  await page.getByLabel("按名称搜索").fill("人员 44");
  await page.getByRole("button", { name: "搜索" }).click();
  await expect(page.locator('[data-action="toggle-person"]')).toHaveCount(1);
  const searchedPerson = personTrigger(page, "人员 44");
  await expect(searchedPerson).toBeVisible();
  await searchedPerson.click();
  await expect(page.getByRole("tab", { name: "按日明细" })).toBeVisible();
  await expectNoDocumentOverflow(page);

  await page.getByRole("tab", { name: "归档小时" }).click();
  await expect(page.locator("[data-hour]")).toHaveCount(24);
  await expect(page.getByLabel("归档日期")).toBeVisible();
  expect(calls.hourly[0]?.parameters).toEqual({
    p_date: FIXTURE_DATES[2],
    p_key_name: "人员 44",
  });
  await expectNoDocumentOverflow(page);

  await page.getByLabel("归档日期").selectOption(FIXTURE_DATES[0]);
  await expect.poll(() => calls.hourly.at(-1)?.parameters).toEqual({
    p_date: FIXTURE_DATES[0],
    p_key_name: "人员 44",
  });
  await expect(page.locator('[data-hour="23"]')).toBeVisible();
  await expectVisibleControlsAtLeast44px(page);
  await expectNoDocumentOverflow(page);
});
