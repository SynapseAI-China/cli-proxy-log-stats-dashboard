# Public Log Usage RPCs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish privacy-filtered, page-independent daily summaries and exact archive-hour source-byte usage from the existing Supabase log-upload tables.

**Architecture:** Add two forward-only migrations on the CLIProxyAPI `codex/supabase-source-metric` worktree. The first establishes the already-approved public-name visibility rule; the second extends the daily RPC and adds a narrowly scoped hourly RPC while keeping private tables behind RLS.

**Tech Stack:** PostgreSQL 17, Supabase CLI, PL/pgSQL, Deno contract tests, transactional SQL assertions, Docker, Go compile verification.

---

## Working Directory and File Structure

Run every command in this plan from:

`C:\Users\LJH\AppData\Local\Temp\codex-cliproxy-supabase-source-metric-019fdccf`

- Create `supabase/migrations/20260810000000_hide_unnamed_key_usage.sql`: preserve the current daily RPC and exclude fallback identifiers before pagination.
- Create `supabase/migrations/20260810010000_usage_dashboard_drilldown.sql`: extend daily metadata, add `source_count`, add the hourly index, and add the public hourly RPC.
- Modify `supabase/tests/backend_contract_test.ts`: statically verify both new migrations and their security contracts.
- Modify `supabase/tests/log_usage_assertions.sql`: execute visibility, summary, hourly, privilege, precision, and index assertions in PostgreSQL.
- Modify `supabase/examples/daily-response.json`: document the additive daily contract.
- Create `supabase/examples/hourly-response.json`: document the hourly contract without JSONL or compressed-byte fields.
- Modify `supabase/README.md`: document both RPCs, local verification, and database-only deployment.

### Task 1: Hide Fallback Key Names Before Pagination

**Files:**
- Create: `supabase/migrations/20260810000000_hide_unnamed_key_usage.sql`
- Modify: `supabase/tests/backend_contract_test.ts`
- Modify: `supabase/tests/log_usage_assertions.sql`

- [ ] **Step 1: Add a failing migration-source contract test**

Add this test to `supabase/tests/backend_contract_test.ts`:

```ts
Deno.test("public daily visibility migration excludes fallback key names before pagination", async () => {
  const sql = compact(
    await read("migrations/20260810000000_hide_unnamed_key_usage.sql"),
  );

  assert.match(sql, /create or replace function public\.get_public_daily_usage/);
  assert.match(sql, /u\.key_name <> 'unauthenticated'/);
  assert.match(sql, /u\.key_name !~\* '\^key-\[0-9a-f\]\{12\}\$'/);
  assert.match(sql, /pg_catalog\.btrim\(u\.key_name\) <> ''/);
  assert.ok(
    sql.indexOf("u.key_name <> 'unauthenticated'") <
      sql.indexOf("group by u.key_name"),
  );
});
```

- [ ] **Step 2: Run the Deno contract test and verify RED**

Run:

```powershell
deno test --allow-env --allow-read supabase/functions supabase/tests/backend_contract_test.ts
```

Expected: FAIL because `20260810000000_hide_unnamed_key_usage.sql` does not exist.

- [ ] **Step 3: Create the forward visibility migration**

Copy the complete `get_public_daily_usage` definition and its three ACL statements from `supabase/migrations/20260809000000_harden_ingest_and_history_precision.sql`. In the `name_totals` CTE, place these predicates immediately after the date-range predicate and before the search predicate:

```sql
      and u.key_name <> 'unauthenticated'
      and u.key_name !~* '^key-[0-9a-f]{12}$'
      and pg_catalog.btrim(u.key_name) <> ''
```

The end of the migration must retain these exact ACL statements:

```sql
revoke all on function public.get_public_daily_usage(date, date, text, integer, integer) from public, service_role;
revoke all on function public.get_public_daily_usage(date, date, text, integer, integer) from anon, authenticated;
grant execute on function public.get_public_daily_usage(date, date, text, integer, integer) to anon, authenticated;
```

- [ ] **Step 4: Add runtime visibility fixtures and assertions**

Inside the transactional behavior block in `supabase/tests/log_usage_assertions.sql`, ingest visible names plus these hidden names on the same test date:

```sql
array[
  'unauthenticated',
  'key-0123456789ab',
  'KEY-ABCDEF012345'
]
```

