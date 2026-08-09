# Hide Unnamed API Key Usage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove server-generated unnamed API-key identifiers from the public daily-usage API and dashboard without deleting or rewriting historical usage rows.

**Architecture:** Add a forward-only Supabase migration that filters reserved fallback identifiers inside the name_totals CTE before search, aggregation, ordering, and pagination. Keep a second frontend predicate after every RPC page has been validated and merged so a legacy or partially deployed backend cannot render fallback names. Ingestion, uploader state, private tables, and historical local/TOS artifacts remain unchanged.

**Tech Stack:** Supabase Postgres and PL/pgSQL, Deno contract tests, SQL transaction assertions, Vite, Vanilla TypeScript, Vitest, Playwright, Docker Compose, Nginx.

---

## Repository Map and Safety Boundaries

- Dashboard repository: D:/java/项目/2026/2026-7/cli-proxy-log-stats-dashboard
- Dashboard branch: codex/readable-log-units-all-names
- Supabase source worktree: C:/Users/LJH/AppData/Local/Temp/codex-cliproxy-supabase-source-metric-019fdccf
- Supabase source branch: codex/supabase-source-metric
- Supabase project ref: ldhknedocspavyunogwt
- EC2 dashboard directory: /home/ubuntu/cli-proxy-log-stats-dashboard
- Public dashboard: http://3.108.152.203/
- Do not delete or update public.log_upload_batches or public.log_upload_usage.
- Do not change the CLIProxyAPI uploader, download from TOS, or merge the Supabase source branch into CLIProxyAPI main for this display-only change.
- Never print API keys, the ingest token, database passwords, or the Nginx publishable-key environment value.

### Task 1: Add Failing Supabase Runtime and Source Tests

**Files:**
- Modify: supabase/tests/log_usage_assertions.sql
- Modify: supabase/tests/backend_contract_test.ts
- Test: supabase/tests/log_usage_assertions.sql
- Test: supabase/tests/backend_contract_test.ts

- [ ] **Step 1: Add an isolated SQL assertion block**

Insert this block after $assert_seed$ and before the existing do $assert_behavior$ block in supabase/tests/log_usage_assertions.sql:

~~~sql
do $assert_public_name_filter$
declare
  hidden_payload jsonb;
  visible_payload jsonb;
  hidden_only jsonb;
  combined jsonb;
  page_one jsonb;
  page_two jsonb;
  page_three jsonb;
  page_four jsonb;
  key_search jsonb;
  unauthenticated_search jsonb;
  batch_rows_before bigint;
  batch_rows_after bigint;
  usage_rows_before bigint;
  usage_rows_after bigint;
