# Hide Unnamed API Key Usage

## Goal

The public operations dashboard must show usage only for API keys that have a
meaningful name. It must not display fallback identifiers generated for raw or
missing credentials.

The following names are excluded from public results:

- `unauthenticated`
- `key-` followed by exactly 12 hexadecimal characters
- names that contain no visible character after Unicode whitespace, control,
  and formatting characters are removed

This rule applies even when a fallback identifier belongs to a valid API key
that has not been assigned an `api-key-names` entry.

## Root Cause

CLIProxyAPI maps configured API keys to `api-key-names` by array position. If a
request has no configured display name, the request logger uses a stable
`key-<sha256-prefix>` directory. Requests without a credential use the
`unauthenticated` directory. The uploader treats that directory name as
`key_name`, and historical synchronization preserves it in Supabase.

The dashboard currently renders every name returned by
`get_public_daily_usage`, so these safe fallback identifiers appear as people.
They are not empty database values and cannot be reversed into a person's name.

## Approaches Considered

### Frontend-only filtering

This is the quickest change and protects the visible table, but the public RPC
still exposes and paginates fallback identifiers. The browser also continues to
download them.

### RPC-only filtering

This makes pagination and the public response correct, but an older or
misconfigured RPC could make the frontend display fallback identifiers again.

### Defense in depth (selected)

Filter the known server-generated fallback identifiers in the public Supabase
RPC. After the frontend has validated and merged every RPC page, repeat those
checks and add broader Unicode non-rendering protection. This keeps the normal
public contract clean and makes the UI resilient to legacy edge cases without
deleting audit data.

## Backend Design

In the CLIProxyAPI repository, start from commit `245a3a81` on
`codex/supabase-source-metric` and add a forward-only migration under
`supabase/migrations/` whose filename sorts after
`20260809000000_harden_ingest_and_history_precision.sql`. Do not rewrite an
already deployed migration.

The new migration will replace `get_public_daily_usage`. Its `name_totals` CTE
will require:

```sql
and u.key_name <> 'unauthenticated'
and u.key_name !~* '^key-[0-9a-f]{12}$'
and pg_catalog.btrim(u.key_name) <> ''
```

The predicate is applied before search, grouping, ordering, pagination, and
`pagination.total` are calculated. Consequently, hidden names cannot consume a
page slot or appear in `cells`.

The migration changes only the public reporting function. It does not delete or
rewrite rows in `log_upload_batches` or `log_upload_usage`, and it does not
change ingestion or uploader behavior.

The authoritative Supabase source remains the existing
`codex/supabase-source-metric` branch that contains the current migrations and
backend contract tests. This backend change remains separate from the
CLIProxyAPI `main` branch. Because that branch currently has no remote upstream,
the implementation must push it to a recoverable remote branch before the
database deployment is considered complete.

## Frontend Design

Add one predicate that classifies whether a raw `key_name` may be displayed.
It will:

1. reject `unauthenticated`;
2. reject the exact fallback fingerprint format, case-insensitively;
3. reject a name that becomes empty after removing Unicode `White_Space`, `Cc`,
   and `Cf` characters, extending the RPC's standard-blank protection for
   legacy Unicode edge cases;
4. preserve all other names exactly as returned, including their case and
   visible spacing.

Transport validation remains strict and runs before filtering. The frontend
will first fetch and validate all pages against Supabase pagination metadata,
then filter the merged `names` and matching `cells`. This prevents filtering
from masking a malformed RPC response.

Names such as `key-operations`, `key-123`, and `Unauthenticated Team` remain
visible because they do not match the reserved fallback formats.

## Data Flow

```text
private Supabase rows (unchanged)
  -> public RPC excludes fallback identifiers before pagination
  -> Nginx proxies the RPC response unchanged
  -> frontend validates and merges all pages
  -> frontend repeats the visibility predicate
  -> table renders named users only
```

## Error Handling and Compatibility

- Existing named usage and byte totals are unchanged.
- Hidden usage remains available to administrators in the private tables.
- Search operates only on publicly visible names.
- If every result is hidden, the existing empty-state UI is used.
- `latest_sync_at`, test-data selection, date range validation, and metric
  precision are unchanged.

## Tests

CLIProxyAPI Supabase contract coverage will verify that:

- `key-0123456789ab`, uppercase variants, `unauthenticated`, and standard-blank
  names do not appear in `names`, `cells`, or `pagination.total`;
- normal names and similarly prefixed visible names remain;
- private rows are still present after querying the RPC;
- search and pagination are calculated after exclusion.

Frontend unit and browser coverage will verify that:

- fallback identifiers from a simulated legacy RPC are removed after merge;
- matching cells are removed with their names;
- whitespace/control/format-only names cannot create an empty table header;
- legitimate names containing `key-` remain visible;
- a response containing only hidden names renders the normal empty state.

## Deployment and Verification

1. Commit and push the Supabase migration and backend tests from the
   CLIProxyAPI Supabase branch.
2. Commit and push the frontend filter and tests from the dashboard repository.
3. Run backend and frontend tests.
4. Apply the Supabase migration to project `ldhknedocspavyunogwt`.
5. Build and redeploy the dashboard Docker container on `3.108.152.203`.
6. Query 2026-08-03 through 2026-08-09 and verify that no fallback identifier is
   returned. The current fixed-data baseline is 10 named users, but live named
   traffic may increase that number before deployment.
7. Verify that private Supabase row counts are unchanged.

No CLIProxyAPI uploader deployment is required for this display-only change.
