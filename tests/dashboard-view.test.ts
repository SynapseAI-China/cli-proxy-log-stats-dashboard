import { describe, expect, test } from "vitest";
import {
  renderDashboardView,
} from "../src/dashboard-view";
import type {
  DashboardInteractionState,
  HourlyPanelViewState,
} from "../src/dashboard-view";
import {
  buildDashboardViewModel,
  buildHourlySlots,
  formatBytes,
} from "../src/domain";
import type {
  DailyUsagePageResponse,
  HourlyUsageEntry,
  HourlyUsageResponse,
} from "../src/types";
import {
  usageDays,
  usageQuery,
  validResponse,
} from "./fixtures/usage";

function hourlyEntry(
  hourStart: string,
  sourceBytes: string,
): HourlyUsageEntry {
  return {
    hour_start: hourStart,
    source_count: sourceBytes === "0" ? "0" : "1",
    source_bytes: sourceBytes,
    gpt_source_bytes: sourceBytes,
    claude_source_bytes: "0",
    grok_source_bytes: "0",
    batch_count: 1,
    usage_precision: "exact",
  };
}

function hourlyResponse(): HourlyUsageResponse {
  return {
    metric_basis: "source_bytes",
    timezone: "Asia/Hong_Kong",
    date: usageQuery.to,
    key_name: "零用量",
    latest_sync_at: "2026-08-08T16:05:00Z",
    hours: [
      hourlyEntry("2026-08-07T16:00:00Z", "10"),
      hourlyEntry("2026-08-07T19:00:00Z", "0"),
      hourlyEntry("2026-08-08T15:00:00Z", "20"),
    ],
  };
}

function interactionState(
  overrides: Partial<DashboardInteractionState> = {},
): DashboardInteractionState {
  return {
    expandedDay: usageQuery.to,
    expandedPerson: null,
    personTab: "day",
    hourlyDate: null,
    hourlyPanel: { status: "idle" },
    ...overrides,
  };
}

function render(
  state = interactionState(),
  data: DailyUsagePageResponse = validResponse(),
): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderDashboardView(
    data,
    buildDashboardViewModel(data),
    state,
  );
  return host;
}