begin
  hidden_payload := pg_catalog.jsonb_build_object(
    'schema_version', 1,
    'event_id', 'sql-assert-hidden-only',
    'target_id', 'assertions',
    'object_key', 'assertions/hidden-only.jsonl.zst',
    'archive_sha256', pg_catalog.repeat('a', 64),
    'manifest_sha256', pg_catalog.repeat('b', 64),
    'hour_start', '2026-01-06T00:00:00Z',
    'timezone', 'UTC',
    'usage_date', '2026-01-06',
    'source_count', 3,
    'source_bytes', 2400,
    'jsonl_bytes', 2400,
    'compressed_bytes', 1000,
    'test_mode', true,
    'usage', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('key_name', 'unauthenticated', 'provider', 'codex', 'source_count', 1, 'source_bytes', 1000, 'jsonl_bytes', 1000),
      pg_catalog.jsonb_build_object('key_name', 'key-0123456789ab', 'provider', 'codex', 'source_count', 1, 'source_bytes', 800, 'jsonl_bytes', 800),
      pg_catalog.jsonb_build_object('key_name', 'KEY-ABCDEF012345', 'provider', 'fable5', 'source_count', 1, 'source_bytes', 600, 'jsonl_bytes', 600)
    )
  );
  perform public.ingest_log_usage_v1(hidden_payload, pg_catalog.repeat('c', 64));

  visible_payload := pg_catalog.jsonb_build_object(
    'schema_version', 1,
    'event_id', 'sql-assert-hidden-visible',
    'target_id', 'assertions',
    'object_key', 'assertions/hidden-visible.jsonl.zst',
    'archive_sha256', pg_catalog.repeat('d', 64),
    'manifest_sha256', pg_catalog.repeat('e', 64),
    'hour_start', '2026-01-07T00:00:00Z',
    'timezone', 'UTC',
    'usage_date', '2026-01-07',
    'source_count', 3,
    'source_bytes', 60,
    'jsonl_bytes', 60,
    'compressed_bytes', 30,
    'test_mode', true,
    'usage', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('key_name', 'key-operations', 'provider', 'codex', 'source_count', 1, 'source_bytes', 30, 'jsonl_bytes', 30),
      pg_catalog.jsonb_build_object('key_name', 'key-123', 'provider', 'fable5', 'source_count', 1, 'source_bytes', 20, 'jsonl_bytes', 20),
      pg_catalog.jsonb_build_object('key_name', 'Unauthenticated Team', 'provider', 'grok45', 'source_count', 1, 'source_bytes', 10, 'jsonl_bytes', 10)
    )
  );
  perform public.ingest_log_usage_v1(visible_payload, pg_catalog.repeat('f', 64));

  select pg_catalog.count(*)
  into batch_rows_before
  from public.log_upload_batches
  where event_id like 'sql-assert-hidden-%';

  select pg_catalog.count(*)
  into usage_rows_before
  from public.log_upload_usage
  where event_id like 'sql-assert-hidden-%';

  hidden_only := public.get_public_daily_usage(
    date '2026-01-06',
    date '2026-01-06',
    '',
    1,
    20
  );
  combined := public.get_public_daily_usage(
    date '2026-01-06',
    date '2026-01-07',
    '',
    1,
    20
  );
  page_one := public.get_public_daily_usage(
    date '2026-01-06',
    date '2026-01-07',
    '',
    1,
    1
  );
  page_two := public.get_public_daily_usage(
    date '2026-01-06',
    date '2026-01-07',
    '',
    2,
    1
  );
  page_three := public.get_public_daily_usage(
    date '2026-01-06',
    date '2026-01-07',
    '',
    3,
    1
  );
  page_four := public.get_public_daily_usage(
    date '2026-01-06',
    date '2026-01-07',
    '',
    4,
    1
  );
  key_search := public.get_public_daily_usage(
    date '2026-01-06',
    date '2026-01-07',
    'key-',
    1,
    20
  );
  unauthenticated_search := public.get_public_daily_usage(
    date '2026-01-06',
    date '2026-01-07',
    'unauthenticated',
    1,
    20
  );

  select pg_catalog.count(*)
  into batch_rows_after
  from public.log_upload_batches
  where event_id like 'sql-assert-hidden-%';

  select pg_catalog.count(*)
  into usage_rows_after
  from public.log_upload_usage
  where event_id like 'sql-assert-hidden-%';

  if batch_rows_before <> 2
    or usage_rows_before <> 6
    or batch_rows_after <> batch_rows_before
    or usage_rows_after <> usage_rows_before then
    raise exception 'private fallback rows were modified';
  end if;

  if hidden_only #>> '{pagination,total}' <> '0'
    or hidden_only -> 'names' <> '[]'::jsonb
    or hidden_only -> 'cells' <> '[]'::jsonb then
    raise exception 'hidden-only public query leaked fallback names: %',
      hidden_only;
  end if;

  if combined #>> '{pagination,total}' <> '3'
    or combined -> 'names' <> '["key-operations", "key-123", "Unauthenticated Team"]'::jsonb
    or pg_catalog.jsonb_array_length(combined -> 'cells') <> 3
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(combined -> 'cells') as cells(value)
      where not (combined -> 'names') ? (cells.value ->> 'key_name')
    ) then
    raise exception 'fallback names changed public aggregate: %', combined;
  end if;

  if page_one #>> '{pagination,total}' <> '3'
    or page_one -> 'names' <> '["key-operations"]'::jsonb
    or pg_catalog.jsonb_array_length(page_one -> 'cells') <> 1
    or page_two #>> '{pagination,total}' <> '3'
    or page_two -> 'names' <> '["key-123"]'::jsonb
    or pg_catalog.jsonb_array_length(page_two -> 'cells') <> 1
    or page_three #>> '{pagination,total}' <> '3'
    or page_three -> 'names' <> '["Unauthenticated Team"]'::jsonb
    or pg_catalog.jsonb_array_length(page_three -> 'cells') <> 1
    or page_four #>> '{pagination,total}' <> '3'
    or page_four -> 'names' <> '[]'::jsonb
    or page_four -> 'cells' <> '[]'::jsonb then
    raise exception 'fallback names changed public pagination: %, %, %, %',
      page_one,
      page_two,
      page_three,
      page_four;
  end if;

  if key_search #>> '{pagination,total}' <> '2'
    or key_search -> 'names' <> '["key-operations", "key-123"]'::jsonb
    or unauthenticated_search #>> '{pagination,total}' <> '1'
    or unauthenticated_search -> 'names' <> '["Unauthenticated Team"]'::jsonb then
    raise exception 'fallback search leaked hidden names: %, %',
      key_search,
      unauthenticated_search;
  end if;
end;
$assert_public_name_filter$;
~~~

- [ ] **Step 2: Run the SQL assertion and verify the current RPC fails**

