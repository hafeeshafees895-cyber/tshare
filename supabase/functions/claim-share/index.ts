import { admin, clientIp } from "../_shared/supabase.ts";
import { fail, handleError, HttpError, ok, preflight, readJson, requirePost } from "../_shared/http.ts";
import { hashIp, isValidCode, normalizeCode } from "../_shared/codes.ts";
import { verifyPassword } from "../_shared/crypto.ts";
import { enforceClaimLimit, recordClaimAttempt } from "../_shared/rate-limit.ts";
import { toShareDto } from "../_shared/share-dto.ts";

const BUCKET = "share-files";
const SIGNED_URL_SECONDS = 300;

Deno.serve(async (req) => {
  const options = preflight(req);
  if (options) return options;

  try {
    requirePost(req);
    const body = await readJson(req);
    const code = normalizeCode(body.code);
    const ipHash = await hashIp(clientIp(req));

    if (!isValidCode(code)) {
      await recordClaimAttempt(admin, ipHash, code, "invalid_format");
      return jsonClaimError(400, "INVALID_CODE", "That key doesn’t look right. Use 4 or 6 characters.");
    }

    await enforceClaimLimit(admin, ipHash);

    const { data: row, error } = await admin
      .from("shares")
      .select("*")
      .eq("code", code)
      .maybeSingle();

    if (error) {
      console.error("[TShare] Claim lookup failed:", error);
      throw new Error("Could not read the share.");
    }
    if (!row) {
      await recordClaimAttempt(admin, ipHash, code, "not_found");
      return jsonClaimError(404, "INVALID_CODE", "That key didn’t open anything. Check the code and try again.");
    }
    if (row.ready === false) {
      await recordClaimAttempt(admin, ipHash, code, "not_ready");
      return jsonClaimError(409, "NOT_READY", "The sender is still finishing the upload. Try again in a few seconds.");
    }
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
      await recordClaimAttempt(admin, ipHash, code, "expired");
      return jsonClaimError(410, "EXPIRED", "This share has expired.");
    }
    if (row.one_time && row.claimed_at) {
      await recordClaimAttempt(admin, ipHash, code, "already_claimed");
      return jsonClaimError(410, "ALREADY_CLAIMED", "This one-time share has already been opened.");
    }

    if (row.has_password) {
      const password = String(body.password ?? "");
      if (!password) {
        await recordClaimAttempt(admin, ipHash, code, "password_required");
        return jsonClaimError(401, "PASSWORD_REQUIRED", "This share is password protected.");
      }
      const valid = await verifyPassword(password, row.password_hash);
      if (!valid) {
        await recordClaimAttempt(admin, ipHash, code, "password_invalid");
        return jsonClaimError(401, "PASSWORD_INVALID", "That password didn’t match.");
      }
    }

    // Atomic consumption: only one concurrent request can move a one-time
    // share from unclaimed to claimed.
    if (row.one_time) {
      const now = new Date().toISOString();
      const { data: consumed, error: consumeError } = await admin
        .from("shares")
        .update({ claimed_at: now, claim_count: Number(row.claim_count || 0) + 1 })
        .eq("id", row.id)
        .eq("ready", true)
        .is("claimed_at", null)
        .select("*")
        .maybeSingle();
      if (consumeError) {
        console.error("[TShare] One-time consume failed:", consumeError);
        throw new Error("Could not consume the share.");
      }
      if (!consumed) {
        await recordClaimAttempt(admin, ipHash, code, "already_claimed");
        return jsonClaimError(410, "ALREADY_CLAIMED", "This one-time share has already been opened.");
      }
      Object.assign(row, consumed);
    } else {
      await admin
        .from("shares")
        .update({ claim_count: Number(row.claim_count || 0) + 1 })
        .eq("id", row.id);
    }

    const dto = toShareDto(row);

    if (row.type !== "text" && row.file_path) {
      const signed = await admin.storage
        .from(BUCKET)
        .createSignedUrl(row.file_path, SIGNED_URL_SECONDS);
      if (signed.error || !signed.data?.signedUrl) {
        console.error("[TShare] Signed download failed:", signed.error);
        throw new HttpError(500, "DOWNLOAD_UNAVAILABLE", "The file could not be prepared for download.");
      }

      const download = await admin.storage
        .from(BUCKET)
        .createSignedUrl(row.file_path, SIGNED_URL_SECONDS, {
          download: row.file_name || "tshare-download",
        });

      const file = dto.file as Record<string, unknown>;
      file.downloadUrl = (download.data?.signedUrl || signed.data.signedUrl);
      if (row.type === "image") file.previewUrl = signed.data.signedUrl;
      dto.file = file;
      dto.downloadUrl = file.downloadUrl;
      dto.signedUrlExpiresIn = SIGNED_URL_SECONDS;
    }

    await recordClaimAttempt(admin, ipHash, code, row.one_time ? "claimed_once" : "claimed");
    return ok({ share: dto });
  } catch (error) {
    return handleError(error);
  }
});

function jsonClaimError(status: number, code: string, message: string): Response {
  return fail(status, code, message);
}
