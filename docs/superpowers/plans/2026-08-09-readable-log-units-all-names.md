# Readable Log Units and All-Name Matrix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (\`- [ ]\`) syntax for tracking.

**Goal:** Format byte counts with CLIProxyAPI-compatible IEC units and render every matching API key name in one matrix.

**Architecture:** Keep the existing DOM table and \`source_bytes\` metric. Add a BigInt-safe IEC formatter, make RPC paging an internal API transport concern with 20-name pages merged into one application response, and remove page state and controls from the URL and UI.

**Tech Stack:** TypeScript, Vite, Vitest/jsdom, Playwright, native DOM and Fetch APIs.

---

## File Structure

- Modify \`src/domain.ts\`: own exact IEC byte formatting.
- Modify \`src/types.ts\`: separate application data from paged RPC data and remove user page state.
- Modify \`src/url-state.ts\`: encode only date range and search.
- Modify \`src/api.ts\`: validate RPC pages, fetch all pages, and merge them safely.
- Modify \`src/app.ts\`: remove name pagination and use readable byte formatting.
- Modify \`src/styles.css\`: remove obsolete pagination styles.
- Modify \`tests/domain.test.ts\`: cover IEC boundaries and BigInt precision.
- Modify \`tests/url-state.test.ts\`: cover canonical page-free URLs.
- Modify \`tests/api.test.ts\`: cover 20-name requests, multi-page merging, and consistency failures.
- Modify \`tests/app-race.test.ts\`: use the page-free application response.
- Modify \`tests/deployment-config.test.ts\`: keep README acceptance payloads synchronized.
- Modify \`e2e/dashboard.spec.ts\`: prove readable units and all-name rendering.
- Modify \`README.md\`: document the RPC's 20-name transport page.

### Task 1: BigInt-Safe IEC Formatting

**Files:**
- Modify: \`tests/domain.test.ts\`
- Modify: \`src/domain.ts\`

- [ ] **Step 1: Write the failing formatter tests**

Replace the current \`decimal byte handling\` block with:

~~~ts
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
~~~

Change the import from \`formatDecimalBytes\` to \`formatBytes\`.

- [ ] **Step 2: Run the formatter test and verify RED**

Run:

~~~bash
npm test -- tests/domain.test.ts
~~~

Expected: FAIL because \`formatBytes\` is not exported.

- [ ] **Step 3: Implement the exact formatter**

Replace \`formatDecimalBytes\` in \`src/domain.ts\` with:

~~~ts
const BYTE_BASE = 1024n;
const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const;

function formatScaledBytes(bytes: bigint, divisor: bigint, digits: number): string {
  const factor = 10n ** BigInt(digits);
  const rounded = (bytes * factor + divisor / 2n) / divisor;
  if (digits === 0) return rounded.toString();
  const whole = rounded / factor;
  const fraction = (rounded % factor).toString().padStart(digits, "0");
  return `${whole}.${fraction}`;
}

export function formatBytes(value: string): string {
  if (!DECIMAL.test(value)) throw new Error("Invalid decimal byte string");
  const bytes = BigInt(value);
  if (bytes === 0n) return "0 B";

  let unitIndex = 0;
  let divisor = 1n;
  while (unitIndex < BYTE_UNITS.length - 1 && bytes >= divisor * BYTE_BASE) {
    divisor *= BYTE_BASE;
    unitIndex += 1;
  }

  const digits = unitIndex === 0 || bytes >= divisor * 100n
    ? 0
    : bytes >= divisor * 10n
      ? 1
      : 2;
  return `${formatScaledBytes(bytes, divisor, digits)} ${BYTE_UNITS[unitIndex]}`;
}

export const formatDecimalBytes = formatBytes;
~~~

Keep this compatibility alias through Task 1 so the existing application still
builds. Task 4 removes it after every caller switches to `formatBytes`.

- [ ] **Step 4: Run the formatter test and verify GREEN**

Run:

~~~bash
npm test -- tests/domain.test.ts
npm run build
~~~

Expected: formatter tests pass and the compatibility alias keeps the existing
application build green.

- [ ] **Step 5: Commit the formatter**

~~~bash
git add src/domain.ts tests/domain.test.ts
git commit -m "feat: format log usage with IEC units"
~~~

### Task 2: Remove User-Facing Page State

**Files:**
- Modify: \`tests/url-state.test.ts\`
- Modify: \`src/types.ts\`
- Modify: \`src/url-state.ts\`

- [ ] **Step 1: Write failing page-free URL tests**

Change the URL round-trip test to use:

~~~ts
const query = {
  from: "2026-01-01",
  to: "2026-03-31",
  search: "运营 A",
};
expect(parseDashboardQuery(`?${encodeDashboardQuery(query)}`, TODAY)).toEqual(query);
~~~

Add:

~~~ts
test("ignores a legacy page parameter and omits it from the canonical URL", () => {
  const parsed = parseDashboardQuery(
    "?from=2026-08-02&to=2026-08-08&search=运营&page=9",
    TODAY,
  );
  expect(parsed).toEqual({
    from: "2026-08-02",
    to: "2026-08-08",
    search: "运营",
  });
  expect(new URLSearchParams(encodeDashboardQuery(parsed)).has("page")).toBe(false);
});
~~~

Remove page fields from expected fallback objects and remove invalid-page cases.

- [ ] **Step 2: Run URL tests and verify RED**

Run:

~~~bash
npm test -- tests/url-state.test.ts
~~~

Expected: FAIL because the codec still requires and emits \`page\`.

- [ ] **Step 3: Remove page from the query contract**

Make \`DashboardQuery\` contain only:

~~~ts
export interface DashboardQuery {
  from: string;
  to: string;
  search: string;
}
~~~

In \`src/url-state.ts\`, remove \`MAX_PAGE\`, return \`{ ...quickRange(7, today), search: "" }\` from \`defaultQuery\`, ignore the incoming \`page\` parameter, and encode only:

~~~ts
const params = new URLSearchParams({
  from: query.from,
  to: query.to,
  search: query.search,
});
~~~

- [ ] **Step 4: Run URL tests and verify GREEN**

Run:

~~~bash
npm test -- tests/url-state.test.ts
~~~

Expected: PASS.

- [ ] **Step 5: Keep the coordinated migration uncommitted**

Do not commit yet. Removing the query page field intentionally requires the
API and app changes in Tasks 3 and 4; commit the complete buildable migration
after those dependent changes pass together.

### Task 3: Fetch and Merge Every RPC Page

**Files:**
- Modify: \`tests/api.test.ts\`
- Modify: \`src/types.ts\`
- Modify: \`src/api.ts\`

- [ ] **Step 1: Write failing all-page API tests**

Define page fixtures with \`page_size: 20\` and import
\`DailyUsagePageResponse\`. Add a test whose fetch mock decodes
\`p_page\`, returns 20 names on page 1 and one name on page 2, then assert:

~~~ts
const result = await fetchDailyUsage(query, controller.signal);

expect(fetchMock).toHaveBeenCalledTimes(2);
expect(fetchMock.mock.calls.map(([, request]) => {
  return JSON.parse(String((request as RequestInit).body)).p_page;
})).toEqual([1, 2]);
expect(fetchMock.mock.calls.every(([, request]) => {
  return JSON.parse(String((request as RequestInit).body)).p_page_size === 20;
})).toBe(true);
expect(result.names).toHaveLength(21);
expect(result.names.at(-1)).toBe("人员 21");
expect(result.cells).toHaveLength(2);
~~~

Add failure tests:

~~~ts
await expect(fetchDailyUsage(query)).rejects.toThrow("invalid response");
~~~

Use this assertion when page 2 repeats a page-1 name. Add a table-driven page-2
metadata test for changes to `timezone`, `using_test_data`, `pagination.total`,
`days`, and `latest_sync_at`; invalid `metric_basis`, `page_size`, range, and
page number remain per-page validator failures. Add a page-2 HTTP failure test,
a page-2 `AbortError` propagation test, and an assertion that every request
receives the original `AbortSignal`. Retain the existing malformed JSON, masked
HTTP error, provider-sum, precision, timestamp, day, and cell validation cases,
but call \`validateDailyPageResponse(value, query, expectedPage)\`.

- [ ] **Step 2: Run API tests and verify RED**

Run:

~~~bash
npm test -- tests/api.test.ts
~~~

Expected: FAIL because requests still use five names and only fetch one page.

- [ ] **Step 3: Separate paged transport and application response types**

Keep the common fields in \`DailyUsageResponse\` and remove \`pagination\` from
it. Add:

~~~ts
export interface DailyUsagePageResponse extends DailyUsageResponse {
  pagination: {
    page: number;
    page_size: number;
    total: number;
  };
}
~~~

- [ ] **Step 4: Implement paged fetch and strict merging**

In \`src/api.ts\`:

~~~ts
export const DAILY_PAGE_SIZE = 20;
~~~

Rename the validator to:

~~~ts
export function validateDailyPageResponse(
  value: unknown,
  query: DashboardQuery,
  expectedPage: number,
): DailyUsagePageResponse | null
~~~

Require \`pagination.page === expectedPage\`,
\`pagination.page_size === DAILY_PAGE_SIZE\`, and
\`names.length <= DAILY_PAGE_SIZE\`.

Extract the current HTTP request into a private \`fetchDailyPage\` that sends:

~~~ts
body: JSON.stringify({
  p_from: query.from,
  p_to: query.to,
  p_search: query.search,
  p_page: page,
  p_page_size: DAILY_PAGE_SIZE,
})
~~~

Add \`mergeDailyUsagePages\` that:

- requires pages numbered consecutively from 1;
- requires identical query range, timezone, test-data flag, total, page size,
  days, latest sync timestamp, and metric basis;
- preserves page order;
- rejects duplicate names and duplicate date/name cells;
- requires the final unique name count to equal \`pagination.total\`;
- returns the common fields without pagination.

Implement the merge with this structure:

~~~ts
function sameStrings(left: string[], right: string[]): boolean {
  return left.length === right.length &&
    left.every((value, index) => value === right[index]);
}

export function mergeDailyUsagePages(
  pages: DailyUsagePageResponse[],
): DailyUsageResponse {
  if (pages.length === 0) throw new Error("invalid response");
  const first = pages[0];
  const expectedPageCount = Math.max(
    1,
    Math.ceil(first.pagination.total / DAILY_PAGE_SIZE),
  );
  if (pages.length !== expectedPageCount) throw new Error("invalid response");

  const names: string[] = [];
  const cells: DailyUsageCell[] = [];
  const seenNames = new Set<string>();
  const seenCells = new Set<string>();

  pages.forEach((page, index) => {
    const metadataMatches =
      page.pagination.page === index + 1 &&
      page.pagination.page_size === first.pagination.page_size &&
      page.pagination.total === first.pagination.total &&
      page.metric_basis === first.metric_basis &&
      page.timezone === first.timezone &&
      page.from === first.from &&
      page.to === first.to &&
      page.using_test_data === first.using_test_data &&
      page.latest_sync_at === first.latest_sync_at &&
      sameStrings(page.days, first.days);
    if (!metadataMatches) throw new Error("invalid response");

    page.names.forEach((name) => {
      if (seenNames.has(name)) throw new Error("invalid response");
      seenNames.add(name);
      names.push(name);
    });
    page.cells.forEach((cell) => {
      const key = JSON.stringify([cell.date, cell.key_name]);
      if (seenCells.has(key)) throw new Error("invalid response");
      seenCells.add(key);
      cells.push(cell);
    });
  });

  if (names.length !== first.pagination.total) {
    throw new Error("invalid response");
  }
  return {
    metric_basis: first.metric_basis,
    timezone: first.timezone,
    from: first.from,
    to: first.to,
    using_test_data: first.using_test_data,
    names,
    days: first.days,
    cells,
    latest_sync_at: first.latest_sync_at,
  };
}
~~~

Implement \`fetchDailyUsage\` as:

~~~ts
export async function fetchDailyUsage(
  query: DashboardQuery,
  signal?: AbortSignal,
): Promise<DailyUsageResponse> {
  const first = await fetchDailyPage(query, 1, signal);
  const pageCount = Math.max(
    1,
    Math.ceil(first.pagination.total / DAILY_PAGE_SIZE),
  );
  const remaining = await Promise.all(
    Array.from(
      { length: pageCount - 1 },
      (_, index) => fetchDailyPage(query, index + 2, signal),
    ),
  );
  return mergeDailyUsagePages([first, ...remaining]);
}
~~~

- [ ] **Step 5: Run API tests and verify GREEN**

Run:

~~~bash
npm test -- tests/api.test.ts
~~~

Expected: PASS.

- [ ] **Step 6: Keep the coordinated migration uncommitted**

Do not commit yet. The application still needs to stop consuming pagination
metadata before the repository is buildable; continue directly to Task 4.

### Task 4: Remove Pagination UI and Render IEC Values

**Files:**
- Modify: \`tests/app-race.test.ts\`
- Modify: \`e2e/dashboard.spec.ts\`
- Modify: \`src/app.ts\`
- Modify: \`src/styles.css\`

- [ ] **Step 1: Update application and browser tests first**

In \`tests/app-race.test.ts\`, remove \`page\` from URLs and fixtures and remove
\`pagination\` from \`responseFor\`.

In \`e2e/dashboard.spec.ts\`:

- make default responses return \`page_size: 20\`;
- add a sixth default name (for example `财务`) so the default fixture has six
  unique names when `pagination.total` is 6;
- expect \`6.22 PiB\` for the current large source-byte fixture;
- replace the pagination scenario with a 21-name responder that returns 20
  names on page 1 and one on page 2, with `cells: []` on page 2 so every cell
  remains scoped to a name in that page;
- assert the first and twenty-first names are both column headers;
- assert \`上一页\` and \`下一页\` buttons do not exist;
- assert the URL contains no \`page\` parameter after loading a legacy
  \`page=2\` URL;
- retain detail-dialog, stale/error, focus, keyboard, and mobile-scroll tests
  with their expected byte strings changed to IEC output.

- [ ] **Step 2: Run focused tests and verify RED**

Run:

~~~bash
npm test -- tests/app-race.test.ts
npx playwright test e2e/dashboard.spec.ts
~~~

Expected: FAIL because the app still reads pagination metadata, renders page
controls, and calls \`formatDecimalBytes\`.

- [ ] **Step 3: Remove pagination and switch formatters**

In \`src/app.ts\`:

- import \`formatBytes\`;
- delete \`pageCount\`;
- delete page overflow correction from \`load\`;
- derive empty state from \`this.data?.names.length === 0\`;
- stop adding \`page: 1\` during range and search updates;
- render only summary plus table;
- delete \`renderPagination\`;
- delete \`[data-page]\` event binding;
- replace every \`formatDecimalBytes\` call with \`formatBytes\`.
- delete the temporary `formatDecimalBytes` compatibility alias from
  `src/domain.ts` after the final caller is migrated.

Delete \`.pagination\` rules from \`src/styles.css\`, including the mobile media
query overrides.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run:

~~~bash
npm test -- tests/app-race.test.ts
npx playwright test e2e/dashboard.spec.ts
~~~

Expected: PASS.

- [ ] **Step 5: Commit the complete all-name migration**

~~~bash
git add src/types.ts src/url-state.ts src/api.ts src/app.ts src/styles.css tests/url-state.test.ts tests/api.test.ts tests/app-race.test.ts e2e/dashboard.spec.ts
git commit -m "feat: show readable usage for every name"
~~~

### Task 5: Documentation and Full Verification

**Files:**
- Modify: \`tests/deployment-config.test.ts\`
- Modify: \`README.md\`

- [ ] **Step 1: Make the documentation contract test fail**

Change \`expectedBody.p_page_size\` in
\`tests/deployment-config.test.ts\` from 5 to 20.

- [ ] **Step 2: Run the documentation test and verify RED**

Run:

~~~bash
npm test -- tests/deployment-config.test.ts
~~~

Expected: FAIL because README still documents page size 5.

- [ ] **Step 3: Update README**

Change both API acceptance payloads to \`"p_page_size":20\`. Add one sentence
after the acceptance examples:

~~~md
The browser uses the RPC's maximum 20-name transport page and automatically
loads additional pages before rendering one all-name matrix.
~~~

- [ ] **Step 4: Run the documentation test and verify GREEN**

Run:

~~~bash
npm test -- tests/deployment-config.test.ts
~~~

Expected: PASS.

- [ ] **Step 5: Run complete verification**

Run:

~~~bash
npm test
npm run build
npm run test:e2e
git diff --check
git status --short
~~~

Expected: all Vitest tests pass, TypeScript and Vite build succeed, all
Playwright tests pass, \`git diff --check\` reports no whitespace errors, and
only the intended implementation/documentation files are modified.

- [ ] **Step 6: Commit documentation and final adjustments**

~~~bash
git add README.md tests/deployment-config.test.ts
git commit -m "docs: document all-name usage loading"
~~~

- [ ] **Step 7: Verify committed state**

Run:

~~~bash
git status --short
git log -6 --oneline
~~~

Expected: clean working tree and commits for the design, plan, formatter,
coordinated all-name dashboard migration, and README update.