Run from C:/Users/LJH/AppData/Local/Temp/codex-cliproxy-supabase-source-metric-019fdccf:

~~~powershell
supabase start
supabase db reset --local --sql-paths seed.sql
Get-Content -Raw 'supabase/tests/log_usage_assertions.sql' | docker exec -i supabase_db_CLIProxyAPI psql -U postgres -d postgres -v ON_ERROR_STOP=1
~~~

Expected: non-zero exit with hidden-only public query leaked fallback names. This proves the old RPC exposes the fallback names.

- [ ] **Step 3: Point the public-RPC source contract at the new migration**

In the existing public daily migration source declares live filtering and the cell contract test, replace:

~~~ts
"migrations/20260809000000_harden_ingest_and_history_precision.sql",
~~~

with:

~~~ts
"migrations/20260810000000_hide_unnamed_key_usage.sql",
~~~

- [ ] **Step 4: Add a source-contract test for pre-pagination filtering and no private-table mutation**

Append this test after the existing incremental-migration test:

~~~ts
Deno.test("public daily forward migration hides fallback names before pagination without mutating private rows", async () => {
  const sql = compact(
    await read("migrations/20260810000000_hide_unnamed_key_usage.sql"),
  );

  const nameTotalsIndex = sql.indexOf("name_totals as");
  const groupByIndex = sql.indexOf("group by u.key_name", nameTotalsIndex);
  const pagedNamesIndex = sql.indexOf("paged_names as", groupByIndex);

  assert.ok(nameTotalsIndex >= 0, "name_totals CTE is missing");
  assert.ok(groupByIndex > nameTotalsIndex, "name_totals grouping is missing");
  assert.ok(pagedNamesIndex > groupByIndex, "filter must precede pagination");

  for (const predicate of [
    "and u.key_name <> 'unauthenticated'",
    "and u.key_name !~* '^key-[0-9a-f]{12}$'",
    "and pg_catalog.btrim(u.key_name) <> ''",
  ]) {
    const predicateIndex = sql.indexOf(predicate, nameTotalsIndex);
    assert.ok(
      predicateIndex > nameTotalsIndex && predicateIndex < groupByIndex,
      "missing pre-pagination predicate: " + predicate,
    );
  }

  assert.doesNotMatch(
    sql,
    /(delete from|update|insert into|alter table|drop table) public\.log_upload_/,
  );
  assert.doesNotMatch(
    sql,
    /create or replace function public\.ingest_log_usage_v1/,
  );
  assert.match(
    sql,
    /revoke all on function public\.get_public_daily_usage\(date, date, text, integer, integer\) from public, service_role/,
  );
  assert.match(
    sql,
    /grant execute on function public\.get_public_daily_usage\(date, date, text, integer, integer\) to anon, authenticated/,
  );
});
~~~

- [ ] **Step 5: Make the Deno contract require the SQL behavior markers**

Inside SQL assertion source declares behavior and privilege coverage, add:

~~~ts
  for (const marker of [
    "private fallback rows were modified",
    "hidden-only public query leaked fallback names",
    "fallback names changed public aggregate",
    "fallback names changed public pagination",
    "fallback search leaked hidden names",
  ]) {
    assert.ok(assertions.includes(marker), "missing SQL assertion: " + marker);
  }
~~~

- [ ] **Step 6: Run the targeted Deno test and verify the migration is missing**

Run:

~~~powershell
deno test --allow-read --filter "public daily forward migration" supabase/tests/backend_contract_test.ts
~~~

Expected: FAIL with NotFound for migrations/20260810000000_hide_unnamed_key_usage.sql.

### Task 2: Add the Forward-Only Supabase Migration

**Files:**
- Create: supabase/migrations/20260810000000_hide_unnamed_key_usage.sql
- Test: supabase/tests/backend_contract_test.ts
- Test: supabase/tests/log_usage_assertions.sql

- [ ] **Step 1: Create the complete migration**

Create supabase/migrations/20260810000000_hide_unnamed_key_usage.sql with exactly this content:

