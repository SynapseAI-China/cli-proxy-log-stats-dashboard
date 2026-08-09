import { expect, test, type Page, type Route } from "@playwright/test";

function dateRange(from: string, to: string): string[] {
  const result: string[] = [];
  for (let cursor = Date.parse(`${from}T00:00:00Z`); cursor <= Date.parse(`${to}T00:00:00Z`); cursor += 86_400_000) {
    result.push(new Date(cursor).toISOString().slice(0, 10));
  }
  return result;
}

interface RpcParameters {
  p_from: string;
  p_to: string;
  p_search: string;
  p_page: number;
  p_page_size: number;
}

function response(parameters: RpcParameters, overrides: Record<string, unknown> = {}) {
  const cell = {
    date: parameters.p_to,
    key_name: "运营一组",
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
  return {
    metric_basis: "source_bytes",
    timezone: "Asia/Hong_Kong",
    from: parameters.p_from,
    to: parameters.p_to,
    using_test_data: false,
    pagination: { page: parameters.p_page, page_size: 20, total: 6 },
    names: ["运营一组", "运营二组", "研发", "客服", "市场", "财务"],
    days: dateRange(parameters.p_from, parameters.p_to),
    cells: [cell, {
      ...cell,
      key_name: "运营二组",
      source_bytes: "0",
      gpt_source_bytes: "0",
      claude_source_bytes: "0",
      grok_source_bytes: "0",
      jsonl_bytes: "0",
      gpt_bytes: "0",
      claude_bytes: "0",
    }],
    latest_sync_at: "2026-08-08T03:00:00Z",
    ...overrides,
  };
}

async function fulfillRpc(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

async function mockDaily(
  page: Page,
  responder: (parameters: RpcParameters, route: Route) => Promise<void> | void = async (parameters, route) => {
    await fulfillRpc(route, response(parameters));
  },
) {
  await page.route("**/api/daily", async (route) => {
    if (route.request().method() !== "POST") {
      await route.fulfill({ status: 405, body: "" });
      return;
    }
    const parameters = route.request().postDataJSON() as RpcParameters;
    await responder(parameters, route);
  });
}

test("shows the initial seven-day semantic matrix with exact source bytes", async ({ page }) => {
  let requested: RpcParameters | undefined;
  let requestMethod: string | undefined;
  let apiKey: string | undefined;
  let authorization: string | undefined;
  await mockDaily(page, async (parameters, route) => {
    requested = parameters;
    requestMethod = route.request().method();
    apiKey = route.request().headers().apikey;
    authorization = route.request().headers().authorization;
    await fulfillRpc(route, response(parameters));
  });
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "日志用量统计" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "每日原始日志字节" })).toBeVisible();
  await expect(page.getByRole("table", { name: "每日 API Key 原始日志字节矩阵" })).toBeVisible();
  await expect(page.getByRole("button", { name: /运营一组.*6\.22 PiB/ })).toBeVisible();
  expect(requested).toBeDefined();
  expect(requestMethod).toBe("POST");
  expect(apiKey).toBeUndefined();
  expect(authorization).toBeUndefined();
  expect(requested?.p_page_size).toBe(20);
  const from = Date.parse(`${requested?.p_from}T00:00:00Z`);
  const to = Date.parse(`${requested?.p_to}T00:00:00Z`);
  expect((to - from) / 86_400_000 + 1).toBe(7);
});

