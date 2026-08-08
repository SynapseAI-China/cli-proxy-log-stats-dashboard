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

Install the Playwright Chromium browser once, then run the verification suite:

```bash
npm test
npx playwright install chromium
npm run test:e2e
npm run build
```

## Docker

Create an ignored `.env` file:

```dotenv
VITE_SUPABASE_URL=https://ldhknedocspavyunogwt.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=replace-with-publishable-key
```

The Docker build intentionally accepts only that exact Supabase URL so the
frontend configuration stays aligned with the Nginx Content Security Policy.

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
docker compose up -d dashboard
docker compose ps dashboard
curl --fail --silent --show-error http://127.0.0.1/healthz
```

Rollback to a known-good commit with:

```bash
cd /home/ubuntu/cli-proxy-log-stats-dashboard
git switch --detach <known-good-commit>
docker compose build --pull
docker compose up -d dashboard
curl --fail --silent --show-error http://127.0.0.1/healthz
```

Before the next normal update, restore the branch with:

```bash
git switch main
git pull --ff-only
```
