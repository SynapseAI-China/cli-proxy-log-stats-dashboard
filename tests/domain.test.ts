import { describe, expect, test } from "vitest";
import {
  buildDashboardViewModel,
  buildHourlySlots,
  formatBytes,
  hourlyCacheKey,
  providerBreakdown,
} from "../src/domain";
import type {
  DailyUsageCell,
  DailyUsageResponse,
  HourlyUsageEntry,
  HourlyUsageResponse,
} from "../src/types";

const hugeBytes = 9_007_199_254_740_993n;

function dailyCell(
  date: string,
  name: string,
  sourceBytes: bigint,
  batchCount: number,
): DailyUsageCell {
  const bytes = sourceBytes.toString();
  return {
    date,
    key_name: name,
    source_count: sourceBytes === 0n ? "0" : "1",
    source_bytes: bytes,
    gpt_source_bytes: bytes,
    claude_source_bytes: "0",
    grok_source_bytes: "0",
    usage_precision: "exact",
    jsonl_bytes: bytes,
    gpt_bytes: bytes,
    claude_bytes: "0",
    grok_bytes: "0",
    batch_count: batchCount,
  };
}

function dashboardResponse(): DailyUsageResponse {
  const names = ["甲", "乙", "丙", "丁"];
  const days = ["2026-08-06", "2026-08-07", "2026-08-08"];
  const cells = [
    dailyCell("2026-08-08", "甲", hugeBytes, 2),
    dailyCell("2026-08-08", "乙", 100n, 1),
    dailyCell("2026-08-08", "丙", 0n, 1),
    dailyCell("2026-08-07", "甲", 0n, 3),
    dailyCell("2026-08-07", "丙", 150n, 2),
    dailyCell("2026-08-07", "丁", 400n, 4),
    dailyCell("2026-08-06", "乙", hugeBytes - 100n, 5),
  ];
  return {
    metric_basis: "source_bytes",
    timezone: "Asia/Hong_Kong",
    from: days[0],
    to: days[2],
    using_test_data: false,
    names,
    days,
    cells,
    summary: {
      source_bytes: (hugeBytes * 2n + 550n).toString(),
      archive_count: 18,
      archive_hour_count: 7,
      active_key_count: names.length,
      day_count: days.length,
    },
    daily_totals: [
      {
        date: "2026-08-06",
        source_bytes: (hugeBytes - 100n).toString(),
        archive_count: 5,
        archive_hour_count: 1,
        active_key_count: 1,
      },
      {
        date: "2026-08-07",
        source_bytes: "550",
        archive_count: 9,
        archive_hour_count: 3,
        active_key_count: 3,
      },
      {
        date: "2026-08-08",
        source_bytes: (hugeBytes + 100n).toString(),
        archive_count: 4,
        archive_hour_count: 3,
        active_key_count: 3,
      },
    ],
    latest_sync_at: "2026-08-08T12:00:00+08:00",
  };
}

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

describe("IEC byte formatting", () => {
  test.each([
    ["0", "0 B"],
    ["1023", "1023 B"],
    ["1024", "1.00 KiB"],
    [(10n * 1024n ** 2n).toString(), "10.0 MiB"],
    [(100n * 1024n ** 3n).toString(), "100 GiB"],
    [(449n * 1024n ** 4n / 100n).toString(), "4.49 TiB"],
  ])("formats %s as %s", (value, expected) => {
    expect(formatBytes(value)).toBe(expected);
  });

  test("keeps the precision band exact above Number.MAX_SAFE_INTEGER", () => {
    const justBelowTenPiB = 10n * 1024n ** 5n - 1n;
    expect(formatBytes(justBelowTenPiB.toString())).toBe("10.00 PiB");
  });

  test("rejects invalid decimal strings", () => {
    expect(() => formatBytes("-1")).toThrow("Invalid decimal byte string");
  });
});

