# Usage Dashboard Summary and Drill-Down Design

## Goal

Redesign the public log-usage dashboard so operators can understand the full
uploaded archive volume without navigating name pages or a very wide matrix.
The accepted reading order is:

1. an overall uploaded-archive summary;
2. reverse-chronological daily totals with per-name usage;
3. every returned person or API key on one page, expandable into daily and
   archive-hour details.

The primary metric remains complete source-log bytes, formatted with the
existing BigInt-safe IEC units. Backend name pagination remains an internal
transport concern and never becomes user-facing pagination.

## Accepted Approach

The dashboard will replace the date-by-name matrix with two bounded accordion
lists:

- Daily rows show one date at a time and expand to the names that have records
  on that date.
- Person/key rows show every returned name and expand one person at a time into
  daily or archive-hour details.

Only one daily row and one person row are expanded at once. This keeps the
complete dataset available on one page while avoiding thousands of interactive
matrix cells and multi-thousand-pixel horizontal scrolling.

Two alternatives were rejected:

- Keeping the matrix would minimize code changes, but 44 current names already
  require roughly 7,000 pixels of horizontal width and become substantially
  worse over longer date ranges.
- A chart-first dashboard with a side drawer would improve overview density,
  but exact values and complete name coverage would be less immediate.

## Data Semantics

### Primary metric

`source_bytes` remains authoritative. It is the complete source `.log` byte
count recorded before JSONL conversion or zstd compression. All summary, daily,
person, and hourly totals use this metric.

Historical `batch_only` records still have exact per-key source counts and
source bytes. They do not have exact per-key JSONL bytes, so the new hourly
interface must not estimate or proportionally allocate JSONL values.

### Meaning of an hour

`hour_start` is an archive hour derived from the uploader's source-file hour.
It is not the timestamp at which an individual API request occurred. The public
interface therefore labels the dimension "archive hour" everywhere and includes
the concise explanation "archive hour, not request time."

Reconstructing request-time hourly totals from archived JSONL is out of scope.

### Missing versus zero

A missing daily or hourly record means there was no uploaded usage record for
that person and period. A present record with `source_bytes = 0` is a real
`0 B` value. The frontend must preserve this distinction:

- missing: "No record";
- present zero: "0 B".

## Supabase Architecture

The authoritative Supabase schema and migration history live on the
CLIProxyAPI `codex/supabase-source-metric` branch. Database changes for this
feature belong in a new forward-only migration on that branch; no deployed
migration is rewritten. No uploader or ingestion redesign is required.

Private tables remain inaccessible to public roles:

- `log_upload_batches` supplies `event_id`, `usage_date`, `hour_start`,
  `timezone`, batch-level totals, `usage_precision`, and ingestion freshness.
- `log_upload_usage` supplies per-event, per-key, per-provider source counts and
  source bytes.

Only `SECURITY DEFINER` RPC execution is granted to `anon` and `authenticated`.
Functions use a fixed `search_path`, exclude `is_test = true` rows, validate
their inputs, and do not return object paths, checksums, raw logs, or secrets.

### Extended daily response

`get_public_daily_usage` remains the initial dashboard endpoint. Its existing
fields and paging contract stay compatible, and each transport page adds the
same stable metadata:

`summary`:

- `source_bytes`: decimal string for the selected range;
- `archive_count`: distinct uploaded `event_id` count;
- `archive_hour_count`: distinct `hour_start` count;
- `active_key_count`: distinct returned key-name count with usage;
- `day_count`: number of dates in the selected inclusive range.

`daily_totals`, one entry per requested date:

- `date`;
- `source_bytes` as a decimal string;
- `archive_count`;
- `archive_hour_count`;
- `active_key_count`.

The summary and daily totals are calculated independently of the current
20-name transport page. They are repeated unchanged on every page so the
frontend can require exact cross-page consistency. The existing `names`,
`cells`, `days`, `pagination`, timezone, precision, and freshness fields remain.

