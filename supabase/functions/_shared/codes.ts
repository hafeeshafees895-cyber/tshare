export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const MAX_TEXT_LENGTH = 25000;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MIN_PASSWORD_LENGTH = 4;
export const MAX_PASSWORD_LENGTH = 128;

export type Validity = "six_hours" | "one_time" | "unlimited";

export function normalizeCode(value: unknown): string {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isValidCode(value: unknown): boolean {
  const code = normalizeCode(value);
  return /^[A-HJ-NP-Z2-9]{4}$/.test(code) || /^[A-HJ-NP-Z2-9]{6}$/.test(code);
}

export function isValidRoomCode(value: unknown): boolean {
  return /^[A-Z0-9]{4,12}$/.test(String(value ?? "").toUpperCase());
}

/** Cryptographically random code with unbiased rejection sampling. */
export function generateCode(length: 4 | 6): string {
  const size = length === 6 ? 6 : 4;
  const values = new Uint8Array(size * 2);
  const out: string[] = [];
  while (out.length < size) {
    crypto.getRandomValues(values);
    for (const byte of values) {
      const cutoff = 256 - (256 % CODE_ALPHABET.length);
      if (byte < cutoff) out.push(CODE_ALPHABET[byte % CODE_ALPHABET.length]);
      if (out.length === size) break;
    }
  }
  return out.join("");
}

export function validityToExpiry(validity: Validity): string | null {
  if (validity === "unlimited") return null;
  const hours = validity === "one_time" ? 6 : 6;
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

export function parseValidity(value: unknown): Validity {
  if (value === "unlimited" || value === "one_time" || value === "six_hours") return value;
  return "six_hours";
}

export function parseCodeLength(value: unknown): 4 | 6 {
  return Number(value) === 6 ? 6 : 4;
}

export function sanitizeFileName(value: unknown): string {
  const raw = String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "");
  const base = raw.split(/[\\/]/).pop() || "file";
  const cleaned = base.replace(/[^A-Za-z0-9._()\- ]+/g, "_").replace(/\s+/g, " ").trim();
  return (cleaned || "file").slice(0, 120);
}

export function sanitizeMime(value: unknown): string {
  const mime = String(value ?? "").trim().toLowerCase();
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime)) return "application/octet-stream";
  return mime.slice(0, 120);
}

export function sanitizeText(value: unknown, max = 500): string {
  return Array.from(String(value ?? "")).slice(0, max).join("").trim();
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function hashIp(ip: string): Promise<string> {
  const salt = Deno.env.get("RATE_LIMIT_SALT") ||
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
    "tshare-local-salt";
  return sha256Hex(`${salt}:${ip || "unknown"}`);
}

export async function codeIsFree(
  client: { from: (table: string) => any },
  code: string,
  options: { ownerId?: string; ignoreCustomOwner?: boolean } = {},
): Promise<boolean> {
  const normalized = normalizeCode(code);
  if (!isValidCode(normalized)) return false;

  const [shares, customs, dropboxes] = await Promise.all([
    client.from("shares").select("id", { count: "exact", head: true }).eq("code", normalized),
    client.from("custom_codes").select("user_id", { count: "exact", head: true }).eq("code", normalized),
    client.from("dropboxes").select("id", { count: "exact", head: true }).eq("code", normalized),
  ]);

  if (shares.error || customs.error || dropboxes.error) {
    throw new Error("Could not check code availability.");
  }
  if ((shares.count || 0) > 0) return false;
  if ((dropboxes.count || 0) > 0) return false;
  if ((customs.count || 0) > 0) {
    if (!options.ignoreCustomOwner || !options.ownerId) return false;
    const { data } = await client
      .from("custom_codes")
      .select("user_id")
      .eq("code", normalized)
      .maybeSingle();
    return data?.user_id === options.ownerId;
  }
  return true;
}

export async function generateUniqueCode(
  client: { from: (table: string) => any },
  length: 4 | 6,
): Promise<string> {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const candidate = generateCode(length);
    if (await codeIsFree(client, candidate)) return candidate;
  }
  throw new Error("Could not find an unused code. Try again.");
}
