# Usage Dashboard Drill-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the wide date-by-name matrix with a complete, mobile-friendly operational dashboard containing range totals, reverse-chronological daily totals, and every visible person/key with daily and archive-hour detail.

**Architecture:** Keep the existing vanilla TypeScript/Vite application and same-origin Nginx boundary. Validate all external data strictly, derive BigInt-safe view models in pure functions, render bounded accordions with visible values, and lazily fetch one date/key hourly response with abort and freshness-aware caching.

**Tech Stack:** TypeScript, native DOM and Fetch APIs, Vite, Vitest/jsdom, Playwright, CSS, Nginx, Docker Compose.

---

## Technical Design and File Structure

The analytical job is operational comparison and drill-down over a sparse time series. The artifact family is a scan-first summary plus two accordion lists; proportional bars are secondary encodings and every exact value remains directly labelled.

- At most one daily row and one person row are expanded. The DOM contains all collapsed dates and all collapsed visible people, plus one day's recorded names and either one person's dates or 24 hourly slots.
- Desktop and mobile portrait are sibling layouts. At 390 px, summary cards stack, row metadata wraps into labelled lines, controls remain at least 44 px high, and the page itself has no horizontal overflow.
- The canonical URL remains `from`, `to`, and `search`. Accordion, tab, and selected hourly date state are transient and intentionally not shareable.
- The renderer remains semantic DOM. No chart library, Canvas, SVG, animation, sensor capability, notification, or background polling is introduced.
- Daily refresh is full-snapshot replacement with stale-last-known-good behavior. Hourly loading and failure are isolated to the expanded person's panel.
- The fallback if the hourly RPC is unavailable is a usable summary and daily-only dashboard with a local retry action; the rest of the page never blanks.

Files:

- Modify `src/types.ts`: daily summary/total fields, cell source counts, and hourly contracts.
- Create `src/api-validation.ts`: shared runtime validators for both API clients.
- Modify `src/api.ts`: validate and merge page-independent daily metadata, preserve transport bounds, and apply public-name defense-in-depth filtering after strict merge validation.
- Create `src/hourly-api.ts`: validate and fetch one exact date/key hourly response.
- Modify `src/domain.ts`: BigInt-safe totals, ranking, percentages, daily/person models, 24-hour slots, and cache keys.
- Create `src/dashboard-view.ts`: render semantic summary, accordions, tabs, detail rows, and local hourly states.
- Modify `src/app.ts`: coordinate daily and hourly requests, transient expansion state, cache, aborts, stale responses, and focus.
- Modify `src/styles.css`: replace matrix/dialog styling with calm operational bands, rows, bars, tabs, and responsive layouts.
- Modify `deploy/default.conf.template`: add only the exact `/api/hourly` RPC proxy.
- Create `tests/fixtures/usage.ts`: deterministic unit fixtures shared by API, domain, renderer, and app tests.
- Modify `tests/api.test.ts`, `tests/domain.test.ts`, `tests/app-race.test.ts`, `tests/contrast.test.ts`, and `tests/deployment-config.test.ts`.
- Create `tests/hourly-api.test.ts`, `tests/dashboard-view.test.ts`, and `tests/app-hourly.test.ts`.
- Create `e2e/usage-fixtures.ts` and rewrite `e2e/dashboard.spec.ts` around the approved page structure.
- Modify `README.md`: document daily and hourly same-origin contracts and acceptance requests.

### Task 1: Extend and Validate the Daily Contract

**Files:**
- Modify: `src/types.ts`
- Create: `src/api-validation.ts`
- Create: `tests/fixtures/usage.ts`
- Modify: `src/api.ts`
- Modify: `tests/api.test.ts`

- [ ] **Step 1: Add failing daily contract tests**

Update the daily fixture so every page repeats:

```ts
summary: {
  source_bytes: "7007199254740993",
  archive_count: 2,
  archive_hour_count: 1,
  active_key_count: 2,
  day_count: 7,
},
daily_totals: days.map((date) => ({
  date,
  source_bytes: date === query.to ? "7007199254740993" : "0",
  archive_count: date === query.to ? 2 : 0,
  archive_hour_count: date === query.to ? 1 : 0,
  active_key_count: date === query.to ? 2 : 0,
})),
```