All summary and daily-total values are scoped to the same date range, public
name-visibility rules, and `p_search` filter as the returned names and cells.
Consequently, the summary, daily totals, and person totals continue to
reconcile when a search is active.

Each existing daily cell also adds `source_count` as a decimal string. It is
the exact total source-file count for that date and key across providers. The
frontend validates it as a non-negative integer alongside the existing byte
fields.

Archive counts come from distinct batch events. They are not derived by summing
per-key `batch_count` values, which would count one archive more than once when
it contains multiple keys.

The RPC continues to apply whatever public name-visibility policy is current.
The frontend renders every name returned by that contract and introduces no new
visibility rule in this feature. If the separately approved unnamed-key
visibility migration lands first, this migration must build on its function
definition and preserve every exclusion predicate rather than restoring an
older RPC body.

### New hourly response

Add:

`get_public_hourly_usage(p_date date, p_key_name text) returns jsonb`.

The function accepts exactly one date and one exact key name already obtained
from the daily response. Direct requests for a name excluded by the current
public visibility policy return no usage. The function returns:

- `metric_basis: "source_bytes"`;
- `timezone`;
- `date`;
- `key_name`;
- `latest_sync_at`;
- sparse `hours` ordered from 00:00 through 23:00 by `hour_start`.

Each hourly entry contains:

- `hour_start` as an RFC3339 timestamp with an explicit offset;
- `source_count` as a decimal string;
- `source_bytes` as a decimal string;
- `gpt_source_bytes`, `claude_source_bytes`, and `grok_source_bytes` as decimal
  strings;
- `batch_count`;
- `usage_precision: "exact" | "batch_only"`.

If any contributing batch is `batch_only`, the aggregated hourly entry is
`batch_only`. The endpoint does not return per-key JSONL or compressed bytes.
Missing hours are omitted from the response and expanded into 24 display slots
by the frontend.

Add an index supporting the one-date hourly lookup, based on
`(is_test, usage_date, hour_start, event_id)`. The existing
`log_upload_usage` primary-key order already supports joining selected events
to key/provider rows.

## Same-Origin API Boundary

Production Nginx continues to be the browser's only API origin.

- `POST /api/daily` proxies only to `get_public_daily_usage`.
- New `POST /api/hourly` proxies only to `get_public_hourly_usage`.

Nginx injects the configured Supabase publishable key and returns generic
upstream errors instead of internal database bodies. No arbitrary Supabase REST
path is exposed. The Content Security Policy remains same-origin for API calls.

## Frontend Boundaries

The vanilla TypeScript application keeps small, testable responsibilities:

- `src/types.ts` defines daily summary, daily-total, and hourly contracts.
- `src/api.ts` fetches, validates, and merges all daily transport pages,
  requiring stable summary and daily-total metadata across pages.
- A new `src/hourly-api.ts` validates and fetches one date/key hourly response.
- `src/domain.ts` contains BigInt-safe aggregation, sorting, missing-slot
  construction, and display view models.
- `src/app.ts` remains the state controller and request coordinator.
- Complex accordion/detail markup is extracted into a focused dashboard view
  module instead of further growing `app.ts`.

No frontend framework or chart dependency is introduced.

## Application State and Data Flow

The canonical URL remains limited to `from`, `to`, and `search`. Legacy `page`
state remains discarded.

Initial load:

1. Parse and canonicalize the URL.
2. Fetch page 1 from `/api/daily`.
3. Validate its stable summary and daily totals.
4. Fetch every remaining 20-name transport page using the same abort signal.
5. Validate and merge all returned names and cells.
6. Build the top summary, reverse-chronological daily rows, and person totals.
7. Render every returned person/key row without UI pagination.

Hourly drill-down:

1. The user expands one person and selects "By archive hour."
2. The UI selects the newest date in the range for which that person has a
   record, while allowing every range date to be chosen.
3. The client requests `/api/hourly` only for the selected date and exact key.
4. The response is validated and expanded into 24 reverse-chronological slots,
   from 23:00 through 00:00.
