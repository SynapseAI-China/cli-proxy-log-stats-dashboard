import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

async function text(path: string): Promise<string> {
  return (await readFile(resolve(process.cwd(), path), "utf8")).replace(/\r\n/g, "\n");
}

function commandLines(block: string | undefined): string[] {
  return (block ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function locationBlock(template: string, directive: string): string | undefined {
  const escapedDirective = directive.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return template.match(
    new RegExp(`^    location ${escapedDirective}\\s*\\{\\n([\\s\\S]*?)^    \\}`, "m"),
  )?.[1];
}

const apiLocations = [
  {
    path: "/api/daily",
    rpc: "get_public_daily_usage",
  },
  {
    path: "/api/hourly",
    rpc: "get_public_hourly_usage",
  },
] as const;

const strippedHeaders = [
  "Range",
  "If-Range",
  "If-Match",
  "If-None-Match",
  "If-Modified-Since",
  "If-Unmodified-Since",
  "Expect",
  "Prefer",
  "Content-Range",
  "Accept-Profile",
  "Content-Profile",
] as const;

describe("standalone Docker deployment", () => {
  test("exposes only the two exact public usage RPC locations", async () => {
    await expect(
      access(resolve(process.cwd(), "deploy/default.conf.template")),
    ).resolves.toBeUndefined();
    await expect(access(resolve(process.cwd(), "deploy/nginx.conf"))).rejects.toThrow();

    const template = await text("deploy/default.conf.template");
    const locationHeaders = [
      ...template.matchAll(/^\s*location\s+([^\r\n{]+?)\s*\{\s*$/gm),
    ]
      .map((match) => match[1].trim())
      .filter((directive) => /\/api(?:\/|$)/.test(directive));

    expect(locationHeaders).toEqual(["= /api/daily", "= /api/hourly"]);
    expect(template.match(/\bproxy_pass\s+/g)).toHaveLength(2);
  });

  test.each(apiLocations)("hardens the exact $path proxy", async ({ path, rpc }) => {
    const template = await text("deploy/default.conf.template");
    const projectHost = "ldhknedocspavyunogwt.supabase.co";
    const rpcTarget = `https://${projectHost}/rest/v1/rpc/${rpc}`;
    const csp = template.match(/add_header Content-Security-Policy "([^"]+)"/)?.[1];
    const apiLocation = locationBlock(template, `= ${path}`);
    const apiErrorLocation = locationBlock(template, "@api_error");

    expect(apiLocation).toBeDefined();
    expect(apiLocation).toMatch(/limit_except POST\s*\{\s*deny all;\s*\}/);
    expect(apiLocation).toContain("client_max_body_size 8k;");
    expect(apiLocation?.match(/\bproxy_pass\s+/g)).toHaveLength(1);
    expect(apiLocation).toContain(`proxy_pass ${rpcTarget};`);
    expect(apiLocation).toContain("proxy_ssl_server_name on;");
    expect(apiLocation).toContain(`proxy_ssl_name ${projectHost};`);
    expect(apiLocation).toContain("proxy_ssl_verify on;");
    expect(apiLocation).toContain(
      "proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;",
    );
    expect(apiLocation).toContain("proxy_ssl_verify_depth 3;");
    expect(apiLocation).toContain(`proxy_set_header Host ${projectHost};`);
    expect(apiLocation).toContain(
      "proxy_set_header apikey ${SUPABASE_PUBLISHABLE_KEY};",
    );
    expect(apiLocation).toContain(
      'proxy_set_header Authorization "Bearer ${SUPABASE_PUBLISHABLE_KEY}";',
    );
    expect(apiLocation).toContain("proxy_set_header Content-Type application/json;");
    expect(apiLocation).toContain("proxy_set_header Accept application/json;");
    for (const header of strippedHeaders) {
      expect.soft(apiLocation).toContain(`proxy_set_header ${header} "";`);
    }
    expect(apiLocation).not.toMatch(
      /proxy_set_header\s+(?:apikey|Authorization)\s+\$http_/i,
    );
    expect(apiLocation).toContain("proxy_intercept_errors on;");
    expect(apiLocation).toMatch(/error_page [^;]+ =502 @api_error;/);
    expect(apiErrorLocation).toContain("internal;");
    expect(apiErrorLocation).toContain("default_type application/json;");
    expect(apiErrorLocation).toContain(`return 502 '{"error":"request failed"}';`);
    expect(csp).toContain("connect-src 'self';");
    expect(csp).not.toContain(projectHost);
  });

  test("keeps the hourly proxy identical to daily except for its RPC target", async () => {
    const template = await text("deploy/default.conf.template");
    const dailyLocation = locationBlock(template, "= /api/daily");
    const hourlyLocation = locationBlock(template, "= /api/hourly");
    const normalizeTarget = (block: string | undefined) =>
      block?.replace(/proxy_pass\s+[^;]+;/, "proxy_pass <PUBLIC_USAGE_RPC>;").trim();

    expect(dailyLocation).toBeDefined();
    expect(hourlyLocation).toBeDefined();
    expect(normalizeTarget(hourlyLocation)).toBe(normalizeTarget(dailyLocation));
  });

  test("keeps the static dashboard and response headers hardened", async () => {
    const template = await text("deploy/default.conf.template");
    const csp = template.match(/add_header Content-Security-Policy "([^"]+)"/)?.[1];

    expect(template).toMatch(/location = \/healthz/);
    expect(template).toContain('add_header Cache-Control "no-store" always;');
    expect(template).toContain('add_header X-Content-Type-Options "nosniff" always;');
    expect(template).toContain('add_header Referrer-Policy "no-referrer" always;');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(template).toContain("try_files $uri $uri/ /index.html;");
  });

  test.each(apiLocations)("masks every upstream error status for $path", async ({ path }) => {
    const template = await text("deploy/default.conf.template");
    const apiLocation = locationBlock(template, `= ${path}`);
    // Nginx reserves 499 for a client-closed request, so no response body exists to mask.
    const expectedErrorCodes = Array.from({ length: 300 }, (_, index) => index + 300).filter(
      (status) => status !== 499,
    );
    const genericErrorCodes = [
      ...(apiLocation ?? "").matchAll(/error_page\s+([^;]+?)\s+=502\s+@api_error;/g),
    ].flatMap((match) => match[1].trim().split(/\s+/).map(Number));

    expect(apiLocation).toBeDefined();
    expect.soft(genericErrorCodes).toHaveLength(expectedErrorCodes.length);
    expect.soft([...genericErrorCodes].sort((left, right) => left - right)).toEqual(
      expectedErrorCodes,
    );
    expect.soft(genericErrorCodes).not.toContain(499);
  });

  test("builds static assets without Supabase build credentials", async () => {
    const dockerfile = await text("Dockerfile");
    const compose = await text("docker-compose.yml");
    const runtimeStage = dockerfile.slice(dockerfile.indexOf("FROM nginx:1.29-alpine"));

    expect(dockerfile).toMatch(/FROM node:22-alpine AS build/);
    expect(dockerfile).not.toMatch(/\b(?:ARG|ENV)\s+VITE_SUPABASE/);
    expect(dockerfile).toMatch(/FROM nginx:1\.29-alpine/);
    expect(runtimeStage).toContain(
      "COPY deploy/default.conf.template /etc/nginx/templates/default.conf.template",
    );
    expect(runtimeStage).toContain(
      "COPY deploy/10-validate-env.sh /docker-entrypoint.d/10-validate-env.sh",
    );
    expect(runtimeStage).toContain(
      "ENV NGINX_ENVSUBST_FILTER=^SUPABASE_PUBLISHABLE_KEY$",
    );
    expect(runtimeStage).toContain("RUN chmod +x /docker-entrypoint.d/10-validate-env.sh");
    expect(runtimeStage).toMatch(
      /RUN rm -rf \/usr\/share\/nginx\/html\/\*[\s\S]*COPY --from=build \/app\/dist \/usr\/share\/nginx\/html/,
    );
    expect(runtimeStage.match(/COPY --from=build/g)).toHaveLength(1);

    expect(compose).toContain("container_name: cli-proxy-log-stats-dashboard");
    expect(compose).toContain("image: cli-proxy-log-stats-dashboard:local");
    expect(compose).toContain("build:\n      context: .");
    expect(compose).not.toMatch(/^\s+args:/m);
    expect(compose).toContain(
      "SUPABASE_PUBLISHABLE_KEY: ${VITE_SUPABASE_PUBLISHABLE_KEY:?VITE_SUPABASE_PUBLISHABLE_KEY is required}",
    );
    expect(compose).toMatch(/"80:80"/);
    expect(compose).toMatch(/restart: unless-stopped/);
    expect(compose).toContain("no-new-privileges:true");
    expect(compose).toMatch(/\/healthz/);
  });

  test("validates only public runtime keys without disclosing rejected values", async () => {
    const validator = await text("deploy/10-validate-env.sh");

    expect(validator).toMatch(/^#!\/bin\/sh\r?\nset -eu\r?\n/);
    expect(validator).toContain('key="${SUPABASE_PUBLISHABLE_KEY-}"');
    expect(validator).toMatch(/case "\$key" in\s+sb_publishable_\?\*\)/);
    expect(validator).toContain('suffix="${key#sb_publishable_}"');
    expect(validator).toMatch(/case "\$suffix" in\s+\*\[!A-Za-z0-9_-\]\*\)/);
    expect(validator).toMatch(/\*\)\s+invalid_config/);
    expect(validator.match(/invalid public runtime configuration/g)).toHaveLength(1);
    expect(validator).not.toMatch(/(?:echo|printf)[^\r\n]*(?:\$key|SUPABASE_PUBLISHABLE_KEY)/);
    expect(validator).not.toMatch(/sb_secret_|eyJ[A-Za-z0-9_-]*\./);
  });

  test("documents only the runtime publishable-key placeholder", async () => {
    const example = await text(".env.example");
    const activeLines = example
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"));

    expect(activeLines).toEqual([
      "VITE_SUPABASE_PUBLISHABLE_KEY=replace-with-publishable-key",
    ]);
    expect(example).not.toMatch(/VITE_SUPABASE_URL/i);
    expect(example).not.toMatch(
      /service[_-]?role|(?:database|db)[_-]?password|ingest[_-]?token|jwt[_-]?secret|secret[_-]?(?:key|value)/i,
    );
    expect(example).not.toMatch(/eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
  });

  test("explains the same-origin runtime security contract", async () => {
    const readme = await text("README.md");
    const prose = readme.replace(/\s+/g, " ");

    expect(prose).toMatch(/browser first calls the same-origin `\/api\/daily` endpoint/i);
    expect(prose).toMatch(
      /browser calls `\/api\/hourly` only when .* opens an archived hour/i,
    );
    expect(prose).toMatch(/browser receives no Supabase key/i);
    expect(prose).toMatch(
      /Nginx calls only the fixed `get_public_daily_usage` and `get_public_hourly_usage` public RPCs/i,
    );
    expect(prose).toMatch(/private tables remain protected by Row Level Security \(RLS\)/i);
    expect(prose).toMatch(/publishable key is runtime-only/i);
    expect(prose).toMatch(/absent from (?:the )?HTML and build history/i);

    expect(readme).not.toMatch(/VITE_SUPABASE_URL/i);
    expect(prose).not.toMatch(/frontend calls .*Supabase .*directly/i);
    expect(prose).not.toMatch(/browser calls .*Supabase .*directly/i);
  });

  test("documents Docker setup and exact API acceptance commands", async () => {
    const readme = await text("README.md");
    const dockerSection = readme.match(/## Docker runtime configuration\s+([\s\S]*?)(?=\n## )/)?.[1];
    const acceptanceSection = readme.match(/## API acceptance\s+([\s\S]*?)(?=\n## )/)?.[1];
    const quickStartCommands = dockerSection?.match(
      /Build, start, and check the container:\s*```bash\r?\n([\s\S]*?)```/,
    )?.[1];
    const expectedRequests = [
      {
        url: "http://127.0.0.1/api/daily",
        body: '{"p_from":"2026-01-01","p_to":"2026-01-31","p_search":"","p_page":1,"p_page_size":20}',
      },
      {
        url: "http://3.108.152.203:80/api/daily",
        body: '{"p_from":"2026-01-01","p_to":"2026-01-31","p_search":"","p_page":1,"p_page_size":20}',
      },
      {
        url: "http://127.0.0.1/api/hourly",
        body: '{"p_date":"2026-08-08","p_key_name":"运营一组"}',
      },
      {
        url: "http://3.108.152.203:80/api/hourly",
        body: '{"p_date":"2026-08-08","p_key_name":"运营一组"}',
      },
    ];

    expect(dockerSection).toBeDefined();
    expect(dockerSection).toMatch(/ignored `\.env` file/i);
    expect(dockerSection).toContain(
      "VITE_SUPABASE_PUBLISHABLE_KEY=replace-with-publishable-key",
    );
    expect(dockerSection).not.toMatch(/VITE_SUPABASE_URL/i);
    expect(dockerSection).not.toMatch(/build[- ]?args?/i);
    expect(quickStartCommands).toBeDefined();
    expect(commandLines(quickStartCommands)).toEqual([
      "set -euo pipefail",
      "docker compose config --quiet",
      "docker compose build --pull",
      "docker compose up -d --wait dashboard",
      "docker compose ps dashboard",
      "curl --fail --silent --show-error http://127.0.0.1/healthz",
    ]);

    expect(acceptanceSection).toBeDefined();
    const curlBlocks = [
      ...(acceptanceSection ?? "").matchAll(/```bash\r?\n([\s\S]*?)```/g),
    ].map((match) => match[1]);

    expect(curlBlocks).toHaveLength(expectedRequests.length);
    curlBlocks.forEach((commands, index) => {
      const request = expectedRequests[index];

      expect(commandLines(commands)).toEqual([
        "curl --fail --silent --show-error \\",
        "--request POST \\",
        "--header 'Content-Type: application/json' \\",
        `--data '${request.body}' \\`,
        request.url,
      ]);
      expect(commands).not.toMatch(/\b(?:apikey|authorization)\s*:/i);
      expect(commands).not.toMatch(/VITE_SUPABASE|SUPABASE_PUBLISHABLE_KEY/i);
      expect(commands).not.toMatch(/\$(?:\{[^}]+\}|[A-Za-z_][A-Za-z0-9_]*)/);
      expect(commands).not.toMatch(
        /sb_publishable_|sb_secret_|service[-_ ]?role|(?:database|db)[-_ ]?password|ingest[-_ ]?token|[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/i,
      );
    });
  });

  test("documents artifact-backed scoped EC2 update and rollback", async () => {
    const readme = await text("README.md");
    const prose = readme.replace(/\s+/g, " ");
    const updateCommands = readme.match(
      /Update an existing deployment with:\s*```bash\r?\n([\s\S]*?)```/,
    )?.[1];
    const rollbackCommands = readme.match(
      /Roll back using the saved image with:\s*```bash\r?\n([\s\S]*?)```/,
    )?.[1];
    expect(updateCommands).toBeDefined();
    expect(rollbackCommands).toBeDefined();
    expect(commandLines(updateCommands)).toEqual([
      "set -euo pipefail",
      "cd /home/ubuntu/cli-proxy-log-stats-dashboard",
      "dashboard_image_id=\"$(docker inspect --format '{{.Image}}' cli-proxy-log-stats-dashboard)\"",
      'docker image tag "$dashboard_image_id" cli-proxy-log-stats-dashboard:rollback',
      "git pull --ff-only",
      "docker compose build --pull",
      "docker compose up -d --wait dashboard",
      "docker compose ps dashboard",
      "curl --fail --silent --show-error http://127.0.0.1/healthz",
    ]);
    expect(commandLines(rollbackCommands)).toEqual([
      "set -euo pipefail",
      "cd /home/ubuntu/cli-proxy-log-stats-dashboard",
      "docker image tag cli-proxy-log-stats-dashboard:rollback cli-proxy-log-stats-dashboard:local",
      "docker compose up -d --no-build --force-recreate --wait dashboard",
      "docker compose ps dashboard",
      "curl --fail --silent --show-error http://127.0.0.1/healthz",
    ]);

    expect(readme).toContain("/home/ubuntu/cli-proxy-log-stats-dashboard");
    expect(readme).toContain("http://3.108.152.203:80/");
    expect(prose).toMatch(/update an existing deployment/i);
    expect(prose).toMatch(/roll back using the saved image/i);
    expect(prose).toMatch(
      /do not modify, stop, or recreate .*`\/home\/ubuntu\/CLIProxyAPI`.*containers/i,
    );
  });

  test("removes the parent-repository Edge build", async () => {
    const packageJson = JSON.parse(await text("package.json")) as { scripts: Record<string, string> };
    expect(packageJson.scripts).not.toHaveProperty("build:edge");
    await expect(access(resolve(process.cwd(), "scripts/generate-edge.mjs"))).rejects.toThrow();
    await expect(access(resolve(process.cwd(), "scripts/edge-module.mjs"))).rejects.toThrow();
  });
});