Add `source_count: "3"` to the primary cell and `source_count: "0"` to the explicit-zero cell.

Add tests that reject a missing or malformed summary, daily-total dates that differ from `days`, a summary byte total that differs from daily totals, invalid `source_count`, and page-2 changes to summary or daily totals. Add a merge test that validates every page first, then removes hidden names and matching cells.

- [ ] **Step 2: Run the API tests and verify RED**

```powershell
npm test -- tests/api.test.ts
```

Expected: FAIL because the types and validator do not know the additive fields.

- [ ] **Step 3: Define the typed contracts**

Add these interfaces to `src/types.ts`:

```ts
export interface DailyUsageSummary {
  source_bytes: string;
  archive_count: number;
  archive_hour_count: number;
  active_key_count: number;
  day_count: number;
}

export interface DailyUsageTotal {
  date: string;
  source_bytes: string;
  archive_count: number;
  archive_hour_count: number;
  active_key_count: number;
}

export interface HourlyUsageEntry {
  hour_start: string;
  source_count: string;
  source_bytes: string;
  gpt_source_bytes: string;
  claude_source_bytes: string;
  grok_source_bytes: string;
  batch_count: number;
  usage_precision: UsagePrecision;
}

export interface HourlyUsageResponse {
  metric_basis: "source_bytes";
  timezone: string;
  date: string;
  key_name: string;
  latest_sync_at: string | null;
  hours: HourlyUsageEntry[];
}
```

Add `source_count: string` to `DailyUsageCell`, and add `summary: DailyUsageSummary` plus `daily_totals: DailyUsageTotal[]` to `DailyUsageResponse`.

- [ ] **Step 4: Extract shared runtime validators**

Create `src/api-validation.ts` exporting:

```ts
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const DECIMAL = /^(?:0|[1-9]\d*)$/;

export function isRecord(value: unknown): value is Record<string, unknown>;
export function isSafeInteger(value: unknown, minimum?: number): value is number;
export function isDateString(value: unknown): value is string;
export function isTimezone(value: unknown): value is string;
export function isTimestampOrNull(value: unknown): value is string | null;
export function isDecimalString(value: unknown): value is string;
```

Move the current implementations from `src/api.ts` without changing their validation behavior.

- [ ] **Step 5: Extend daily validation and stable-page merging**

In `src/api.ts`, validate `summary`, `daily_totals`, and cell `source_count`. Require one ascending daily-total entry per `days` item and enforce:

```ts
const dailySourceBytes = value.daily_totals.reduce(
  (total, entry) => total + BigInt(entry.source_bytes),
  0n,
);
if (dailySourceBytes !== BigInt(value.summary.source_bytes)) return null;
if (value.summary.day_count !== value.days.length) return null;
```

After every page has been merged but before the frontend visibility fallback is applied, reconcile the complete transport result:

```ts
const mergedSourceBytes = cells.reduce(
  (total, cell) => total + BigInt(cell.source_bytes),
  0n,
);
if (mergedSourceBytes !== BigInt(first.summary.source_bytes)) {
  throw new Error("invalid response");
}
if (names.length !== first.summary.active_key_count) {
  throw new Error("invalid response");
}
for (const total of first.daily_totals) {
  const dayCells = cells.filter((cell) => cell.date === total.date);
  const dayBytes = dayCells.reduce(
    (sum, cell) => sum + BigInt(cell.source_bytes),
    0n,
  );
  if (dayBytes !== BigInt(total.source_bytes) ||
    new Set(dayCells.map((cell) => cell.key_name)).size !== total.active_key_count) {
    throw new Error("invalid response");
  }
}
```

Compare page-independent metadata with stable JSON-free helpers:

