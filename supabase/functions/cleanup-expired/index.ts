import { admin } from "../_shared/supabase.ts";
import { handleError, HttpError, ok, preflight, requirePost } from "../_shared/http.ts";
import { secureEqual } from "../_shared/crypto.ts";

const BUCKET = "share-files";

Deno.serve(async (req) => {
  const options = preflight(req);
  if (options) return options;

  try {
    requirePost(req);
    authorize(req);

    const { data: removed, error: cleanupError } = await admin.rpc("cleanup_expired_shares");
    if (cleanupError) {
      console.error("[TShare] SQL cleanup failed:", cleanupError);
      throw new HttpError(500, "CLEANUP_FAILED", "The expired-share cleanup did not run.");
    }

    const drained = await drainStorageQueue();
    return ok({
      removedShares: Number(removed || 0),
      ...drained,
    });
  } catch (error) {
    return handleError(error);
  }
});

function authorize(req: Request): void {
  const expected = Deno.env.get("CLEANUP_SECRET") || "";
  if (!expected) {
    throw new HttpError(
      503,
      "CLEANUP_DISABLED",
      "Set CLEANUP_SECRET in the Edge Function secrets before enabling the cleaner.",
    );
  }
  const header = req.headers.get("x-cleanup-secret") || "";
  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!secureEqual(expected, header) && !secureEqual(expected, bearer)) {
    throw new HttpError(401, "CLEANUP_UNAUTHORIZED", "Invalid cleanup secret.");
  }
}

async function drainStorageQueue() {
  const { data: queue, error } = await admin
    .from("storage_cleanup")
    .select("id, bucket_id, object_path, attempts")
    .is("processed_at", null)
    .order("created_at", { ascending: true })
    .limit(1000);

  if (error) {
    console.warn("[TShare] Could not read storage cleanup queue:", error);
    return { removedObjects: 0, failedObjects: 0 };
  }
  if (!queue || !queue.length) return { removedObjects: 0, failedObjects: 0 };

  let removedObjects = 0;
  let failedObjects = 0;

  const byBucket = new Map<string, Array<{ id: number; object_path: string; attempts: number }>>();
  for (const row of queue) {
    const bucket = String(row.bucket_id || BUCKET);
    if (!byBucket.has(bucket)) byBucket.set(bucket, []);
    byBucket.get(bucket)!.push({
      id: Number(row.id),
      object_path: String(row.object_path),
      attempts: Number(row.attempts || 0),
    });
  }

  for (const [bucket, rows] of byBucket) {
    for (let index = 0; index < rows.length; index += 100) {
      const batch = rows.slice(index, index + 100);
      const paths = batch.map((row) => row.object_path);
      const { error: removeError } = await admin.storage.from(bucket).remove(paths);
      if (removeError) {
        console.warn(`[TShare] Could not remove ${paths.length} object(s) from ${bucket}:`, removeError);
        failedObjects += batch.length;
        for (const row of batch) {
          await admin
            .from("storage_cleanup")
            .update({ attempts: row.attempts + 1 })
            .eq("id", row.id);
        }
        continue;
      }
      removedObjects += batch.length;
      await admin
        .from("storage_cleanup")
        .update({ processed_at: new Date().toISOString(), attempts: Math.max(1, batch[0].attempts + 1) })
        .in("id", batch.map((row) => row.id));
    }
  }

  return { removedObjects, failedObjects };
}
