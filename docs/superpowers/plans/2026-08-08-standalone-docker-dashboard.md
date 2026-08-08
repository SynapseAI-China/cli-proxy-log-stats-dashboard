# Standalone Docker Log Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert the dashboard into a standalone Vite frontend that calls the `SynapseAI Others` public Supabase RPC and deploy it as an Nginx Docker container on AWS EC2 port 80.

**Architecture:** The browser sends anonymous `POST` requests to Supabase PostgREST using a publishable key; private tables remain inaccessible and no database migration is needed. A multi-stage Docker image builds the Vite application with Node and serves the static output with Nginx. Docker Compose runs only the dashboard container at `/home/ubuntu/cli-proxy-log-stats-dashboard` and leaves all existing CLIProxyAPI containers untouched.

**Tech Stack:** Vite, Vanilla TypeScript, Vitest, Playwright, Supabase PostgREST RPC, Docker Compose, Node 22 Alpine, Nginx Alpine, AWS EC2 Instance Connect.

---

## File Map

- Create `src/config.ts`: parse and normalize public build configuration.
- Modify `src/api.ts`: call the public PostgREST RPC instead of the same-origin Edge Function.
- Create `tests/config.test.ts`: configuration validation contract.
- Modify `tests/api.test.ts`: RPC request and failure contracts.
- Modify `e2e/dashboard.spec.ts`: mock the RPC `POST` body rather than URL query parameters.
- Modify `playwright.config.ts`: provide deterministic fake Vite configuration during E2E tests.
- Create `tests/deployment-config.test.ts`: Docker, Nginx, environment, and standalone-repository contract.
- Create `.env.example`: public configuration placeholders only.
- Create `.dockerignore`: exclude dependencies, build output, tests, reports, Git data, and environment files.
- Create `Dockerfile`: Node build stage and Nginx runtime stage.
- Create `docker-compose.yml`: port, build arguments, restart policy, and health check.
- Create `deploy/nginx.conf`: static serving, `/healthz`, cache policy, CSP, and security headers.
- Modify `.gitignore`: preserve `.env.example` while ignoring all real environment files.
- Modify `package.json`: remove the Edge-only build command.
- Delete `scripts/generate-edge.mjs`, `scripts/edge-module.mjs`, and `tests/edge-module.test.ts`.
- Replace `README.md`: standalone development, testing, Docker, configuration, deployment, update, and rollback instructions.

---

### Task 1: Public Supabase Configuration

**Files:**
- Create: `src/config.ts`
- Create: `tests/config.test.ts`

- [ ] **Step 1: Write the failing configuration tests**

Create `tests/config.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { parseSupabaseConfig } from "../src/config";

describe("Supabase public configuration", () => {
  test("normalizes a valid HTTPS project URL and publishable key", () => {
    expect(parseSupabaseConfig({
      VITE_SUPABASE_URL: " https://ldhknedocspavyunogwt.supabase.co/ ",
      VITE_SUPABASE_PUBLISHABLE_KEY: " sb_publishable_example ",
    })).toEqual({
      supabaseUrl: "https://ldhknedocspavyunogwt.supabase.co",
      publishableKey: "sb_publishable_example",
    });
  });

  test.each([
    [{ VITE_SUPABASE_URL: undefined, VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" }],
    [{ VITE_SUPABASE_URL: "https://project.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: undefined }],
    [{ VITE_SUPABASE_URL: "http://project.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" }],
    [{ VITE_SUPABASE_URL: "https://user@project.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" }],
    [{ VITE_SUPABASE_URL: "https://project.supabase.co/path", VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" }],
    [{ VITE_SUPABASE_URL: "https://project.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "   " }],
    [{ VITE_SUPABASE_URL: "https://project.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "sb_secret_example" }],
    [{ VITE_SUPABASE_URL: "https://project.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "eyJlegacyAnonOrServiceRoleJwt" }],
  ])("rejects unsafe or incomplete input without echoing it", (input) => {
    expect(() => parseSupabaseConfig(input)).toThrow("dashboard configuration unavailable");
  });
});
```