~~~sql
create or replace function public.get_public_daily_usage(
  p_from date,
  p_to date,
  p_search text,
  p_page integer,
  p_page_size integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  _using_test_data boolean;
  _timezone text;
  _search text := pg_catalog.btrim(coalesce(p_search, ''));
  _result jsonb;
begin
  if p_from is null or p_to is null then
    raise exception using errcode = '22023', message = 'validation_error: from and to are required';
  end if;
  if p_from > p_to then
    raise exception using errcode = '22023', message = 'validation_error: from must not be after to';
  end if;
  if p_to - p_from > 365 then
    raise exception using errcode = '22023', message = 'validation_error: date range must not exceed 366 days';
  end if;
  if p_page is null or p_page < 1 then
    raise exception using errcode = '22023', message = 'validation_error: page must be at least 1';
  end if;
  if p_page_size is null or p_page_size < 1 or p_page_size > 20 then
    raise exception using errcode = '22023', message = 'validation_error: page_size must be from 1 to 20';
  end if;
  if pg_catalog.char_length(_search) > 100 then
    raise exception using errcode = '22023', message = 'validation_error: search must not exceed 100 characters';
  end if;

  _using_test_data := not exists (
    select 1
    from public.log_upload_batches
    where is_test = false
  );

  select b.timezone
  into _timezone
  from public.log_upload_batches as b
  where b.is_test = _using_test_data
  order by b.hour_start desc, b.event_id desc
  limit 1;
  _timezone := coalesce(_timezone, 'UTC');

  with eligible_batches as (
    select b.event_id, b.usage_date, b.ingested_at, b.usage_precision
    from public.log_upload_batches as b
    where b.is_test = _using_test_data
  ),
  name_totals as (
    select
      u.key_name,
      pg_catalog.sum(u.source_bytes) as total_source_bytes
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
    group by u.key_name
  ),
  paged_names as (
    select
      names.key_name,
      names.total_source_bytes,
      pg_catalog.row_number() over (
        order by names.total_source_bytes desc, names.key_name
      ) as ordinal
    from name_totals as names
    order by names.total_source_bytes desc, names.key_name
    limit p_page_size
    offset ((p_page::bigint - 1::bigint) * p_page_size::bigint)
  ),
  day_values as (
    select series.value::date as usage_date
    from pg_catalog.generate_series(
      p_from::timestamp,
      p_to::timestamp,
      interval '1 day'
    ) as series(value)
  ),
  cell_values as (
    select
      b.usage_date,
      u.key_name,
      names.ordinal,
      coalesce(pg_catalog.sum(u.source_bytes), 0::numeric) as source_bytes,
      coalesce(
        pg_catalog.sum(u.source_bytes) filter (where u.provider = 'codex'),
        0::numeric
      ) as gpt_source_bytes,
      coalesce(
        pg_catalog.sum(u.source_bytes) filter (where u.provider = 'fable5'),
        0::numeric
      ) as claude_source_bytes,
      coalesce(
        pg_catalog.sum(u.source_bytes) filter (where u.provider = 'grok45'),
        0::numeric
      ) as grok_source_bytes,
      pg_catalog.bool_and(
        b.usage_precision = 'exact' and u.jsonl_bytes is not null
      ) as all_exact,
      pg_catalog.sum(u.jsonl_bytes) as jsonl_bytes,
      coalesce(
        pg_catalog.sum(u.jsonl_bytes) filter (where u.provider = 'codex'),
        0::numeric
      ) as gpt_bytes,
      coalesce(
        pg_catalog.sum(u.jsonl_bytes) filter (where u.provider = 'fable5'),
        0::numeric
      ) as claude_bytes,
      coalesce(
        pg_catalog.sum(u.jsonl_bytes) filter (where u.provider = 'grok45'),
        0::numeric
      ) as grok_bytes,
      pg_catalog.count(distinct b.event_id) as batch_count
    from public.log_upload_usage as u
    join eligible_batches as b on b.event_id = u.event_id
    join paged_names as names on names.key_name = u.key_name
    where b.usage_date between p_from and p_to
    group by b.usage_date, u.key_name, names.ordinal
  )
  select pg_catalog.jsonb_build_object(
    'metric_basis', 'source_bytes',
    'timezone', _timezone,
    'from', p_from,
    'to', p_to,
    'using_test_data', _using_test_data,
    'pagination', pg_catalog.jsonb_build_object(
      'page', p_page,
      'page_size', p_page_size,
      'total', (select pg_catalog.count(*) from name_totals)
    ),
    'names', coalesce(
      (
        select pg_catalog.jsonb_agg(names.key_name order by names.ordinal)
        from paged_names as names
      ),
      '[]'::jsonb
    ),
    'days', coalesce(
      (
        select pg_catalog.jsonb_agg(days.usage_date order by days.usage_date)
        from day_values as days
      ),
      '[]'::jsonb
    ),
    'cells', coalesce(
      (
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'date', cells.usage_date,
            'key_name', cells.key_name,
            'source_bytes', cells.source_bytes::text,
            'gpt_source_bytes', cells.gpt_source_bytes::text,
            'claude_source_bytes', cells.claude_source_bytes::text,
            'grok_source_bytes', cells.grok_source_bytes::text,
            'usage_precision', case
              when cells.all_exact then 'exact'
              else 'batch_only'
            end,
            'jsonl_bytes', case
              when cells.all_exact then cells.jsonl_bytes::text
              else null
            end,
            'gpt_bytes', case
              when cells.all_exact then cells.gpt_bytes::text
              else null
            end,
            'claude_bytes', case
              when cells.all_exact then cells.claude_bytes::text
              else null
            end,
            'grok_bytes', case
              when cells.all_exact then cells.grok_bytes::text
              else null
            end,
            'batch_count', cells.batch_count
          )
          order by cells.usage_date, cells.ordinal
        )
        from cell_values as cells
      ),
      '[]'::jsonb
    ),
    'latest_sync_at', (
      select pg_catalog.max(batches.ingested_at)
      from eligible_batches as batches
    )
  )
  into _result;

  return _result;