5. The result is cached by date, key name, and daily `latest_sync_at`.

Changing date, key, filter, or refresh generation aborts an obsolete hourly
request. A late response may never replace the active selection. A new daily
freshness timestamp naturally invalidates the old hourly cache key.

## Page Structure and Interaction

### Existing filters

The existing date-range shortcuts, date inputs, apply action, and global name
search remain at the top. The search continues to filter the complete
dashboard response; no duplicate search field is added lower on the page.

### Overall uploaded-archive summary

Four primary values appear directly below the filters:

1. selected-range source-byte total;
2. newest day's source-byte total;
3. distinct uploaded archive count;
4. count of all returned people/keys.

Supporting text states the selected inclusive range, timezone, and source-byte
metric. Values use the existing IEC formatter.

### Daily totals and per-name usage

Daily rows are displayed newest first. Each collapsed row shows:

- date;
- daily source-byte total;
- distinct archive-hour count;
- distinct archive count;
- number of names with records.

The newest date is expanded by default. Expanding another date closes the
previous one. The expanded content lists every name with a record on that date,
ordered by source bytes descending, with visible exact values and proportional
bars. Names without a record are summarized by the active-name count rather
than rendered as dozens of empty rows.

### Every person/key on one page

The bottom list contains every name returned by the merged public response,
ordered by selected-range source bytes descending. Each collapsed row shows:

- exact name;
- selected-range source-byte total;
- percentage of the selected-range total;
- days with records;
- distinct key-associated archive count.

There are no page controls. Expanding one person closes the previous person.

### Per-person daily detail

The default tab is "By day." It renders every selected-range date newest first,
including dates without a record. Recorded rows show:

- source bytes;
- GPT, Claude, and Grok source-byte components;
- exact source-file count;
- key-associated archive count;
- exact or historical precision.

Missing dates show "No record"; present zero rows show "0 B."

### Per-person archive-hour detail

The second tab is "By archive hour." A date selector includes every selected
range date and defaults to the newest date with a record. It renders all 24
hours newest first.

Recorded hours show:

- source bytes;
- GPT, Claude, and Grok source-byte components;
- source-file count;
- key-associated archive count;
- precision.

Missing hours show "No record." The section visibly labels the dimension as
archive hour and states that it is not request time.

## Loading, Empty, and Error States

Daily refresh behavior preserves the existing stale-data principle:

- initial failure shows the page-level error and retry action;
- refresh failure keeps the last successful dashboard visible and marks it
  stale;
- a successful refresh replaces all sections atomically.

Hourly errors are isolated to the expanded person's hourly panel. The rest of
the dashboard remains usable, and the panel offers retry. An hourly loading
indicator is also local to that panel.

If a search has no returned names, the normal empty state replaces the daily
and person lists while the range summary remains truthful. If a person has no
hourly records for the selected date, the 24-hour view contains 24 "No record"
slots rather than fabricated zeros.

Error messages do not include Supabase response bodies, SQL text, object paths,
tokens, or other internal details.

## Performance and Accessibility

The redesign removes the `days × names` interactive matrix. At any moment the
main interactive content is bounded by:

- all collapsed date rows;
- the names recorded in one expanded date;
- all collapsed person rows;
- the selected person's date rows or 24 hourly rows.

The existing 2,000-name and 100,000-position transport guards remain. The UI
does not restore pagination, but offscreen rows may use browser-native rendering
optimizations that do not remove them from search or alter their semantics.

Use native buttons for accordions, native tab semantics for daily/hourly
switching, and a native select for the hourly date. `aria-expanded`,
`aria-selected`, labelled regions, visible focus styles, and keyboard order are
required. Re-rendering restores focus to the active control when it still
exists.

On narrow screens:

- summary cards stack;
- daily and person headers wrap into labelled rows;
- provider details move to secondary lines;
- no section requires page-wide horizontal scrolling;
- only small internal data tables may use contained horizontal overflow when
  their exact columns cannot fit.