- [ ] **Step 2: Run the test and verify RED**

Run:

```bash
npm test -- tests/config.test.ts
```

Expected: FAIL because `../src/config` does not exist.

- [ ] **Step 3: Implement the minimal configuration module**

Create `src/config.ts`:

```ts
export interface SupabasePublicConfig {
  supabaseUrl: string;
  publishableKey: string;
}

type PublicEnvironment = Record<string, string | undefined>;

const CONFIGURATION_ERROR = "dashboard configuration unavailable";

export function parseSupabaseConfig(env: PublicEnvironment): SupabasePublicConfig {
  const rawUrl = env.VITE_SUPABASE_URL?.trim();
  const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!rawUrl || !publishableKey || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) {
    throw new Error(CONFIGURATION_ERROR);
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(CONFIGURATION_ERROR);
  }

  if (url.protocol !== "https:" || url.username || url.password || url.search ||
    url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new Error(CONFIGURATION_ERROR);
  }

  return { supabaseUrl: url.origin, publishableKey };
}

export function getSupabaseConfig(): SupabasePublicConfig {
  return parseSupabaseConfig(import.meta.env);
}
```

- [ ] **Step 4: Run the test and verify GREEN**

Run:

```bash
npm test -- tests/config.test.ts
```

Expected: 9 tests pass, including rejection of secret-key and legacy-JWT input.

- [ ] **Step 5: Commit the configuration contract**

```bash
git add src/config.ts tests/config.test.ts
git commit -m "feat: validate Supabase public config"
```

---

### Task 2: Replace the Edge API with the PostgREST RPC

**Files:**
- Modify: `tests/api.test.ts`
- Modify: `src/api.ts`

- [ ] **Step 1: Add failing RPC request tests**

In `tests/api.test.ts`, change the imports and cleanup to:

```ts
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
```

Add these tests after `validResponse()`:

```ts
test("posts the dashboard query to the public Supabase RPC", async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(validResponse()), {
    status: 200,
    headers: { "content-type": "application/json" },
  }));
  vi.stubGlobal("fetch", fetchMock);
  const controller = new AbortController();

  await fetchDailyUsage(query, controller.signal);

  expect(fetchMock).toHaveBeenCalledOnce();
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://project.supabase.co/rest/v1/rpc/get_public_daily_usage");
  expect(init).toMatchObject({
    method: "POST",
    signal: controller.signal,
    headers: {
      accept: "application/json",
      apikey: "sb_publishable_test",
      "content-type": "application/json",
    },
  });
  expect(JSON.parse(String(init.body))).toEqual({
    p_from: query.from,
    p_to: query.to,
    p_search: query.search,
    p_page: query.page,
    p_page_size: 5,
  });
});

test("rejects a non-success RPC response without exposing its body", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    JSON.stringify({ error: "private database detail" }),
    { status: 500, headers: { "content-type": "application/json" } },
  )));

  await expect(fetchDailyUsage(query)).rejects.toThrow("request failed");
  await expect(fetchDailyUsage(query)).rejects.not.toThrow("private database detail");
});

test("rejects malformed RPC JSON", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("not-json", { status: 200 })));
  await expect(fetchDailyUsage(query)).rejects.toThrow("invalid response");
});
```

- [ ] **Step 2: Run the request tests and verify RED**

Run:

```bash
npm test -- tests/api.test.ts
```

Expected: the new request-contract test fails because the implementation still calls the same-origin `?api=daily` URL.

- [ ] **Step 3: Implement the minimal RPC client**

Add this import to `src/api.ts`:

```ts
import { getSupabaseConfig } from "./config";
```

Replace `fetchDailyUsage` with:

```ts
export async function fetchDailyUsage(query: DashboardQuery, signal?: AbortSignal): Promise<DailyUsageResponse> {
  const { supabaseUrl, publishableKey } = getSupabaseConfig();
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/get_public_daily_usage`, {
    method: "POST",
    headers: {
      accept: "application/json",
      apikey: publishableKey,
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
  if (!response.ok) throw new Error("request failed");

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new Error("invalid response");
  }
  const data = validateDailyResponse(raw, query);
  if (data === null) throw new Error("invalid response");
  return data;
}
```

- [ ] **Step 4: Run the API tests and verify GREEN**

Run:

```bash
npm test -- tests/api.test.ts
```

Expected: all API tests pass, including strict response validation.

- [ ] **Step 5: Commit the RPC client**

```bash
git add src/api.ts tests/api.test.ts
git commit -m "feat: load usage through Supabase RPC"
```

---

### Task 3: Update Browser Tests for RPC POST Requests

**Files:**
- Modify: `e2e/dashboard.spec.ts`
- Modify: `playwright.config.ts`

- [ ] **Step 1: Provide fake public configuration to the test server**

Replace the `webServer` block in `playwright.config.ts` with:

```ts
webServer: {
  command: "npm run dev -- --host 127.0.0.1 --port 4173",
  url: "http://127.0.0.1:4173",
  reuseExistingServer: false,
  env: {
    VITE_SUPABASE_URL: "https://project.supabase.co",
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_e2e",
  },
},
```

- [ ] **Step 2: Replace the E2E mock helpers with RPC-aware helpers**

In `e2e/dashboard.spec.ts`, replace `response` and `mockDaily` with:

```ts
interface RpcParameters {
  p_from: string;
  p_to: string;
  p_search: string;
  p_page: number;
  p_page_size: number;
}

const RPC_CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};

function response(parameters: RpcParameters, overrides: Record<string, unknown> = {}) {
  const cell = {
    date: parameters.p_to,
    key_name: "运营一组",
    jsonl_bytes: "9007199254740993",
    gpt_bytes: "9007199254740000",
    claude_bytes: "993",
    grok_bytes: "0",
    batch_count: 2,
  };
  return {
    timezone: "Asia/Hong_Kong",
    from: parameters.p_from,
    to: parameters.p_to,
    using_test_data: false,
    pagination: { page: parameters.p_page, page_size: 5, total: 6 },
    names: ["运营一组", "运营二组", "研发", "客服", "市场"],
    days: dateRange(parameters.p_from, parameters.p_to),
    cells: [cell, { ...cell, key_name: "运营二组", jsonl_bytes: "0", gpt_bytes: "0", claude_bytes: "0" }],
    latest_sync_at: "2026-08-08T03:00:00Z",
    ...overrides,
  };
}

async function fulfillRpc(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({
    status,
    contentType: "application/json",
    headers: RPC_CORS_HEADERS,
    body: JSON.stringify(body),
  });
}

async function mockDaily(
  page: Page,
  responder: (parameters: RpcParameters, route: Route) => Promise<void> | void = async (parameters, route) => {
    await fulfillRpc(route, response(parameters));
  },
) {
  await page.route("**/rest/v1/rpc/get_public_daily_usage", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: RPC_CORS_HEADERS, body: "" });
      return;
    }
    if (route.request().method() !== "POST") {
      await route.fulfill({ status: 405, headers: RPC_CORS_HEADERS, body: "" });
      return;
    }
    const parameters = route.request().postDataJSON() as RpcParameters;
    await responder(parameters, route);
  });
}
```

This explicit `OPTIONS` branch is required because the Vite page and fake
Supabase origin are cross-origin during Playwright tests. Update callback
variables from `url` to `parameters`, replace every JSON fulfillment with
`fulfillRpc`, and replace URL reads as follows:

```ts
const requestedPage = parameters.p_page;
const isShrunkSecondPage = parameters.p_search === "财务" && parameters.p_page === 2;

