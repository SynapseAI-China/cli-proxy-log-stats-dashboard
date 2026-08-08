# Standalone Docker Log Dashboard Design

## Goal

Run `cli-proxy-log-stats-dashboard` as an independent public frontend service on
the existing AWS EC2 instance. The browser loads aggregate upload statistics
directly from the `SynapseAI Others` Supabase project through its public RPC.

The service is available at `http://3.108.152.203:80/`. Source and deployment
configuration live at `/home/ubuntu/cli-proxy-log-stats-dashboard`; the existing
`/home/ubuntu/CLIProxyAPI` checkout and its running containers remain untouched.

## Chosen Architecture

The repository builds a static Vite application in a multi-stage Docker image:

1. A pinned Node Alpine stage installs locked dependencies and runs the Vite
   production build.
2. A pinned Nginx Alpine stage serves the resulting static files on container
   port 80.
3. Docker Compose maps host port 80 to container port 80, applies
   `restart: unless-stopped`, and checks `/healthz`.

Docker is already active on the EC2 instance and Compose is installed. Host
port 80 is unused and the existing EC2 security group already allows TCP 80
from `0.0.0.0/0`, so deployment does not require a new inbound rule.

## Supabase Data Flow

The frontend must not connect to PostgreSQL or select private tables. It sends
an anonymous PostgREST RPC request instead:

```http
POST https://ldhknedocspavyunogwt.supabase.co/rest/v1/rpc/get_public_daily_usage
apikey: <publishable-key>
accept: application/json
content-type: application/json
```

```json
{
  "p_from": "2026-08-01",
  "p_to": "2026-08-07",
  "p_search": "",
  "p_page": 1,
  "p_page_size": 5
}
```

The existing `get_public_daily_usage` function already grants execution to
`anon` and `authenticated`. The underlying batch and usage tables retain RLS
and have no direct table privileges for browser roles. No database migration is
required.

The browser configuration consists of:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

The publishable key is intentionally safe to embed in a browser bundle. It is
not a security boundary; the RPC contract and table privileges are. The build
must never receive a service-role key, database password, ingest token, or raw
API key.

## Repository Changes

The standalone repository will:

- add `src/config.ts` to validate and normalize the two Vite variables;
- change `src/api.ts` from the same-origin Edge Function query to the PostgREST
  RPC `POST` request while retaining strict response validation and abort
  handling;
- add `.env.example` containing placeholders only;
- keep `.env`, `.env.*`, and deployment-local configuration ignored;
- remove the Edge-only `build:edge` command, generator scripts, and generator
  test because the repository no longer emits a module into a parent Supabase
  directory;
- add `Dockerfile`, `.dockerignore`, `docker-compose.yml`, and
  `deploy/nginx.conf`;
- update the README for local development, Docker builds, deployment, health
  checks, and Supabase configuration.

The Vite single-file plugin may remain for this iteration. It produces one
self-contained `index.html`, which keeps container deployment and rollback
simple.

## Nginx Behavior

The runtime image serves `/usr/share/nginx/html` and provides:

- `GET /healthz` returning `200 ok` without contacting Supabase;
- `try_files $uri $uri/ /index.html` for resilient browser refreshes;
- no long-lived cache for `index.html`;
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and a
  restrictive Content Security Policy that permits connections only to the
  selected Supabase HTTPS origin;
- access and error logs on container stdout/stderr.

The first release is intentionally HTTP-only because access is by public IP.
The publishable key and aggregate statistics are public, but HTTP does not
provide transport integrity. A domain and HTTPS remain a later hardening step.

## Docker and Deployment

The Compose project runs one container named `cli-proxy-log-stats-dashboard`.
Its build receives the Supabase URL and publishable key from an ignored server
environment file. The deployment sequence is:

1. Clone the standalone GitHub repository to
   `/home/ubuntu/cli-proxy-log-stats-dashboard`.
2. Create an ignored deployment environment file containing only the public
   Supabase URL and publishable key.
3. Run `docker compose build --pull`.
4. Run `docker compose up -d`.
5. Verify container health, `http://127.0.0.1/healthz`, the public health URL,
   and the dashboard's real RPC response.

The deployment must not stop, recreate, or edit the existing `cli-proxy-api`,
`cli-proxy-api-uploader`, or `cli-proxy-api-log-qa` containers.

For later releases, `git pull --ff-only`, rebuild, and recreate only the
dashboard service. Rollback checks out the previous known-good dashboard commit
and rebuilds that service. Initial deployment has no previous dashboard image
to preserve.

## Error Handling

Configuration errors fail the frontend request path with a generic user-facing
message and never render the publishable key. Network failures, non-2xx RPC
responses, malformed JSON, and responses that fail the existing runtime schema
validation use the current retryable error state. Aborted stale requests remain
silent and cannot overwrite newer results.

The Nginx health endpoint only proves that the static service is running.
End-to-end acceptance separately proves that Supabase RPC access works.

## Testing and Acceptance

Development follows test-first changes. Acceptance requires:

- unit tests proving configuration validation and RPC URL, method, headers,
  body, abort propagation, and error handling;
- existing response-validation, BigInt, date, search, pagination, race, focus,
  accessibility, and mobile tests remaining green;
- Playwright routes matching the PostgREST RPC URL and reading query parameters
  from the JSON request body;
- `npm test`, `npm run test:e2e`, and `npm run build` passing;
- `docker compose config` succeeding;
- a local container returning `200 ok` from `/healthz` and serving the page;
- the production container reporting healthy;
- the public page showing the Supabase test dataset;
- a scan of source, image configuration, and built assets finding no
  service-role key, database password, ingest token, or other secret;
- anonymous direct table reads remaining denied while the public RPC succeeds.

## Out of Scope

- Changing the TOS uploader or ingestion contract.
- Changing the database schema or exposing base tables.
- Adding authentication to the public dashboard.
- Adding a domain, TLS certificate, CDN, or load balancer.
- Removing the existing Supabase dashboard Edge Function before the Docker
  service has passed production acceptance.
