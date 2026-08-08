# Same-Origin Supabase Proxy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the public dashboard load Supabase usage data through its EC2 origin so browser access works at `http://3.108.152.203:80/` even when direct browser-to-Supabase TLS is closed.

**Architecture:** The Vite client posts its existing JSON query to `/api/daily`. The production Nginx container validates a runtime Supabase publishable key, proxies only that endpoint to the fixed `get_public_daily_usage` RPC over HTTPS, and returns generic upstream errors. Supabase RLS and RPC permissions remain the data-security boundary.

**Tech Stack:** Vite, Vanilla TypeScript, Vitest, Playwright, Nginx 1.29, Docker Compose, Supabase PostgREST RPC.

---

### Task 1: Move the browser request to the same origin

**Files:**
- Modify: `tests/api.test.ts`
- Modify: `src/api.ts`
- Delete: `src/config.ts`
- Delete: `tests/config.test.ts`
- Modify: `e2e/dashboard.spec.ts`
- Modify: `playwright.config.ts`

- [ ] **Step 1: Write the failing API request test**

Replace the request assertion with:

```ts
expect(fetchMock).toHaveBeenCalledWith("/api/daily", {
  method: "POST",
  headers: {
    accept: "application/json",
    "content-type": "application/json",
  },
  body: JSON.stringify({
    p_from: "2026-08-02",
    p_to: "2026-08-08",
    p_search: "",
    p_page: 1,
    p_page_size: 5,
  }),
  signal: controller.signal,
});
```

Also assert that serialized request headers do not contain `apikey`,
`authorization`, `sb_publishable_`, or `sb_secret_`.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `npm test -- tests/api.test.ts`

Expected: FAIL because the implementation still calls the Supabase HTTPS URL
and includes an `apikey` header.

- [ ] **Step 3: Implement the minimal request change**

Change `fetchDailyUsage` to:

```ts
const response = await fetch("/api/daily", {
  method: "POST",
  headers: {
    accept: "application/json",
    "content-type": "application/json",
  },
  body: JSON.stringify({
    p_from: query.from,
    p_to: query.to,
    p_search: query.search,
    p_page: query.page,
    p_page_size: 5,
  }),
  signal,
});
```

Remove the unused configuration import, then delete `src/config.ts` and its
unit test.

- [ ] **Step 4: Update browser test routing**

Change the Playwright route to `**/api/daily`. Remove the Supabase variables
from `playwright.config.ts`; test responses remain mocked at the same-origin
endpoint.

- [ ] **Step 5: Verify GREEN**

Run: `npm test -- tests/api.test.ts && npm run test:e2e`

Expected: the API unit tests and all Playwright scenarios pass.

- [ ] **Step 6: Commit**

```bash
git add src/api.ts tests/api.test.ts e2e/dashboard.spec.ts playwright.config.ts
git rm src/config.ts tests/config.test.ts
git commit -m "fix: route dashboard data through same origin"
```

### Task 2: Add the fixed Nginx RPC proxy and runtime validation

**Files:**
- Modify: `tests/deployment-config.test.ts`
- Replace: `deploy/nginx.conf` with `deploy/default.conf.template`
- Create: `deploy/10-validate-env.sh`
- Modify: `Dockerfile`
- Modify: `docker-compose.yml`

- [ ] **Step 1: Write failing deployment-contract tests**

Add assertions that require:

```ts
expect(template).toContain("location = /api/daily");
expect(template).toContain("limit_except POST");
expect(template).toContain("client_max_body_size 8k");
expect(template).toContain("proxy_ssl_server_name on");
expect(template).toContain("/rest/v1/rpc/get_public_daily_usage");
expect(template).toContain("proxy_set_header apikey ${SUPABASE_PUBLISHABLE_KEY}");
expect(template).toContain("connect-src 'self'");
expect(template).not.toContain("connect-src https://");
expect(dockerfile).not.toMatch(/ARG VITE_SUPABASE/);
expect(compose).toContain("SUPABASE_PUBLISHABLE_KEY");
```

The tests must also require a startup validator that accepts only
`sb_publishable_[A-Za-z0-9_-]+` and never echoes the value.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `npm test -- tests/deployment-config.test.ts`

Expected: FAIL because the current image embeds the key at build time and has
no `/api/daily` proxy.

- [ ] **Step 3: Add runtime key validation**

Create `deploy/10-validate-env.sh`:

```sh
#!/bin/sh
set -eu

case "${SUPABASE_PUBLISHABLE_KEY:-}" in
  sb_publishable_*) ;;
  *)
    echo "invalid public runtime configuration" >&2
    exit 1
    ;;
esac

case "$SUPABASE_PUBLISHABLE_KEY" in
  *[!A-Za-z0-9_-]*)
    echo "invalid public runtime configuration" >&2
    exit 1
    ;;
esac
```

The error is deliberately generic and must not include the rejected value.

- [ ] **Step 4: Add the Nginx template**

Create `deploy/default.conf.template` with the existing static and `/healthz`
locations plus:

```nginx
location = /api/daily {
    limit_except POST { deny all; }
    client_max_body_size 8k;
    proxy_ssl_server_name on;
    proxy_ssl_name ldhknedocspavyunogwt.supabase.co;
    proxy_set_header Host ldhknedocspavyunogwt.supabase.co;
    proxy_set_header apikey ${SUPABASE_PUBLISHABLE_KEY};
    proxy_set_header Authorization "Bearer ${SUPABASE_PUBLISHABLE_KEY}";
    proxy_set_header Content-Type application/json;
    proxy_set_header Accept application/json;
    proxy_pass https://ldhknedocspavyunogwt.supabase.co/rest/v1/rpc/get_public_daily_usage;
    proxy_intercept_errors on;
    error_page 400 401 403 404 405 409 413 415 422 429 500 502 503 504 =502 @api_error;
}

location @api_error {
    default_type application/json;
    return 502 '{"error":"request failed"}';
}
```

