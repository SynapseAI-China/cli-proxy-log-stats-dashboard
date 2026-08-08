import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

async function text(path: string): Promise<string> {
  return readFile(resolve(process.cwd(), path), "utf8");
}

describe("standalone Docker deployment", () => {
  test("builds with public Vite variables and serves through Nginx", async () => {
    const dockerfile = await text("Dockerfile");
    const compose = await text("docker-compose.yml");
    const nginx = await text("deploy/nginx.conf");
    const keyValidation =
      "RUN node -e 'const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? \"\"; if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) { console.error(\"invalid public build configuration\"); process.exit(1); }'";
    const keyValidationIndex = dockerfile.indexOf(keyValidation);

    expect(dockerfile).toMatch(/FROM node:22-alpine AS build/);
    expect(dockerfile).toMatch(/ARG VITE_SUPABASE_URL/);
    expect(dockerfile).toMatch(/ARG VITE_SUPABASE_PUBLISHABLE_KEY/);
    expect(dockerfile).toContain(
      'RUN test "$VITE_SUPABASE_URL" = "https://ldhknedocspavyunogwt.supabase.co"',
    );
    expect.soft(keyValidationIndex).toBeGreaterThan(-1);
    expect.soft(keyValidationIndex).toBeLessThan(dockerfile.indexOf("RUN npm run build"));
    expect.soft(dockerfile).not.toMatch(/RUN[^\r\n]*\$VITE_SUPABASE_PUBLISHABLE_KEY/);
    expect(dockerfile).toMatch(/FROM nginx:1\.29-alpine/);
    expect.soft(dockerfile).toMatch(
      /FROM nginx:1\.29-alpine[\s\S]*RUN rm -rf \/usr\/share\/nginx\/html\/\*[\s\S]*COPY --from=build \/app\/dist \/usr\/share\/nginx\/html/,
    );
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
    await expect(access(resolve(process.cwd(), "scripts/generate-edge.mjs"))).rejects.toThrow();
    await expect(access(resolve(process.cwd(), "scripts/edge-module.mjs"))).rejects.toThrow();
  });
});