```ts
function sameSummary(left: DailyUsageSummary, right: DailyUsageSummary): boolean {
  return left.source_bytes === right.source_bytes &&
    left.archive_count === right.archive_count &&
    left.archive_hour_count === right.archive_hour_count &&
    left.active_key_count === right.active_key_count &&
    left.day_count === right.day_count;
}

function sameDailyTotals(left: DailyUsageTotal[], right: DailyUsageTotal[]): boolean {
  return left.length === right.length && left.every((entry, index) => {
    const candidate = right[index];
    return entry.date === candidate.date &&
      entry.source_bytes === candidate.source_bytes &&
      entry.archive_count === candidate.archive_count &&
      entry.archive_hour_count === candidate.archive_hour_count &&
      entry.active_key_count === candidate.active_key_count;
  });
}
```

Rename `MAX_DAILY_MATRIX_CELLS` to `MAX_DAILY_POSITIONS` and preserve its value of `100_000`.

- [ ] **Step 6: Apply the approved public-name defense in depth**

Add:

```ts
const HIDDEN_FINGERPRINT = /^key-[0-9a-f]{12}$/i;
const NON_VISIBLE = /[\p{White_Space}\p{Cc}\p{Cf}]/gu;

export function isPublicKeyName(name: string): boolean {
  if (name === "unauthenticated" || HIDDEN_FINGERPRINT.test(name)) return false;
  return name.replace(NON_VISIBLE, "").length > 0;
}
```

Run this only after all transport pages have passed validation and merge cardinality checks:

```ts
const visibleNames = names.filter(isPublicKeyName);
const visibleNameSet = new Set(visibleNames);
const visibleCells = cells.filter((cell) => visibleNameSet.has(cell.key_name));
```

Return `visibleNames` and `visibleCells` without changing backend summary or archive counts.

- [ ] **Step 7: Run API tests and commit**

```powershell
npm test -- tests/api.test.ts
npm run build
git add -- src/types.ts src/api-validation.ts src/api.ts tests/fixtures/usage.ts tests/api.test.ts
git commit -m "feat: validate usage summary contracts"
```

### Task 2: Add the Lazy Hourly API Client

**Files:**
- Create: `src/hourly-api.ts`
- Create: `tests/hourly-api.test.ts`

- [ ] **Step 1: Write failing hourly request and validation tests**

Define this query contract in the test:

```ts
const query = {
  date: "2026-08-08",
  keyName: "运营一组",
  timezone: "Asia/Hong_Kong",
};
```

Assert the browser posts only:

```ts
{
  p_date: "2026-08-08",
  p_key_name: "运营一组",
}
```

Add rejection cases for mismatched date/key/timezone, invalid or non-hour-aligned RFC3339 text, duplicate or descending hours, more than 24 entries, invalid decimal strings, provider sums that differ from `source_bytes`, invalid `batch_count`, and invalid precision. Verify generic HTTP errors and `AbortError` propagation.

- [ ] **Step 2: Run the hourly tests and verify RED**

```powershell
npm test -- tests/hourly-api.test.ts
```

Expected: FAIL because `src/hourly-api.ts` does not exist.

- [ ] **Step 3: Implement the exact hourly boundary**

Create:

```ts
export interface HourlyUsageQuery {
  date: string;
  keyName: string;
  timezone: string;
}

export function validateHourlyUsageResponse(
  value: unknown,
  query: HourlyUsageQuery,
): HourlyUsageResponse | null;

export async function fetchHourlyUsage(
  query: HourlyUsageQuery,
  signal?: AbortSignal,
): Promise<HourlyUsageResponse>;
```

Use the shared validators, require exact top-level query fields, require ascending unique hours, and verify each entry with:

```ts
if (
  BigInt(entry.gpt_source_bytes) +
    BigInt(entry.claude_source_bytes) +
    BigInt(entry.grok_source_bytes) !==
  BigInt(entry.source_bytes)
) return null;
```

Derive the archive date and hour with `Intl.DateTimeFormat(..., { timeZone: query.timezone }).formatToParts(new Date(entry.hour_start))`. Require the zoned date to equal `query.date` and zoned minute/second to equal `00`; never use the browser's local timezone for this check.