end;
$$;

revoke all on function public.get_public_daily_usage(date, date, text, integer, integer) from public, service_role;
revoke all on function public.get_public_daily_usage(date, date, text, integer, integer) from anon, authenticated;
grant execute on function public.get_public_daily_usage(date, date, text, integer, integer) to anon, authenticated;

~~~

- [ ] **Step 2: Format the Deno test source**

Run:

~~~powershell
deno fmt supabase/tests/backend_contract_test.ts
~~~

Expected: the TypeScript test is formatted and SQL remains untouched.

- [ ] **Step 3: Run the targeted source-contract test**

Run:

~~~powershell
deno test --allow-read --filter "public daily forward migration" supabase/tests/backend_contract_test.ts
~~~

Expected: PASS.

- [ ] **Step 4: Rebuild the local database and run runtime assertions**

Run:

~~~powershell
supabase db reset --local --sql-paths seed.sql
supabase db lint --local --level error --fail-on error
Get-Content -Raw 'supabase/tests/log_usage_assertions.sql' | docker exec -i supabase_db_CLIProxyAPI psql -U postgres -d postgres -v ON_ERROR_STOP=1
~~~

Expected: reset applies 20260810000000_hide_unnamed_key_usage.sql; lint exits 0; SQL output ends with ROLLBACK and no exception.

- [ ] **Step 5: Verify the migration is reporting-only**

Run:

~~~powershell
git diff --check
git diff -- supabase/migrations/20260810000000_hide_unnamed_key_usage.sql supabase/tests/backend_contract_test.ts supabase/tests/log_usage_assertions.sql
rg -n "(delete from|update|insert into|alter table|drop table) public\.log_upload_|ingest_log_usage_v1" supabase/migrations/20260810000000_hide_unnamed_key_usage.sql
~~~

Expected: git diff --check has no output; the diff contains only the public RPC and tests; ripgrep exits 1 with no matches.

- [ ] **Step 6: Commit the backend change**

Run:

~~~powershell
git add supabase/migrations/20260810000000_hide_unnamed_key_usage.sql supabase/tests/backend_contract_test.ts supabase/tests/log_usage_assertions.sql
git commit -m "fix(supabase): hide fallback key names from public usage"
~~~

Expected: one commit on codex/supabase-source-metric.

### Task 3: Add Failing Frontend Unit and Browser Tests

**Files:**
- Modify: tests/api.test.ts
- Modify: e2e/dashboard.spec.ts
- Test: tests/api.test.ts
- Test: e2e/dashboard.spec.ts

- [ ] **Step 1: Add a unit test for reserved formats, Unicode non-rendering names, and legitimate lookalikes**

Add this test inside describe("daily API requests") after the duplicate-cell test:

~~~ts
  test("filters fallback and non-rendering names only after merging valid pages", () => {
    const hiddenNames = [
      "unauthenticated",
      "key-0123456789ab",
      "KEY-ABCDEF012345",
      "\t\u200B\u2060",
    ];
    const visibleNames = [
      "key-operations",
      "key-123",
      "key-0123456789abc",
      "Unauthenticated Team",
      "  可见名称  ",
    ];
    const names = [...hiddenNames, ...visibleNames];
    const page: DailyUsagePageResponse = {
      ...validResponse(),
      pagination: {
        page: 1,
        page_size: DAILY_PAGE_SIZE,
        total: names.length,
      },
      names,
      cells: names.map((name) => usageCell(name)),
    };

    const result = mergeDailyUsagePages([page]);

    expect(result.names).toEqual(visibleNames);
    expect(result.cells.map((cell) => cell.key_name)).toEqual(visibleNames);
  });
~~~

- [ ] **Step 2: Add a browser test for the all-hidden empty state**

Add this test after shows a prominent test-data notice and an empty state in e2e/dashboard.spec.ts:

~~~ts
test("does not render legacy unnamed identifiers and uses the normal empty state", async ({ page }) => {
  await mockDaily(page, async (parameters, route) => {
    const payload = response(parameters);
    const hiddenNames = [
      "unauthenticated",
      "key-0123456789ab",
      "KEY-ABCDEF012345",
      "\t\u200B\u2060",
    ];
    await fulfillRpc(route, {
      ...payload,
      pagination: {
        page: 1,
        page_size: 20,
        total: hiddenNames.length,
      },
      names: hiddenNames,
      cells: hiddenNames.map((name) => ({
        ...payload.cells[0],
        key_name: name,
      })),
    });
  });

  await page.goto("/");

  await expect(
    page.getByText("当前条件下没有日志记录。", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "每日 API Key 原始日志字节矩阵" }),
  ).toHaveCount(0);
  await expect(page.getByText("unauthenticated", { exact: true })).toHaveCount(0);
  await expect(page.getByText("key-0123456789ab", { exact: true })).toHaveCount(0);
  await expect(page.getByText("KEY-ABCDEF012345", { exact: true })).toHaveCount(0);
});
~~~

- [ ] **Step 3: Run the targeted unit test and confirm it fails**

Run from D:/java/项目/2026/2026-7/cli-proxy-log-stats-dashboard:

~~~powershell
npm test -- tests/api.test.ts
~~~

Expected: FAIL because mergeDailyUsagePages still returns the hidden names and cells.

- [ ] **Step 4: Run the targeted Playwright test and confirm it fails**

Run:

~~~powershell
npm run test:e2e -- --grep "does not render legacy unnamed identifiers"
~~~

Expected: FAIL because the matrix renders instead of the normal empty state.

### Task 4: Implement the Frontend Defense-in-Depth Filter

**Files:**
- Modify: src/api.ts
- Test: tests/api.test.ts
- Test: e2e/dashboard.spec.ts

- [ ] **Step 1: Add the exact visibility predicate**

Immediately after the DATE and DECIMAL constants in src/api.ts, add:

~~~ts
const FALLBACK_KEY_NAME = /^key-[0-9a-f]{12}$/i;
const NON_RENDERING_KEY_NAME_CHARACTERS = /[\p{White_Space}\p{Cc}\p{Cf}]/gu;

function isDisplayableKeyName(name: string): boolean {
  if (name === "unauthenticated" || FALLBACK_KEY_NAME.test(name)) {
    return false;
  }
  return name.replace(NON_RENDERING_KEY_NAME_CHARACTERS, "").length > 0;
}
~~~

- [ ] **Step 2: Filter only after complete page validation and merge accounting**

In mergeDailyUsagePages, keep the existing duplicate, metadata, and names.length validation unchanged. Replace the final return block with:

~~~ts
  if (names.length !== first.pagination.total) throw new Error("invalid response");

  const visibleNames = names.filter(isDisplayableKeyName);
  const visibleNameSet = new Set(visibleNames);

  return {
    metric_basis: first.metric_basis,
    timezone: first.timezone,
    from: first.from,
    to: first.to,
    using_test_data: first.using_test_data,
    names: visibleNames,
    days: first.days,
    cells: cells.filter((cell) => visibleNameSet.has(cell.key_name)),
    latest_sync_at: first.latest_sync_at,
  };
~~~

- [ ] **Step 3: Run the targeted unit and browser tests**

Run:

~~~powershell
npm test -- tests/api.test.ts
npm run test:e2e -- --grep "does not render legacy unnamed identifiers"
~~~

Expected: both commands PASS.

- [ ] **Step 4: Verify legitimate lookalikes remain byte-for-byte unchanged**

Run:

~~~powershell
npm test -- tests/api.test.ts -t "filters fallback and non-rendering names only after merging valid pages"
~~~

Expected: PASS with key-operations, key-123, key-0123456789abc, Unauthenticated Team, and the visible name with surrounding spaces preserved.

- [ ] **Step 5: Commit the frontend change**

Run:

~~~powershell
git add src/api.ts tests/api.test.ts e2e/dashboard.spec.ts
git commit -m "fix: hide unnamed API key usage"
~~~

Expected: one implementation commit after the design and plan commits.

### Task 5: Run Complete Local Verification

**Files:**
- Verify: all modified backend files
- Verify: all modified dashboard files

- [ ] **Step 1: Run the complete Supabase and CLIProxyAPI verification**

Run from the Supabase source worktree:

~~~powershell
supabase db reset --local --sql-paths seed.sql
supabase db lint --local --level error --fail-on error
deno test --allow-env --allow-read supabase/functions supabase/tests/backend_contract_test.ts
Get-Content -Raw 'supabase/tests/log_usage_assertions.sql' | docker exec -i supabase_db_CLIProxyAPI psql -U postgres -d postgres -v ON_ERROR_STOP=1
go test ./...
go build -o test-output.exe ./cmd/server
Remove-Item -LiteralPath test-output.exe
git diff --check HEAD^ HEAD
~~~

Expected: database reset and lint pass, all Deno/SQL/Go tests pass, the required server compile succeeds, the temporary executable is removed, and git diff --check has no output.

