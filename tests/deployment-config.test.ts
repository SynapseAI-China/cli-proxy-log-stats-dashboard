import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

async function text(path: string): Promise<string> {
  return readFile(resolve(process.cwd(), path), "utf8");
}

describe("standalone Docker deployment", () => {
  test("proxies only the daily RPC through the Nginx origin", async () => {
    await expect(
      access(resolve(process.cwd(), "deploy/default.conf.template")),
    ).resolves.toBeUndefined();
    await expect(access(resolve(process.cwd(), "deploy/nginx.conf"))).rejects.toThrow();

    const template = await text("deploy/default.conf.template");
    const projectHost = "ldhknedocspavyunogwt.supabase.co";
    const rpcTarget = `https://${projectHost}/rest/v1/rpc/get_public_daily_usage`;
    const csp = template.match(/add_header Content-Security-Policy "([^"]+)"/)?.[1];
    const apiErrorLocation = template.match(/location @api_error\s*\{([\s\S]*?)\}/)?.[1];

    expect(template.match(/location = \/api\/daily\s*\{/g)).toHaveLength(1);
    expect(template).toContain("limit_except POST");
    expect(template).toContain("client_max_body_size 8k;");
    expect(template.match(/\bproxy_pass\s+/g)).toHaveLength(1);
    expect(template).toContain(`proxy_pass ${rpcTarget};`);
    expect(template).toContain("proxy_ssl_server_name on;");
    expect(template).toContain(`proxy_ssl_name ${projectHost};`);
    expect(template).toContain("proxy_ssl_verify on;");
    expect(template).toContain(
      "proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;",
    );
    expect(template).toContain("proxy_ssl_verify_depth 3;");
    expect(template).toContain(`proxy_set_header Host ${projectHost};`);
    expect(template).toContain(
      "proxy_set_header apikey ${SUPABASE_PUBLISHABLE_KEY};",
    );
    expect(template).toContain(
      'proxy_set_header Authorization "Bearer ${SUPABASE_PUBLISHABLE_KEY}";',
    );
    expect(template).toContain('proxy_set_header Range "";');
    expect(template).toContain('proxy_set_header If-Range "";');
    expect(template).not.toMatch(/proxy_set_header\s+(?:apikey|Authorization)\s+\$http_/i);
    expect(template).toContain("proxy_intercept_errors on;");
    expect(template).toMatch(/error_page [^;]+ =502 @api_error;/);
    expect(apiErrorLocation).toContain("internal;");
    expect(apiErrorLocation).toContain("default_type application/json;");
    expect(template).toContain(`return 502 '{"error":"request failed"}';`);
    expect(csp).toContain("connect-src 'self';");
    expect(csp).not.toContain(projectHost);

    expect(template).toMatch(/location = \/healthz/);
    expect(template).toContain('add_header Cache-Control "no-store" always;');
    expect(template).toContain('add_header X-Content-Type-Options "nosniff" always;');
    expect(template).toContain('add_header Referrer-Policy "no-referrer" always;');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(template).toContain("try_files $uri $uri/ /index.html;");
  });

  test("masks all upstream control headers and error statuses", async () => {
    const template = await text("deploy/default.conf.template");
    // Nginx reserves 499 for a client-closed request, so no response body exists to mask.
    const expectedErrorCodes = Array.from({ length: 300 }, (_, index) => index + 300).filter(
      (status) => status !== 499,
    );
    const genericErrorCodes = [
      ...template.matchAll(/error_page\s+([^;]+?)\s+=502\s+@api_error;/g),
    ].flatMap((match) => match[1].trim().split(/\s+/).map(Number));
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
    ];

    expect.soft(genericErrorCodes).toHaveLength(expectedErrorCodes.length);
    expect.soft([...genericErrorCodes].sort((left, right) => left - right)).toEqual(
      expectedErrorCodes,
    );
    expect.soft(genericErrorCodes).not.toContain(499);
    for (const header of strippedHeaders) {
      expect.soft(template).toContain(`proxy_set_header ${header} "";`);
    }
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

    expect(prose).toMatch(/browser calls the same-origin `\/api\/daily` endpoint/i);
    expect(prose).toMatch(/browser receives no Supabase key/i);
    expect(prose).toMatch(
      /Nginx calls only the fixed `get_public_daily_usage` public RPC/i,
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
    const expectedBody = {
      p_from: "2026-01-01",
      p_to: "2026-01-31",
      p_search: "",
      p_page: 1,
      p_page_size: 5,
    };
    const expectedURLs = [
      "http://127.0.0.1/api/daily",
      "http://3.108.152.203:80/api/daily",
    ];

    expect(dockerSection).toBeDefined();
    expect(dockerSection).toMatch(/ignored `\.env` file/i);
    expect(dockerSection).toContain(
      "VITE_SUPABASE_PUBLISHABLE_KEY=replace-with-publishable-key",
    );
    expect(dockerSection).not.toMatch(/VITE_SUPABASE_URL/i);
    expect(dockerSection).not.toMatch(/build[- ]?args?/i);
    expect(dockerSection).toContain("docker compose build --pull");
    expect(dockerSection).toContain("docker compose up -d");
    expect(dockerSection).toMatch(/curl[^\n]*http:\/\/127\.0\.0\.1\/healthz/);

    expect(acceptanceSection).toBeDefined();
    const curlBlocks = [
      ...(acceptanceSection ?? "").matchAll(/```bash\r?\n([\s\S]*?)```/g),
    ].map((match) => match[1]);

    expect(curlBlocks).toHaveLength(expectedURLs.length);
    curlBlocks.forEach((commands, index) => {
      const requestBody = commands.match(/--data '([^'\r\n]+)'/)?.[1];

      expect(commands).toContain("--request POST");
      expect(commands).toContain("--header 'Content-Type: application/json'");
      expect(commands).toContain(expectedURLs[index]);
      expect(requestBody).toBeDefined();
      expect(JSON.parse(requestBody ?? "{}")).toEqual(expectedBody);
      expect(commands).not.toMatch(/--header\s+['"]?(?:apikey|authorization)\b/i);
      expect(commands).not.toMatch(/VITE_SUPABASE|SUPABASE_PUBLISHABLE_KEY/i);
      expect(commands).not.toMatch(/\$(?:\{[^}]+\}|[A-Za-z_][A-Za-z0-9_]*)/);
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
    const inspectCommand =
      "dashboard_image_id=\"$(docker inspect --format '{{.Image}}' cli-proxy-log-stats-dashboard)\"";
    const backupCommand =
      'docker image tag "$dashboard_image_id" cli-proxy-log-stats-dashboard:rollback';
    const restoreTagCommand =
      "docker image tag cli-proxy-log-stats-dashboard:rollback cli-proxy-log-stats-dashboard:local";
    const rollbackUpCommand =
      "docker compose up -d --no-build --force-recreate --wait dashboard";

    expect(updateCommands).toBeDefined();
    expect(rollbackCommands).toBeDefined();

    const updateLines = (updateCommands ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const rollbackLines = (rollbackCommands ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const inspectIndex = updateLines.indexOf(inspectCommand);
    const backupIndex = updateLines.indexOf(backupCommand);
    const pullIndex = updateLines.indexOf("git pull --ff-only");

    expect(inspectIndex).toBeGreaterThanOrEqual(0);
    expect(backupIndex).toBe(inspectIndex + 1);
    expect(pullIndex).toBeGreaterThan(backupIndex);
    expect(updateLines).toContain("docker compose build --pull");
    expect(updateLines.filter((line) => line.startsWith("docker compose up "))).toEqual([
      "docker compose up -d --wait dashboard",
    ]);

    expect(rollbackLines).toContain(restoreTagCommand);
    expect(rollbackLines.filter((line) => line.startsWith("docker compose up "))).toEqual([
      rollbackUpCommand,
    ]);
    expect(rollbackCommands).not.toMatch(/\bdocker\s+(?:compose\s+)?(?:build|pull)\b|--pull/i);
    expect(rollbackCommands).not.toMatch(/\bgit\s+(?:reset|clean|switch|checkout)\b/i);

    const deploymentCommands = `${updateCommands ?? ""}\n${rollbackCommands ?? ""}`;
    expect(deploymentCommands).not.toMatch(/docker compose down/i);
    expect(deploymentCommands).not.toMatch(/cd\s+\/home\/ubuntu\/CLIProxyAPI(?:\/|\s|$)/i);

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