## Compatibility and Non-Goals

Adding summary fields to the existing daily JSON object is backward-compatible
for the current deployed frontend, which ignores unknown fields. The database
migration is therefore deployed before the new frontend.

Out of scope:

- request-event-time hourly reconstruction;
- raw log viewing or downloads;
- exposing object-store paths or checksums;
- per-model public hourly data;
- fabricated per-key JSONL or compressed-byte allocation;
- uploader changes;
- automatic polling or real-time subscriptions;
- unrelated authentication or dashboard-sharing changes.

## Tests

### Supabase contract tests

On the authoritative CLIProxyAPI Supabase branch, verify:

- summary source bytes equal the sum of daily totals;
- daily totals are independent of name pagination and search paging;
- archive counts use distinct events rather than per-key counts;
- hourly source bytes and provider components aggregate correctly;
- provider components sum to hourly source bytes;
- mixed precision becomes `batch_only`;
- missing hours are omitted rather than emitted as zeros;
- test data and direct private-table access remain excluded;
- public roles can execute only the approved RPCs;
- the separately approved public name-visibility behavior is preserved by both
  daily and hourly endpoints;
- the added index exists.

### Frontend unit tests

Verify:

- stable summary and daily-total validation across transport pages;
- mismatch rejection;
- BigInt-safe summary/person/daily aggregation;
- daily source-count validation and aggregation;
- reverse date and hour ordering;
- 24-hour slot construction;
- missing versus `0 B` handling;
- hourly response validation;
- cache keys and invalidation;
- abort and stale-response protection;
- provider sums and precision validation.

### Browser tests

Verify:

- top summary values are visible;
- dates are newest first;
- daily expansion shows all recorded names;
- every returned name is on one page and no pagination controls exist;
- one daily and one person accordion are open at most;
- per-person daily detail includes missing dates;
- hourly data is not requested before the hourly tab is opened;
- the newest recorded date is selected by default;
- all 24 hourly slots render with missing/zero distinction;
- hourly failure and retry are local;
- keyboard expansion, tab switching, focus restoration, and mobile reflow work;
- a realistic 44-name fixture remains usable on desktop and mobile.

Run the complete Vitest suite, production build, and Playwright suite.

## Deployment and Verification

1. Commit and push the Supabase migration and contract tests from the
   CLIProxyAPI `codex/supabase-source-metric` branch.
2. Apply the forward migration to Supabase project
   `ldhknedocspavyunogwt`.
3. Verify the extended daily RPC with the old deployed frontend still running.
4. Commit and push the dashboard frontend, tests, and Nginx configuration.
5. Build a new Docker image on EC2 and retain the currently deployed image ID
   for rollback.
6. Replace the dashboard container and verify `/healthz`.
7. Open the public dashboard for a closed historical range and confirm:
   - total source bytes equal the sum of daily totals;
   - total source bytes equal the sum of person totals;
   - a sampled person's daily rows equal that person's range total;
   - a sampled closed date's hourly rows equal that person's daily total;
   - dates and hours are newest first;
   - every returned name appears without pagination;
   - no fallback raw SQL or internal error is exposed.
8. Repeat the main interaction checks at a mobile viewport.

If database verification fails, stop before deploying the frontend. If
frontend verification fails, restore the prior container/image; the additive
database fields and new RPC may remain because they are backward-compatible.

## Acceptance Criteria

The feature is complete when:

- the page follows the approved top/middle/bottom structure;
- all displayed dates are descending;
- every returned person/key is available on one page without user-facing
  pagination;
- the overall, daily, person, and hourly source-byte totals reconcile for
  stable historical data;
- hourly values come from real Supabase archive-hour rows and are labelled
  truthfully;
- missing values are never fabricated as zero;
- desktop and mobile interactions are accessible and responsive;
- database, frontend, and production verification all pass with a documented
  rollback image.