test("persists thirty-day and custom ranges in the URL", async ({ page }) => {
  await mockDaily(page);
  await page.goto("/");
  await page.getByRole("button", { name: "近 30 天" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("from")).not.toBeNull();
  let url = new URL(page.url());
  expect((Date.parse(`${url.searchParams.get("to")}T00:00:00Z`) - Date.parse(`${url.searchParams.get("from")}T00:00:00Z`)) / 86_400_000 + 1).toBe(30);

  await page.getByLabel("开始日期").fill("2026-01-01");
  await page.getByLabel("结束日期").fill("2026-02-15");
  await page.getByRole("button", { name: "应用日期" }).click();
  url = new URL(page.url());
  expect(url.searchParams.get("from")).toBe("2026-01-01");
  expect(url.searchParams.get("to")).toBe("2026-02-15");
  await page.goBack();
  await expect.poll(() => {
    const current = new URL(page.url());
    return (Date.parse(`${current.searchParams.get("to")}T00:00:00Z`) - Date.parse(`${current.searchParams.get("from")}T00:00:00Z`)) / 86_400_000 + 1;
  }).toBe(30);
  await page.goForward();
  await expect.poll(() => new URL(page.url()).searchParams.get("from")).toBe("2026-01-01");
});

test("persists search and renders every name from a legacy page URL without pagination", async ({ page }) => {
  const names = Array.from({ length: 21 }, (_, index) => `人员 ${index + 1}`);
  await mockDaily(page, async (parameters, route) => {
    await fulfillRpc(route, response(parameters, {
      pagination: { page: parameters.p_page, page_size: 20, total: names.length },
      names: parameters.p_page === 1 ? names.slice(0, 20) : names.slice(20),
      cells: [],
    }));
  });
  await page.goto("/?page=2");

  await expect(page.getByRole("columnheader", { name: "人员 1", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "人员 21", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "上一页" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "下一页" })).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("page")).toBe(false);

  await page.getByLabel("按名称搜索").fill("财务");
  await page.getByRole("button", { name: "搜索" }).click();
  expect(new URL(page.url()).searchParams.get("search")).toBe("财务");
  expect(new URL(page.url()).searchParams.has("page")).toBe(false);
});

test("opens exact provider details by click and keyboard and closes with Escape", async ({ page }) => {
  await mockDaily(page);
  await page.goto("/");
  const usageCell = page.getByRole("button", { name: /运营一组.*6\.22 PiB/ });
  await usageCell.focus();
  await usageCell.press("Enter");
  const dialog = page.getByRole("dialog", { name: "日志明细" });
  await expect(dialog).toContainText(new URL(page.url()).searchParams.get("to")!);
  await expect(dialog).toContainText("运营一组");
  await expect(dialog).toContainText("原始日志总字节");
  await expect(dialog).toContainText("GPT");
  await expect(dialog).toContainText("6.22 PiB");
  await expect(dialog).toContainText("归一化 JSONL 总字节");
  await expect(dialog).toContainText("8.00 PiB");
  await expect(dialog).toContainText("批次数：2");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(usageCell).toBeFocused();
  await usageCell.press("Enter");
  await page.getByRole("button", { name: "关闭明细" }).click();
  await expect(usageCell).toBeFocused();
});

test("labels historical batch-only cells without inventing per-name JSONL", async ({ page }) => {
  await mockDaily(page, async (parameters, route) => {
    const payload = response(parameters);
    await fulfillRpc(route, {
      ...payload,
      cells: [{
        ...payload.cells[0],
        usage_precision: "batch_only",
        jsonl_bytes: null,
        gpt_bytes: null,
        claude_bytes: null,
        grok_bytes: null,
      }],
    });
  });
  await page.goto("/");

  await page.getByRole("button", { name: /运营一组.*6\.22 PiB/ }).click();

  const dialog = page.getByRole("dialog", { name: "日志明细" });
  await expect(dialog).toContainText("历史无逐人精确 JSONL");
  await expect(dialog).not.toContainText("归一化 JSONL 总字节");
});

test("shows a prominent test-data notice and an empty state", async ({ page }) => {
  await mockDaily(page, async (parameters, route) => {
    await fulfillRpc(route, response(parameters, { using_test_data: true, names: [], cells: [], pagination: { page: 1, page_size: 20, total: 0 } }));
  });
  await page.goto("/");
  await expect(page.getByRole("status")).toContainText("测试数据");
  await expect(page.getByText("当前条件下没有日志记录。", { exact: true })).toBeVisible();
});

test("does not render legacy unnamed identifiers", async ({ page }) => {
  const hiddenNames = ["unauthenticated", "key-0123456789ab", "KEY-ABCDEF012345", "\t\u200B\u2060"];
  await mockDaily(page, async (parameters, route) => {
    const payload = response(parameters, {
      pagination: { page: 1, page_size: 20, total: hiddenNames.length },
      names: hiddenNames,
    });
    await fulfillRpc(route, {
      ...payload,
      cells: hiddenNames.map((key_name) => ({ ...payload.cells[0], key_name })),
    });
  });
  await page.goto("/");

  await expect(page.getByText("当前条件下没有日志记录。", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "每日 API Key 原始日志字节矩阵" })).toHaveCount(0);
  for (const name of hiddenNames) {
    await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  }
});

