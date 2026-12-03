import { admin, clientIp, getUser } from "../_shared/supabase.ts";
import { handleError, HttpError, ok, preflight, readJson, requirePost } from "../_shared/http.ts";
import {
  generateUniqueCode,
  hashIp,
  isValidCode,
  MAX_FILE_BYTES,
  MAX_IMAGE_BYTES,
  MAX_PASSWORD_LENGTH,
  MAX_TEXT_LENGTH,
  MIN_PASSWORD_LENGTH,
  normalizeCode,
  parseCodeLength,
  parseValidity,
  sanitizeFileName,
  sanitizeMime,
  sanitizeText,
  validityToExpiry,
} from "../_shared/codes.ts";
import { hashPassword, randomToken, secureEqual } from "../_shared/crypto.ts";
import { enforceCreationLimit, recordCreationAttempt } from "../_shared/rate-limit.ts";
import { storagePath, toShareDto } from "../_shared/share-dto.ts";

const BUCKET = "share-files";

interface DropboxRow {
  id: string;
  owner_id: string;
  code: string;
  name: string;
  active: boolean;
  expires_at: string | null;
}

Deno.serve(async (req) => {
  const options = preflight(req);
  if (options) return options;

  try {
    requirePost(req);

    // Completion of a signed upload is intentionally callable without a
    // session: public dropbox uploaders have no account. The upload token is
    // checked against the pending share row.
    const body = await readJson(req);
    if (body.action === "complete") {
      return await completeUpload(body);
    }

    const user = await getUser(req);
    return await createShare(req, body, user);
  } catch (error) {
    return handleError(error);
  }
});

