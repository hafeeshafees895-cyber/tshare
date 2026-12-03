import { admin, requireUser } from "../_shared/supabase.ts";
import { handleError, HttpError, ok, preflight, readJson, requirePost } from "../_shared/http.ts";
import { isValidCode, normalizeCode } from "../_shared/codes.ts";
import { secureEqual } from "../_shared/crypto.ts";

const PREMIUM_DAYS = 30;
const PREMIUM_AMOUNT_CENTS = 299;

interface CustomCodeRow {
  user_id: string;
  code: string;
  active_until: string;
  created_at?: string;
  updated_at?: string;
}

Deno.serve(async (req) => {
  const options = preflight(req);
  if (options) return options;

  try {
    requirePost(req);
    const body = await readJson(req);

    if (body.action === "webhook") {
      return await handleWebhook(req, body);
    }

    const user = await requireUser(req);
    const action = String(body.action || "claim");

    if (!["claim", "purchase", "change", "renew"].includes(action)) {
      throw new HttpError(400, "INVALID_ACTION", "Unknown premium action.");
    }

    if (action === "renew") return await renewPremium(user.id, user.email || "");
    return await claimPremium(user.id, user.email || "", action, body);
  } catch (error) {
    return handleError(error);
  }
});

async function claimPremium(
  userId: string,
  email: string,
  action: string,
  body: Record<string, unknown>,
): Promise<Response> {
  const code = normalizeCode(body.code);
  if (!isValidCode(code)) {
    throw new HttpError(400, "INVALID_CODE", "Custom keys must be exactly 4 or 6 characters.");
  }

  const { data: existing, error: existingError } = await admin
    .from("custom_codes")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (existingError) throw new Error("Could not read the current custom key.");

  if (
    action === "change" &&
    (!existing || new Date(existing.active_until).getTime() <= Date.now())
  ) {
    throw new HttpError(404, "NO_PREMIUM", "Claim or renew an active premium key before changing it.");
  }

  const taken = await codeTakenByAnother(code, userId);
  if (taken) throw new HttpError(409, "CODE_TAKEN", "That custom key is already reserved. Try another.");

  const now = Date.now();
  const activeUntil = action === "change" && existing
    ? existing.active_until
    : new Date(Math.max(now, existing ? new Date(existing.active_until).getTime() : 0) + PREMIUM_DAYS * 86400000).toISOString();

  const { data, error } = await admin
    .from("custom_codes")
    .upsert(
      {
        user_id: userId,
        code,
        active_until: activeUntil,
      },
      { onConflict: "user_id" },
    )
    .select("*")
    .single();

  if (error) {
    if (/23505|duplicate|already reserved/i.test(error.message)) {
      throw new HttpError(409, "CODE_TAKEN", "That custom key is already reserved. Try another.");
    }
    throw error;
  }

  const displayName = await getName(userId, email);
  await recordPurchase({
    userId,
    displayName,
    code,
    plan: action === "change" ? "Premium key change" : "Premium 30-day key",
    amountCents: action === "change" ? 0 : PREMIUM_AMOUNT_CENTS,
    provider: "simulated",
    eventId: null,
  });

  return ok({
    customCode: toCustomDto(data as CustomCodeRow),
    purchase: {
      simulated: true,
      amountCents: action === "change" ? 0 : PREMIUM_AMOUNT_CENTS,
      days: PREMIUM_DAYS,
    },
  });
}

async function renewPremium(userId: string, email: string): Promise<Response> {
  const { data: existing, error } = await admin
    .from("custom_codes")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Could not read the current custom key.");
  if (!existing) {
    throw new HttpError(404, "NO_PREMIUM", "Claim a premium key before renewing it.");
  }

  const base = Math.max(Date.now(), new Date(existing.active_until).getTime());
  const activeUntil = new Date(base + PREMIUM_DAYS * 86400000).toISOString();

  const { data, error: updateError } = await admin
    .from("custom_codes")
    .update({ active_until: activeUntil })
    .eq("user_id", userId)
    .select("*")
    .single();
  if (updateError) throw updateError;

  const displayName = await getName(userId, email);
  await recordPurchase({
    userId,
    displayName,
    code: existing.code,
    plan: "Premium 30-day renewal",
    amountCents: PREMIUM_AMOUNT_CENTS,
    provider: "simulated",
    eventId: null,
  });

  return ok({
    customCode: toCustomDto(data as CustomCodeRow),
    purchase: { simulated: true, amountCents: PREMIUM_AMOUNT_CENTS, days: PREMIUM_DAYS },
  });
}