- [ ] **Step 2: Run the complete dashboard suite and production build**

Run from the dashboard repository:

~~~powershell
npm test
npm run build
npm run test:e2e
git diff --check HEAD^ HEAD
~~~

Expected: all Vitest and Playwright tests pass, Vite creates dist, and git diff --check has no output.

- [ ] **Step 3: Review the exact committed scope**

Run in each repository:

~~~powershell
git status --short --branch
git show --stat --oneline HEAD
git show --check --oneline HEAD
~~~

Expected: both worktrees are clean; no secrets, raw logs, uploader state, private object paths, or generated build output are committed.

### Task 6: Push Both Recoverable Branches

**Files:**
- No file changes

- [ ] **Step 1: Push the Supabase source branch**

Run from the Supabase source worktree:

~~~powershell
git push -u origin codex/supabase-source-metric
git status --short --branch
~~~

Expected: origin/codex/supabase-source-metric exists and the branch has an upstream.

- [ ] **Step 2: Push the dashboard branch**

Run from the dashboard repository:

~~~powershell
git push origin codex/readable-log-units-all-names
git status --short --branch
~~~

Expected: origin/codex/readable-log-units-all-names advances to local HEAD and the worktree remains clean.

### Task 7: Deploy and Verify the Supabase Migration

**Files:**
- Deploy: supabase/migrations/20260810000000_hide_unnamed_key_usage.sql
- Verify: private row counts and public RPC output

- [ ] **Step 1: Record private row counts before deployment**

In the Supabase SQL Editor for project ldhknedocspavyunogwt, run:

~~~sql
select
  (select pg_catalog.count(*) from public.log_upload_batches) as batch_rows,
  (select pg_catalog.count(*) from public.log_upload_usage) as usage_rows;
~~~

Expected: one row with the current two counts. Record only the numeric counts.

- [ ] **Step 2: Inspect linked migration state before pushing**

Run from the Supabase source worktree:

~~~powershell
supabase link --project-ref ldhknedocspavyunogwt
supabase migration list --linked
supabase db push --dry-run
~~~

Expected: dry-run lists only 20260810000000_hide_unnamed_key_usage.sql. If any older migration is also pending, stop and reconcile migration history; do not use --include-all.

- [ ] **Step 3: Apply the forward migration**

Run:

~~~powershell
supabase db push
supabase migration list --linked
~~~

Expected: 20260810000000 appears in both local and remote migration history.

- [ ] **Step 4: Verify every public page excludes reserved names**

Run from Windows PowerShell; this uses the public same-origin proxy and contains no credential:

~~~powershell
@'
import json
import re
import urllib.request

endpoint = "http://3.108.152.203/api/daily"
pattern = re.compile(r"^key-[0-9a-f]{12}$", re.IGNORECASE)
all_names = []
all_cells = []
page = 1
total = None

