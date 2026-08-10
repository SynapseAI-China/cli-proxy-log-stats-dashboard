# Readable Log Units and All-Name Matrix Design

## Goal

Make log volume immediately readable by matching CLIProxyAPI's existing IEC
unit formatting, and show every matching API key name in one matrix without
user-facing name pagination.

## Data Semantics

The dashboard continues to use `source_bytes` as its primary metric. This is
the complete source `.log` byte count recorded before JSONL conversion or zstd
compression. Provider totals continue to use the matching provider
`*_source_bytes` fields. Exact JSONL values remain available only in the detail
dialog when `usage_precision` is `exact`.

## Byte Formatting

Replace raw comma-separated byte output with the same binary scale used by the
CLIProxyAPI management page:

- Units: `B`, `KiB`, `MiB`, `GiB`, `TiB`, `PiB`.
- Base: 1024.
- Zero: `0 B`.
- Bytes and scaled values at least 100: zero decimal places.
- Scaled values from 10 through less than 100: one decimal place.
- Scaled values below 10: two decimal places.

The formatter must parse the API's decimal strings as `BigInt` and perform
rounding without converting the original value to `Number`, preserving values
above JavaScript's safe integer range.

## Fetching Every Name

The public RPC accepts at most 20 names per page. The frontend will keep this
backend pagination as an internal transport detail:

1. Request page 1 with `p_page_size: 20`.
2. Read `pagination.total` and request every remaining page with the same
   filters and abort signal.
3. Validate each page independently and require stable range, timezone,
   test-data flag, total, page size, day list, and sync timestamp metadata.
4. Merge pages in page order, rejecting duplicate names or duplicate
   date/name cells.
5. Return one application-level response containing all names and cells.

If any page fails or the page metadata is inconsistent, the whole refresh
fails. Existing stale-data behavior keeps the last successful matrix visible.

## URL and Interface

Name pagination is removed from application state and the canonical URL. The
URL retains only the date range and name search. A legacy `page` parameter is
ignored and removed during canonical URL replacement.

The current DOM table remains the renderer. All names appear as columns in a
single horizontally scrollable matrix. The sticky date column, always-visible
values, keyboard-activated detail buttons, dialog behavior, loading states,
offline/stale states, and mobile horizontal scrolling remain unchanged. No new
charting dependency or unrelated visual redesign is introduced.

## Performance

The default 7-day and 30-day views remain modest even with dozens of names.
The existing 366-day maximum can create a larger DOM matrix, but search and
horizontal scrolling remain available and no continuous animation or redraw is
involved. Fetches use the RPC's maximum supported page size to minimize network
round trips.

## Tests

- Unit-test all IEC precision bands, unit boundaries, zero, and values above
  `2^53`.
- Unit-test page requests, multi-page merging, duplicate rejection, metadata
  mismatch rejection, abort/error propagation, and exact byte validation.
- Update URL tests to prove pagination is absent and legacy page state is
  discarded.
- Update browser tests to prove IEC values are visible, every name appears on
  one page, no pagination controls exist, details remain accessible, and the
  wide matrix remains usable on mobile.
- Run the full unit test suite, production build, and Playwright suite before
  committing the implementation.