async function createShare(
  req: Request,
  body: Record<string, unknown>,
  user: Awaited<ReturnType<typeof getUser>>,
) {
  const ipHash = await hashIp(clientIp(req));
  const dropboxCode = normalizeCode(body.dropboxCode);
  const isDropboxDelivery = Boolean(dropboxCode);
  const isAnonymous = !user;

  await enforceCreationLimit(admin, ipHash, user?.id || null, isAnonymous);

  let dropbox: DropboxRow | null = null;
  if (isDropboxDelivery) {
    const { data, error } = await admin
      .from("dropboxes")
      .select("id, owner_id, code, name, active, expires_at")
      .eq("code", dropboxCode)
      .maybeSingle();
    if (error) throw new Error("Could not read the dropbox.");
    if (!data) throw new HttpError(404, "DROPBOX_NOT_FOUND", "That dropbox code is not active.");
    dropbox = data as DropboxRow;
    if (!dropbox.active || (dropbox.expires_at && new Date(dropbox.expires_at).getTime() <= Date.now())) {
      throw new HttpError(403, "DROPBOX_CLOSED", "This dropbox is not accepting uploads.");
    }
  }

  const type = isDropboxDelivery ? "file" : String(body.type || "");
  if (!["text", "image", "file"].includes(type)) {
    throw new HttpError(400, "INVALID_TYPE", "Choose text, image or file.");
  }

  const validity = isDropboxDelivery ? "unlimited" : parseValidity(body.validity);
  if (!user && !isDropboxDelivery && validity === "unlimited") {
    throw new HttpError(
      403,
      "AUTH_REQUIRED",
      "Sign in to create a share without an expiry. Guests can use a 6-hour or one-time key.",
    );
  }
  const oneTime = validity === "one_time";
  const expiresAt = validityToExpiry(validity);

  let content: string | null = null;
  let fileName: string | null = null;
  let fileSize: number | null = null;
  let mimeType: string | null = null;

  if (type === "text") {
    content = String(body.content ?? "");
    if (!content.trim()) throw new HttpError(400, "EMPTY_TEXT", "Write something to share first.");
    if (Array.from(content).length > MAX_TEXT_LENGTH) {
      throw new HttpError(400, "TEXT_TOO_LONG", "Text shares can be up to 25,000 characters.");
    }
  } else {
    fileName = sanitizeFileName(body.fileName);
    fileSize = Number(body.fileSize);
    mimeType = sanitizeMime(body.mimeType);
    if (!fileName) throw new HttpError(400, "MISSING_FILE_NAME", "The file needs a name.");
    if (!Number.isFinite(fileSize) || fileSize <= 0) {
      throw new HttpError(400, "INVALID_FILE_SIZE", "The file size is invalid.");
    }
    if (type === "image" && fileSize > MAX_IMAGE_BYTES) {
      throw new HttpError(413, "IMAGE_TOO_LARGE", "Images can be up to 5 MB.");
    }
    if (fileSize > MAX_FILE_BYTES) {
      throw new HttpError(413, "FILE_TOO_LARGE", "Files can be up to 50 MB.");
    }
  }

  const password = body.password == null ? "" : String(body.password);
  let passwordHash: string | null = null;
  if (password) {
    if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      throw new HttpError(400, "INVALID_PASSWORD", "Passwords must be 4–128 characters.");
    }
    passwordHash = await hashPassword(password);
  }

  const ownerId = isDropboxDelivery ? dropbox!.owner_id : (user ? user.id : null);
  const metadata: Record<string, unknown> = {};

  if (isDropboxDelivery) {
    const senderName = sanitizeText(body.senderName, 60);
    const message = sanitizeText(body.message, 1000);
    if (senderName) metadata.senderName = senderName;
    if (message) metadata.message = message;
    metadata.dropbox = dropbox!.code;
  }

  let code = "";
  let customCode = false;
  const requestedCustomCode = normalizeCode(body.customCode);

  if (requestedCustomCode) {
    if (isDropboxDelivery) throw new HttpError(400, "INVALID_CODE", "Dropbox uploads cannot choose a key.");
    if (!user) throw new HttpError(401, "AUTH_REQUIRED", "Sign in to use a premium key.");
    if (!isValidCode(requestedCustomCode)) {
      throw new HttpError(400, "INVALID_CODE", "Custom keys are 4 or 6 characters.");
    }
    const { data, error } = await admin
      .from("custom_codes")
      .select("code, active_until")
      .eq("user_id", user.id)
      .eq("code", requestedCustomCode)
      .gt("active_until", new Date().toISOString())
      .maybeSingle();
    if (error) throw new Error("Could not verify the premium key.");
    if (!data) {
      throw new HttpError(403, "PREMIUM_INACTIVE", "That premium key is not active on your account.");
    }
    code = requestedCustomCode;
    customCode = true;

    // A custom key can name one current share. Replace the previous one so
    // the premium link always points at the latest payload.
    await admin.from("shares").delete().eq("owner_id", ownerId).eq("code", code);
  } else {
    code = await generateUniqueCode(admin, parseCodeLength(body.codeLength));
  }

  const shareId = crypto.randomUUID();
  const uploadToken = randomToken(24);
  const path = type === "text" ? null : storagePath(ownerId, shareId, fileName!);

  const insert = {
    id: shareId,
    code,
    owner_id: ownerId,
    type,
    content,
    file_path: path,
    file_name: fileName,
    file_size: fileSize,
    mime_type: mimeType,
    has_password: Boolean(passwordHash),
    password_hash: passwordHash,
    one_time: oneTime,
    expires_at: expiresAt,
    ready: type === "text",
    upload_token: type === "text" ? null : uploadToken,
    dropbox_id: dropbox?.id || null,
    metadata,
  };

  const { data: row, error } = await admin
    .from("shares")
    .insert(insert)
    .select("*")
    .single();

  if (error) {
    if (/23505|duplicate|already reserved/i.test(error.message)) {
      if (customCode) throw new HttpError(409, "CODE_TAKEN", "That premium key is already used by a dropbox or share.");
      // Extremely rare: another request claimed the random code between the
      // availability check and the insert. Retry once with a fresh code.
      code = await generateUniqueCode(admin, parseCodeLength(body.codeLength));
      const retry = await admin.from("shares").insert({ ...insert, code }).select("*").single();
      if (retry.error) throw retry.error;
      return finishCreate(retry.data, null, ipHash, user?.id || null, dropboxCode);
    }
    throw error;
  }

  let upload = null;
  if (type !== "text") {
    const { data: signed, error: signedError } = await admin.storage
      .from(BUCKET)
      .createSignedUploadUrl(path!);
    if (signedError || !signed) {
      await admin.from("shares").delete().eq("id", shareId);
      console.error("[TShare] Signed upload URL failed:", signedError);
      throw new HttpError(500, "UPLOAD_URL_FAILED", "The private upload could not be prepared.");
    }
    upload = {
      signedUrl: signed.signedUrl,
      token: uploadToken,
      path,
      bucket: BUCKET,
    };
  }

  return finishCreate(row, upload, ipHash, user?.id || null, dropboxCode);
}

