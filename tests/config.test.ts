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
    let thrown: unknown;
    try {
      parseSupabaseConfig(input);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe("dashboard configuration unavailable");
  });
});