Fetch only `/api/hourly` with the same `accept` and `content-type` headers as the daily client. Do not set browser credentials, `apikey`, or `Authorization`.

- [ ] **Step 4: Run hourly tests and commit**

```powershell
npm test -- tests/hourly-api.test.ts
git add -- src/hourly-api.ts tests/hourly-api.test.ts
git commit -m "feat: fetch archive-hour usage"
```

### Task 3: Build BigInt-Safe Dashboard View Models

**Files:**
- Modify: `src/domain.ts`
- Modify: `tests/domain.test.ts`

- [ ] **Step 1: Write failing aggregation and ordering tests**

Cover range totals above `Number.MAX_SAFE_INTEGER`, descending dates, daily names sorted by bytes, person totals sorted by bytes with original merged-name order as the tie breaker, missing versus explicit zero, summed per-person batch counts, newest recorded date, percentage formatting, 24 reverse-hour slots, and freshness-aware cache keys.

The expected cache keys must distinguish all tuple boundaries:

```ts
expect(hourlyCacheKey("2026-08-08", "a|b", "c")).not.toBe(
  hourlyCacheKey("2026-08-08", "a", "b|c"),
);
expect(hourlyCacheKey("2026-08-08", "运营一组", "old")).not.toBe(
  hourlyCacheKey("2026-08-08", "运营一组", "new"),
);
```

- [ ] **Step 2: Run domain tests and verify RED**

```powershell
npm test -- tests/domain.test.ts
```

- [ ] **Step 3: Replace matrix transforms with typed view models**

Remove `buildMatrix()` and `intensityLevel()`. Keep `formatBytes()` and make provider breakdown accept both daily and hourly records.

Add these exported contracts:

```ts
export interface DailyNameRow {
  name: string;
  sourceBytes: string;
  formattedSourceBytes: string;
  barBasisPoints: number;
}

export interface PersonUsageRow {
  name: string;
  sourceBytes: string;
  formattedSourceBytes: string;
  percentageLabel: string;
  barBasisPoints: number;
  daysWithRecords: number;
  archiveCount: number;
  newestRecordedDate: string | null;
  daily: Array<{ date: string; cell: DailyUsageCell | null }>;
}

export interface DashboardViewModel {
  newestDate: string;
  newestDaySourceBytes: string;
  daily: Array<{ total: DailyUsageTotal; names: DailyNameRow[] }>;
  people: PersonUsageRow[];
}

export interface HourlySlot {
  hour: number;
  label: string;
  entry: HourlyUsageEntry | null;
}
```

Use BigInt for every byte total. Convert only a bounded 0–10,000 basis-point value to `number`:

```ts
function basisPoints(value: bigint, total: bigint): number {
  if (total === 0n) return 0;
  return Number((value * 10_000n + total / 2n) / total);
}
```

Build all 24 slots in reverse order. Map each validated timestamp to its hour with the response timezone, fill an absent entry with `null`, and never convert absence into a zero record.

- [ ] **Step 4: Run domain tests and commit**

```powershell
npm test -- tests/domain.test.ts
git add -- src/domain.ts tests/domain.test.ts
git commit -m "feat: derive dashboard drill-down models"
```

### Task 4: Render the Approved Summary and Accordions

**Files:**
- Create: `src/dashboard-view.ts`
- Create: `tests/dashboard-view.test.ts`
- Modify: `src/styles.css`
- Modify: `tests/contrast.test.ts`

- [ ] **Step 1: Write failing semantic renderer tests**

Test four summary values, newest-first daily rows, one expanded daily row, every person row, one expanded person, daily/hourly tabs, all selected-range dates in person detail, `No record` versus `0 B`, escaped key names, local hourly loading/error/retry/ready states, and these attributes:

```text
aria-expanded
aria-controls
role=tablist
role=tab
aria-selected
role=tabpanel
```

- [ ] **Step 2: Run renderer tests and verify RED**

```powershell
npm test -- tests/dashboard-view.test.ts tests/contrast.test.ts
```