test("hides backend details on RPC failure and retries", async ({ page }) => {
  let attempts = 0;
  await mockDaily(page, async (parameters, route) => {
    attempts += 1;
    if (attempts === 1) {
      await fulfillRpc(route, { error: "secret rpc stack" }, 502);
    } else {
      await fulfillRpc(route, response(parameters));
    }
  });
  await page.goto("/");
  await expect(page.getByRole("status")).toContainText("数据暂时无法加载，请稍后重试。");
  await expect(page.getByText("secret rpc stack")).toHaveCount(0);
  await page.getByRole("button", { name: "重试" }).click();
  await expect(page.getByRole("table", { name: "每日 API Key 原始日志字节矩阵" })).toBeVisible();
  expect(attempts).toBe(2);
});

test("supports mobile horizontal scrolling and keyboard cell activation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockDaily(page);
  await page.goto("/");
  const region = page.getByTestId("matrix-scroll");
  await expect.poll(() => region.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  const usageCell = page.getByRole("button", { name: /运营一组.*6\.22 PiB/ });
  await usageCell.focus();
  await usageCell.press("Space");
  await expect(page.getByRole("dialog", { name: "日志明细" })).toBeVisible();
});

test("preserves an unsubmitted search draft, focus, and selection after a deferred response", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await mockDaily(page, async (parameters, route) => {
    await gate;
    await fulfillRpc(route, response(parameters));
  });
  await page.goto("/");
  const search = page.getByLabel("按名称搜索");
  await search.fill("财务");
  await search.evaluate((element) => {
    const input = element as HTMLInputElement;
    input.focus();
    input.setSelectionRange(0, 2, "forward");
  });

  release();
  await expect(page.getByRole("table", { name: "每日 API Key 原始日志字节矩阵" })).toBeVisible();
  await expect(search).toHaveValue("财务");
  await expect(search).toBeFocused();
  expect(await search.evaluate((element) => {
    const input = element as HTMLInputElement;
    return [input.selectionStart, input.selectionEnd, input.selectionDirection];
  })).toEqual([0, 2, "forward"]);
});

test("keeps an open cell dialog and focus while a refresh is loading", async ({ page }) => {
  let requestCount = 0;
  let releaseRefresh!: () => void;
  const refreshGate = new Promise<void>((resolve) => { releaseRefresh = resolve; });
  await mockDaily(page, async (parameters, route) => {
    requestCount += 1;
    if (requestCount > 1) await refreshGate;
    await fulfillRpc(route, response(parameters));
  });
  await page.goto("/");
  const cellButton = page.getByRole("button", { name: /运营一组.*6\.22 PiB/ });
  await cellButton.click();
  await expect(page.getByRole("dialog", { name: "日志明细" })).toBeVisible();

  await page.evaluate(() => {
    const url = new URL(window.location.href);
    const to = new Date(`${url.searchParams.get("to")}T00:00:00Z`);
    to.setUTCDate(to.getUTCDate() - 29);
    url.searchParams.set("from", to.toISOString().slice(0, 10));
    window.history.pushState(null, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByRole("status")).toContainText("正在更新数据");
  const dialog = page.getByRole("dialog", { name: "日志明细" });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("button", { name: "关闭明细" })).toBeFocused();

  releaseRefresh();
  await expect(page.getByRole("status")).toContainText("数据已更新");
  await expect(dialog).toBeVisible();
  await page.getByRole("button", { name: "关闭明细" }).click();
  await expect(page.getByRole("button", { name: /运营一组.*6\.22 PiB/ })).toBeFocused();
});

test("keeps the last successful matrix visible when a refresh fails", async ({ page }) => {
  let attempts = 0;
  await mockDaily(page, async (parameters, route) => {
    attempts += 1;
    if (attempts === 1) await fulfillRpc(route, response(parameters));
    else await fulfillRpc(route, { error: "secret refresh detail" }, 502);
  });
  await page.goto("/");
  await expect(page.getByRole("table", { name: "每日 API Key 原始日志字节矩阵" })).toBeVisible();

  await page.getByLabel("按名称搜索").fill("财务");
  await page.getByRole("button", { name: "搜索" }).click();
  await expect(page.getByRole("status")).toContainText("刷新失败，正在显示上一次成功加载的数据。");
  await expect(page.getByRole("table", { name: "每日 API Key 原始日志字节矩阵" })).toBeVisible();
  await expect(page.getByText("secret refresh detail")).toHaveCount(0);
});