async function finishCreate(
  row: Record<string, unknown>,
  upload: Record<string, unknown> | null,
  ipHash: string,
  userId: string | null,
  dropboxCode: string,
) {
  await recordCreationAttempt(admin, ipHash, userId, dropboxCode ? "dropbox" : "created");
  return ok({
    share: toShareDto(row as never),
    upload: upload || undefined,
    dropbox: dropboxCode || undefined,
  });
}

async function completeUpload(body: Record<string, unknown>) {
  const code = normalizeCode(body.code);
  const uploadToken = String(body.uploadToken || "");
  if (!isValidCode(code) || !uploadToken) {
    throw new HttpError(400, "INVALID_UPLOAD", "The upload receipt is incomplete.");
  }

  const { data: row, error } = await admin
    .from("shares")
    .select("*")
    .eq("code", code)
    .maybeSingle();
  if (error) throw new Error("Could not verify the upload.");
  if (!row) throw new HttpError(404, "INVALID_CODE", "That share could not be found.");
  if (row.type === "text") return ok({ share: toShareDto(row) });
  if (row.ready) return ok({ share: toShareDto(row) });

  if (!row.upload_token || !secureEqual(String(row.upload_token), uploadToken)) {
    throw new HttpError(403, "INVALID_UPLOAD_TOKEN", "The upload receipt is no longer valid.");
  }
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    await admin.from("shares").delete().eq("id", row.id);
    throw new HttpError(410, "EXPIRED", "This share expired before the upload finished.");
  }

  const path = String(row.file_path || "");
  const slash = path.lastIndexOf("/");
  const folder = slash >= 0 ? path.slice(0, slash) : "";
  const filename = slash >= 0 ? path.slice(slash + 1) : path;
  const { data: files, error: listError } = await admin.storage
    .from(BUCKET)
    .list(folder, { limit: 100, search: filename });

  const object = !listError && Array.isArray(files)
    ? files.find((entry) => entry.name === filename)
    : null;

  if (listError || !object) {
    throw new HttpError(409, "UPLOAD_MISSING", "The file did not reach private storage. Try the upload again.");
  }

  const actualSize = Number(object.metadata?.size ?? 0);
  const limit = row.type === "image" ? MAX_IMAGE_BYTES : MAX_FILE_BYTES;
  if (!Number.isFinite(actualSize) || actualSize <= 0 || actualSize > limit) {
    await admin.storage.from(BUCKET).remove([path]);
    await admin.from("shares").delete().eq("id", row.id);
    throw new HttpError(413, "FILE_TOO_LARGE", "The uploaded file exceeds the size limit.");
  }

  if (row.type === "image") {
    const actualMime = sanitizeMime(object.metadata?.mimetype || row.mime_type);
    if (!/^image\/(png|jpeg|gif|webp|avif)$/.test(actualMime)) {
      await admin.storage.from(BUCKET).remove([path]);
      await admin.from("shares").delete().eq("id", row.id);
      throw new HttpError(415, "INVALID_IMAGE", "The uploaded file is not a supported image.");
    }
  }

  const { data: updated, error: updateError } = await admin
    .from("shares")
    .update({ ready: true, upload_token: null, file_size: actualSize })
    .eq("id", row.id)
    .select("*")
    .single();
  if (updateError) throw updateError;

  return ok({ share: toShareDto(updated) });
}
