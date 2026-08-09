import { describe, expect, test } from "vitest";
import {
  buildMatrix,
  formatBytes,
  providerBreakdown,
} from "../src/domain";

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

describe("matrix", () => {
  test("distinguishes a missing cell from an explicit zero record", () => {
    const zeroCell = {
      date: "2026-08-08",
      key_name: "运营一组",
      source_count: "0",
      source_bytes: "0",
      gpt_source_bytes: "0",
      claude_source_bytes: "0",
      grok_source_bytes: "0",
      usage_precision: "exact" as const,
      jsonl_bytes: "0",
      gpt_bytes: "0",
      claude_bytes: "0",
      grok_bytes: "0",
      batch_count: 1,
    };
    const matrix = buildMatrix([zeroCell]);

    expect(matrix.get("2026-08-08", "运营一组")).toEqual(zeroCell);
    expect(matrix.get("2026-08-07", "运营一组")).toBeUndefined();
  });
});

test("maps provider byte fields to user-facing provider labels", () => {
  const result = providerBreakdown({
    date: "2026-08-08",
    key_name: "运营一组",
    source_count: "2",
    source_bytes: "12",
    gpt_source_bytes: "3",
    claude_source_bytes: "4",
    grok_source_bytes: "5",
    usage_precision: "batch_only",
    jsonl_bytes: null,
    gpt_bytes: null,
    claude_bytes: null,
    grok_bytes: null,
    batch_count: 2,
  });

  expect(result).toEqual([
    { label: "GPT", bytes: "3" },
    { label: "Claude", bytes: "4" },
    { label: "Grok", bytes: "5" },
  ]);
});