- [ ] **Step 3: Implement the pure renderer contract**

Create these types and function:

```ts
export type PersonDetailTab = "day" | "hour";

export type HourlyPanelViewState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; response: HourlyUsageResponse; slots: HourlySlot[] };

export interface DashboardInteractionState {
  expandedDay: string | null;
  expandedPerson: string | null;
  personTab: PersonDetailTab;
  hourlyDate: string | null;
  hourlyPanel: HourlyPanelViewState;
}

export function renderDashboardView(
  data: DailyUsageResponse,
  model: DashboardViewModel,
  state: DashboardInteractionState,
): string;
```

Render the page in this exact order:

```text
1. selected-range summary
2. daily totals and recorded-name usage
3. every person/key with daily or archive-hour detail
```

Use visible numeric labels next to proportional bars. Mark bars `aria-hidden="true"`; do not encode any required value by width or color alone. Label the hour tab and panel as `归档小时` and include `归档小时，不是请求发生时间。`.

- [ ] **Step 4: Replace matrix and dialog CSS**

Remove `.matrix-section`, `.table-scroll`, heat intensity, cell-button, and dialog rules. Add semantic tokens and focused layouts for:

```text
.summary-grid
.summary-card
.dashboard-section
.accordion-list
.accordion-trigger
.accordion-panel
.usage-bar
.detail-row
.tabs
.hourly-controls
.hourly-state
```

Include `select` in shared font and focus rules. Keep primary touch targets at least 44 px. At `max-width: 760px`, stack summary cards and convert row metadata into wrapped labelled lines without page-wide overflow.

- [ ] **Step 5: Run renderer tests and commit**

```powershell
npm test -- tests/dashboard-view.test.ts tests/contrast.test.ts
git add -- src/dashboard-view.ts src/styles.css tests/dashboard-view.test.ts tests/contrast.test.ts
git commit -m "feat: render usage summary accordions"
```

### Task 5: Coordinate Expansion, Hourly Loading, Caching, and Races

**Files:**
- Modify: `src/app.ts`
- Modify: `tests/app-race.test.ts`
- Create: `tests/app-hourly.test.ts`

- [ ] **Step 1: Update daily race fixtures and write failing hourly state tests**

Change `responseFor()` to include the new summary, daily totals, and source count. Add tests for lazy hourly loading, newest-recorded date selection, request abortion, stale response suppression, cache reuse, cache invalidation when `latest_sync_at` changes, local retry, daily/person accordion exclusivity, tab keyboard behavior, and focus restoration.

Use deferred promises to prove that an older hourly response cannot replace a newer person/date selection.

- [ ] **Step 2: Run app tests and verify RED**

```powershell
npm test -- tests/app-race.test.ts tests/app-hourly.test.ts
```

- [ ] **Step 3: Replace dialog state with explicit dashboard state**

Change the constructor to:

```ts
export type DailyFetcher = (
  query: DashboardQuery,
  signal?: AbortSignal,
) => Promise<DailyUsageResponse>;

export type HourlyFetcher = (
  query: HourlyUsageQuery,
  signal?: AbortSignal,
) => Promise<HourlyUsageResponse>;

constructor(
  private readonly root: HTMLElement,
  private readonly dailyFetcher: DailyFetcher = fetchDailyUsage,
  private readonly hourlyFetcher: HourlyFetcher = fetchHourlyUsage,
) {}
```

Add singular expansion state, the active person tab, selected hourly date, hourly controller, daily generation, hourly request token, local hourly panel status, and:

```ts
private readonly hourlyCache = new Map<string, HourlyUsageResponse>();
```

After a successful daily load, expand the newest date by default. Preserve an existing daily/person expansion only if it still exists in the new response. Always keep the range summary visible when the visible-name list is empty.

- [ ] **Step 4: Implement lazy hourly loading with context checks**

Start an hourly request only after the user selects the hour tab. Use:

```ts
const cacheKey = hourlyCacheKey(
  selectedDate,
  selectedPerson,
  this.data.latest_sync_at,
);
const requestToken = ++this.hourlyRequestToken;
const generation = this.dailyGeneration;
```

Before applying a response, require the same controller, request token, generation, expanded person, selected date, and cache key. Abort and invalidate the current hourly request when the query, daily generation, person, date, tab, or expansion changes.

Cache successful responses only under the exact freshness-aware key. Keep errors local to the hourly panel and expose a retry button.

- [ ] **Step 5: Implement accessible tab keyboard behavior and focus restoration**

On the two tabs, support:

```text
ArrowLeft / ArrowRight: move to the other tab
Home: focus and activate By day
End: focus and activate By archive hour
```

Keep the existing input draft, selection, and focus restoration mechanism, but replace dialog-specific focus keys with stable accordion, tab, select, and retry keys.

- [ ] **Step 6: Run app tests and commit**

```powershell
npm test -- tests/app-race.test.ts tests/app-hourly.test.ts
npm run build
git add -- src/app.ts tests/app-race.test.ts tests/app-hourly.test.ts
git commit -m "feat: coordinate usage drill-down state"
```

### Task 6: Add the Fixed Same-Origin Hourly Proxy

**Files:**
- Modify: `deploy/default.conf.template`
- Modify: `tests/deployment-config.test.ts`
- Modify: `README.md`

- [ ] **Step 1: Make deployment security tests fail for the missing route**

Change the proxy test to require exactly these two fixed locations and targets:

```ts
const targets = new Map([
  ["/api/daily", "get_public_daily_usage"],
  ["/api/hourly", "get_public_hourly_usage"],
]);
```

For each location, assert POST-only access, 8 KiB body limit, TLS verification, injected runtime publishable-key headers, stripped control headers, intercepted errors, and the shared generic `@api_error`. Assert that no prefix or regex `/api/` proxy exists.

- [ ] **Step 2: Run deployment tests and verify RED**

```powershell
npm test -- tests/deployment-config.test.ts
```

- [ ] **Step 3: Add the exact `/api/hourly` Nginx location**

Duplicate the hardened daily location and change only:

```nginx
location = /api/hourly {
    limit_except POST {
        deny all;
    }

    client_max_body_size 8k;
    proxy_pass https://ldhknedocspavyunogwt.supabase.co/rest/v1/rpc/get_public_hourly_usage;
}
```

The complete hourly location must retain every TLS, request-header clearing, authorization injection, error interception, and generic masking directive from the daily location. Keep CSP `connect-src 'self'`.

- [ ] **Step 4: Update README same-origin contracts and acceptance examples**

Document that the browser calls `/api/daily` first and `/api/hourly` only on archive-hour expansion. Add local and deployed hourly acceptance bodies containing only:

```json
{"p_date":"2026-08-08","p_key_name":"运营一组"}
```

Do not change the existing Docker image preservation or rollback commands.

- [ ] **Step 5: Run deployment tests and commit**

```powershell
npm test -- tests/deployment-config.test.ts
git add -- deploy/default.conf.template tests/deployment-config.test.ts README.md
git commit -m "feat: proxy archive-hour usage"
```

### Task 7: Rewrite Browser Acceptance Around the Approved Reading Path

**Files:**
- Create: `e2e/usage-fixtures.ts`
- Modify: `e2e/dashboard.spec.ts`

- [ ] **Step 1: Build deterministic daily and hourly fixtures**

Create factories that provide 44 visible people across three 20-name transport pages, stable summary and daily totals on every page, at least three dates, a missing daily record, an explicit zero record, bytes above `Number.MAX_SAFE_INTEGER`, mixed exact/batch-only precision, sparse hourly entries, and a 24-slot expected view.

- [ ] **Step 2: Replace matrix/dialog E2E assertions**

Cover these workflows:

