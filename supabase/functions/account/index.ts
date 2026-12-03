import { admin, requireUser } from "../_shared/supabase.ts";
import { handleError, HttpError, ok, preflight, readJson, requirePost } from "../_shared/http.ts";
import { codeIsFree, isValidCode, normalizeCode, sanitizeText } from "../_shared/codes.ts";

const BUCKET = "share-files";

Deno.serve(async (req) => {
  const options = preflight(req);
  if (options) return options;

  try {
    requirePost(req);
    const user = await requireUser(req);
    const body = await readJson(req);
    const action = String(body.action || "");

    if (action === "createDropbox") return await createDropbox(user.id, body);
    if (action === "deleteAccount") return await deleteAccount(user.id, body);

    throw new HttpError(400, "INVALID_ACTION", "Unknown account action.");
  } catch (error) {
    return handleError(error);
  }
});

async function createDropbox(userId: string, body: Record<string, unknown>): Promise<Response> {
  const name = sanitizeText(body.name, 60);
  const code = normalizeCode(body.code);

  if (name.length < 2) {
    throw new HttpError(400, "INVALID_NAME", "Give the dropbox a name with at least 2 characters.");
  }
  if (!isValidCode(code)) {
    throw new HttpError(400, "INVALID_CODE", "Dropbox codes must be exactly 4 or 6 characters.");
  }

  const { count, error: countError } = await admin
    .from("dropboxes")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", userId);
  if (countError) throw new Error("Could not count dropboxes.");
  if ((count || 0) >= 25) {
    throw new HttpError(409, "DROPBOX_LIMIT", "You already have 25 dropboxes. Delete one before creating another.");
  }

  if (!(await codeIsFree(admin, code))) {
    throw new HttpError(409, "CODE_TAKEN", "That code is already in use. Choose another.");
  }

  const { data, error } = await admin
    .from("dropboxes")
    .insert({ owner_id: userId, name, code })
    .select("id, code, name, active, created_at, expires_at")
    .single();

  if (error) {
    if (/23505|duplicate|already reserved/i.test(error.message)) {
      throw new HttpError(409, "CODE_TAKEN", "That code is already in use. Choose another.");
    }
    throw error;
  }

  return ok({ dropbox: data });
}

async function deleteAccount(userId: string, body: Record<string, unknown>): Promise<Response> {
  if (String(body.confirm || "").toUpperCase() !== "DELETE") {
    throw new HttpError(400, "CONFIRM_REQUIRED", "Type DELETE to confirm account deletion.");
  }

  const { data: shares, error: shareError } = await admin
    .from("shares")
    .select("id, file_path")
    .eq("owner_id", userId);
  if (shareError) throw new Error("Could not read your files before deletion.");

  const paths = (shares || [])
    .map((row) => row.file_path)
    .filter((path): path is string => typeof path === "string" && path.length > 0);

  // Hard-deletes the auth user first. ON DELETE CASCADE removes the profile,
  // shares, dropboxes, custom code and purchase events. Share deletes enqueue
  // storage paths, so a failed account deletion never removes files first.
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) {
    console.error("[TShare] Account deletion failed:", error);
    throw new HttpError(500, "DELETE_FAILED", "The account could not be deleted. Contact support.");
  }

  if (paths.length) {
    const queue = paths.map((path) => ({
      bucket_id: BUCKET,
      object_path: path,
      reason: "account-deleted",
      processed_at: null,
      attempts: 0,
    }));
    await admin.from("storage_cleanup").upsert(queue, {
      onConflict: "bucket_id,object_path",
      ignoreDuplicates: true,
    });

    // Best-effort immediate deletion. The queue remains as a safety net and
    // is drained by cleanup-expired.
    for (let index = 0; index < paths.length; index += 100) {
      const batch = paths.slice(index, index + 100);
      const { error: removeError } = await admin.storage.from(BUCKET).remove(batch);
      if (removeError) {
        console.warn("[TShare] Immediate file purge failed; queued for cleanup:", removeError);
        break;
      }
      await admin
        .from("storage_cleanup")
        .update({ processed_at: new Date().toISOString(), attempts: 1 })
        .in("object_path", batch);
    }
  }

  return ok({ deleted: true });
}