/**
 * Webhook-ready path for a real payment provider. Enable by setting
 * PREMIUM_WEBHOOK_SECRET and POSTing:
 *   { action:"webhook", user_id, code, days, event_id, display_name }
 * with an `x-webhook-secret` header. Verify the provider's signature before
 * exposing this path publicly.
 */
async function handleWebhook(req: Request, body: Record<string, unknown>): Promise<Response> {
  const secret = Deno.env.get("PREMIUM_WEBHOOK_SECRET") || "";
  const provided = req.headers.get("x-webhook-secret") || "";
  if (!secret) {
    throw new HttpError(503, "WEBHOOK_DISABLED", "Set PREMIUM_WEBHOOK_SECRET before using the webhook.");
  }
  if (!secureEqual(secret, provided)) {
    throw new HttpError(401, "WEBHOOK_UNAUTHORIZED", "Invalid webhook secret.");
  }

  const userId = String(body.user_id || "");
  const code = normalizeCode(body.code);
  const days = Math.min(365, Math.max(1, Number(body.days) || PREMIUM_DAYS));
  const eventId = body.event_id ? String(body.event_id).slice(0, 200) : null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    throw new HttpError(400, "INVALID_USER", "A valid user_id is required.");
  }
  if (!isValidCode(code)) {
    throw new HttpError(400, "INVALID_CODE", "A valid custom code is required.");
  }

  const { data: userData, error: userError } = await admin.auth.admin.getUserById(userId);
  if (userError || !userData?.user) {
    throw new HttpError(404, "USER_NOT_FOUND", "That user does not exist.");
  }

  const { data: existing } = await admin
    .from("custom_codes")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  const base = Math.max(Date.now(), existing ? new Date(existing.active_until).getTime() : 0);
  const activeUntil = new Date(base + days * 86400000).toISOString();

  const { data, error } = await admin
    .from("custom_codes")
    .upsert({ user_id: userId, code, active_until: activeUntil }, { onConflict: "user_id" })
    .select("*")
    .single();
  if (error) {
    if (/23505|duplicate|already reserved/i.test(error.message)) {
      throw new HttpError(409, "CODE_TAKEN", "That custom key is already reserved.");
    }
    throw error;
  }

  const displayName = body.display_name
    ? String(body.display_name).slice(0, 40)
    : await getName(userId, userData.user.email || "");

  const purchase = await recordPurchase({
    userId,
    displayName,
    code,
    plan: `Premium ${days}-day webhook grant`,
    amountCents: Number(body.amount_cents) || 0,
    provider: String(body.provider || "webhook").slice(0, 40),
    eventId,
  });

  return ok({
    customCode: toCustomDto(data as CustomCodeRow),
    purchase,
    duplicate: purchase.duplicate,
  });
}

async function codeTakenByAnother(code: string, userId: string): Promise<boolean> {
  const [customs, shares, dropboxes] = await Promise.all([
    admin.from("custom_codes").select("user_id").eq("code", code),
    admin.from("shares").select("owner_id").eq("code", code),
    admin.from("dropboxes").select("id").eq("code", code),
  ]);
  if (customs.error || shares.error || dropboxes.error) {
    throw new Error("Could not check code availability.");
  }
  if ((dropboxes.data || []).length > 0) return true;
  if ((customs.data || []).some((row) => row.user_id !== userId)) return true;
  if ((shares.data || []).some((row) => row.owner_id !== userId)) return true;
  return false;
}

async function getName(userId: string, email: string): Promise<string> {
  const { data } = await admin
    .from("profiles")
    .select("display_name")
    .eq("id", userId)
    .maybeSingle();
  return String(data?.display_name || email.split("@")[0] || "A TShare member").slice(0, 40);
}

async function recordPurchase(input: {
  userId: string;
  displayName: string;
  code: string;
  plan: string;
  amountCents: number;
  provider: string;
  eventId: string | null;
}): Promise<{ duplicate: boolean }> {
  const { error } = await admin.from("purchase_events").insert({
    user_id: input.userId,
    display_name: input.displayName,
    code_hint: input.code,
    plan: input.plan,
    amount_cents: Math.max(0, Math.round(input.amountCents)),
    provider: input.provider,
    provider_event_id: input.eventId,
  });
  if (error) {
    if (input.eventId && /23505|duplicate/i.test(error.message)) {
      return { duplicate: true };
    }
    console.warn("[TShare] Purchase event could not be recorded:", error);
  }
  return { duplicate: false };
}

function toCustomDto(row: CustomCodeRow) {
  return {
    code: row.code,
    activeUntil: row.active_until,
    active_until: row.active_until,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}
