import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { HttpError } from "./http.ts";

const CLAIM_WINDOW_MS = 10 * 60 * 1000;
const CLAIM_LIMIT = 30;

export async function enforceClaimLimit(admin: SupabaseClient, ipHash: string): Promise<void> {
  const since = new Date(Date.now() - CLAIM_WINDOW_MS).toISOString();
  const { count, error } = await admin
    .from("claim_attempts")
    .select("id", { count: "exact", head: true })
    .eq("ip_hash", ipHash)
    .gte("created_at", since);

  if (error) {
    console.error("[TShare] Claim rate check failed:", error);
    return;
  }
  if ((count || 0) >= CLAIM_LIMIT) {
    throw new HttpError(
      429,
      "RATE_LIMITED",
      "Too many key attempts from this connection. Try again in a few minutes.",
      { retry_after: Math.ceil(CLAIM_WINDOW_MS / 1000) },
    );
  }
}

export async function recordClaimAttempt(
  admin: SupabaseClient,
  ipHash: string,
  code: string,
  outcome: string,
): Promise<void> {
  try {
    await admin.from("claim_attempts").insert({
      ip_hash: ipHash,
      code: code.slice(0, 12),
      outcome: outcome.slice(0, 40),
    });
  } catch (error) {
    console.warn("[TShare] Could not record claim attempt:", error);
  }
}

export async function enforceCreationLimit(
  admin: SupabaseClient,
  ipHash: string,
  userId: string | null,
  anonymous = false,
): Promise<void> {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const ipQuery = admin
    .from("share_creation_attempts")
    .select("id", { count: "exact", head: true })
    .eq("ip_hash", ipHash)
    .gte("created_at", since);
  const { count: ipCount, error: ipError } = await ipQuery;
  const ipLimit = anonymous ? 12 : 40;

  if (ipError) {
    console.error("[TShare] Creation rate check failed:", ipError);
  } else if ((ipCount || 0) >= ipLimit) {
    throw new HttpError(
      429,
      "RATE_LIMITED",
      anonymous
        ? "Too many guest shares from this connection. Sign in for a higher limit or try again later."
        : "Too many shares from this connection. Try again later.",
      { retry_after: 3600 },
    );
  }

  if (userId) {
    const { count, error } = await admin
      .from("share_creation_attempts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", since);
    if (error) {
      console.error("[TShare] Creation user rate check failed:", error);
    } else if ((count || 0) >= 60) {
      throw new HttpError(429, "RATE_LIMITED", "You have created a lot of shares this hour. Try again later.", {
        retry_after: 3600,
      });
    }
  }
}

export async function recordCreationAttempt(
  admin: SupabaseClient,
  ipHash: string,
  userId: string | null,
  outcome: string,
): Promise<void> {
  try {
    await admin.from("share_creation_attempts").insert({
      ip_hash: ipHash,
      user_id: userId,
      outcome: outcome.slice(0, 40),
    });
  } catch (error) {
    console.warn("[TShare] Could not record creation attempt:", error);
  }
}
