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
