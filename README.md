# CLIProxy Log Stats Dashboard

Public daily upload statistics for CLIProxy API key names, served as a static
Vite application behind Nginx.

## Architecture and data flow

1. The browser first calls the same-origin `/api/daily` endpoint after loading
   the static dashboard.
2. The browser calls `/api/hourly` only when a user opens an archived hour.
3. Nginx calls only the fixed `get_public_daily_usage` and
   `get_public_hourly_usage` public RPCs and adds the configured Supabase
   publishable key to those upstream requests.
4. The RPCs return the public usage rows that the dashboard renders.

The dashboard also provides a client-side model filter for GPT and Claude. It
uses provider byte fields already present in the daily and hourly payloads, so
changing this filter does not issue another API request.

The browser receives no Supabase key. It knows only the dashboard origin and
the `/api/daily` and `/api/hourly` paths.

## Security model

- Private tables remain protected by Row Level Security (RLS); anonymous access
  is limited to the public RPC contract.
- The publishable key is runtime-only and is absent from HTML and build history.
- Docker Compose reads the backward-compatible
  `VITE_SUPABASE_PUBLISHABLE_KEY` name from an ignored `.env` file, then passes
  it to the running Nginx container as `SUPABASE_PUBLISHABLE_KEY`.
- Never configure a service-role key, database password, ingest token, JWT
  secret, or private API key for the dashboard.

## Local development and verification

Use the mocked unit and end-to-end tests for UI work. A bare Vite development
server does not provide the Nginx `/api/daily` or `/api/hourly` proxies, so it
cannot reach live RPC data. Use the Docker deployment below when live RPC data
is required.

```bash
npm ci
npm test
npx playwright install chromium
npm run test:e2e
npm run build
npm run dev
```

The Playwright browser installation is required only once per development
environment. `npm run dev` is optional and is intended for local UI iteration
alongside the mocked tests.

## Docker runtime configuration

Create an ignored `.env` file containing only the publishable-key setting:

```dotenv
VITE_SUPABASE_PUBLISHABLE_KEY=replace-with-publishable-key
```

Replace the placeholder with the project's public publishable key. The legacy
`VITE_` variable name is consumed by Docker Compose for compatibility and is
injected into Nginx only when the container starts. The Vite build receives no
Supabase credentials.

Build, start, and check the container:

```bash
set -euo pipefail
docker compose config --quiet
docker compose build --pull
docker compose up -d --wait dashboard
docker compose ps dashboard
curl --fail --silent --show-error http://127.0.0.1/healthz
```

Use this Docker path, rather than a bare Vite server, for live RPC acceptance.

## API acceptance

The acceptance request uses the same five parameters as the frontend. It does
not include or print the runtime key. Check the local container with:

```bash
curl --fail --silent --show-error \
  --request POST \
  --header 'Content-Type: application/json' \
  --data '{"p_from":"2026-01-01","p_to":"2026-01-31","p_search":"","p_page":1,"p_page_size":20}' \
  http://127.0.0.1/api/daily
```

Check the deployed server with the identical request body:

```bash
curl --fail --silent --show-error \
  --request POST \
  --header 'Content-Type: application/json' \
  --data '{"p_from":"2026-01-01","p_to":"2026-01-31","p_search":"","p_page":1,"p_page_size":20}' \
  http://3.108.152.203:80/api/daily
```

The browser uses the RPC's maximum 20-name transport page and automatically loads additional pages before rendering one all-name matrix.

The archive-hour acceptance body contains only the selected date and key name.
Check the local container with:

```bash
curl --fail --silent --show-error \
  --request POST \
  --header 'Content-Type: application/json' \
  --data '{"p_date":"2026-08-08","p_key_name":"运营一组"}' \
  http://127.0.0.1/api/hourly
```

Check the deployed server with the identical archive-hour request body:

```bash
curl --fail --silent --show-error \
  --request POST \
  --header 'Content-Type: application/json' \
  --data '{"p_date":"2026-08-08","p_key_name":"运营一组"}' \
  http://3.108.152.203:80/api/hourly
```

## EC2 deployment

The dashboard repository is deployed at
`/home/ubuntu/cli-proxy-log-stats-dashboard`. The production URL is
`http://3.108.152.203:80/`.

This deployment is independent of CLIProxyAPI. Do not modify, stop, or recreate
the `/home/ubuntu/CLIProxyAPI` containers while updating or rolling back the
dashboard.

Update an existing deployment with:

```bash
set -euo pipefail
cd /home/ubuntu/cli-proxy-log-stats-dashboard
dashboard_image_id="$(docker inspect --format '{{.Image}}' cli-proxy-log-stats-dashboard)"
docker image tag "$dashboard_image_id" cli-proxy-log-stats-dashboard:rollback
git pull --ff-only
docker compose build --pull
docker compose up -d --wait dashboard
docker compose ps dashboard
curl --fail --silent --show-error http://127.0.0.1/healthz
```

The image inspection and tagging commands preserve the currently running
container's immutable image ID as `cli-proxy-log-stats-dashboard:rollback`
before source or image changes begin.

Roll back using the saved image with:

```bash
set -euo pipefail
cd /home/ubuntu/cli-proxy-log-stats-dashboard
docker image tag cli-proxy-log-stats-dashboard:rollback cli-proxy-log-stats-dashboard:local
docker compose up -d --no-build --force-recreate --wait dashboard
docker compose ps dashboard
curl --fail --silent --show-error http://127.0.0.1/healthz
```

This rollback reuses the saved local artifact and does not rebuild or pull any
image. It also leaves the repository checkout unchanged for investigation or a
later corrected deployment.

## Network limitation

The current deployment uses a public IP address over plain HTTP. For production
hardening, assign a domain name and terminate HTTPS with a valid TLS certificate,
then redirect HTTP traffic to HTTPS.
