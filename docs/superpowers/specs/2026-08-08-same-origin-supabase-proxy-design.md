# Same-Origin Supabase Proxy Design

## Context

The deployed dashboard and its health endpoint are reachable at
`http://3.108.152.203:80/`, and the Supabase RPC is healthy. Browser requests
from the current client network to the Supabase HTTPS origin fail with
`net::ERR_CONNECTION_CLOSED`, while the EC2 host reaches the same origin with
valid TLS. The existing direct-browser architecture therefore cannot satisfy
the public IP end-to-end acceptance test in this environment.

## Approved approach

Keep the dashboard as one standalone Docker service, but route its single data
request through the same Nginx container:

```text
Browser POST /api/daily
  -> EC2 Nginx
  -> HTTPS POST /rest/v1/rpc/get_public_daily_usage
  -> Supabase PostgREST RPC
```

The browser never connects to the Supabase origin. Nginx injects the project's
publishable key at runtime and forwards only the fixed public RPC path. The
database tables remain protected by RLS, and no service-role key, database
password, ingest token, raw API key, or log body is introduced.

## Components

### Frontend request client

`src/api.ts` posts the existing request contract to the relative endpoint
`/api/daily`. It sends JSON only and keeps the existing response validation,
abort handling, generic error messages, and query semantics. Client-side
Supabase URL/key parsing is removed because the key is no longer part of the
browser bundle.

### Nginx proxy boundary

The production Nginx configuration exposes exactly one proxy location:
`POST /api/daily`. It uses a fixed Supabase hostname and fixed RPC path,
injects the publishable `apikey` and bearer headers, limits request-body size,
does not forward client authorization headers, enables SNI, and converts
upstream failures into a generic JSON error. Other methods and arbitrary
Supabase paths are not proxied.

The Content Security Policy changes to `connect-src 'self'` because all browser
traffic is same-origin.

### Runtime configuration

The publishable key moves from a Vite build argument to the Nginx container
runtime environment. A startup script rejects missing, malformed, privileged,
legacy JWT, or secret keys without printing their value. The official Nginx
template mechanism renders the validated key into the internal configuration.
The value remains absent from `index.html` and image build history.

## Error handling

- Invalid or oversized client requests receive a generic non-success response.
- Supabase 4xx/5xx and network failures are not forwarded with internal bodies;
  the proxy returns a generic JSON error.
- The frontend continues to render its existing retryable error state.
- `/healthz` remains independent of Supabase so container health reflects the
  static service process; deployment acceptance separately exercises
  `/api/daily` and the rendered data.

## Testing and acceptance

1. Unit tests prove the frontend calls only `/api/daily` and sends no key.
2. Deployment tests prove the Nginx template has one fixed RPC target, enforces
   POST/body limits, uses same-origin CSP, and validates runtime key shape.
3. Playwright tests intercept `/api/daily` and retain coverage for date ranges,
   search, pagination, details, error/empty states, mobile scrolling, and
   keyboard behavior.
4. Docker tests verify invalid runtime keys fail, a valid public key starts the
   container, Nginx configuration is valid, and the final HTML has no key.
5. EC2 deployment verifies the container remains healthy, the existing
   CLIProxyAPI containers are unchanged, `/api/daily` returns test data, and a
   public browser displays the three seeded names and provider details.

## Rollback

The previous commit remains deployable with the documented detached-commit
rollback procedure. The update affects only
`/home/ubuntu/cli-proxy-log-stats-dashboard` and its named Docker container.
It must not modify `/home/ubuntu/CLIProxyAPI` or recreate its containers.