```text
four top summary values are visible
dates are newest first and the newest day is initially expanded
the expanded day lists every recorded name ordered by source bytes
all 44 people are present on one page with no pagination controls
only one daily row and one person row are expanded at a time
person daily detail includes every date and distinguishes No record from 0 B
no /api/hourly request occurs before the archive-hour tab opens
the newest recorded date is selected by default
24 hours render from 23:00 through 00:00 with sparse missing rows
hourly failure and retry remain local to the person panel
keyboard accordion and tab interaction restores focus
stale daily data stays visible after refresh failure
```

- [ ] **Step 3: Add the mobile portrait acceptance case**

At `390 × 844`, verify summary stacking, readable wrapped row metadata, 44 collapsed people remaining searchable in the DOM, 44 px controls, and:

```ts
expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
  await page.evaluate(() => document.documentElement.clientWidth),
);
```

Open a person, switch tabs, choose a date, and verify the main evidence remains reachable without page-wide horizontal scrolling.

- [ ] **Step 4: Run E2E tests and commit**

```powershell
npx playwright test e2e/dashboard.spec.ts
git add -- e2e/usage-fixtures.ts e2e/dashboard.spec.ts
git commit -m "test: cover usage dashboard drill-down"
```

### Task 8: Full Verification, Push, EC2 Deployment, and Online Reconciliation

**Files:**
- No additional tracked changes unless verification reveals a defect.

- [ ] **Step 1: Run the complete local verification gate**

```powershell
npm test
npm run build
npm run test:e2e
git diff --check
git status --short
```

Expected: every Vitest test passes, TypeScript/Vite production build succeeds, every Playwright test passes, whitespace checks are clean, and the working tree has only intended committed changes.

- [ ] **Step 2: Push the dashboard branch**

```powershell
git push -u origin codex/readable-log-units-all-names
```

Expected: `SynapseAI-China/cli-proxy-log-stats-dashboard` receives every existing and new commit on the branch.

- [ ] **Step 3: Preserve the current EC2 image and deploy the pushed branch**

In the signed-in AWS EC2 Instance Connect terminal, run:

```bash
set -euo pipefail
cd /home/ubuntu/cli-proxy-log-stats-dashboard
dashboard_image_id="$(docker inspect --format '{{.Image}}' cli-proxy-log-stats-dashboard)"
docker image tag "$dashboard_image_id" cli-proxy-log-stats-dashboard:rollback
git fetch origin codex/readable-log-units-all-names
git checkout codex/readable-log-units-all-names
git pull --ff-only origin codex/readable-log-units-all-names
docker compose build --pull
docker compose up -d --wait dashboard
docker compose ps dashboard
curl --fail --silent --show-error http://127.0.0.1/healthz
```

Do not stop or recreate any container under `/home/ubuntu/CLIProxyAPI`.

- [ ] **Step 4: Reconcile the closed historical range online**

Open:

```text
http://3.108.152.203/?from=2026-08-03&to=2026-08-09&search=
```

Verify:

```text
summary source bytes = sum of all daily totals
summary source bytes = sum of all person totals
sampled person total = sum of that person's daily rows
sampled closed date/person daily bytes = sum of that person's archive-hour rows
dates and hours are descending in the UI
all visible people appear without pagination
fallback identifiers are absent
missing rows remain No record and explicit zeros remain 0 B
no Supabase SQL, token, object path, checksum, or raw upstream body is exposed
```

- [ ] **Step 5: Repeat the primary workflow at a mobile viewport**

Use the in-app browser device viewport or responsive sizing around 390 px. Confirm summary stacking, daily expansion, person expansion, tab switching, date selection, hourly retry behavior, focus visibility, and no page-wide horizontal scrolling.

- [ ] **Step 6: Roll back only if frontend verification fails**

Run:

```bash
set -euo pipefail
cd /home/ubuntu/cli-proxy-log-stats-dashboard
docker image tag cli-proxy-log-stats-dashboard:rollback cli-proxy-log-stats-dashboard:local
docker compose up -d --no-build --force-recreate --wait dashboard
docker compose ps dashboard
curl --fail --silent --show-error http://127.0.0.1/healthz
```

The additive Supabase migrations may remain applied because the previous frontend ignores unknown daily fields and does not call the new hourly RPC.