Use `connect-src 'self'` in the CSP. Keep all other security headers and the
SPA fallback.

- [ ] **Step 5: Move configuration to container runtime**

Update the Dockerfile so the build stage runs `npm run build` without Supabase
arguments. In the runtime stage, copy the template to
`/etc/nginx/templates/default.conf.template`, copy the validator to
`/docker-entrypoint.d/10-validate-env.sh`, and make it executable.

Update Compose to pass:

```yaml
environment:
  SUPABASE_PUBLISHABLE_KEY: ${VITE_SUPABASE_PUBLISHABLE_KEY:?VITE_SUPABASE_PUBLISHABLE_KEY is required}
```

This preserves the existing ignored server `.env` file while keeping the key
out of the browser artifact and image build history.

- [ ] **Step 6: Verify GREEN**

Run: `npm test -- tests/deployment-config.test.ts`

Expected: all deployment-contract tests pass.

- [ ] **Step 7: Commit**

```bash
git add tests/deployment-config.test.ts deploy/default.conf.template deploy/10-validate-env.sh Dockerfile docker-compose.yml
git rm deploy/nginx.conf
git commit -m "feat: proxy Supabase RPC through nginx"
```

### Task 3: Update operator documentation

**Files:**
- Modify: `.env.example`
- Modify: `README.md`

- [ ] **Step 1: Write the documentation expectation test**

Extend `tests/deployment-config.test.ts` to require README statements that the
browser calls `/api/daily`, Nginx calls the public RPC, the key is runtime-only,
and the acceptance curl uses `/api/daily` without printing the key.

- [ ] **Step 2: Verify RED**

Run: `npm test -- tests/deployment-config.test.ts`

Expected: FAIL because the README still describes direct browser access.

- [ ] **Step 3: Update the files**

Keep `.env.example` with only:

```dotenv
VITE_SUPABASE_PUBLISHABLE_KEY=replace-with-publishable-key
```

Document local mocked tests, Docker runtime configuration, same-origin data
flow, EC2 update/rollback, and the generic `/api/daily` acceptance request.

- [ ] **Step 4: Verify GREEN and commit**

Run: `npm test -- tests/deployment-config.test.ts`

Then:

```bash
git add .env.example README.md tests/deployment-config.test.ts
git commit -m "docs: explain same-origin dashboard proxy"
```

### Task 4: Run complete local and Docker verification

**Files:**
- Verify only; modify only if a failing test identifies a real defect.

- [ ] **Step 1: Run the complete automated suite**

```bash
npm ci
npm test
npm run test:e2e
npm run build
```

Expected: zero failed unit tests, zero failed Playwright tests, and a successful
Vite build.

- [ ] **Step 2: Verify the Docker runtime contract**

Build the image without Supabase build arguments. Confirm:

1. Starting without `SUPABASE_PUBLISHABLE_KEY` fails with the generic message.
2. Starting with `sb_secret_rejected` fails without echoing the value.
3. Starting with a fake `sb_publishable_test` reaches `nginx -t` successfully.
4. The final `/usr/share/nginx/html` contains only `index.html` and contains no
   `sb_publishable_`, `sb_secret_`, service-role marker, JWT, ingest token, or
   database password.
5. Image history and metadata contain none of those sensitive markers.

- [ ] **Step 3: Request code review**

Dispatch an independent reviewer with the base commit `04eec9d` and the new
HEAD. Fix all Critical and Important findings, rerun affected tests, then run
the complete suite again.

### Task 5: Push, deploy, and prove the public result

**Files:**
- Remote GitHub branch: `main`
- EC2 directory: `/home/ubuntu/cli-proxy-log-stats-dashboard`

- [ ] **Step 1: Push the reviewed commits**

Run `git push origin main` and verify `git ls-remote` equals local HEAD.

- [ ] **Step 2: Record existing EC2 containers and update only the dashboard**

Record IDs/running state for `cli-proxy-api`, `cli-proxy-api-uploader`, and
`cli-proxy-api-log-qa`. In the standalone directory run:

```bash
git pull --ff-only
docker compose build --pull
docker compose up -d dashboard
```

Verify the three existing container records are unchanged.

- [ ] **Step 3: Verify server-side data flow without exposing the key**

Use the existing ignored `.env` file and POST the seven-day query to
`http://127.0.0.1/api/daily`. Report only status, response schema, test-data
flag, and names; never print the key.

- [ ] **Step 4: Verify from the public browser**

Open `http://3.108.152.203:80/` and prove:

- the test-data banner is visible;
- 张三、李四、王五 are present;
- 7-day and 30-day ranges load;
- search filters by name;
- a non-empty cell opens GPT, Claude, Grok, and batch details;
- mobile width supports horizontal scrolling and keyboard focus;
- `/healthz` and `/` return HTTP 200.

- [ ] **Step 5: Audit production state**

Confirm the deployed commit equals GitHub `main`, the dashboard container is
healthy, response headers include the same-origin CSP, logs contain no key or
internal error body, and the public HTML contains no key.

- [ ] **Step 6: Send the authorized WeChat notification**

After every acceptance item passes, open WeChat and send this exact message to
“文件传输助手”:

```text
前端已部署并验证通过，访问地址：http://3.108.152.203:80/
```

- [ ] **Step 7: Mark the goal complete**

Only after the message is visibly present in the conversation and all evidence
above is current, mark the active goal complete and report the URL, commit,
container state, and verification counts.