describe("dashboard reading path", () => {
  test("renders the four range summary values before daily and person sections", () => {
    const host = render();

    expect(Array.from(host.querySelectorAll<HTMLElement>("[data-dashboard-section]"))
      .map((section) => section.dataset.dashboardSection)).toEqual([
      "summary",
      "daily",
      "people",
    ]);
    const summary = host.querySelector<HTMLElement>('[data-dashboard-section="summary"]')!;
    expect(summary.textContent).toContain(
      formatBytes(validResponse().summary.source_bytes),
    );
    expect(summary.textContent).toContain(
      formatBytes(validResponse().daily_totals.at(-1)!.source_bytes),
    );
    expect(summary.textContent).toContain("2");
    expect(summary.textContent).toContain("已上传归档日志总计");
    expect(summary.textContent).toContain("Asia/Hong_Kong");
  });

  test("renders newest-first daily rows and only one expanded daily panel", () => {
    const host = render();
    const triggers = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[data-action="toggle-day"]'),
    );

    expect(triggers.map((button) => button.dataset.date)).toEqual(
      [...usageDays].reverse(),
    );
    expect(triggers.filter((button) => button.ariaExpanded === "true")).toHaveLength(1);
    expect(triggers[0].getAttribute("aria-controls")).toBeTruthy();
    for (const trigger of triggers) {
      const targetId = trigger.getAttribute("aria-controls")!;
      expect(host.querySelector(`[id="${targetId}"]`)).not.toBeNull();
    }
    const panel = host.querySelector<HTMLElement>("[data-day-panel]")!;
    expect(panel.getAttribute("role")).toBe("region");
    expect(Array.from(panel.querySelectorAll<HTMLElement>("[data-daily-name]"))
      .map((row) => row.dataset.dailyName)).toEqual(["运营一组", "零用量"]);
  });

  test("renders every person on one page with one expanded accordion and tabs", () => {
    const host = render(interactionState({
      expandedPerson: "运营一组",
      expandedDay: null,
    }));
    const people = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[data-action="toggle-person"]'),
    );

    expect(people).toHaveLength(validResponse().names.length);
    expect(people.map((button) => button.textContent)).toEqual(
      expect.arrayContaining(validResponse().names.map((name) =>
        expect.stringContaining(name))),
    );
    expect(people.filter((button) => button.ariaExpanded === "true")).toHaveLength(1);
    for (const trigger of people) {
      const targetId = trigger.getAttribute("aria-controls")!;
      expect(host.querySelector(`[id="${targetId}"]`)).not.toBeNull();
    }
    expect(host.textContent).not.toContain("下一页");
    expect(host.querySelector('[role="tablist"]')).not.toBeNull();
    const tabs = host.querySelectorAll<HTMLElement>('[role="tab"]');
    expect(tabs).toHaveLength(2);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(tabs[1].getAttribute("aria-selected")).toBe("false");
    expect(host.querySelector('[role="tabpanel"]')).not.toBeNull();
  });

  test("renders every selected-range date and distinguishes no record from 0 B", () => {
    const host = render(interactionState({
      expandedPerson: "零用量",
      expandedDay: null,
    }));
    const rows = Array.from(
      host.querySelectorAll<HTMLElement>("[data-person-day]"),
    );

    expect(rows).toHaveLength(usageDays.length);
    expect(rows.map((row) => row.dataset.personDay)).toEqual(
      [...usageDays].reverse(),
    );
    expect(rows[0].textContent).toContain("0 B");
    expect(rows[1].textContent).toContain("无记录");
  });

  test("escapes key names while keeping their exact visible text", () => {
    const data = validResponse();
    const unsafeName = '<img src=x onerror="window.__unsafe=1">';
    data.names[0] = unsafeName;
    data.cells[0].key_name = unsafeName;

    const host = render(interactionState({
      expandedPerson: unsafeName,
    }), data);

    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain(unsafeName);
    expect((window as Window & { __unsafe?: number }).__unsafe).toBeUndefined();
  });

  test("does not abort rendering when a key name contains an unpaired surrogate", () => {
    const data = validResponse();
    const malformedName = "broken-\ud800";
    data.names[0] = malformedName;
    data.cells[0].key_name = malformedName;

    expect(() => render(interactionState({
      expandedPerson: malformedName,
    }), data)).not.toThrow();
  });

  test("keeps exact values visible and marks proportional bars decorative", () => {
    const host = render();
    const bars = host.querySelectorAll<HTMLElement>('.usage-bar[aria-hidden="true"]');
    const peopleSection = host.querySelector<HTMLElement>(
      '[data-dashboard-section="people"]',
    )!;

    expect(bars.length).toBeGreaterThan(0);
    expect(peopleSection.querySelectorAll(".accordion-item > .usage-bar"))
      .toHaveLength(validResponse().names.length);
    expect(host.textContent).toContain(formatBytes(validResponse().cells[0].source_bytes));
  });
});

describe("archive-hour panel states", () => {
  function renderHourly(panel: HourlyPanelViewState): HTMLElement {
    return render(interactionState({
      expandedPerson: "零用量",
      expandedDay: null,
      personTab: "hour",
      hourlyDate: usageQuery.to,
      hourlyPanel: panel,
    }));
  }

  test("renders local idle, loading, and error states with retry", () => {
    expect(renderHourly({ status: "idle" }).textContent).toContain("尚未加载");
    expect(renderHourly({ status: "loading" }).textContent).toContain("正在加载归档小时");

    const errorHost = renderHourly({ status: "error" });
    expect(errorHost.textContent).toContain("归档小时暂时无法加载");
    expect(errorHost.querySelector('[data-action="retry-hourly"]')).not.toBeNull();
  });

  test("renders a date selector and all 24 newest-first archive-hour slots", () => {
    const response = hourlyResponse();
    const host = renderHourly({
      status: "ready",
      response,
      slots: buildHourlySlots(response),
    });
    const selectedTab = host.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]',
    )!;
    const rows = Array.from(host.querySelectorAll<HTMLElement>("[data-hour]"));

    expect(selectedTab.textContent).toContain("归档小时");
    expect(host.textContent).toContain("归档小时，不是请求发生时间。");
    expect(host.querySelectorAll("select option")).toHaveLength(usageDays.length);
    expect(rows).toHaveLength(24);
    expect(rows.map((row) => Number(row.dataset.hour))).toEqual(
      Array.from({ length: 24 }, (_, index) => 23 - index),
    );
    expect(rows[0].textContent).toContain("20 B");
    expect(rows.find((row) => row.dataset.hour === "3")?.textContent).toContain("0 B");
    expect(rows.find((row) => row.dataset.hour === "2")?.textContent).toContain("无记录");
  });
});