Assert all of the following after calling `get_public_daily_usage` with `p_page_size = 1`:

```sql
if daily -> 'names' ?| array['unauthenticated', 'key-0123456789ab', 'KEY-ABCDEF012345']
  or exists (
    select 1
    from pg_catalog.jsonb_array_elements(daily -> 'cells') as values(value)
    where values.value ->> 'key_name' = any (
      array['unauthenticated', 'key-0123456789ab', 'KEY-ABCDEF012345']
    )
  ) then
  raise exception 'fallback identifiers escaped the public daily RPC: %', daily;
end if;

if not exists (
  select 1
  from public.log_upload_usage
  where key_name = any (
    array['unauthenticated', 'key-0123456789ab', 'KEY-ABCDEF012345']
  )
) then
  raise exception 'visibility filtering deleted private usage rows';
end if;
```

Also assert that `key-operations`, `key-123`, and `Unauthenticated Team` remain visible and that a literal search cannot make a hidden identifier consume a page slot.

- [ ] **Step 5: Run source and PostgreSQL tests and verify GREEN**

Run:

```powershell
deno test --allow-env --allow-read supabase/functions supabase/tests/backend_contract_test.ts
supabase db reset --local --sql-paths seed.sql
Get-Content -Raw -LiteralPath 'supabase/tests/log_usage_assertions.sql' |
  docker exec -i supabase_db_CLIProxyAPI psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

Expected: all Deno tests pass, the reset applies both existing migrations plus the visibility migration, and the SQL assertion transaction finishes without an exception.

- [ ] **Step 6: Commit the visibility contract**

```powershell
git add -- supabase/migrations/20260810000000_hide_unnamed_key_usage.sql supabase/tests/backend_contract_test.ts supabase/tests/log_usage_assertions.sql
git commit -m "fix(supabase): hide unnamed public usage"
```

### Task 2: Extend the Daily RPC With Page-Independent Totals

**Files:**
- Create: `supabase/migrations/20260810010000_usage_dashboard_drilldown.sql`
- Modify: `supabase/tests/backend_contract_test.ts`
- Modify: `supabase/tests/log_usage_assertions.sql`

- [ ] **Step 1: Add failing daily-summary source assertions**

Add a Deno test that reads `20260810010000_usage_dashboard_drilldown.sql` and requires these response keys:

```ts
for (const key of [
  "summary",
  "daily_totals",
  "source_count",
  "archive_count",
  "archive_hour_count",
  "active_key_count",
  "day_count",
]) {
  assert.ok(sql.includes(`'${key}'`), `missing daily drill-down key: ${key}`);
}
assert.match(sql, /pg_catalog\.count\(distinct filtered\.event_id\)/);
assert.match(sql, /pg_catalog\.count\(distinct filtered\.hour_start\)/);
assert.match(sql, /'source_count', cells\.source_count::text/);
```

- [ ] **Step 2: Run the Deno contract test and verify RED**

Run:

```powershell
deno test --allow-env --allow-read supabase/functions supabase/tests/backend_contract_test.ts
```

Expected: FAIL because the drill-down migration does not exist.

- [ ] **Step 3: Build the page-independent daily CTE pipeline**

Base the new daily function on the visibility migration, retaining every validation, search escaping, live/test selection, visibility predicate, precision rule, ordering rule, and ACL. Replace the aggregation pipeline with these responsibilities:

```sql
  with eligible_batches as (
    select
      b.event_id,
      b.usage_date,
      b.hour_start,
      b.ingested_at,
      b.usage_precision
    from public.log_upload_batches as b
    where b.is_test = _using_test_data
  ),
  filtered_usage as (
    select
      b.event_id,
      b.usage_date,
      b.hour_start,
      b.ingested_at,
      b.usage_precision,
      u.key_name,
      u.provider,
      u.source_count,
      u.source_bytes,
      u.jsonl_bytes
    from public.log_upload_usage as u
    join eligible_batches as b on b.event_id = u.event_id
    where b.usage_date between p_from and p_to
      and u.key_name <> 'unauthenticated'
      and u.key_name !~* '^key-[0-9a-f]{12}$'
      and pg_catalog.btrim(u.key_name) <> ''
      and (
        _search = ''
        or u.key_name ilike (
          '%' ||
          pg_catalog.replace(
            pg_catalog.replace(
              pg_catalog.replace(_search, E'\\', E'\\\\'),
              '%', E'\\%'
            ),
            '_', E'\\_'
          ) ||
          '%'
        ) escape E'\\'
      )
  )
