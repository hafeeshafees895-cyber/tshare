import { createClient, type SupabaseClient, type User } from "https://esm.sh/@supabase/supabase-js@2";
import { HttpError } from "./http.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error("[TShare] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set.");
}

export const admin: SupabaseClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  global: {
    headers: { "X-Client-Info": "tshare-edge/1.0" },
  },
});

export function serviceKey(): string {
  return SERVICE_ROLE_KEY;
}

export async function getUser(req: Request): Promise<User | null> {
  const header = req.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

export async function requireUser(req: Request): Promise<User> {
  const user = await getUser(req);
  if (!user) {
    throw new HttpError(401, "AUTH_REQUIRED", "Sign in to use this endpoint.");
  }
  return user;
}

export async function getProfileName(user: User): Promise<string> {
  const { data } = await admin
    .from("profiles")
    .select("display_name")
    .eq("id", user.id)
    .maybeSingle();
  const name = (data?.display_name as string | undefined) ||
    (user.user_metadata?.display_name as string | undefined) ||
    (user.email ? user.email.split("@")[0] : "A TShare member");
  return String(name).slice(0, 40) || "A TShare member";
}

export function clientIp(req: Request): string {
  const candidates = [
    req.headers.get("cf-connecting-ip"),
    req.headers.get("x-real-ip"),
    req.headers.get("x-forwarded-for"),
  ];
  for (const value of candidates) {
    if (!value) continue;
    const first = value.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}