describe("dashboard view model", () => {
  test("uses BigInt totals and orders dates, daily names, and people deterministically", () => {
    const model = buildDashboardViewModel(dashboardResponse());

    expect(model.newestDate).toBe("2026-08-08");
    expect(model.newestDaySourceBytes).toBe((hugeBytes + 100n).toString());
    expect(model.daily.map((day) => day.total.date)).toEqual([
      "2026-08-08",
      "2026-08-07",
      "2026-08-06",
    ]);
    expect(model.daily[0].names.map((row) => row.name)).toEqual([
      "甲",
      "乙",
      "丙",
    ]);
    expect(model.daily[1].names.map((row) => row.name)).toEqual([
      "丁",
      "丙",
      "甲",
    ]);
    expect(model.people.map((person) => person.name)).toEqual([
      "甲",
      "乙",
      "丁",
      "丙",
    ]);
    expect(model.people.slice(0, 2).map((person) => person.sourceBytes)).toEqual([
      hugeBytes.toString(),
      hugeBytes.toString(),
    ]);
    expect(model.people.slice(0, 2).map((person) => person.percentageLabel)).toEqual([
      "50%",
      "50%",
    ]);
    expect(model.people.slice(0, 2).map((person) => person.barBasisPoints)).toEqual([
      5_000,
      5_000,
    ]);
    expect(model.people[2].percentageLabel).toBe("<0.01%");
    expect(model.people[0].formattedSourceBytes).toBe(
      formatBytes(hugeBytes.toString()),
    );
  });

  test("preserves missing dates separately from explicit zero records", () => {
    const model = buildDashboardViewModel(dashboardResponse());
    const first = model.people.find((person) => person.name === "甲")!;

    expect(first.daily.map((entry) => entry.date)).toEqual([
      "2026-08-08",
      "2026-08-07",
      "2026-08-06",
    ]);
    expect(first.daily[1].cell?.source_bytes).toBe("0");
    expect(first.daily[2].cell).toBeNull();
    expect(first.daysWithRecords).toBe(2);
    expect(first.archiveCount).toBe(5);
    expect(first.newestRecordedDate).toBe("2026-08-08");

    const fourth = model.people.find((person) => person.name === "丁")!;
    expect(fourth.newestRecordedDate).toBe("2026-08-07");
    expect(fourth.daysWithRecords).toBe(1);
    expect(fourth.archiveCount).toBe(4);
  });

  test("formats recurring and zero percentages without floating point", () => {
    const response = dashboardResponse();
    response.names = ["a", "b", "c"];
    response.cells = response.names.map((name) =>
      dailyCell("2026-08-08", name, 1n, 1));
    response.summary.source_bytes = "3";
    response.summary.active_key_count = 3;
    response.daily_totals = response.days.map((date) => ({
      date,
      source_bytes: date === "2026-08-08" ? "3" : "0",
      archive_count: date === "2026-08-08" ? 3 : 0,
      archive_hour_count: date === "2026-08-08" ? 1 : 0,
      active_key_count: date === "2026-08-08" ? 3 : 0,
    }));

    expect(buildDashboardViewModel(response).people.map((person) =>
      person.percentageLabel)).toEqual(["33.33%", "33.33%", "33.33%"]);

    response.cells = response.names.map((name) =>
      dailyCell("2026-08-08", name, 0n, 1));
    response.summary.source_bytes = "0";
    response.daily_totals[2].source_bytes = "0";
    expect(buildDashboardViewModel(response).people.map((person) =>
      person.percentageLabel)).toEqual(["0%", "0%", "0%"]);
  });

  test("rejects a per-person archive count above the safe integer range", () => {
    const response = dashboardResponse();
    response.cells
      .filter((cell) => cell.key_name === "甲")
      .forEach((cell) => {
        cell.batch_count = Number.MAX_SAFE_INTEGER;
      });

    expect(() => buildDashboardViewModel(response)).toThrow(
      "Invalid archive count",
    );
  });
});

describe("hourly view model", () => {
  test("builds 24 reverse-hour slots and keeps missing separate from explicit zero", () => {
    const response: HourlyUsageResponse = {
      metric_basis: "source_bytes",
      timezone: "Asia/Hong_Kong",
      date: "2026-08-08",
      key_name: "甲",
      latest_sync_at: "2026-08-08T16:05:00Z",
      hours: [
        hourlyEntry("2026-08-07T16:00:00Z", "10"),
        hourlyEntry("2026-08-07T19:00:00Z", "0"),
        hourlyEntry("2026-08-08T15:00:00Z", "20"),
      ],
    };

    const slots = buildHourlySlots(response);

    expect(slots).toHaveLength(24);
    expect(slots.map((slot) => slot.label)).toEqual(
      Array.from({ length: 24 }, (_, index) =>
        `${String(23 - index).padStart(2, "0")}:00`),
    );
    expect(slots[0].hour).toBe(23);
    expect(slots[0].entry?.source_bytes).toBe("20");
    expect(slots.find((slot) => slot.hour === 3)?.entry?.source_bytes).toBe("0");
    expect(slots.find((slot) => slot.hour === 2)?.entry).toBeNull();
    expect(slots[23].hour).toBe(0);
  });

  test("maps the same instant using the response timezone instead of the browser timezone", () => {
    const base: HourlyUsageResponse = {
      metric_basis: "source_bytes",
      timezone: "UTC",
      date: "2026-08-08",
      key_name: "甲",
      latest_sync_at: null,
      hours: [hourlyEntry("2026-08-08T00:00:00Z", "1")],
    };

    expect(buildHourlySlots(base).find((slot) => slot.entry !== null)?.hour).toBe(0);
    expect(buildHourlySlots({
      ...base,
      timezone: "Asia/Hong_Kong",
    }).find((slot) => slot.entry !== null)?.hour).toBe(8);
  });
});

describe("freshness-aware hourly cache keys", () => {
  test("distinguishes tuple boundaries and freshness values", () => {
    expect(hourlyCacheKey("2026-08-08", "a|b", "c")).not.toBe(
      hourlyCacheKey("2026-08-08", "a", "b|c"),
    );
    expect(hourlyCacheKey("2026-08-08", "运营一组", "old")).not.toBe(
      hourlyCacheKey("2026-08-08", "运营一组", "new"),
    );
    expect(hourlyCacheKey("2026-08-08", "运营一组", null)).not.toBe(
      hourlyCacheKey("2026-08-08", "运营一组", "null"),
    );
  });
});

test("maps daily and hourly provider byte fields to user-facing labels", () => {
  const daily = dailyCell("2026-08-08", "甲", 12n, 1);
  daily.gpt_source_bytes = "3";
  daily.claude_source_bytes = "4";
  daily.grok_source_bytes = "5";
  const hourly = hourlyEntry("2026-08-08T00:00:00Z", "12");
  hourly.gpt_source_bytes = "3";
  hourly.claude_source_bytes = "4";
  hourly.grok_source_bytes = "5";

  const expected = [
    { label: "GPT", bytes: "3" },
    { label: "Claude", bytes: "4" },
    { label: "Grok", bytes: "5" },
  ];
  expect(providerBreakdown(daily)).toEqual(expected);
  expect(providerBreakdown(hourly)).toEqual(expected);
});