```

Derive `name_totals`, `paged_names`, `daily_totals`, and `cell_values` from `filtered_usage`. The cell aggregation must include:

```sql
coalesce(pg_catalog.sum(filtered.source_count), 0::numeric) as source_count,
coalesce(pg_catalog.sum(filtered.source_bytes), 0::numeric) as source_bytes,
pg_catalog.count(distinct filtered.event_id) as batch_count
```

Build the page-independent summary with:

```sql
'summary', pg_catalog.jsonb_build_object(
  'source_bytes', coalesce((select pg_catalog.sum(filtered.source_bytes) from filtered_usage as filtered), 0::numeric)::text,
  'archive_count', (select pg_catalog.count(distinct filtered.event_id) from filtered_usage as filtered),
  'archive_hour_count', (select pg_catalog.count(distinct filtered.hour_start) from filtered_usage as filtered),
  'active_key_count', (select pg_catalog.count(distinct filtered.key_name) from filtered_usage as filtered),
  'day_count', (p_to - p_from + 1)
)
```

Return one `daily_totals` entry for every generated date, including zero-valued missing dates. Keep `days` ascending for transport compatibility.

- [ ] **Step 4: Add deterministic runtime daily totals**

Add a focused SQL fixture block whose visible rows produce these exact values:

```text
2026-02-10: 950 bytes, 5 distinct archives, 3 distinct archive hours, 2 active keys
2026-02-11: 0 bytes, 0 archives, 0 archive hours, 0 active keys
2026-02-12: 600 bytes, 1 archive, 1 archive hour, 1 active key
range summary: 1550 bytes, 6 archives, 4 archive hours, 2 active keys, 3 days
search alpha: 1330 bytes, 5 archives, 3 archive hours, 1 active key
```

Call page 1 and page 2 with `p_page_size = 1` and assert:

```sql
if page_one -> 'summary' is distinct from page_two -> 'summary'
  or page_one -> 'daily_totals' is distinct from page_two -> 'daily_totals' then
  raise exception 'page-independent metadata changed between pages';
end if;

if page_one #>> '{summary,source_bytes}' <> '1550'
  or page_one #>> '{summary,archive_count}' <> '6'
  or page_one #>> '{summary,archive_hour_count}' <> '4'
  or page_one #>> '{summary,active_key_count}' <> '2'
  or page_one #>> '{summary,day_count}' <> '3' then
  raise exception 'daily summary is incorrect: %', page_one;
end if;
```

Assert the daily cell `source_count` is decimal text and that summary bytes equal the sum of `daily_totals[*].source_bytes`.

- [ ] **Step 5: Run focused tests and keep the coordinated migration uncommitted**

Run:

```powershell
deno test --allow-env --allow-read supabase/functions supabase/tests/backend_contract_test.ts
supabase db reset --local --sql-paths seed.sql
Get-Content -Raw -LiteralPath 'supabase/tests/log_usage_assertions.sql' |
  docker exec -i supabase_db_CLIProxyAPI psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

Expected: daily summary assertions pass. Do not commit yet because the same migration must also contain the hourly index, RPC, and ACL.

### Task 3: Add the Restricted Archive-Hour RPC

**Files:**
- Modify: `supabase/migrations/20260810010000_usage_dashboard_drilldown.sql`
- Modify: `supabase/tests/backend_contract_test.ts`
- Modify: `supabase/tests/log_usage_assertions.sql`

- [ ] **Step 1: Add failing hourly source-contract assertions**

Add these Deno assertions:

```ts
assert.match(
  sql,
  /create index log_upload_batches_mode_date_hour_event_idx on public\.log_upload_batches \(is_test, usage_date, hour_start, event_id\)/,
);
assert.match(
  sql,
  /create or replace function public\.get_public_hourly_usage\(\s*p_date date, p_key_name text\s*\)/,
);
assert.match(sql, /security definer set search_path = pg_catalog, public/);
assert.match(sql, /grant execute on function public\.get_public_hourly_usage\(date, text\) to anon, authenticated/);
for (const forbidden of ["jsonl_bytes", "compressed_bytes", "object_key", "archive_sha256", "manifest_sha256"]) {
  const hourlyBody = sql.slice(sql.indexOf("create or replace function public.get_public_hourly_usage"));
  assert.ok(!hourlyBody.includes(`'${forbidden}'`), `hourly RPC exposes ${forbidden}`);
}
```