await fulfillRpc(route, response(parameters));
await fulfillRpc(route, response(parameters, {
  pagination: { page: requestedPage, page_size: 5, total: 6 },
  names: requestedPage === 2 ? ["财务"] : response(parameters).names,
  cells: [],
}));
await fulfillRpc(route, response(parameters, {
  using_test_data: true,
  names: [],
  cells: [],
  pagination: { page: 1, page_size: 5, total: 0 },
}));
await fulfillRpc(route, { error: "secret rpc stack" }, 502);
await fulfillRpc(route, response(parameters, isShrunkSecondPage ? {
  pagination: { page: 2, page_size: 5, total: 1 },
  names: [],
  cells: [],
} : {}));
```

In the initial matrix test, assert the RPC contract:

```ts
let requested: RpcParameters | undefined;
await mockDaily(page, async (parameters, route) => {
  requested = parameters;
  expect(route.request().method()).toBe("POST");
  expect(route.request().headers().apikey).toBe("sb_publishable_e2e");
  await fulfillRpc(route, response(parameters));
});

expect(requested?.p_page_size).toBe(5);
const from = Date.parse(`${requested?.p_from}T00:00:00Z`);
const to = Date.parse(`${requested?.p_to}T00:00:00Z`);
expect((to - from) / 86_400_000 + 1).toBe(7);
```

- [ ] **Step 3: Run the browser suite**

Run:

```bash
npm run test:e2e
```

Expected: 10 Chromium tests pass and all mocked data requests use the PostgREST RPC URL.

- [ ] **Step 4: Commit the E2E contract**

```bash
git add e2e/dashboard.spec.ts playwright.config.ts
git commit -m "test: cover Supabase RPC browser flow"
```

---

### Task 4: Add the Docker Deployment Contract

**Files:**
- Create: `tests/deployment-config.test.ts`
- Create: `.env.example`
- Create: `.dockerignore`
- Create: `Dockerfile`
- Create: `docker-compose.yml`
- Create: `deploy/nginx.conf`
- Modify: `.gitignore`
- Modify: `package.json`
- Delete: `scripts/generate-edge.mjs`
- Delete: `scripts/edge-module.mjs`
- Delete: `tests/edge-module.test.ts`

- [ ] **Step 1: Write the failing deployment contract test**

Create `tests/deployment-config.test.ts`:

```ts
import { access, readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";

async function text(path: string): Promise<string> {
  return readFile(new URL(`../${path}`, import.meta.url), "utf8");
}

describe("standalone Docker deployment", () => {
  test("builds with public Vite variables and serves through Nginx", async () => {
    const dockerfile = await text("Dockerfile");
    const compose = await text("docker-compose.yml");
    const nginx = await text("deploy/nginx.conf");

    expect(dockerfile).toMatch(/FROM node:22-alpine AS build/);
    expect(dockerfile).toMatch(/ARG VITE_SUPABASE_URL/);
    expect(dockerfile).toMatch(/ARG VITE_SUPABASE_PUBLISHABLE_KEY/);
    expect(dockerfile).toMatch(/FROM nginx:1\.29-alpine/);
    expect(compose).toMatch(/"80:80"/);
    expect(compose).toMatch(/restart: unless-stopped/);
    expect(compose).toMatch(/\/healthz/);
    expect(nginx).toMatch(/location = \/healthz/);
    expect(nginx).toMatch(/connect-src https:\/\/ldhknedocspavyunogwt\.supabase\.co/);
  });

  test("contains only public environment placeholders", async () => {
    const example = await text(".env.example");
    expect(example).toContain("VITE_SUPABASE_URL=https://ldhknedocspavyunogwt.supabase.co");
    expect(example).toContain("VITE_SUPABASE_PUBLISHABLE_KEY=replace-with-publishable-key");
    expect(example).not.toMatch(/service_role|database_password|ingest_token/i);
  });

  test("removes the parent-repository Edge build", async () => {
    const packageJson = JSON.parse(await text("package.json")) as { scripts: Record<string, string> };
    expect(packageJson.scripts).not.toHaveProperty("build:edge");
    await expect(access(new URL("../scripts/generate-edge.mjs", import.meta.url))).rejects.toThrow();
    await expect(access(new URL("../scripts/edge-module.mjs", import.meta.url))).rejects.toThrow();
  });
});
```

- [ ] **Step 2: Run the deployment test and verify RED**

Run:

```bash
npm test -- tests/deployment-config.test.ts
```

Expected: FAIL because the Docker and environment files do not exist and `build:edge` is still present.

- [ ] **Step 3: Add the public environment example and ignore rules**

Create `.env.example`:

```dotenv
VITE_SUPABASE_URL=https://ldhknedocspavyunogwt.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=replace-with-publishable-key
```

Set `.gitignore` to:

```gitignore
node_modules/
dist/
test-results/
playwright-report/
.env
.env.*
!.env.example
```

Create `.dockerignore`:

```dockerignore
.git
.github
.env
.env.*
!.env.example
node_modules
dist
test-results
playwright-report
docs
```

- [ ] **Step 4: Add the multi-stage Docker image**

Create `Dockerfile`:

```dockerfile
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ENV VITE_SUPABASE_URL=${VITE_SUPABASE_URL}
ENV VITE_SUPABASE_PUBLISHABLE_KEY=${VITE_SUPABASE_PUBLISHABLE_KEY}
RUN npm run build

FROM nginx:1.29-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
```

- [ ] **Step 5: Add Nginx runtime configuration**

Create `deploy/nginx.conf`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;

    add_header Cache-Control "no-store" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src https://ldhknedocspavyunogwt.supabase.co; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" always;

    location = /healthz {
        access_log off;
        default_type text/plain;
        return 200 "ok\n";
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

- [ ] **Step 6: Add Docker Compose service isolation**

Create `docker-compose.yml`:

```yaml
services:
  dashboard:
    container_name: cli-proxy-log-stats-dashboard
    image: cli-proxy-log-stats-dashboard:local
    build:
      context: .
      args:
        VITE_SUPABASE_URL: ${VITE_SUPABASE_URL:?VITE_SUPABASE_URL is required}
        VITE_SUPABASE_PUBLISHABLE_KEY: ${VITE_SUPABASE_PUBLISHABLE_KEY:?VITE_SUPABASE_PUBLISHABLE_KEY is required}
    ports:
      - "80:80"
    restart: unless-stopped
    security_opt:
      - no-new-privileges:true
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1/healthz | grep -qx ok"]
      interval: 30s
      timeout: 3s
      retries: 3
      start_period: 5s
```

- [ ] **Step 7: Remove Edge-only build artifacts**

Remove `build:edge` from `package.json` so its scripts are exactly:

```json
{
  "dev": "vite",
  "build": "tsc --noEmit && vite build",
  "test": "vitest run",
  "test:e2e": "playwright test"
}
```

Delete:

```text
scripts/generate-edge.mjs
scripts/edge-module.mjs
tests/edge-module.test.ts
```

- [ ] **Step 8: Run the deployment test and verify GREEN**

Run:

```bash
npm test -- tests/deployment-config.test.ts
```

Expected: 3 deployment contract tests pass.

- [ ] **Step 9: Commit the standalone Docker packaging**

```bash
git add .env.example .dockerignore .gitignore Dockerfile docker-compose.yml deploy/nginx.conf package.json tests/deployment-config.test.ts
git add -u scripts tests/edge-module.test.ts
git commit -m "feat: package dashboard for Docker"
```

---

### Task 5: Replace the Standalone README

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Replace README with the final operating contract**

Set `README.md` to:

````markdown
# CLIProxy Log Stats Dashboard

Public daily upload statistics for CLIProxy API key names. The Vite frontend
calls the `SynapseAI Others` Supabase public RPC directly and is served by an
Nginx Docker container.

## Security model

- The browser receives only a Supabase publishable key.
- Private upload tables remain inaccessible to anonymous users.
- The public frontend calls only `get_public_daily_usage`.
- Never use a service-role key, database password, ingest token, or raw API key.

## Local development

```bash
cp .env.example .env.local
npm ci
npm run dev
```

Set `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local` to the project's public
Publishable Key. Environment files are ignored by Git.

## Verification

```bash
npm test
npm run test:e2e
npm run build
```

## Docker

Create an ignored `.env` file:

```dotenv
VITE_SUPABASE_URL=https://ldhknedocspavyunogwt.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=replace-with-publishable-key
```

Then run:

```bash
docker compose config --quiet
docker compose build --pull
docker compose up -d
curl --fail http://127.0.0.1/healthz
```

The production URL is `http://3.108.152.203:80/`.

## EC2 deployment

The repository is deployed at `/home/ubuntu/cli-proxy-log-stats-dashboard`.
It must not be cloned inside `/home/ubuntu/CLIProxyAPI` and must not recreate or
stop that project's containers.

Update an existing deployment with:

```bash
cd /home/ubuntu/cli-proxy-log-stats-dashboard
git pull --ff-only
docker compose build --pull
docker compose up -d
docker compose ps
```

Rollback by checking out the previous known-good commit, rebuilding, and
running `docker compose up -d` again.
````

- [ ] **Step 2: Verify documentation contains no secret values**

Run:

```bash
git grep -n -E "service[-_ ]role|LOG_STATS_INGEST_TOKEN|postgres(ql)?://" -- README.md .env.example
```

Expected: only the README warning sentence contains `service-role`; no secret value or database URL appears.

- [ ] **Step 3: Commit the standalone documentation**

```bash
git add README.md
git commit -m "docs: document standalone deployment"
```

---

### Task 6: Run Full Local Verification and Publish Main

**Files:**
- Verify all repository files except generated `dist/`, which remains ignored.

- [ ] **Step 1: Install the locked dependency set**

```bash
npm ci
```

Expected: exit 0 with no package-lock changes.

- [ ] **Step 2: Run all unit tests**

```bash
npm test
```

Expected: all configuration, API, domain, URL-state, race, accessibility, and deployment contract tests pass.

- [ ] **Step 3: Run the Chromium acceptance suite**

```bash
npm run test:e2e
```

Expected: all 10 existing dashboard scenarios pass using mocked PostgREST RPC requests.

- [ ] **Step 4: Build the production frontend**

```bash
VITE_SUPABASE_URL=https://project.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_build npm run build
```

On PowerShell, use:

```powershell
$env:VITE_SUPABASE_URL='https://project.supabase.co'
$env:VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_build'
npm.cmd run build
```

Expected: `dist/index.html` is produced and TypeScript exits 0.

- [ ] **Step 5: Scan tracked and built files for forbidden credentials**

```bash
git ls-files | rg '(^|/)\.env($|\.)' | rg -v '(^|/)\.env\.example$'
git grep -n -E "sb_secret_[A-Za-z0-9_-]{20,}|SUPABASE_SERVICE_ROLE_KEY[[:space:]]*=|LOG_STATS_INGEST_TOKEN[[:space:]]*=|postgres(ql)?://|BEGIN [A-Z ]*PRIVATE KEY" -- . ":(exclude)docs/superpowers/**"
rg -n "sb_secret_[A-Za-z0-9_-]{20,}|SUPABASE_SERVICE_ROLE_KEY\s*=|LOG_STATS_INGEST_TOKEN\s*=|postgres(ql)?://|BEGIN [A-Z ]*PRIVATE KEY" dist
```

Expected: all three commands produce no output. The first command exits 1
because no real environment file is tracked; the other two exit 1 because no
secret-key value, privileged-key assignment, database URL, or private key is
present. The short `sb_secret_example` rejection fixture and the fake
`sb_publishable_build` value are test data and are allowed.

- [ ] **Step 6: Verify the final diff and repository state**

```bash
git diff --check
git status -sb
git log --oneline --decorate -8
```

Expected: no uncommitted source changes and the planned commits follow the design document commit.

- [ ] **Step 7: Push the implementation to the standalone repository**

```bash
git push origin main
```

Expected: GitHub `SynapseAI-China/cli-proxy-log-stats-dashboard` main advances to the verified implementation commit.

---

### Task 7: Verify the Real Supabase RPC Before Deployment

**Files:**
- No repository changes.

- [ ] **Step 1: Obtain only the public Publishable Key**

In the logged-in Supabase Dashboard, open `SynapseAI Others` → Project Settings → API Keys and click Copy for the key whose prefix is `sb_publishable_`. Do not use or copy the Secret Key, legacy service-role key, database password, or ingest token. Immediately capture and clear the system clipboard without printing the key:

```powershell
$publishableKey = (Get-Clipboard).Trim()
Set-Clipboard -Value ""
if ($publishableKey -notmatch '^sb_publishable_[A-Za-z0-9_-]+$') {
  throw "The copied value is not a Supabase Publishable Key"
}
```

- [ ] **Step 2: Call the RPC using the publishable key**

Use the in-memory `publishableKey` from Step 1, then run:

```powershell
$payload = '{"p_from":"2026-08-01","p_to":"2026-08-08","p_search":"","p_page":1,"p_page_size":5}'
$result = curl.exe --noproxy "*" --http1.1 -sS `
  "https://ldhknedocspavyunogwt.supabase.co/rest/v1/rpc/get_public_daily_usage" `
  -X POST `
  -H "apikey: $publishableKey" `
  -H "accept: application/json" `
  -H "content-type: application/json" `
  --data-binary $payload | ConvertFrom-Json
if (-not $result.using_test_data -or $result.pagination.total -ne 3) {
  throw "Unexpected public RPC result"
}
```

Expected: the RPC returns the three test names with `using_test_data=true`.

- [ ] **Step 3: Verify direct table reads remain denied**

```powershell
$status = curl.exe --noproxy "*" --http1.1 -sS -o NUL -w "%{http_code}" `
  "https://ldhknedocspavyunogwt.supabase.co/rest/v1/log_upload_batches?select=event_id&limit=1" `
  -H "apikey: $publishableKey"
if ($status -eq "200") { throw "Private table became publicly readable" }
Remove-Variable publishableKey, payload, result, status
```

Expected: a non-200 status confirms the private table is not readable by the browser role.

---

### Task 8: Deploy the Dashboard Container on AWS EC2

**Files:**
- Server path: `/home/ubuntu/cli-proxy-log-stats-dashboard`
- Server-only ignored file: `/home/ubuntu/cli-proxy-log-stats-dashboard/.env`

- [ ] **Step 1: Reconnect with EC2 Instance Connect and record existing containers**

Run in the browser SSH terminal:

```bash
cd /home/ubuntu
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}'
ss -ltnp | grep ':80 ' || true
for containerName in cli-proxy-api cli-proxy-api-uploader cli-proxy-api-log-qa; do
  docker inspect --format '{{.Name}} {{.Id}} {{.State.Running}}' "$containerName"
done | tee /tmp/cli-proxy-containers-before.txt
```

Expected: `cli-proxy-api`, `cli-proxy-api-uploader`, and `cli-proxy-api-log-qa` are present; host port 80 is unused.

- [ ] **Step 2: Clone the standalone repository outside CLIProxyAPI**

```bash
dashboardDir=/home/ubuntu/cli-proxy-log-stats-dashboard
dashboardRemote=https://github.com/SynapseAI-China/cli-proxy-log-stats-dashboard.git
if [ -e "$dashboardDir" ]; then
  test -d "$dashboardDir/.git" || { echo "Dashboard path exists but is not a Git checkout" >&2; exit 1; }
  cd "$dashboardDir"
  test "$(git remote get-url origin)" = "$dashboardRemote" || { echo "Unexpected dashboard origin" >&2; exit 1; }
  test -z "$(git status --porcelain)" || { echo "Dashboard checkout has local changes" >&2; exit 1; }
  git pull --ff-only
else
  git clone "$dashboardRemote" "$dashboardDir"
  cd "$dashboardDir"
fi
git status -sb
```

Expected: clean `main` tracking `origin/main`. An existing path is reused only
when it is the expected clean checkout; nothing is deleted or overwritten.

- [ ] **Step 3: Create the ignored build environment**

Return to the Supabase API Keys page and click Copy for the `sb_publishable_`
key again. In the SSH terminal, run the commands below. Paste the key only at
the hidden `read` prompt; do not place it in the visible shell command or print
the resulting file.

```bash
cd /home/ubuntu/cli-proxy-log-stats-dashboard
read -rsp 'Paste Supabase Publishable Key, then press Enter: ' dashboardPublishableKey
printf '\n'
case "$dashboardPublishableKey" in
  sb_publishable_*) ;;
  *) unset dashboardPublishableKey; echo 'Invalid Supabase Publishable Key' >&2; exit 1 ;;
esac
umask 077
{
  printf '%s\n' 'VITE_SUPABASE_URL=https://ldhknedocspavyunogwt.supabase.co'
  printf 'VITE_SUPABASE_PUBLISHABLE_KEY=%s\n' "$dashboardPublishableKey"
} > .env
unset dashboardPublishableKey
chmod 600 .env
git status --short
```

Expected: `.env` does not appear in Git status.

- [ ] **Step 4: Validate Compose without revealing resolved build arguments**

```bash
docker compose config --quiet
```

Expected: exit 0 with no output.

- [ ] **Step 5: Build the dashboard image**

```bash
docker compose build --pull
```

Expected: Node tests are not run in the image; `npm ci` and `npm run build` complete, followed by an Nginx runtime image named `cli-proxy-log-stats-dashboard:local`.

- [ ] **Step 6: Start only the dashboard service**

```bash
docker compose up -d dashboard
for attempt in $(seq 1 20); do
  dashboardHealth=$(docker inspect --format '{{.State.Health.Status}}' cli-proxy-log-stats-dashboard 2>/dev/null || true)
  [ "$dashboardHealth" = healthy ] && break
  sleep 2
done
test "$dashboardHealth" = healthy
unset dashboardHealth
docker compose ps dashboard
```

Expected: only `cli-proxy-log-stats-dashboard` is created and it transitions to healthy.

- [ ] **Step 7: Verify local health and static response**

```bash
curl --fail --silent --show-error http://127.0.0.1/healthz
curl --fail --silent --show-error --head http://127.0.0.1/
```

Expected: health body `ok`, page status 200, and HTML content type.

- [ ] **Step 8: Verify existing CLIProxyAPI containers are unchanged**

```bash
for containerName in cli-proxy-api cli-proxy-api-uploader cli-proxy-api-log-qa; do
  docker inspect --format '{{.Name}} {{.Id}} {{.State.Running}}' "$containerName"
done > /tmp/cli-proxy-containers-after.txt
diff -u /tmp/cli-proxy-containers-before.txt /tmp/cli-proxy-containers-after.txt
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}'
```

Expected: `diff` produces no output, proving all three original container IDs
and running states are unchanged. The final listing also shows the dashboard on
`0.0.0.0:80->80/tcp`.

---

### Task 9: Perform Public Production Acceptance

**Files:**
- No repository changes.

- [ ] **Step 1: Verify public health from outside EC2**

```powershell
curl.exe --noproxy "*" --http1.1 -sS -i http://3.108.152.203:80/healthz
```

Expected: HTTP 200 with body `ok`.

- [ ] **Step 2: Open and inspect the public dashboard**

Open `http://3.108.152.203:80/` in the browser and verify:

- the page renders instead of showing HTML source;
- the test-data notice is visible;
- 张三, 李四, and 王五 appear;
- 7-day and 30-day ranges load;
- search and pagination issue successful RPC requests;
- a cell opens GPT, Claude, Grok, and batch-count details;
- mobile-width horizontal scrolling and keyboard activation still work.

- [ ] **Step 3: Verify production headers and logs**

On EC2 run:

```bash
curl --silent --show-error --head http://127.0.0.1/
docker compose logs --tail=50 dashboard
```

Expected: security headers and `Cache-Control: no-store` are present; logs contain no key values, database errors, or secrets.

- [ ] **Step 4: Record the deployed commit and final URLs**

```bash
git rev-parse HEAD
docker inspect --format '{{.State.Health.Status}}' cli-proxy-log-stats-dashboard
```

Expected: the commit matches GitHub main and container health is `healthy`.

- [ ] **Step 5: Leave the Supabase Edge dashboard in place**

Do not delete or disable `log-usage-dashboard` during this deployment. Report the new public URL, deployed commit, RPC project, container name, source path, update commands, and the fact that the old Edge endpoint remains available for rollback.