while True:
    body = json.dumps({
        "p_from": "2026-08-03",
        "p_to": "2026-08-09",
        "p_search": "",
        "p_page": page,
        "p_page_size": 20,
    }).encode()
    request = urllib.request.Request(
        endpoint,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        payload = json.load(response)
    total = payload["pagination"]["total"]
    all_names.extend(payload["names"])
    all_cells.extend(payload["cells"])
    if page * 20 >= total:
        break
    page += 1

bad_names = [
    name for name in all_names
    if name == "unauthenticated" or pattern.fullmatch(name) or not name.strip()
]
bad_cells = [
    cell["key_name"] for cell in all_cells
    if cell["key_name"] == "unauthenticated"
    or pattern.fullmatch(cell["key_name"])
    or not cell["key_name"].strip()
]
assert not bad_names, bad_names
assert not bad_cells, bad_cells
assert len(all_names) == total, (len(all_names), total)
print(json.dumps({
    "pages": page,
    "visible_names": len(all_names),
    "cells": len(all_cells),
}, ensure_ascii=False))
'@ | python -
~~~

Expected: one summary object and no assertion failure. Do not hard-code the visible-name count because live named traffic may change.

- [ ] **Step 5: Confirm private counts did not change**

Re-run the Step 1 SQL query in Supabase SQL Editor.

Expected: batch_rows and usage_rows exactly equal the pre-deployment values.

### Task 8: Redeploy the Dashboard Docker Service with Rollback Protection

**Files:**
- Deploy repository: /home/ubuntu/cli-proxy-log-stats-dashboard
- Container: cli-proxy-log-stats-dashboard
- Rollback image: cli-proxy-log-stats-dashboard:rollback

- [ ] **Step 1: Re-establish the authenticated EC2 browser session**

Use browser control to open AWS EC2 Instance Connect for instance i-04f9b36220cdb6004 as ubuntu. If AWS has logged out, pause only for the user to sign in, then continue.

Expected: an ubuntu shell prompt on the target instance.

- [ ] **Step 2: Verify the checkout and preserve the running image**

Run in EC2:

~~~bash
set -euo pipefail
cd /home/ubuntu/cli-proxy-log-stats-dashboard
test "$(git branch --show-current)" = "codex/readable-log-units-all-names"
test -z "$(git status --porcelain)"
dashboard_image_id="$(docker inspect --format '{{.Image}}' cli-proxy-log-stats-dashboard)"
docker image tag "$dashboard_image_id" cli-proxy-log-stats-dashboard:rollback
docker inspect --format 'status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{end}} image={{.Image}}' cli-proxy-log-stats-dashboard
~~~

Expected: the checkout is clean on the expected branch and the healthy image is tagged for rollback.

- [ ] **Step 3: Pull, build, and replace only the dashboard service**

Run:

~~~bash
git pull --ff-only origin codex/readable-log-units-all-names
docker compose config --quiet
docker compose build --pull dashboard
docker compose up -d --wait dashboard
docker compose ps dashboard
curl --fail --silent --show-error http://127.0.0.1/healthz
~~~

Expected: cli-proxy-log-stats-dashboard is healthy on port 80. Do not stop or recreate any CLIProxyAPI container.

- [ ] **Step 4: Verify the deployed API from EC2**

Run:

~~~bash
python3 - <<'PY'
import json
import re
import urllib.request

endpoint = "http://127.0.0.1/api/daily"
pattern = re.compile(r"^key-[0-9a-f]{12}$", re.IGNORECASE)
names = []
cells = []
page = 1
total = None

while True:
    request = urllib.request.Request(
        endpoint,
        data=json.dumps({
            "p_from": "2026-08-03",
            "p_to": "2026-08-09",
            "p_search": "",
            "p_page": page,
            "p_page_size": 20,
        }).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        payload = json.load(response)
    total = payload["pagination"]["total"]
    names.extend(payload["names"])
    cells.extend(payload["cells"])
    if page * 20 >= total:
        break
    page += 1

assert len(names) == total
assert all(name != "unauthenticated" for name in names)
assert all(not pattern.fullmatch(name) for name in names)
assert all(name.strip() for name in names)
assert all(cell["key_name"] in names for cell in cells)
print(json.dumps({"pages": page, "visible_names": len(names), "cells": len(cells)}))
PY
~~~

Expected: a summary JSON object and no assertion failure.

- [ ] **Step 5: Roll back the dashboard image if health or API verification fails**

Run only after a failed dashboard deployment:

~~~bash
cd /home/ubuntu/cli-proxy-log-stats-dashboard
docker image tag cli-proxy-log-stats-dashboard:rollback cli-proxy-log-stats-dashboard:local
docker compose up -d --force-recreate --no-build --wait dashboard
curl --fail --silent --show-error http://127.0.0.1/healthz
~~~

Expected: the previous dashboard image is restored and healthy. Stop further acceptance until the new build is corrected.

### Task 9: Perform Public Browser Acceptance

**Files:**
- No file changes

- [ ] **Step 1: Open the exact production date range**

Open:

~~~text
http://3.108.152.203/?from=2026-08-03&to=2026-08-09&search=
~~~

Expected: the dashboard loads from the public IP, shows the named-user matrix, and displays a recent synchronization time.

- [ ] **Step 2: Verify reserved identifiers are absent**

Inspect table headers and accessible text.

Expected: no unauthenticated, no exact key- plus 12 hexadecimal identifier in any case, and no visually empty column header. Existing real names remain visible.

- [ ] **Step 3: Verify filters still work**

Search for a known visible API Key Name, clear the search, and switch between 7-day and 30-day ranges.

Expected: visible names filter correctly, URL state survives refresh, and no hidden identifier appears.

- [ ] **Step 4: Verify an all-hidden search uses the normal empty state**

Search for key-0123456789ab.

Expected: the page shows 当前条件下没有日志记录。 and creates no fallback-name or blank column.

- [ ] **Step 5: Confirm unrelated production services remain running**

Run in EC2:

~~~bash
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
~~~

Expected: cli-proxy-log-stats-dashboard is healthy, and cli-proxy-api, cli-proxy-api-uploader, and cli-proxy-api-log-qa remain running unchanged.

## Completion Evidence

Before reporting completion, collect:

- Backend commit hash and pushed branch.
- Frontend commit hash and pushed branch.
- Passing Deno, SQL, Go, Vitest, Vite build, and Playwright output.
- Supabase migration list showing 20260810000000 remote.
- Identical pre/post private batch_rows and usage_rows.
- Public API summary with zero hidden names and cells.
- Healthy Docker container status and the verified public URL.