- [ ] **Step 2: Run the Deno test and verify RED**

Run:

```powershell
deno test --allow-env --allow-read supabase/functions supabase/tests/backend_contract_test.ts
```

Expected: FAIL until the hourly index, function, and grants exist.

- [ ] **Step 3: Add the hourly index and function**

Add the index without removing the existing daily index:

```sql
create index log_upload_batches_mode_date_hour_event_idx
  on public.log_upload_batches (is_test, usage_date, hour_start, event_id);
```

The hourly function must validate the inputs with:

```sql
if p_date is null then
  raise exception using errcode = '22023', message = 'validation_error: date is required';
end if;
if p_key_name is null or pg_catalog.btrim(p_key_name) = '' then
  raise exception using errcode = '22023', message = 'validation_error: key_name is required';
end if;
if pg_catalog.char_length(pg_catalog.btrim(p_key_name)) > 48 then
  raise exception using errcode = '22023', message = 'validation_error: key_name must not exceed 48 characters';
end if;
```

Match `u.key_name = p_key_name` exactly, apply all three public visibility predicates, filter `b.usage_date = p_date`, group by `b.hour_start`, and return sparse ascending hours. Each hour object must be built with:

```sql
pg_catalog.jsonb_build_object(
  'hour_start', pg_catalog.to_char(hours.hour_start, 'YYYY-MM-DD"T"HH24:MI:SSTZH:TZM'),
  'source_count', hours.source_count::text,
  'source_bytes', hours.source_bytes::text,
  'gpt_source_bytes', hours.gpt_source_bytes::text,
  'claude_source_bytes', hours.claude_source_bytes::text,
  'grok_source_bytes', hours.grok_source_bytes::text,
  'batch_count', hours.batch_count,
  'usage_precision', case when hours.all_exact then 'exact' else 'batch_only' end
)
```

Return exactly these top-level fields:

```sql
pg_catalog.jsonb_build_object(
  'metric_basis', 'source_bytes',
  'timezone', _timezone,
  'date', p_date,
  'key_name', p_key_name,
  'latest_sync_at', (
    select pg_catalog.max(batches.ingested_at)
    from eligible_batches as batches
  ),
  'hours', coalesce((select pg_catalog.jsonb_agg(hour_json order by hour_start) from rendered_hours), '[]'::jsonb)
)
```

End with:

```sql
revoke all on function public.get_public_hourly_usage(date, text) from public, service_role;
revoke all on function public.get_public_hourly_usage(date, text) from anon, authenticated;
grant execute on function public.get_public_hourly_usage(date, text) to anon, authenticated;
```

- [ ] **Step 4: Add hourly runtime assertions**

Use the focused fixtures from Task 2 and assert:

```text
alpha 00:00: source_count 9, source_bytes 700, providers 100/200/400, 3 archives, batch_only
alpha 03:00: source_count 1, source_bytes 30, exact
missing date: hours []
hidden direct key: hours []
```

Also assert that hours are sparse and ascending, provider bytes sum to `source_bytes`, public roles can execute both public RPCs but cannot read either table, `service_role` cannot execute either public RPC, and `pg_indexes` contains `log_upload_batches_mode_date_hour_event_idx` with all four columns in order.

- [ ] **Step 5: Run complete backend verification and commit**

Run:

```powershell
deno test --allow-env --allow-read supabase/functions supabase/tests/backend_contract_test.ts
supabase db reset --local --sql-paths seed.sql
Get-Content -Raw -LiteralPath 'supabase/tests/log_usage_assertions.sql' |
  docker exec -i supabase_db_CLIProxyAPI psql -U postgres -d postgres -v ON_ERROR_STOP=1
supabase db lint --local --level error --fail-on error
go build -o test-output ./cmd/server
Remove-Item -LiteralPath '.\test-output'
git diff --check
```

Expected: all commands succeed and `test-output` is removed.

Commit:

```powershell
git add -- supabase/migrations/20260810010000_usage_dashboard_drilldown.sql supabase/tests/backend_contract_test.ts supabase/tests/log_usage_assertions.sql
git commit -m "feat(supabase): add public usage drill-down"
```

### Task 4: Document the Additive Contracts

**Files:**
- Modify: `supabase/examples/daily-response.json`
- Create: `supabase/examples/hourly-response.json`
- Modify: `supabase/README.md`
- Modify: `supabase/tests/backend_contract_test.ts`

- [ ] **Step 1: Add failing example-contract tests**

Extend the example tests to assert:

```ts
assert.equal(typeof daily.summary.source_bytes, "string");
assert.equal(daily.daily_totals.length, daily.days.length);
assert.equal(typeof daily.cells[0].source_count, "string");

const hourly = JSON.parse(await read("examples/hourly-response.json"));
assert.equal(hourly.metric_basis, "source_bytes");
assert.equal(typeof hourly.hours[0].source_count, "string");
assert.equal(typeof hourly.hours[0].source_bytes, "string");
assert.ok(!("jsonl_bytes" in hourly.hours[0]));
assert.ok(!("compressed_bytes" in hourly.hours[0]));
```

- [ ] **Step 2: Run the Deno test and verify RED**

```powershell
deno test --allow-env --allow-read supabase/functions supabase/tests/backend_contract_test.ts
```

Expected: FAIL until both examples match the new contracts.

- [ ] **Step 3: Update examples and README**

The daily example must include `summary`, one entry per `days` value in `daily_totals`, and `source_count` in every cell. The hourly example must include only the approved top-level and hour fields.

Document these facts in `supabase/README.md`:

```text
get_public_daily_usage returns exact source-byte summary and daily totals independently of the 20-name transport page.
get_public_hourly_usage accepts one date and exact returned key name and reports sparse archive hours, not request-event hours.
Historical batch_only rows never fabricate per-key JSONL or compressed bytes.
Both RPCs are public; the underlying tables remain private.
```

Update the local SQL verification command to use `docker exec -i supabase_db_CLIProxyAPI psql` because host `psql` is not installed in this environment.

- [ ] **Step 4: Run documentation verification and commit**

```powershell
deno test --allow-env --allow-read supabase/functions supabase/tests/backend_contract_test.ts
git diff --check
git add -- supabase/examples/daily-response.json supabase/examples/hourly-response.json supabase/README.md supabase/tests/backend_contract_test.ts
git commit -m "docs(supabase): document public usage RPCs"
```

### Task 5: Push and Apply Only the Forward Migrations

**Files:**
- No tracked file changes.

- [ ] **Step 1: Verify the committed branch**

```powershell
git status --short
git log -6 --oneline
```

Expected: clean working tree with separate visibility, drill-down, and documentation commits after `245a3a81`.

- [ ] **Step 2: Push the recoverable branch**

```powershell
git push -u origin codex/supabase-source-metric
```

Expected: `pandagg110/CLIProxyAPI` receives the branch and local upstream tracking is configured.

- [ ] **Step 3: Link the intended Supabase project and inspect history**

```powershell
supabase link --project-ref ldhknedocspavyunogwt
supabase migration list --linked
supabase db push --linked --dry-run
```

Expected: the dry run lists only the intended unapplied forward migrations. If it lists an older migration as unapplied or proposes a destructive repair, stop before changing the remote database and inspect migration history.

- [ ] **Step 4: Apply the migrations**

```powershell
supabase db push --linked
supabase migration list --linked
```

Expected: both `20260810000000` and `20260810010000` appear as applied.

- [ ] **Step 5: Smoke-test the remote RPCs before frontend deployment**

Use the existing publishable key only through a non-echoing environment variable and post fixed JSON bodies to:

```text
https://ldhknedocspavyunogwt.supabase.co/rest/v1/rpc/get_public_daily_usage
https://ldhknedocspavyunogwt.supabase.co/rest/v1/rpc/get_public_hourly_usage
```

Verify for `2026-08-03` through `2026-08-09` that daily `summary.source_bytes` equals the sum of `daily_totals[*].source_bytes`, page 1 and page 2 repeat identical summary metadata, fallback names are absent, and a sampled visible key returns real sparse hourly rows. Do not print the publishable key or any internal error body.
